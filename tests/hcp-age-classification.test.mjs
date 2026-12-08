import {test} from 'node:test';
import assert from 'node:assert/strict';
import {classifyHcpAge,mailboxAge,textAge} from '../scripts/classify-hcp-age.mjs';

test('specific CYP mailbox takes priority over an all-age department',()=>{
  assert.equal(classifyHcpAge({email:'icb.aacc.cypcc.complex@example.invalid',job_title:'Head of All Age Continuing Care',org:'Example ICB'}).age,'cyp');
});
test('specific role takes priority over a broad firm or AACC mailbox',()=>{
  assert.equal(classifyHcpAge({email:'icb.aacc.brokerage@example.invalid',job_title:"Children's Continuing Care Nurse"}).age,'cyp');
  assert.equal(classifyHcpAge({email:'alex@example.invalid',job_title:'Paediatric Nurse',group_name:'HCP - Case management - Adults & children complex care'}).age,'cyp');
});
test('generic mailbox is not assumed all-age and personal names are not CYP tokens',()=>{
  for(const email of ['brokerage@example.invalid','chc@example.invalid','lucy.parker@example.invalid','lucyprice@example.invalid','rachel.childs@example.invalid']) assert.equal(mailboxAge(email),null);
  assert.equal(classifyHcpAge({email:'info@example.invalid',org:'Example Council',group_name:'Complex care commissioners'}).age,'unconfirmed');
});
test('direct adult, CYP and all-age labels classify predictably',()=>{
  assert.equal(mailboxAge('adultsocialcarecontracts@example.invalid'),'adult');
  assert.equal(mailboxAge('icb.ciccypduty@example.invalid'),'cyp');
  assert.equal(mailboxAge('icb.aaccsourcing@example.invalid'),'all_ages');
  assert.equal(mailboxAge('icb.aacc.mhldcommissioning@example.invalid'),null);
  assert.equal(textAge('Children and adult case management'),'all_ages');
  assert.equal(textAge('Mental Health and Learning Disability'),null);
});
test('contradictory adult and CYP recipient signals require review',()=>{
  assert.equal(classifyHcpAge({email:'adult.commissioning@example.invalid',job_title:'CYP commissioning manager'}).age,'unconfirmed');
});
test('outreach notes cannot turn generic contacts into all-age recipients',()=>{
  assert.equal(classifyHcpAge({email:'brokerage@example.invalid',notes:'Our campaign supports adults and children',contact_notes:'Offer CYP services'}).age,'unconfirmed');
});
test('broad parent service does not establish a specialist subteam remit',()=>{
  assert.equal(classifyHcpAge({email:'icb.aacc.mhldcommissioning@example.invalid',job_title:'Mental Health Individualised Commissioning',org:'ICB All Age Continuing Care'}).age,'unconfirmed');
  assert.equal(classifyHcpAge({email:'alex@example.invalid',job_title:'All Age Continuing Care Contracts',org:'ICB CYP Continuing Care'}).age,'unconfirmed');
  assert.equal(classifyHcpAge({job_title:'Deputy Head - AACC Individualised Commissioning CYP and CHC'}).age,'unconfirmed');
});
