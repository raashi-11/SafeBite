import test from 'node:test';import assert from 'node:assert/strict';import {validateComplaintId,classify,priorityFor} from '../utils/rules.js';
test('valid complaint ID passes DFA, regex and calendar date checks',()=>{const r=validateComplaintId('COMP-20261126-ABC1234');assert.equal(r.valid,true);assert.equal(r.dfa,true);assert.equal(r.regex,true);assert.equal(r.resto_code,'ABC');});
test('malformed complaint ID is rejected',()=>{assert.equal(validateComplaintId('COMP-20261126-AB1234').valid,false);});
test('impossible calendar date is rejected',()=>{assert.equal(validateComplaintId('COMP-20260230-ABC1234').valid,false);});
test('classification selects highest risk category deterministically',()=>{const r=classify('The kitchen is dirty and glass was found in food');assert.equal(r.category,'Foreign-Object');assert.equal(r.conflict,true);});
test('unmatched description is sent for manual review',()=>{const r=classify('I did not like the ambience');assert.equal(r.category,'Unclassified');assert.equal(r.manualReview,true);});
test('emergency urgency overrides category priority',()=>{assert.equal(priorityFor('Service','Emergency'),1);});

import {escapeRegex,slaHoursFor,effectivePriority} from '../utils/rules.js';
test('escapeRegex neutralises regular-expression metacharacters',()=>{const e=escapeRegex('(a+)+$ .* [x] \\');assert.equal(new RegExp(e).test('aaa'),false);assert.equal(new RegExp(escapeRegex('a.b')).test('axb'),false);assert.equal(new RegExp(escapeRegex('a.b')).test('a.b'),true);});
test('SLA hours depend on priority and emergency',()=>{assert.equal(slaHoursFor(1,'Emergency'),24);assert.equal(slaHoursFor(1,'Normal'),48);assert.equal(slaHoursFor(4,'Normal'),240);});
test('aging promotes one level per full 24 hours and never below P1',()=>{const now=new Date('2026-01-10T12:00:00Z');const mk=(h,p)=>({priority:p,createdAt:new Date(now-h*3600000)});assert.equal(effectivePriority(mk(23,3),now),3);assert.equal(effectivePriority(mk(24,3),now),2);assert.equal(effectivePriority(mk(49,3),now),1);assert.equal(effectivePriority(mk(500,2),now),1);});
test('every category maps to the documented priority',()=>{assert.deepEqual(['Adulteration','Foreign-Object','Hygiene','Mislabeling','Service','Unclassified'].map(c=>priorityFor(c,'Normal')),[1,1,2,3,4,4]);});
test('complaint ID rejects lowercase prefix, extra characters and non-strings',()=>{assert.equal(validateComplaintId('COMP-20261126-abc1234').valid,false);assert.equal(validateComplaintId('COMP-20261126-ABC12345').valid,false);assert.equal(validateComplaintId(undefined).valid,false);assert.equal(validateComplaintId('COMP-20240229-ABC1234').valid,true);assert.equal(validateComplaintId('COMP-20230229-ABC1234').valid,false);});
