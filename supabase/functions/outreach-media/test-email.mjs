import { UUID, pdfHash, loadCampaignAttachments } from '../_shared/pdf-attachments.mjs';

export async function sendTestEmail(admin,user,body,preview,apiKey,send=fetch) {
  const to=String(user.email || '').trim().toLowerCase();
  if(!to.includes('@'))throw Error('Your signed-in account needs an email address to receive a test.');
  if(!UUID.test(body.requestId))throw Error('A test request ID is required. Reopen the preview.');
  if(!apiKey)throw Error('The test email service is temporarily unavailable.');
  if(!body.reviewTemplate || body.reviewTemplate.subject!==preview.reviewTemplate.subject || body.reviewTemplate.body!==preview.reviewTemplate.body)throw Error('The template changed after preview. Close this preview and review the updated email.');
  const ids=body.attachmentIds || [];
  if(!Array.isArray(ids) || ids.length>3 || ids.some(id=>!UUID.test(id)) || new Set(ids).size!==ids.length)throw Error('Choose up to three different PDFs.');
  let manifest=[];
  if(ids.length) {
    const {data,error}=await admin.from('outreach_attachments').select('id,name,bytes,sha256').eq('owner_id',user.id).in('id',ids);
    if(error || data?.length!==ids.length)throw Error('A selected PDF is unavailable or belongs to another user.');
    manifest=ids.map(id=>data.find(f=>f.id===id));
  }
  const attachments=await loadCampaignAttachments(admin,{owner_id:user.id,payload:{attachments:manifest}});
  const payload={sender:preview.sender,replyTo:preview.replyTo,to:[{email:to}],subject:'[TEST] '+preview.subject,
    textContent:preview.text,htmlContent:preview.html,...(attachments.length?{attachment:attachments}:{}),
    tags:['outreach-test'],headers:{'IdempotencyKey':'outreach-test-'+body.requestId}};
  const hash=await pdfHash(new TextEncoder().encode(JSON.stringify({to,templateId:body.templateId,subject:payload.subject,text:payload.textContent,html:payload.htmlContent,sender:payload.sender,replyTo:payload.replyTo,attachments:manifest})));
  const {data:claim,error:claimError}=await admin.rpc('claim_outreach_test_email',{p_id:body.requestId,p_owner:user.id,p_hash:hash,p_to:to,p_template:body.templateId});
  if(claimError || !claim)throw Error(claimError?.message || 'Could not safely start the test email.');
  if(!claim.claimed)return {status:claim.status==='processing'?'uncertain':claim.status,to,message:claim.detail || 'This test is already being processed. Check your inbox before sending another.'};
  let status='uncertain',message='Delivery could not be confirmed. Check your inbox before sending another test.',messageId=null;
  try {
    const response=await send('https://api.brevo.com/v3/smtp/email',{method:'POST',headers:{'api-key':apiKey,'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify(payload),signal:AbortSignal.timeout(20000)});
    if(response.ok) {
      status='sent';message='Test accepted for delivery.';
      const data=await response.json().catch(()=>({}));messageId=typeof data.messageId==='string'?data.messageId.slice(0,500):null;
    } else if([400,401,403,404,413,422,429].includes(response.status)) {
      status='failed';message='The email provider rejected this test (HTTP '+response.status+'). No campaign was queued.';
    }
  } catch { /* Keep uncertain: the provider may have accepted a request whose response was lost. */ }
  await admin.from('outreach_test_emails').update({status,detail:message,provider_message_id:messageId,finished_at:new Date().toISOString()}).eq('id',body.requestId).eq('owner_id',user.id);
  return {status,to,message};
}
