/* PDF selection and server-rendered previews for both outreach audiences. */
(function(global){
  'use strict';
  const MAX_FILE=5*1024*1024, MAX_TOTAL=10*1024*1024, MAX_COUNT=3;
  const esc=x=>String(x??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
  const size=n=>n<1024*1024?Math.ceil(n/1024)+' KB':(n/1024/1024).toFixed(1)+' MB';
  const label=r=>[r.first_name,r.last_name].filter(Boolean).join(' ') || r.org || r.email;
  let active=null;

  function open(config) {
    if(active)return;
    if(!config.recipients?.length)throw Error('No recipients selected.');
    const previousFocus=document.activeElement;
    const m={config,preview:null,recipientId:config.recipients[0].id,files:[],library:[],error:'',attachmentError:'',busy:false,testing:false,testMessage:'',testResult:'',testRequest:null,uploading:false,loading:true,sequence:0,closed:false};
    const overlay=document.createElement('div');
    overlay.className='eshot-overlay';
    overlay.innerHTML=`<section class="eshot-dialog" role="dialog" aria-modal="true" aria-labelledby="eshot-title" tabindex="-1">
      <header class="eshot-header"><div><p class="eshot-eyebrow">CAMPAIGN REVIEW</p><h2 id="eshot-title">Preview your email</h2><p>${config.recipients.length.toLocaleString()} recipients · ${esc(config.template.name)}</p></div><button type="button" class="btn" data-close aria-label="Close email preview">Back to editing</button></header>
      ${config.ageReview?`<div class="eshot-age-review" style="padding:12px 24px;background:#f4f7fa;border-bottom:1px solid #dce3e9"><strong>Recipient age remit</strong><p style="margin:4px 0">${esc(config.ageReview.summary)}</p>${config.ageReview.warning?`<p role="status" style="margin:4px 0;color:#795400">${esc(config.ageReview.warning)}</p>`:''}</div>`:''}
      <div class="eshot-grid"><main class="eshot-main">
        <div class="eshot-recipient-controls"><label>Find a recipient<input class="search" id="eshot-search" placeholder="Search name, organisation or email" /></label><label>Preview for<select class="select" id="eshot-recipient"></select></label></div>
        <div class="eshot-message-status" role="status" aria-live="polite"></div>
        <div class="eshot-envelope"></div>
        <div class="eshot-screen-tools"><span>Email appearance</span><div><button type="button" class="btn small" data-screen="desktop" aria-pressed="true">Desktop</button><button type="button" class="btn small" data-screen="mobile" aria-pressed="false">Mobile</button></div></div>
        <div class="eshot-paper"><iframe title="Personalised email preview" sandbox="" referrerpolicy="no-referrer"></iframe></div>
        <p class="eshot-muted">Personalisation and sender are resolved for the selected recipient. Email apps may use their own fonts and spacing.</p>
      </main><aside class="eshot-sidebar">
        <h3>PDF attachments <span class="eshot-file-count">0 / 3</span></h3>
        <label class="eshot-upload">Add PDFs<input type="file" id="eshot-pdfs" accept="application/pdf,.pdf" multiple /><span>Up to 3 files · 5 MB each · 10 MB total</span></label>
        <div class="eshot-upload-status" role="status" aria-live="polite"></div>
        <div class="eshot-file-list"></div>
        <label class="eshot-library-label">Or reuse one of your PDFs<select class="select" id="eshot-library"><option value="">Loading your PDFs…</option></select></label>
        <p class="eshot-muted">Files are stored privately. The versions selected here stay with this campaign after you close the browser.</p>
        <div class="eshot-test"><button type="button" class="btn" id="eshot-test" disabled>Send test to myself</button><p class="eshot-muted eshot-test-destination">Load the preview to send yourself a test.</p><p class="eshot-test-status" role="status" aria-live="polite"></p></div>
        <details class="eshot-recipients"><summary>Review recipients (${config.recipients.length.toLocaleString()})</summary><p class="eshot-muted">Use the search above to find any recipient.</p><ul></ul></details>
        ${config.batchNote?'<p class="eshot-note">'+esc(config.batchNote)+'</p>':''}
      </aside></div>
      <footer class="eshot-footer"><div class="eshot-error" role="alert"></div><div class="eshot-confirm-row"><div><label for="eshot-confirm">Type <strong>SEND ${config.recipients.length}</strong> to queue this email</label><input id="eshot-confirm" autocomplete="off" spellcheck="false" placeholder="SEND ${config.recipients.length}" /><p class="eshot-muted">Sending starts after the two-minute cancellation window.</p></div><button type="button" class="btn primary" id="eshot-queue" disabled>Queue ${config.recipients.length.toLocaleString()} emails</button></div></footer>
    </section>`;
    document.body.appendChild(overlay);const dialog=overlay.querySelector('.eshot-dialog');
    active=m;m.overlay=overlay;
    const q=s=>overlay.querySelector(s);
    const valid=()=>!m.closed && config.isCurrent();
    function resetConfirmation(){q('#eshot-confirm').value='';m.testMessage='';m.testResult='';}
    function status(){
      q('.eshot-error').textContent=m.error;
      q('#eshot-queue').disabled=m.busy || m.testing || m.uploading || m.loading || !m.preview || !!m.attachmentError || !valid() || q('#eshot-confirm').value!=='SEND '+config.recipients.length;
      q('#eshot-queue').textContent=m.busy?'Queuing…':'Queue '+config.recipients.length.toLocaleString()+' emails';
      q('#eshot-test').disabled=m.busy || m.testing || m.uploading || m.loading || !m.preview?.testRecipient || !!m.attachmentError || !valid();
      q('#eshot-test').textContent=m.testing?'Sending test...':m.testResult==='uncertain'?'Check test status':m.testResult==='sent'?'Send another test to myself':'Send test to myself';
      q('.eshot-test-destination').textContent=m.preview?.testRecipient?'Only to '+m.preview.testRecipient+'. Uses this preview and selected PDFs, with [TEST] in the subject.':'Load the preview to send yourself a test.';
      q('.eshot-test-status').textContent=m.testMessage;
      q('#eshot-pdfs').disabled=m.busy || m.testing || m.uploading;
      q('#eshot-library').disabled=m.busy || m.testing || m.uploading;
      q('#eshot-recipient').disabled=m.busy || m.testing;
      q('#eshot-search').disabled=m.busy || m.testing;
      q('#eshot-confirm').disabled=m.busy || m.testing;
      q('[data-close]').disabled=m.busy || m.testing;
    }
    function close(){if(m.busy || m.testing)return;m.closed=true;m.sequence++;overlay.remove();document.removeEventListener('keydown',onKey);active=null;previousFocus?.focus();config.onClose?.();}
    function onKey(e){
      if(e.key==='Escape'){e.preventDefault();close();}
      if(e.key==='Tab'){
        const nodes=[...overlay.querySelectorAll('button:not([disabled]),input:not([disabled]),select:not([disabled]),summary,iframe')].filter(n=>n.getClientRects().length);
        const first=nodes[0],last=nodes[nodes.length-1];
        if(e.shiftKey && (document.activeElement===first || document.activeElement===dialog)){e.preventDefault();last?.focus();}
        else if(!e.shiftKey && document.activeElement===last){e.preventDefault();first?.focus();}
      }
    }
    function recipientOptions(){
      const search=q('#eshot-search').value.trim().toLowerCase();
      const matches=config.recipients.filter(r=>[label(r),r.org,r.email].join(' ').toLowerCase().includes(search));
      const visible=matches.slice(0,200);
      const selected=config.recipients.find(r=>r.id===m.recipientId);
      if(selected && !visible.some(r=>r.id===selected.id))visible.unshift(selected);
      q('#eshot-recipient').innerHTML=visible.map(r=>`<option value="${esc(r.id)}" ${r.id===m.recipientId?'selected':''}>${esc(label(r))} — ${esc(r.email)}</option>`).join('');
      q('.eshot-recipients ul').innerHTML=matches.slice(0,200).map(r=>`<li>${esc(label(r))}<br><span>${esc(r.email)}</span></li>`).join('')+(matches.length>200?'<li>Showing 200 matches. Narrow the search above to find another recipient.</li>':'');
    }
    async function preview(){
      const sequence=++m.sequence;m.loading=true;m.preview=null;m.error='';resetConfirmation();status();
      q('.eshot-message-status').textContent='Loading personalised preview…';q('.eshot-envelope').textContent='';q('iframe').srcdoc='';
      try {
        const p=await config.api({action:'preview',audience:config.audience,templateId:config.template.id,recipientId:m.recipientId,options:config.options});
        if(sequence!==m.sequence || !valid())return;
        m.preview=p;
        q('.eshot-envelope').innerHTML=`<div><span>From</span><strong>${esc(p.sender.name)} &lt;${esc(p.sender.email)}&gt;</strong></div><div><span>Reply to</span>${esc(p.replyTo.email)}</div><div><span>To</span>${esc(p.recipient.name || p.recipient.org)} &lt;${esc(p.recipient.email)}&gt;</div><div class="eshot-subject"><span>Subject</span><strong>${esc(p.subject)}</strong></div>`;
        q('iframe').srcdoc='<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'"><style>body{font:15px/1.55 Arial,sans-serif;color:#202a35;padding:24px;margin:0;overflow-wrap:anywhere}a{color:#006b99}</style></head><body>'+p.html+'</body></html>';
        q('.eshot-message-status').textContent=p.personalLink?'The personal questionnaire link is created for this recipient when the email is sent.':'';
      } catch(e){if(sequence===m.sequence && !m.closed){m.error=e.message;q('.eshot-message-status').textContent='Preview unavailable. No emails have been queued.';}}
      finally{if(sequence===m.sequence && !m.closed){m.loading=false;status();}}
    }
    function renderFiles(){
      const total=m.files.reduce((n,f)=>n+f.bytes,0);
      q('.eshot-file-count').textContent=m.files.length+' / 3';
      q('.eshot-file-list').innerHTML=m.files.length?m.files.map(f=>`<div class="eshot-file"><div><strong>${esc(f.name)}</strong><span>PDF · ${size(f.bytes)}</span></div><div><button type="button" class="btn small" data-open="${esc(f.id)}">Open</button><button type="button" class="btn small" data-remove="${esc(f.id)}" aria-label="Remove ${esc(f.name)}">Remove</button></div></div>`).join('')+`<p class="eshot-muted">${size(total)} attached</p>`:'<p class="eshot-empty-files">No PDFs selected. This email will be sent without attachments.</p>';
      q('.eshot-upload-status').innerHTML=m.uploading?'Uploading PDF…':m.attachmentError?`<p class="eshot-error">${esc(m.attachmentError)}</p><button type="button" class="btn small" data-dismiss-upload>Continue without this PDF</button>`:'';
      q('#eshot-library').innerHTML='<option value="">Choose an uploaded PDF</option>'+m.library.filter(f=>!m.files.some(s=>s.id===f.id)).map(f=>`<option value="${esc(f.id)}">${esc(f.name)} · ${size(f.bytes)}</option>`).join('');
      q('[data-dismiss-upload]')?.addEventListener('click',()=>{m.attachmentError='';resetConfirmation();renderFiles();});
      overlay.querySelectorAll('[data-remove]').forEach(b=>{b.disabled=m.busy||m.testing||m.uploading;b.onclick=()=>{m.files=m.files.filter(f=>f.id!==b.dataset.remove);resetConfirmation();renderFiles();};});
      overlay.querySelectorAll('[data-open]').forEach(b=>{b.onclick=async()=>{
        const tab=window.open('about:blank','_blank');
        if(!tab){m.error='Allow pop-ups to open the selected PDF.';status();return;}
        tab.opener=null;
        try{const blob=await config.api({action:'download',id:b.dataset.open},true);const url=URL.createObjectURL(blob);tab.location.href=url;setTimeout(()=>URL.revokeObjectURL(url),60000);}
        catch(e){tab.close();m.error=e.message;status();}
      };});status();
    }
    function add(file){
      if(m.files.some(f=>f.id===file.id))return;
      if(m.files.length>=MAX_COUNT)throw Error('Choose no more than three PDFs.');
      if(m.files.reduce((n,f)=>n+f.bytes,0)+file.bytes>MAX_TOTAL)throw Error('Selected PDFs must total no more than 10 MB.');
      m.files.push(file);resetConfirmation();
    }
    q('#eshot-pdfs').onchange=async e=>{
      const files=[...e.target.files];e.target.value='';m.uploading=true;m.attachmentError='';resetConfirmation();renderFiles();
      try{
        for(const file of files){
          if(!valid())return;
          if(!/\.pdf$/i.test(file.name) || file.size<10 || file.size>MAX_FILE)throw Error(file.name+': choose a PDF no larger than 5 MB.');
          if(m.files.length>=MAX_COUNT || m.files.reduce((n,f)=>n+f.bytes,0)+file.size>MAX_TOTAL)throw Error('Choose up to three PDFs, no more than 10 MB in total.');
          const form=new FormData();form.append('file',file);
          const r=await config.api(form);
          if(!valid())return;
          add(r.attachment);if(!m.library.some(f=>f.id===r.attachment.id))m.library.unshift(r.attachment);
        }
      }catch(e){if(!m.closed)m.attachmentError=e.message;}
      finally{if(!m.closed){m.uploading=false;renderFiles();}}
    };
    q('#eshot-library').onchange=e=>{const file=m.library.find(f=>f.id===e.target.value);if(!file)return;try{add(file);m.attachmentError='';}catch(error){m.attachmentError=error.message;}renderFiles();};
    q('#eshot-recipient').onchange=e=>{m.recipientId=e.target.value;preview();};
    q('#eshot-search').oninput=recipientOptions;
    q('#eshot-confirm').oninput=status;
    q('[data-close]').onclick=close;
    overlay.querySelectorAll('[data-screen]').forEach(b=>b.onclick=()=>{q('.eshot-paper').classList.toggle('mobile',b.dataset.screen==='mobile');overlay.querySelectorAll('[data-screen]').forEach(x=>x.setAttribute('aria-pressed',String(x===b)));});
    q('#eshot-test').onclick=async()=>{
      status();if(q('#eshot-test').disabled)return;
      const payload={action:'send-test',audience:config.audience,templateId:config.template.id,recipientId:m.recipientId,options:config.options,attachmentIds:m.files.map(f=>f.id),reviewTemplate:m.preview.reviewTemplate};
      const fingerprint=JSON.stringify(payload);
      if(!m.testRequest || m.testRequest.fingerprint!==fingerprint)m.testRequest={fingerprint,id:crypto.randomUUID()};
      m.testing=true;m.error='';resetConfirmation();renderFiles();
      try{
        const result=await config.api({...payload,requestId:m.testRequest.id});
        m.testResult=result.status;
        if(result.status==='sent') {m.testMessage='Test sent to '+result.to+'. Check your inbox and junk folder.';m.testRequest=null;}
        else if(result.status==='failed') {m.testMessage=result.message || 'The test was not sent. Please try again.';m.testRequest=null;}
        else {m.testResult='uncertain';m.testMessage=result.message || 'Delivery could not be confirmed. Check your inbox before sending another test.';}
      }catch(e){m.testMessage=e.message;m.testResult='uncertain';}
      finally{m.testing=false;renderFiles();}
    };
    q('#eshot-queue').onclick=async()=>{
      status();if(q('#eshot-queue').disabled)return;
      m.busy=true;m.error='';status();renderFiles();
      try{
        const id=await config.queue({attachmentIds:m.files.map(f=>f.id),reviewTemplate:m.preview.reviewTemplate});
        if(!id)throw Error('The queue request was not confirmed. No new send is assumed; retry the same selection to check its status.');
        m.busy=false;close();config.onQueued?.(id);
      }catch(e){m.error=e.message;m.busy=false;status();renderFiles();}
    };
    document.addEventListener('keydown',onKey);dialog.focus();recipientOptions();renderFiles();preview();
    config.api({action:'list'}).then(r=>{if(!m.closed){m.library=r.attachments;renderFiles();}}).catch(()=>{if(!m.closed)q('#eshot-library').innerHTML='<option value="">Saved PDFs unavailable; you can still upload</option>';});
    return {close};
  }
  global.EshotReview={open};
})(window);
