import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const app=fs.readFileSync(new URL('../js/app.js',import.meta.url),'utf8');
const helpers=app.slice(app.indexOf('const HCP_AGE_LABELS'),app.indexOf('const HCP_SEGMENT_OPTIONS'));
const review=app.slice(app.indexOf('async function reviewContactMailshot('),app.indexOf('async function sendFilteredViaBrevo('));
const subFilter=app.slice(app.indexOf('function applyComposeSubFilter('),app.indexOf('async function buildComposeQueueFromDb('));
function fixture(age='cyp') {
  const opened=[],messages=[];
  const state={user:{id:'sender'},view:'compose',composeSourceFilter:'hcp',composeTemplateId:'cyp',composeProviderFilter:'all',composeHcpAgeFilter:age};
  const ctx=vm.createContext({state,contactSendError:()=>null,applyHcpTargeting:q=>q,
    hcpCampaignEligible:c=>c.hcp_outreach_status==='ready',
    openEshotReview:(...args)=>opened.push(args),toast:message=>messages.push(message)});
  vm.runInContext(helpers+subFilter+review,ctx);
  return {ctx,state,opened,messages};
}
test('age filter selects exactly one category; all ages never includes unconfirmed',()=>{
  const {ctx}=fixture();const calls=[];const q={eq:(...args)=>{calls.push(args);return q;}};
  for(const age of ['adult','cyp','all_ages','unconfirmed']) assert.equal(ctx.applyHcpAgeFilter(q,age),q);
  assert.deepEqual(calls.map(x=>x[1]),['adult','cyp','all_ages','unconfirmed']);
  ctx.applyHcpAgeFilter(q,'all');ctx.applyHcpAgeFilter(q,undefined);assert.equal(calls.length,4);
});
test('compose query includes the chosen age remit',()=>{
  const {ctx,state}=fixture('adult');const calls=[];const q={eq:(...args)=>{calls.push(args);return q;}};
  ctx.applyComposeSubFilter(q,state);assert.deepEqual(calls,[['hcp_age_group','adult']]);
});
test('preview distinguishes all-age recipients from missing age and flags template mismatch',()=>{
  const {ctx}=fixture();
  const result=ctx.hcpAgeReview([{hcp_age_group:'cyp'},{hcp_age_group:'all_ages'},{}],{name:'HCP | Short PDF intro | CYP'});
  assert.match(result.summary,/CYP \/ children: 1/);assert.match(result.summary,/All ages: 1/);
  assert.match(result.summary,/Age remit unconfirmed: 1/);assert.match(result.warning,/2 recipients/);
  assert.equal(ctx.hcpAgeReview([{hcp_age_group:'cyp'}],{name:'HCP | Short PDF intro | CYP'}).warning,'');
});
test('selected-recipient review rechecks age, protection and outreach holds before preview',async()=>{
  const {ctx,opened}=fixture();
  const make=(id,extra={})=>({id,email:`${id}@example.invalid`,status:'lead',hcp_outreach_status:'ready',hcp_age_group:'cyp',...extra});
  const rows=[make('ok'),make('adult',{hcp_age_group:'adult'}),make('unknown',{hcp_age_group:'unconfirmed'}),make('protected',{outreach_protected:true}),make('hold',{hcp_outreach_status:'cqc_hold'}),make('unsubscribed',{status:'unsubscribed'})];
  await ctx.reviewContactMailshot({name:'CYP'},rows.map(c=>c.id),{source:'hcp'},rows);
  assert.equal(opened.length,1);assert.deepEqual(Array.from(opened[0][2]),['ok']);
});
test('an age filter with no eligible selected contacts cannot open a send preview',async()=>{
  const {ctx,opened,messages}=fixture('all_ages');
  await ctx.reviewContactMailshot({name:'All ages'},['unknown'],{source:'hcp'},[{id:'unknown',email:'unknown@example.invalid',status:'lead',hcp_outreach_status:'ready',hcp_age_group:'unconfirmed'}]);
  assert.equal(opened.length,0);assert.match(messages[0],/No eligible/);
});
