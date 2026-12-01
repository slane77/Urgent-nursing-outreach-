import { test } from 'node:test';
import assert from 'node:assert/strict';
import { invalidEmailReason, eventBlockReason, deliveryBlockReason } from '../supabase/functions/mailshot-worker/delivery-health.mjs';
test('rejects placeholders and malformed addresses but accepts public business addresses',()=>{
 for(const e of ['org@complex-care-lead.import','name@example.com','a@invalid','x@y.invalid','a..b@firm.co.uk','bad']) assert.ok(invalidEmailReason(e),e);
 for(const e of ['  Jane.Doe@Firm.co.uk  ','team@nhs.net','care@provider.scot']) assert.equal(invalidEmailReason(e),null,e);
});
test('permanent events take precedence over delivery and soft failures need review',()=>{
 assert.ok(eventBlockReason([{event_type:'hard_bounce'}],[{event_type:'delivered'}]));
 assert.ok(eventBlockReason([{event_type:'unsubscribed'}],[]));
 assert.ok(eventBlockReason([{event_type:'complaint'}],[]));
 assert.ok(eventBlockReason([],[{event_type:'soft_bounce'}]));
 assert.equal(eventBlockReason([],[{event_type:'delivered'}]),null);
 assert.equal(eventBlockReason([],[]),null);
});
function mock(responses){const calls=[];return {calls,from(table){const q={select(v){calls.push(['select',table,v]);return this;},eq(k,v){calls.push(['eq',k,v]);return this;},in(k,v){calls.push(['in',k,v]);return this;},gte(k,v){calls.push(['gte',k,v]);return this;},order(){return this;},limit(){return this;},then(resolve,reject){return Promise.resolve(responses.shift()).then(resolve,reject);}};return q;}};}
test('history checks use normalized addresses and errors block dispatch',async()=>{
 const db=mock([{data:[]},{error:{message:'database unavailable'}}]);
 assert.match(await deliveryBlockReason(db,'  Person@Firm.co.uk ',Date.UTC(2026,11,1)),/unavailable/);
 assert.equal(db.calls.filter(x=>x[0]==='eq'&&x[2]==='person@firm.co.uk').length,2);
 const date=db.calls.find(x=>x[0]==='gte')[2];assert.equal(date,'2026-11-01T00:00:00.000Z');
});
test('placeholder addresses are rejected before querying the database',async()=>{
 const db={from(){assert.fail('must not query');}};
 assert.match(await deliveryBlockReason(db,'care@company.import'),/Placeholder/);
});
