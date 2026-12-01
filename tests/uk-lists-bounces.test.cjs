const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const app=fs.readFileSync(__dirname+'/../js/app.js','utf8');
const workspace=fs.readFileSync(__dirname+'/../js/database-workspace.js','utf8');
function section(a,b){return app.slice(app.indexOf(a),app.indexOf(b,app.indexOf(a)));}
test('Older bounce remains visible even after 200 newer opens',async()=>{
 const calls=[];const state={};
 const sb={from(table){const q={table};calls.push(q);const chain={select(v,o){q.select=v;q.count=o?.count;return this;},eq(){return this;},in(k,v){q.types=v;return this;},gte(k,v){q.since=v;return this;},order(){return this;},limit(v){q.limit=v;return this;},then(resolve){return Promise.resolve({data:q.types?[{event_type:'hard_bounce',email:'failed@business.co.uk'}]:table==='email_events'?Array.from({length:200},()=>({event_type:'opened'})):[],count:q.types?1:undefined}).then(resolve);}};return chain;}};
 const ctx=vm.createContext({state,sb,Date,Promise,Error,render(){}});vm.runInContext(section('async function loadResponsesData()', 'async function syncM365()'),ctx);await ctx.loadResponsesData();
 assert.equal(state.responsesData.bounceCount,1);assert.equal(state.responsesData.bounceEvents[0].email,'failed@business.co.uk');assert.equal(calls.find(x=>x.types).limit,1000);assert.ok(calls.find(x=>x.types).since);
});
test('List opening resets stale filters and only permits assigned sources',async()=>{
 const state={search:'old',selected:new Set(['old']),countryFilter:'England',userProfile:{role:'admin'}};
 const ctx=vm.createContext({state,Set,Promise,canSendContactSource:(_p,s)=>s!=='agency',loadSourceStatusCounts:async()=>{},loadContactsPage:async()=>{},render(){}});vm.runInContext(workspace,ctx);
 await ctx.openOutreachList('20261201-02');assert.equal(state.outreachCampaign,'20261201-02');assert.equal(state.sourceFilter,'hcp');assert.equal(state.hcpReadyOnly,true);assert.equal(state.selected.size,0);assert.equal(state.countryFilter,'');
 await ctx.openOutreachList('20261201-06');assert.equal(state.outreachCampaign,'20261201-02');
});
test('Children contacts outside England use their own source without becoming GP contacts',async()=>{
 const s=await import('../supabase/functions/mailshot-worker/safety.mjs');const c={notes:'Source: Children Homes | Outreach list: 20261201-05'};
 assert.equal(s.matchesContactSource(c,'children_homes'),true);assert.equal(s.matchesContactSource(c,'gp_surgery'),false);
});
test('Prepared list selection keeps its exact campaign and supports lead and live rows',()=>{
 const calls=[];const state={sourceFilter:'care_home',subTab:'eligible',dbStage:'new',outreachCampaign:'20261201-01'};
 const q={};for(const method of ['in','eq','ilike','is','not'])q[method]=(...args)=>{calls.push([method,...args]);return q;};
 const ctx=vm.createContext({state,Date,isRecentImportView:()=>false});vm.runInContext(section('function applyContactFilters(query)', 'async function loadContactsPage('),ctx);ctx.applyContactFilters(q);
 assert.ok(calls.some(x=>x[0]==='in'&&x[1]==='status'&&x[2].join(',')==='lead,live'));
 assert.ok(calls.some(x=>x[0]==='ilike'&&x[2]==='%Outreach list: 20261201-01%'));
 assert.ok(calls.some(x=>x[0]==='eq'&&x[1]==='stage'&&x[2]==='new'));
});
