const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const app=fs.readFileSync(__dirname+'/../js/app.js','utf8');
const workspace=fs.readFileSync(__dirname+'/../js/database-workspace.js','utf8');
function section(a,b){return app.slice(app.indexOf(a),app.indexOf(b,app.indexOf(a)));}
test('Provider audience survives Compose filtering and dispatch options',()=>{
 const state={composeSourceFilter:'care_home',composeProviderFilter:'supported_living'},calls=[];
 const ctx=vm.createContext({state,COMPOSE_SRC_LABELS:{care_home:'Care homes'}});
 vm.runInContext(section('function applyComposeSubFilter(', 'async function buildComposeQueueFromDb('),ctx);
 vm.runInContext(section('function composeSourceLabel()', '// Lightweight per-second'),ctx);
 for(const audience of ['supported_living','complex_care_provider']){state.composeProviderFilter=audience;ctx.applyComposeSubFilter({eq:(...args)=>calls.push(args)});assert.equal(ctx.composeSenderFields().subSource,audience);assert.deepEqual(calls.pop(),['department',audience]);}
 assert.equal(ctx.composeSourceLabel(),'Complex-care providers');
});
test('Provider worker excludes the other audience, shared-review and old mixed selections',async()=>{
 const {matchesContactSource}=await import('../supabase/functions/mailshot-worker/safety.mjs');
 for(const dept of ['supported_living','complex_care_provider']){
  const c={notes:'Source: Care Home | Provider audience: '+dept,department:dept};
  assert.equal(matchesContactSource(c,'care_home',dept),true);
  assert.equal(matchesContactSource(c,'care_home'),false);
  assert.equal(matchesContactSource(c,'care_home',dept==='supported_living'?'complex_care_provider':'supported_living'),false);
  assert.equal(matchesContactSource(c,'care_home','care_home_general'),false);
 }
 assert.equal(matchesContactSource({notes:'Source: Care Home | Provider audience: review'},'care_home'),false);
 assert.equal(matchesContactSource({notes:'Source: Care Home',department:''},'care_home','care_home_general'),true);
});
test('Prepared provider lists open separately and clear old selections',async()=>{
 const state={userProfile:{role:'admin'},selected:new Set(['old'])};
 const ctx=vm.createContext({state,Set,Promise,canSendContactSource:()=>true,loadSourceStatusCounts:async()=>{},loadContactsPage:async()=>{},render(){}});vm.runInContext(workspace,ctx);
 for(const key of ['20261201-01-supported','20261201-01-complex']){await ctx.openOutreachList(key);assert.equal(state.outreachCampaign,key);assert.equal(state.selected.size,0);assert.equal(state.sourceFilter,'care_home');}
});
test('Provider review and legacy combined lists cannot be selected for a mailshot',()=>{
 const state={sourceFilter:'care_home'};const ctx=vm.createContext({state,isRecentImportView:()=>false,canSendContactSource:()=>true});vm.runInContext(section('function canSelectDatabasePage()', '// Select every matching contact'),ctx);
 for(const key of ['20261201-01-review','20261201-01']){state.outreachCampaign=key;assert.equal(ctx.canSelectDatabasePage(),false);}
 state.outreachCampaign='20261201-01-complex';assert.equal(ctx.canSelectDatabasePage(),true);
});
