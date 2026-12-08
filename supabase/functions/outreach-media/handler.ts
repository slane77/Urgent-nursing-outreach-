import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { personalize, toHtml, resolveSender, messageContext } from '../_shared/email-message.mjs';
import { PDF_BUCKET, PDF_LIMIT, UUID, validatePdf, pdfHash } from '../_shared/pdf-attachments.mjs';
import { hasContactSourceAccess, matchesContactSource } from '../mailshot-worker/safety.mjs';
import { hasComplexCareLink } from '../mailshot-worker/complex-care-link.mjs';
import { deliveryBlockReason } from '../mailshot-worker/delivery-health.mjs';
import { sendTestEmail } from './test-email.mjs';

const cors={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization, apikey, content-type, x-client-info','Access-Control-Allow-Methods':'POST, OPTIONS'};
const json=(value:unknown,status=200)=>Response.json(value,{status,headers:{...cors,'Cache-Control':'no-store'}});

async function limitedBody(req:Request, limit:number) {
  if(Number(req.headers.get('content-length'))>limit) throw Error('Upload is too large. PDFs must be no larger than 5 MB.');
  const reader=req.body?.getReader();
  if(!reader) throw Error('Request body required.');
  const chunks:Uint8Array[]=[];let length=0;
  while(true){const {done,value}=await reader.read();if(done)break;length+=value.length;if(length>limit){await reader.cancel();throw Error('Upload is too large. PDFs must be no larger than 5 MB.');}chunks.push(value);}
  const bytes=new Uint8Array(length);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}return bytes;
}

export async function handleMedia(req:Request, injectedAdmin?:any) {
  if(req.method==='OPTIONS')return new Response('ok',{headers:cors});
  if(req.method!=='POST')return json({error:'Method not allowed'},405);
  const authorization=req.headers.get('authorization') || '';
  if(!authorization.startsWith('Bearer '))return json({error:'Sign in to manage attachments or preview emails.'},401);
  const admin=injectedAdmin || createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const {data:auth,error:authError}=await admin.auth.getUser(authorization.slice(7));
  if(authError || !auth?.user)return json({error:'Your session has expired. Sign in again.'},401);
  const user=auth.user;
  const {data:profile,error:profileError}=await admin.from('user_profiles').select('*').eq('user_id',user.id).single();
  if(profileError || !profile)return json({error:'Authorised outreach profile required.'},403);
  try {
    const multipart=(req.headers.get('content-type') || '').startsWith('multipart/form-data');
    const bytes=await limitedBody(req,multipart?PDF_LIMIT+65536:100000);
    if(multipart) {
      const form=await new Response(bytes,{headers:{'Content-Type':req.headers.get('content-type')!}}).formData();
      const file=form.get('file');
      if(!(file instanceof File) || form.getAll('file').length!==1)throw Error('Choose one PDF to upload.');
      const content=new Uint8Array(await file.arrayBuffer());
      validatePdf(file.name,content);
      const sha256=await pdfHash(content);
      const {data:previous,error:lookupError}=await admin.from('outreach_attachments').select('id,name,bytes,sha256,created_at').eq('owner_id',user.id).eq('sha256',sha256).eq('name',file.name).maybeSingle();
      if(lookupError)throw Error('Could not check existing PDFs. Try again.');
      if(previous)return json({attachment:previous});
      const {count,error:countError}=await admin.from('outreach_attachments').select('id',{count:'exact',head:true}).eq('owner_id',user.id).gte('created_at',new Date(Date.now()-86400000).toISOString());
      if(countError)throw Error('Could not check upload availability.');
      if(count>=50)throw Error('Daily PDF upload limit reached. You can reuse a PDF already uploaded.');
      const {data:bucket,error:bucketError}=await admin.storage.getBucket(PDF_BUCKET);
      if(bucketError || !bucket) {
        const {error:createError}=await admin.storage.createBucket(PDF_BUCKET,{public:false,fileSizeLimit:PDF_LIMIT,allowedMimeTypes:['application/pdf']});
        if(createError){const retry=await admin.storage.getBucket(PDF_BUCKET);if(retry.error || !retry.data)throw Error('PDF storage is temporarily unavailable.');if(retry.data.public)throw Error('PDF storage must be private.');}
      } else if(bucket.public)throw Error('PDF storage must be private.');
      const id=crypto.randomUUID(),storage_path=user.id+'/'+id+'.pdf';
      const {error:uploadError}=await admin.storage.from(PDF_BUCKET).upload(storage_path,content,{contentType:'application/pdf',upsert:false});
      if(uploadError)throw Error('PDF upload failed. Please try again.');
      const {data:attachment,error:insertError}=await admin.from('outreach_attachments').insert({id,owner_id:user.id,name:file.name,bytes:content.length,sha256,storage_path}).select('id,name,bytes,sha256,created_at').single();
      if(insertError){await admin.storage.from(PDF_BUCKET).remove([storage_path]);throw Error('Could not save the PDF. Please retry the upload.');}
      return json({attachment},201);
    }
    const body=JSON.parse(new TextDecoder().decode(bytes));
    if(body.action==='list') {
      const {data,error}=await admin.from('outreach_attachments').select('id,name,bytes,sha256,created_at').eq('owner_id',user.id).order('created_at',{ascending:false}).limit(50);
      if(error)throw Error('Could not load your PDFs.');return json({attachments:data});
    }
    if(body.action==='download') {
      if(!UUID.test(body.id))throw Error('Choose a PDF.');
      const {data:file,error}=await admin.from('outreach_attachments').select('*').eq('id',body.id).eq('owner_id',user.id).maybeSingle();
      if(error || !file)return json({error:'PDF not found.'},404);
      const {data,error:readError}=await admin.storage.from(PDF_BUCKET).download(file.storage_path);
      if(readError || !data)throw Error('Could not open the PDF.');
      const content=new Uint8Array(await data.arrayBuffer());
      if(content.length!==file.bytes || await pdfHash(content)!==file.sha256)throw Error('PDF version could not be verified.');
      return new Response(content,{headers:{...cors,'Content-Type':'application/pdf','Content-Disposition':"inline; filename*=UTF-8''"+encodeURIComponent(file.name),'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
    }
    if(!['preview','send-test'].includes(body.action))return json({error:'Unknown action.'},400);
    if(!['contacts','candidates'].includes(body.audience) || !UUID.test(body.templateId) || !UUID.test(body.recipientId))throw Error('Select a template and recipient to preview.');
    const {data:template,error:templateError}=await admin.from('templates').select('id,name,subject,body').eq('id',body.templateId).single();
    if(templateError || !template)throw Error('Template no longer available.');
    // Only fields persisted by queue_outreach_mailshot affect the preview.
    const options={audience:body.audience,source:body.options?.source,subSource:body.options?.subSource,jobDetails:body.options?.jobDetails};
    const {data:recipient,error:recipientError}=await admin.from(body.audience).select('*').eq('id',body.recipientId).single();
    if(recipientError || !recipient)return json({error:'Recipient unavailable.'},404);
    if(body.audience==='contacts') {
      if(!hasContactSourceAccess(profile,options.source) || !matchesContactSource(recipient,options.source,options.subSource))return json({error:'Recipient is outside this campaign or your permitted access.'},403);
      const {data:protectedContact,error}=await admin.rpc('outreach_contact_is_protected',{p_id:recipient.id});
      if(error || protectedContact!==false || !['lead','live'].includes(recipient.status) || (options.source==='hcp' && recipient.hcp_outreach_status!=='ready'))return json({error:'This contact is protected or not ready for outreach.'},403);
    } else if((profile.role!=='admin' && !profile.candidate_sectors?.includes(recipient.sector)) || recipient.status==='do_not_use' || recipient.unsubscribed) return json({error:'This candidate cannot be emailed from this account.'},403);
    if(!recipient.email?.includes('@'))throw Error('Recipient does not have a valid email address.');
    const blocked=await deliveryBlockReason(admin,recipient.email);
    if(blocked)return json({error:'Delivery blocked: '+blocked},403);
    const personalLink=hasComplexCareLink(template.body);
    if(hasComplexCareLink(template.subject) || (personalLink && body.audience!=='candidates'))throw Error('Personal questionnaire links are supported only in candidate email bodies.');
    if(personalLink) {
      const {data:cc,error}=await admin.from('candidate_complex_care').select('interest,contact_preference').eq('candidate_id',recipient.id).maybeSingle();
      if(error)throw Error('Could not check questionnaire contact preferences.');
      if(recipient.sector!=='nursing_urgent' || (cc && (cc.interest==='not_interested' || !['email','phone_email'].includes(cc.contact_preference))))return json({error:'This candidate is not eligible for a complex-care invitation.'},403);
    }
    const {data:senders,error:senderError}=await admin.from('sender_addresses').select('email,name,source,sub_source');
    if(senderError)throw Error('Could not resolve the sender mailbox.');
    const sender=resolveSender(profile,user,options,senders || [],recipient);
    const context=messageContext(body.audience,recipient,sender,options.jobDetails,personalLink?'[Personal questionnaire link generated when sent]':'');
    const subject=personalize(template.subject,context),text=personalize(template.body,context);
    const preview={subject,text,html:toHtml(text),sender,replyTo:sender,recipient:{id:recipient.id,email:recipient.email,name:[recipient.first_name,recipient.last_name].filter(Boolean).join(' '),org:recipient.org || ''},reviewTemplate:{subject:template.subject,body:template.body},templateName:template.name,personalLink,testRecipient:user.email};
    if(body.action==='send-test')return json(await sendTestEmail(admin,user,body,preview,Deno.env.get('BREVO_API_KEY')));
    return json(preview);
  } catch(error) {return json({error:error instanceof Error?error.message:'Request could not be completed.'},400);}
}
