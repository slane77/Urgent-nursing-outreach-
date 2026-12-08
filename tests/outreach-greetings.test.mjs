import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {contactGreeting,personalize} from '../supabase/functions/_shared/email-message.mjs';

const app=fs.readFileSync(new URL('../js/app.js',import.meta.url),'utf8');
const frontend=vm.createContext({});
vm.runInContext(app.slice(app.indexOf('function contactGreeting('),app.indexOf('function copyToClipboard(')),frontend);

test('preview, delivery and manual compose use the same named or team greeting',()=>{
  for(const [name,expected] of [['Sarah','Dear Sarah,'],['  Sarah  ','Dear Sarah,'],[null,'Dear team,'],['','Dear team,'],['   ','Dear team,'],['Team','Dear team,'],['N/A','Dear team,'],['CHC team','Dear CHC team,'],["Anne-Marie","Dear Anne-Marie,"]]) {
    const contact={first_name:name};
    assert.equal(contactGreeting(contact),expected);
    for(const template of ['{{Greeting}}\n\nBody','«Greeting»\n\nBody','[[{{Greeting}}]]\n\nBody']) {
      assert.equal(personalize(template,contact),expected+'\n\nBody');
      assert.equal(frontend.personalize(template,contact),expected+'\n\nBody');
    }
  }
});

test('Word mail merge includes the resolved greeting column and merge token',()=>{
  let csv;
  const context=vm.createContext({state:{composeQueue:[{first_name:'Sarah'},{first_name:null}]},todayStr:()=> 'fixture',toast:()=>{},downloadFile:content=>csv=content,csvEscape:value=>'"'+String(value??'').replaceAll('"','""')+'"'});
  vm.runInContext(app.slice(app.indexOf('function contactGreeting('),app.indexOf('function personalize('))+app.slice(app.indexOf('function downloadCsvForMerge('),app.indexOf('async function exportAllAsCsv(')),context);
  context.downloadCsvForMerge();
  assert.ok(csv.split('\n')[0].startsWith('"Greeting",'));
  assert.ok(csv.split('\n')[1].startsWith('"Dear Sarah,",'));
  assert.ok(csv.split('\n')[2].startsWith('"Dear team,",'));
  assert.equal(frontend.convertTokensToMergeFields('{{Greeting}}\nBody'),'«Greeting»\nBody');
});
