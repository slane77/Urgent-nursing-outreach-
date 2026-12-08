import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const app=fs.readFileSync(new URL('../js/app.js',import.meta.url),'utf8');
const functions=app.slice(app.indexOf('async function loadTemplates()'),app.indexOf('async function logEmailSend('));
function fixture({ownOnly=true,rows=[],error=null,deferred=false}={}) {
  const state={user:{id:'owner'},userProfile:{own_templates_only:ownOnly},templates:[{id:'stale'}],composeTemplateId:'other',candTemplateId:'mine'};
  const calls=[];let release;
  const sb={from(table){const filters=[];const q={
    select(){return q;},order(){return q;},single(){return q;},
    eq(k,v){filters.push([k,v]);return q;},
    insert(rows){calls.push({insert:rows});return q;},
    update(value){calls.push({update:value});return q;},delete(){calls.push({delete:true});return q;},
    then(resolve,reject){calls.push({table,filters});const result={data:rows,error};return (deferred?new Promise(r=>release=()=>r(result)):Promise.resolve(result)).then(resolve,reject);}
  };return q;}};
  const context=vm.createContext({state,sb,toast(){}});vm.runInContext(functions,context);
  return {state,calls,context,release:()=>release()};
}
const mine={id:'mine',created_by:'owner'},other={id:'other',created_by:'colleague'},legacy={id:'legacy',created_by:null};

test('personal list filters at query and result, clearing hidden contact and candidate selections',async()=>{
  const h=fixture({rows:[mine,other,legacy]});await h.context.loadTemplates();
  assert.deepEqual(h.calls[0].filters,[['created_by','owner']]);
  assert.deepEqual(Array.from(h.state.templates,x=>x.id),['mine']);
  assert.equal(h.state.composeTemplateId,null);assert.equal(h.state.candTemplateId,'mine');
});
test('existing team lists still include legacy templates for accounts without the preference',async()=>{
  const h=fixture({ownOnly:false,rows:[mine,other,legacy]});await h.context.loadTemplates();
  assert.equal(h.state.templates.length,3);assert.equal(h.calls[0].filters.length,0);
});
test('switching account while loading cannot restore another account template list',async()=>{
  const h=fixture({rows:[mine],deferred:true});const task=h.context.loadTemplates();
  await Promise.resolve();h.state.user={id:'next'};h.release();await task;
  assert.equal(h.state.templates.length,0);
});
test('failed reads and signed-out reads clear cached templates',async()=>{
  const h=fixture({error:{message:'Offline'}});await h.context.loadTemplates();assert.equal(h.state.templates.length,0);
  h.state.user=null;await h.context.loadTemplates();assert.equal(h.calls.length,1);
});
test('new and duplicated templates always belong to signed-in creator',async()=>{
  const h=fixture();await h.context.addTemplate({name:'Copy',created_by:'colleague'});
  assert.equal(h.calls[0].insert[0].created_by,'owner');
  h.state.user=null;const result=await h.context.addTemplate({name:'No session'});assert.ok(result.error);
});
test('personal-view edit and delete queries include the owner',async()=>{
  const h=fixture();await h.context.updateTemplateById('mine',{subject:'New'});await h.context.deleteTemplateById('mine');
  for(const call of h.calls.filter(x=>x.filters)) assert.deepEqual(call.filters,[['id','mine'],['created_by','owner']]);
});
