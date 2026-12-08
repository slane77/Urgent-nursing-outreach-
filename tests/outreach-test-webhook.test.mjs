import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {stripTypeScriptTypes} from 'node:module';

function harness() {
  let handler;const calls=[],events=[],updates=[];
  const db={from(table){calls.push(table);const q={select(){return q;},eq(){return q;},in(){return q;},maybeSingle:async()=>({data:{id:'fixture',stage:'new',status:'lead'}}),insert:async value=>{events.push(value);return {};},update(value){updates.push(value);return q;}};return q;}};
  const source=fs.readFileSync(new URL('../supabase/functions/brevo-webhook/index.ts',import.meta.url),'utf8').replace(/^import .*;\r?\n/gm,'');
  const context=vm.createContext({Request,Response,console,createClient:()=>db,Deno:{env:{get:()=> 'fixture'},serve:fn=>handler=fn}});
  vm.runInContext(stripTypeScriptTypes(source),context);
  return {calls,events,updates,run:body=>handler(new Request('https://example.invalid/webhook',{method:'POST',body:JSON.stringify(body)}))};
}

test('test-email opens, clicks and bounces never change contacts or campaign metrics',async()=>{
  const h=harness();
  for(const tags of [{tag:'outreach-test'},{tags:['outreach-test']},{tag:['outreach-test']}])for(const event of ['opened','click','hard_bounce'])await h.run({email:'owner@example.invalid',event,...tags});
  assert.deepEqual(h.calls,[]);assert.deepEqual(h.events,[]);assert.deepEqual(h.updates,[]);
});

test('ordinary campaign events retain existing reporting and stage updates',async()=>{
  const h=harness();const result=await (await h.run({email:'contact@example.invalid',event:'opened',tag:'queue_fixture'})).json();
  assert.equal(result.processed,1);assert.equal(h.events.length,1);assert.equal(h.events[0].event_type,'opened');assert.equal(h.updates[0].stage,'contacted');
});
