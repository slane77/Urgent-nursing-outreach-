import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {mayDispatch} from '../supabase/functions/mailshot-worker/safety.mjs';

function adminMock({blocked=false,error=null,cancelled=false,status='processing'}={}) {
 const calls=[];
 return {calls,from(table){return {select(){return this},eq(){return this},async single(){return {data:{cancelled},error:null}},async maybeSingle(){return {data:{status,detail:''},error:null}}}},async rpc(name,args){calls.push([name,args]);return {data:blocked,error}}};
}
const body={audience:'contacts',batchId:'queue_00000000-0000-4000-8000-000000000001'};
test('newly protected contact is blocked at dispatch even after queue claim',async()=>{assert.equal(await mayDispatch(adminMock({blocked:true}),body,'contact'),false)});
test('unprotected contact can pass the dispatch gate',async()=>{assert.equal(await mayDispatch(adminMock(),body,'contact'),true)});
test('protection lookup fails closed',async()=>{assert.equal(await mayDispatch(adminMock({error:{message:'unavailable'}}),body,'contact'),false);assert.equal(await mayDispatch(adminMock({blocked:null}),body,'contact'),false)});
test('cancelled and no-longer-processing items remain blocked',async()=>{assert.equal(await mayDispatch(adminMock({cancelled:true}),body,'contact'),false);assert.equal(await mayDispatch(adminMock({status:'skipped'}),body,'contact'),false)});
test('candidate mailshots retain their separate eligibility workflow',async()=>{const admin=adminMock({blocked:true});assert.equal(await mayDispatch(admin,{...body,audience:'candidates'},'candidate'),true);assert.equal(admin.calls.length,0)});

const app=fs.readFileSync(new URL('../js/app.js',import.meta.url),'utf8');
function section(start,end){return app.slice(app.indexOf(start),app.indexOf(end,app.indexOf(start)))}
const ctx=vm.createContext({state:{sourceFilter:'all',subTab:'protected',dbStage:'all'},isRecentImportView:()=>false});
vm.runInContext(section('function applyContactStatusFilter','function renderHcpTargeting')+section('function applyContactFilters','async function loadContactsPage')+section('function hcpCampaignEligible','function hcpQualificationError'),ctx);
function queryLog(){const ops=[];const q=new Proxy({ops},{get(t,k){if(k==='ops')return ops;return (...args)=>{ops.push([k,...args]);return q}}});return q}
test('protected view finds protected records without restricting original statuses',()=>{const q=queryLog();ctx.applyContactFilters(q);assert.deepEqual(q.ops,[['eq','outreach_protected',true]])});
test('ordinary lead lists and compose omit protected contacts',()=>{ctx.state.subTab='lead';let q=queryLog();ctx.applyContactFilters(q);assert(q.ops.some(x=>x[0]==='eq'&&x[1]==='outreach_protected'&&x[2]===false));q=queryLog();ctx.applyContactStatusFilter(q,'eligible','hcp');assert.deepEqual(q.ops[0],['eq','outreach_protected',false])});
test('HCP eligibility never treats a protected live client as emailable',()=>{assert.equal(ctx.hcpCampaignEligible({status:'live',hcp_outreach_status:'ready',outreach_protected:true}),false);assert.equal(ctx.hcpCampaignEligible({status:'lead',hcp_outreach_status:'ready',outreach_protected:false}),true)});

test('protected worklist hides send selection, shows reasons and preserves notes',async()=>{
 const workspace=fs.readFileSync(new URL('../js/database-workspace.js',import.meta.url),'utf8');
 const state={sourceFilter:'hcp',subTab:'lead',dbStage:'all',hcpReadyOnly:true,hcpAudienceFilter:'complex_care'};
 const c=vm.createContext({state,loadContactsPage:async()=>{},render:()=>{},effectiveContactStage:x=>x.stage});
 vm.runInContext(workspace,c);await c.dbWorkList('protected');assert.equal(state.subTab,'protected');assert.equal(state.hcpReadyOnly,false);assert.equal(state.hcpAudienceFilter,'all');assert.equal(c.dbStatus({outreach_protected:true,status:'live'}),'Protected');
 assert(workspace.includes('outreach_protection_reason'));assert(workspace.includes('Contacts and history are retained'));
});
