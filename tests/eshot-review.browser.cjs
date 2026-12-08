const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root=path.join(__dirname,'..');
(async()=>{
  const browser=await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_BROWSER?{executablePath:process.env.PLAYWRIGHT_BROWSER}:{})});
  try {
    const page=await browser.newPage({viewport:{width:1440,height:1100}});const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.setContent('<!doctype html><html><head><meta charset="utf-8"></head><body style="font-family:Arial;background:#eef3f7"><h1>Outreach workspace</h1><button id="launch">Review email</button></body></html>');
    await page.addStyleTag({path:path.join(root,'eshot-review.css')});
    await page.addScriptTag({path:path.join(root,'js/eshot-review.js')});
    await page.evaluate(()=>{
      window.calls=[];window.current=true;window.uploadCount=0;
      window.openReview=()=>window.EshotReview.open({audience:'contacts',template:{id:'template',name:'HCP introduction'},options:{source:'hcp'},recipients:[{id:'a',first_name:'Alex',org:'Example Commissioning',email:'alex@example.invalid'},{id:'b',first_name:'Morgan',org:'Example Council',email:'morgan@example.invalid'}],isCurrent:()=>window.current,
        api:async payload=>{
          if(payload instanceof FormData){window.uploadCount++;if(window.failUpload)throw Error('The file does not appear to be a complete PDF.');if(window.holdUpload)await new Promise(r=>window.releaseUpload=r);return {attachment:{id:'pdf-'+window.uploadCount,name:payload.get('file').name,bytes:482286}};}
          if(payload.action==='list')return {attachments:[]};
          if(window.failPreview)throw Error('Preview could not be loaded.');
          const name=payload.recipientId==='a'?'Alex':'Morgan';
          return {subject:'Complex care support for '+name,text:'Hi '+name,html:'Hi '+name+',<br><br>Does your team have someone awaiting discharge or a complex care package that is difficult to staff?<br><br>Home Care Providers, part of Day Webster Group, supports adults and children with complex physical health, learning disability and mental health needs.<br><br>Adult carer-led care starts from £26/hour, with assessment completed within 24–48 hours, subject to access and information.<br><br>Our attached guide covers services, transparent pricing and case studies.<br><br>Could we assess one package for your team?<br><br>Kind regards,<br>Scott',sender:{name:'Scott Lane',email:'scott@example.invalid'},replyTo:{email:'scott@example.invalid'},recipient:{id:payload.recipientId,name,email:name.toLowerCase()+'@example.invalid'},reviewTemplate:{subject:'Complex care support for {{FirstName}}',body:'Example body'}};
        },queue:async options=>{window.calls.push(options);return 'synthetic-campaign';}});
      window.openReview();
    });
    await page.waitForFunction(()=>document.querySelector('.eshot-subject')?.textContent.includes('Alex'));
    assert.equal(await page.locator('#eshot-queue').isDisabled(),true);
    assert.equal(await page.evaluate(()=>window.calls.length),0);
    await page.locator('#eshot-confirm').fill('SEND 2');assert.equal(await page.locator('#eshot-queue').isEnabled(),true);
    await page.locator('#eshot-recipient').selectOption('b');
    await page.waitForFunction(()=>document.querySelector('.eshot-subject')?.textContent.includes('Morgan'));
    assert.equal(await page.locator('#eshot-confirm').inputValue(),'');
    await page.evaluate(()=>window.holdUpload=true);
    await page.locator('#eshot-pdfs').setInputFiles({name:'HCP_Complex_Care_Guide.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.7\n%%EOF')});
    await page.waitForFunction(()=>typeof window.releaseUpload==='function');
    await page.locator('#eshot-confirm').fill('SEND 2');assert.equal(await page.locator('#eshot-queue').isDisabled(),true);
    await page.evaluate(()=>{window.holdUpload=false;window.releaseUpload();});
    await page.waitForFunction(()=>document.querySelector('.eshot-file strong'));
    assert.equal(await page.locator('#eshot-confirm').inputValue(),'');
    fs.mkdirSync(path.join(root,'scratch'),{recursive:true});
    await page.screenshot({path:path.join(root,'scratch/eshot-preview-desktop.png'),fullPage:true});
    await page.getByRole('button',{name:'Mobile',exact:true}).click();
    assert.equal(await page.locator('iframe').evaluate(e=>Math.round(e.getBoundingClientRect().width)),375);
    await page.setViewportSize({width:390,height:844});
    assert.equal(await page.locator('.eshot-dialog').evaluate(e=>e.scrollWidth<=e.clientWidth+1),true);
    await page.screenshot({path:path.join(root,'scratch/eshot-preview-mobile.png'),fullPage:true});
    await page.setViewportSize({width:1440,height:1100});
    await page.evaluate(()=>window.failUpload=true);
    await page.locator('#eshot-pdfs').setInputFiles({name:'Bad.pdf',mimeType:'application/pdf',buffer:Buffer.from('not a complete PDF')});
    await page.getByRole('button',{name:'Continue without this PDF'}).waitFor();
    await page.locator('#eshot-confirm').fill('SEND 2');assert.equal(await page.locator('#eshot-queue').isDisabled(),true);
    await page.getByRole('button',{name:'Continue without this PDF'}).click();
    await page.locator('#eshot-confirm').fill('SEND 2');
    await page.locator('#eshot-queue').click();
    await page.waitForFunction(()=>!document.querySelector('.eshot-overlay'));
    const calls=await page.evaluate(()=>window.calls);assert.equal(calls.length,1);assert.deepEqual(calls[0].attachmentIds,['pdf-1']);assert.ok(calls[0].reviewTemplate);
    await page.evaluate(()=>{window.failPreview=true;window.openReview();});
    await page.waitForFunction(()=>document.querySelector('.eshot-error')?.textContent.includes('Preview could not be loaded'));
    await page.locator('#eshot-confirm').fill('SEND 2');assert.equal(await page.locator('#eshot-queue').isDisabled(),true);
    await page.getByRole('button',{name:'Close email preview'}).click();
    assert.deepEqual(errors,[]);console.log('Browser checks passed: preview, personalisation, PDF upload, blocked upload, attachment selection, typed confirmation, mobile layout, and no automatic send.');
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
