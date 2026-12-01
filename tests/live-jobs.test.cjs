const fs=require('node:fs');
const vm=require('node:vm');
const assert=require('node:assert/strict');
const path=require('node:path');
const root=path.join(__dirname,'..');
const nodes=new Map();
function elem(id){
 if(!nodes.has(id))nodes.set(id,{innerHTML:'',textContent:'',value:'',checked:false,style:{},disabled:false,className:'',options:[],selectedOptions:[],dataset:{},classList:{add(){},remove(){},toggle(){},contains(){return false;}},setAttribute(){},addEventListener(){}});
 return nodes.get(id);
}
const doc={querySelector:elem,querySelectorAll:()=>[],addEventListener(){},hidden:false};
const sb={auth:{onAuthStateChange(){},getSession:async()=>({data:{session:null}})}};
const context={window:{CONFIG:{SUPABASE_URL:'https://test.invalid',SUPABASE_ANON_KEY:'public'},supabase:{createClient:()=>sb}},
 document:doc,localStorage:{getItem(){return null;},setItem(){},removeItem(){}},
 fetch:async()=>{throw Error('Unexpected network call');},setTimeout:()=>0,clearTimeout(){},setInterval:()=>0,clearInterval(){},URL,console};
vm.createContext(context);
vm.runInContext(fs.readFileSync(path.join(root,'js/live-jobs.js'),'utf8'),context);
const checks=[];
function check(name,fn){fn();checks.push(name);}
(async()=>{
 check('Reject executable job links',()=>{assert.equal(context.safeUrl('javascript:alert(1)'),'');assert.equal(context.safeUrl('data:text/html,test'),'');});
 check('Preserve HTTPS portal links',()=>assert.equal(context.safeUrl('https://example.com/jobs'),'https://example.com/jobs'));
 check('Job titles fall back to clinical details',()=>assert.equal(context.jobTitle({grade:'Band 6',specialty:'Physio'}),'Band 6 Physio'));
 check('Comma-separated rules ignore blanks',()=>assert.equal(context.parseCsv('theatre, scrub, ,ODP').length,3));
 context.me={id:'test',alert_mode:'off',name:'Test'};
 context.RULES=[{id:'old',label:'Removed rule',_delete:true},{id:'new',label:'Current rule',active:true}];
 context.renderRules();
 check('Removed rules stay hidden while editing',()=>{assert.ok(!elem('#rules').innerHTML.includes('Removed rule'));assert.ok(elem('#rules').innerHTML.includes('Current rule'));});
 const calls=[];
 context.api=async(table,q)=>{calls.push(q);return q.includes('offset=0')?Array.from({length:500},(_,i)=>({id:i})):[{id:501}];};
 const jobs=await context.loadJobs();
 check('Read beyond the API page limit',()=>{assert.equal(jobs.length,501);assert.equal(calls.length,2);});
 context.rulesDirty=true;context.RULES=[{label:'Unsaved changes'}];context.api=async()=>[];
 await context.loadAll(true);
 check('Background refresh preserves unsaved matching rules',()=>assert.equal(context.RULES[0].label,'Unsaved changes'));
 context.rpc=async(name,params)=>{assert.equal(name,'vms_update_job');assert.equal(params.p_action,'claim');throw Error('This job is already claimed by another consultant');};
 const job={id:'job',status:'new'};
 await context.claim(job,true);
 check('Rejected claims do not alter local ownership',()=>assert.equal(job.owner_id,undefined));
 const alerts=fs.readFileSync(path.join(root,'supabase/functions/vms-alerts/index.ts'),'utf8');
 const pure=alerts.slice(alerts.indexOf('function norm('),alerts.indexOf('function esc('))
 .replace(/: unknown/g,'').replace(/: Request/g,'').replace(/: Promise<boolean>/g,'')
 .replace(/: string \| null/g,'').replace(/: string\[\]/g,'').replace(/: string/g,'')
 .replace(/: Job/g,'').replace(/: Rule/g,'');
 vm.runInContext(pure,context);
 const tests=JSON.parse(fs.readFileSync(path.join(__dirname,'live-jobs-cases.json'),'utf8'));
 for(const [name,j,rule,expected] of tests)check(name,()=>assert.equal(!!context.matches(j,rule),expected));
 new vm.Script(fs.readFileSync(path.join(root,'js/app.js'),'utf8'));
 console.log(checks.length+' checks passed\n'+checks.map(c=>'  ✓ '+c).join('\n'));
})().catch(e=>{console.error(e);process.exitCode=1;});
