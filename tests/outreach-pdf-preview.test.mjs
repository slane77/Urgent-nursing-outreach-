import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {stripTypeScriptTypes} from 'node:module';
import * as email from '../supabase/functions/_shared/email-message.mjs';
import * as pdf from '../supabase/functions/_shared/pdf-attachments.mjs';
import {hasContactSourceAccess,matchesContactSource} from '../supabase/functions/mailshot-worker/safety.mjs';
import {hasComplexCareLink} from '../supabase/functions/mailshot-worker/complex-care-link.mjs';
import {sendTestEmail} from '../supabase/functions/outreach-media/test-email.mjs';

const owner='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222';
const id='33333333-3333-4333-8333-333333333333',tid='44444444-4444-4444-8444-444444444444';
const validBytes=new TextEncoder().encode('%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\n%%EOF\n');

function harness(config={}) {
  const rows={user_profiles:[{user_id:owner,role:'admin',sender_email:'sender@example.invalid',sender_name:'Sender',candidate_sectors:['nursing_urgent'],allowed_sources:['hcp']}],
    templates:[{id:tid,name:'HCP',subject:'Hello {{FirstName}}',body:'Hi[[ {{FirstName}}]],\n{{Org}}\n{{JobSummary}}\nhttps://example.invalid/guide.pdf'}],
    contacts:[{id,first_name:'Alex',last_name:'Example',org:'Example Commissioning',email:'alex@example.invalid',notes:'Source: HCP Complex Care',hcp_outreach_status:'ready',hcp_pathway:'complex_care',status:'lead',department:'icb'}],
    candidates:[{id,first_name:'Alex',last_name:'Example',email:'alex@example.invalid',status:'active',unsubscribed:false,sector:'nursing_urgent',specialty:'mental_health',county:'Essex'}],sender_addresses:[],candidate_complex_care:[],outreach_attachments:[],...config.rows};
  const objects=new Map(),requests=[];let bucket=null,uploads=0,downloads=0;
  const admin={auth:{getUser:async token=>token==='valid'?{data:{user:{id:owner,email:config.userEmail || 'sender@example.invalid'}}}:{error:{message:'bad token'}}},
    from(table){const filters=[];let single=false,maybe=false,head=false,insert=null,patch=null,limit=Infinity;
      const q={select(_fields,opts){head=opts?.head;return q;},eq(k,v){filters.push(r=>r[k]===v);return q;},gte(k,v){filters.push(r=>r[k]>=v);return q;},in(k,v){filters.push(r=>v.includes(r[k]));return q;},order(){return q;},limit(n){limit=n;return q;},single(){single=true;return q;},maybeSingle(){single=true;maybe=true;return q;},insert(value){insert=value;return q;},update(value){patch=value;return q;},
      then(resolve,reject){if(insert){rows[table] ||= [];rows[table].push({...insert,created_at:new Date().toISOString()});}const data=(rows[table]||[]).filter(r=>filters.every(f=>f(r))).slice(0,limit);if(patch)data.forEach(r=>Object.assign(r,patch));return Promise.resolve({data:head?null:single?data[0]||null:data,count:data.length,...(single&&!maybe&&!data.length?{error:{message:'Missing'}}:{})}).then(resolve,reject);}};return q;},
    rpc:async(name,args)=>{
      if(name==='outreach_contact_is_protected')return {data:config.protected || false};
      assert.equal(name,'claim_outreach_test_email');
      if(config.claimError)return {error:{message:config.claimError}};
      rows.outreach_test_emails ||= [];
      const previous=rows.outreach_test_emails.find(r=>r.id===args.p_id);
      if(previous)return previous.request_hash!==args.p_hash?{error:{message:'Test request has changed'}}:{data:{claimed:false,status:previous.status,detail:previous.detail}};
      rows.outreach_test_emails.push({id:args.p_id,owner_id:args.p_owner,request_hash:args.p_hash,status:'processing'});
      return {data:{claimed:true,status:'processing'}};
    },
    storage:{getBucket:async()=>bucket?{data:bucket}:{error:{}},createBucket:async(_name,options)=>{bucket=options;return {data:bucket};},from(name){assert.equal(name,pdf.PDF_BUCKET);return {upload:async(path,bytes,options)=>{assert.equal(options.upsert,false);objects.set(path,new Uint8Array(bytes));uploads++;return {};},download:async path=>{downloads++;return objects.has(path)?{data:new Blob([objects.get(path)])}:{error:{message:'Missing'}};},remove:async paths=>{paths.forEach(p=>objects.delete(p));return {};}};}}
  };
  let source=fs.readFileSync(new URL('../supabase/functions/outreach-media/handler.ts',import.meta.url),'utf8').replace(/^import .*;\r?\n/gm,'').replace('export async function','async function');
  const context=vm.createContext({Request,Response,File,Blob,FormData,Uint8Array,TextEncoder,TextDecoder,crypto,console,...email,...pdf,hasContactSourceAccess,matchesContactSource,hasComplexCareLink,deliveryBlockReason:async()=>config.blocked||null,Deno:{env:{get:()=> 'fixture-only'}},sendTestEmail:(...args)=>sendTestEmail(...args,async(url,init)=>{assert.equal(url,'https://api.brevo.com/v3/smtp/email');requests.push(JSON.parse(init.body));if(config.sendThrows)throw Error('Lost response');return new Response(JSON.stringify({messageId:'fixture-only'}),{status:config.providerStatus || 201});})});
  vm.runInContext(stripTypeScriptTypes(source),context);
  const call=(payload,token='valid')=>context.handleMedia(new Request('https://example.invalid/media',{method:'POST',headers:{Authorization:'Bearer '+token,...(payload instanceof FormData?{}:{'Content-Type':'application/json'})},body:payload instanceof FormData?payload:JSON.stringify(payload)}),admin);
  return {admin,rows,objects,call,requests,get bucket(){return bucket;},get uploads(){return uploads;},get downloads(){return downloads;}};
}

test('PDF validation rejects renamed non-PDFs, missing endings, large files and unsafe names',()=>{
  pdf.validatePdf('Guide.pdf',validBytes);
  for(const [name,bytes] of [['Guide.txt',validBytes],['../Guide.pdf',validBytes],['bad\nname.pdf',validBytes],['Guide.pdf',new TextEncoder().encode('hello world')],['Guide.pdf',new TextEncoder().encode('%PDF-1.7 unfinished')],['Guide.pdf',new Uint8Array(pdf.PDF_LIMIT+1)]])assert.throws(()=>pdf.validatePdf(name,bytes));
});
test('authenticated PDF upload is private, immutable, deduplicated and downloadable by its owner',async()=>{
  const h=harness();const form=new FormData();form.append('file',new File([validBytes],'Guide.pdf',{type:'application/pdf'}));
  const first=await h.call(form);assert.equal(first.status,201,await first.clone().text());const {attachment}=await first.json();
  assert.equal(h.bucket.public,false);assert.equal(attachment.bytes,validBytes.length);assert.equal(h.uploads,1);
  assert.equal((await h.call(form)).status,200);assert.equal(h.uploads,1);
  const downloaded=await h.call({action:'download',id:attachment.id});assert.equal(downloaded.status,200);assert.equal(downloaded.headers.get('Content-Type'),'application/pdf');assert.deepEqual(new Uint8Array(await downloaded.arrayBuffer()),validBytes);
  h.rows.outreach_attachments[0].owner_id=other;assert.equal((await h.call({action:'download',id:attachment.id})).status,404);
});
test('upload authentication and invalid PDFs fail before private storage is written',async()=>{
  const h=harness();const form=new FormData();form.append('file',new File(['not a PDF'], 'bad.pdf'));
  assert.equal((await h.call(form,'expired')).status,401);assert.equal((await h.call(form)).status,400);assert.equal(h.uploads,0);
});
test('preview personalises fields, includes sender and makes no upload, queue or send',async()=>{
  const h=harness();const response=await h.call({action:'preview',audience:'contacts',templateId:tid,recipientId:id,options:{source:'hcp'}});
  assert.equal(response.status,200,await response.clone().text());const p=await response.json();
  assert.equal(p.subject,'Hello Alex');assert.match(p.text,/Example Commissioning/);assert.equal(p.sender.email,'sender@example.invalid');assert.deepEqual(p.replyTo,p.sender);assert.equal(h.uploads,0);assert.equal(h.downloads,0);
  assert.deepEqual(p.reviewTemplate,{subject:h.rows.templates[0].subject,body:h.rows.templates[0].body});
});
test('preview respects recipient protection, role access, unsubscribes and delivery blocks',async()=>{
  for(const config of [{protected:true},{blocked:'unsubscribed'},{rows:{user_profiles:[{user_id:owner,role:'user',allowed_sources:['ahp']}]}}]) {
    const h=harness(config);assert.equal((await h.call({action:'preview',audience:'contacts',templateId:tid,recipientId:id,options:{source:'hcp'}})).status,403);
  }
  const h=harness();h.rows.candidates[0].unsubscribed=true;assert.equal((await h.call({action:'preview',audience:'candidates',templateId:tid,recipientId:id})).status,403);
});
test('candidate preview handles optional tokens, job details and personal links without creating invitations',async()=>{
  const h=harness();h.rows.templates[0].body='Hi[[ {{FirstName}}]],\n{{Specialty}}\n{{JobSummary}}\n{{ComplexCareLink}}';
  const response=await h.call({action:'preview',audience:'candidates',templateId:tid,recipientId:id,options:{jobDetails:{job_title:'RMN',hours:'12 hours'}}});
  assert.equal(response.status,200,await response.clone().text());const p=await response.json();assert.equal(p.personalLink,true);assert.match(p.text,/Mental Health/);assert.match(p.text,/RMN · 12 hours/);assert.match(p.text,/generated when sent/);assert.equal(h.rows.complex_care_invitations,undefined);
});
test('email HTML escapes hostile text and URL attributes while keeping HTTPS links clickable',()=>{
  const html=email.toHtml('<script>alert(1)</script> https://example.invalid/"onmouseover="bad\nNext');
  assert.doesNotMatch(html,/<script>/);assert.doesNotMatch(html,/href="[^"]*"onmouseover=/);assert.match(html,/&quot;/);assert.match(html,/<br>Next/);
});
test('sender resolution keeps Chris personal, specialty and FOI routes, and candidate identity',()=>{
  const profile={sender_email:'personal@example.invalid',sender_name:'Person'};
  const user={email:'other@example.invalid'};
  const rows=[{source:'ahp',sub_source:'physiotherapy',email:'physio@example.invalid',name:'Physio'},{source:'foi',email:'foi@example.invalid',name:'FOI'}];
  assert.equal(email.resolveSender(profile,user,{source:'ahp'},rows,{department:'physiotherapy'}).email,'physio@example.invalid');
  assert.equal(email.resolveSender(profile,{email:'Chris.Shine@daywebster.com'},{source:'ahp'},rows).email,'chris.shine@daywebster.com');
  assert.equal(email.resolveSender(profile,user,{source:'foi'},rows).email,'foi@example.invalid');
  assert.equal(email.resolveSender(profile,user,{audience:'candidates',source:'ahp'},rows).email,'personal@example.invalid');
});
test('worker uses immutable PDF bytes as base64 and rejects tampering or another owner',async()=>{
  const h=harness();const sha256=await pdf.pdfHash(validBytes);const path=owner+'/'+id+'.pdf';
  const file={id,owner_id:owner,name:'Guide.pdf',bytes:validBytes.length,sha256,storage_path:path};h.rows.outreach_attachments.push(file);h.objects.set(path,validBytes);
  const job={owner_id:owner,payload:{attachments:[{id,name:file.name,bytes:file.bytes,sha256}]}};
  const loaded=await pdf.loadCampaignAttachments(h.admin,job);assert.equal(loaded.length,1);assert.deepEqual(Buffer.from(loaded[0].content,'base64'),Buffer.from(validBytes));
  h.objects.set(path,new TextEncoder().encode('%PDF-1.7 modified\n%%EOF'));await assert.rejects(pdf.loadCampaignAttachments(h.admin,job),/verified/);
  h.rows.outreach_attachments[0].owner_id=other;await assert.rejects(pdf.loadCampaignAttachments(h.admin,job),/unavailable/);
});
test('campaigns without attachments keep their existing send path',async()=>{
  const fail={from(){assert.fail('No attachment read expected');}};
  assert.deepEqual(await pdf.loadCampaignAttachments(fail,{payload:{}}),[]);
  assert.deepEqual(await pdf.loadCampaignAttachments(fail,{payload:{attachments:[]}}),[]);
});

function testRequest(h,extra={}) {
  const t=h.rows.templates[0];
  return {action:'send-test',audience:'contacts',templateId:tid,recipientId:id,options:{source:'hcp'},attachmentIds:[],requestId:'55555555-5555-4555-8555-555555555555',reviewTemplate:{subject:t.subject,body:t.body},...extra};
}

test('test email goes only to the authenticated user with the reviewed content and PDFs; retries do not resend',async()=>{
  const h=harness({userEmail:'owner@example.invalid'});const form=new FormData();form.append('file',new File([validBytes],'Guide.pdf',{type:'application/pdf'}));
  const {attachment}=await (await h.call(form)).json();
  const request=testRequest(h,{attachmentIds:[attachment.id],to:[{email:'outsider@example.invalid'}],cc:[{email:'outsider@example.invalid'}],bcc:[{email:'outsider@example.invalid'}],sender:{email:'outsider@example.invalid'}});
  const response=await h.call(request);assert.equal(response.status,200,await response.clone().text());const result=await response.json();assert.equal(result.status,'sent');assert.equal(result.to,'owner@example.invalid');
  const p=h.requests[0];assert.deepEqual(p.to,[{email:'owner@example.invalid'}]);assert.equal(p.cc,undefined);assert.equal(p.bcc,undefined);assert.equal(p.sender.email,'sender@example.invalid');assert.equal(p.replyTo.email,'sender@example.invalid');assert.equal(p.subject,'[TEST] Hello Alex');assert.match(p.textContent,/Hi Alex/);assert.deepEqual(Buffer.from(p.attachment[0].content,'base64'),Buffer.from(validBytes));
  assert.equal((await (await h.call(request)).json()).status,'sent');assert.equal(h.requests.length,1);
  assert.equal(h.rows.email_sends,undefined);assert.equal(h.rows.outreach_mailshots,undefined);assert.equal(h.rows.outreach_test_emails[0].status,'sent');
});

test('candidate tests keep questionnaire links as placeholders and use the named greeting',async()=>{
  const h=harness();h.rows.templates[0].body='{{Greeting}}\n{{ComplexCareLink}}';
  assert.equal((await (await h.call(testRequest(h,{audience:'candidates'}))).json()).status,'sent');
  assert.match(h.requests[0].textContent,/Dear Alex,/);assert.match(h.requests[0].textContent,/generated when sent/);assert.equal(h.rows.complex_care_invitations,undefined);
});

test('test sends reject stale previews, unowned PDFs, protected recipients and rate limits before provider dispatch',async()=>{
  for(const [config,extra,status] of [[{}, {reviewTemplate:{subject:'changed',body:'changed'}},400],[{}, {attachmentIds:[id]},400],[{protected:true},{},403],[{claimError:'Hourly test limit'},{},400]]) {
    const h=harness(config);assert.equal((await h.call(testRequest(h,extra))).status,status);assert.equal(h.requests.length,0);
  }
});

test('test outcomes distinguish provider rejection from a lost response and never automatically resend either',async()=>{
  for(const [config,status] of [[{providerStatus:400},'failed'],[{providerStatus:500},'uncertain'],[{sendThrows:true},'uncertain']]) {
    const h=harness(config),request=testRequest(h);
    assert.equal((await (await h.call(request)).json()).status,status);
    assert.equal((await (await h.call(request)).json()).status,status);assert.equal(h.requests.length,1);
  }
});
