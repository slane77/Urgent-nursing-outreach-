const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const app=fs.readFileSync(__dirname+'/../js/app.js','utf8');
const workspace=fs.readFileSync(__dirname+'/../js/database-workspace.js','utf8');
function section(a,b){return app.slice(app.indexOf(a),app.indexOf(b,app.indexOf(a)));}
test('Children provider sends exclude public bodies even before list tagging',async()=>{
 const {matchesContactSource}=await import('../supabase/functions/mailshot-worker/safety.mjs');
 const source={notes:'Ofsted Register',department:'children_homes'};
 for(const c of [{org:'Oldham Children Social Care',job_title:'Registered Manager (Local Authority)'},{org:'Sunderland City Council',email:'manager@togetherforchildren.org.uk'},{org:'Local partnership',email:'person@nhs.net'},{org:'New home',email:'person@example.gov.uk'},{org:'Care ICB'},{notes:'Source: Children Homes | Audience: Children public sector'}])assert.equal(matchesContactSource({...source,...c},'children_homes'),false);
 assert.equal(matchesContactSource({...source,org:'Independent Childrens Trust',email:'office@charity.org.uk'},'children_homes'),true);
});
test('Database and composer separate public children contacts from provider selections',()=>{
 const calls=[];const q={};for(const method of ['in','eq','ilike','is','or','not'])q[method]=(...a)=>{calls.push([method,...a]);return q;};
 const state={sourceFilter:'children_homes',subTab:'eligible',dbStage:'all',outreachCampaign:'20261201-05-private'};
 const ctx=vm.createContext({state,Date,isRecentImportView:()=>false,canSendContactSource:()=>true});
 vm.runInContext(section('function applyContactFilters(query)','async function loadContactsPage('),ctx);
 ctx.applyContactFilters(q);assert.ok(calls.some(c=>c[0]==='not'&&c[3]==='%Audience: Children public sector%'));
 state.outreachCampaign='20261201-05-public';calls.length=0;ctx.applyContactFilters(q);assert.ok(calls.some(c=>c[0]==='ilike'&&c[2]==='%Audience: Children public sector%'));
 vm.runInContext(section('function canSelectDatabasePage()','// Select every matching contact'),ctx);assert.equal(ctx.canSelectDatabasePage(),false);
 state.outreachCampaign='20261201-05-private';assert.equal(ctx.canSelectDatabasePage(),true);
 vm.runInContext(section('function applyComposeSourceFilter(', '// Sub-audience filter for Compose:'),ctx);
 calls.length=0;ctx.applyComposeSourceFilter(q,'children_homes');assert.ok(calls.some(c=>c[0]==='not'&&c[3]==='%Audience: Children public sector%'));
});
test('Private case managers and claimant solicitors open distinct prepared lists',async()=>{
 const state={userProfile:{role:'admin'}};const ctx=vm.createContext({state,Set,Promise,canSendContactSource:()=>true,loadSourceStatusCounts:async()=>{},loadContactsPage:async()=>{},render(){}});vm.runInContext(workspace,ctx);
 for(const key of ['20261201-04-case','20261201-04-legal']){await ctx.openOutreachList(key);assert.equal(state.outreachCampaign,key);assert.equal(state.sourceFilter,'hcp');assert.equal(state.hcpReadyOnly,true);}
});
