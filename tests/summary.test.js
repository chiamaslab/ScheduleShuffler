import test from 'node:test';
import assert from 'node:assert/strict';
import {buildCards, date, day, presets, sample, validate} from '../docs/model.js';
import {summaryCalendar} from '../docs/summary.js';

function project(changes={}) {
  const plan={...sample(),start:'2028-02-27',end:'2028-03-02',off:[],locks:{},minRest:0,
    types:presets.daily.types,...changes};
  const cards=buildCards(plan);
  plan.assignments=Object.fromEntries(cards.map((c,i)=>[c.id,plan.providers[i%plan.providers.length].id]));
  validate(plan);
  return {plan,cards};
}

test('a summary spans the full period and expands clipped multi-night blocks across leap day',()=>{
  const {plan,cards}=project({types:presets.week.types});
  const before=structuredClone(plan);
  const svg=summaryCalendar(plan,cards);
  assert.deepEqual(plan,before);
  assert.match(svg,/February 2028/);
  assert.match(svg,/March 2028/);
  assert.doesNotMatch(svg,/2028-02-26|2028-03-03/);
  assert.equal(svg.match(/data-date=/g).length,5);
  assert.match(svg,/2028-02-27 · Full week · Maya Patel/);
  assert.match(svg,/2028-02-29 · Full week · James Chen/);
  assert.match(svg,/2028-03-02 · Full week · James Chen/);
});

test('unconfigured days remain dated and time-off records stay out of the SVG',()=>{
  const {plan,cards}=project({types:[{...presets.daily.types[0],starts:[0]}]});
  const svg=summaryCalendar(plan,cards);
  assert.match(svg,/data-date="2028-02-29"/);
  assert.equal(svg.match(/<title>/g).length,2); // Calendar and the one configured shift.
  const off=[{provider:'p2',start:'2028-02-21',end:'2028-02-29'}];
  assert.equal(summaryCalendar({...plan,off},cards),svg);
  assert.doesNotMatch(svg,/Elena Rossi/);
  assert.throws(()=>summaryCalendar({...plan,assignments:{}},cards),/incomplete/);
});

test('parallel services have distinct labels and the filter keeps every date and stable provider codes',()=>{
  const types=[presets.week.types[0],{...presets.week.types[0],id:'backup',name:'Backup'}];
  const providers=sample().providers;
  providers[1].name='Mia Price';
  const {plan,cards}=project({types,providers});
  const svg=summaryCalendar(plan,cards);
  assert.match(svg,/>A·M1</);
  assert.match(svg,/>B·M2</);
  assert.equal(svg.match(/<title>/g).length,11);
  const backup=summaryCalendar(plan,cards,'backup');
  assert.equal(backup.match(/data-date=/g).length,5);
  assert.equal(backup.match(/<title>/g).length,6);
  assert.match(backup,/>M2</);
  assert.match(backup,/Backup/);
  assert.doesNotMatch(backup,/Full week|Maya Patel|>M1</);
  assert.throws(()=>summaryCalendar(plan,cards,'unknown'),/No shifts/);
});

test('standalone calendar escapes provider and shift labels in both the preview and the SVG',()=>{
  const providers=sample().providers;
  providers[0].name='Alex </text><script>alert(1)</script>';
  providers[1].name='李 明';
  const types=[{...presets.daily.types[0],name:'Night <call> & service'}];
  const {plan,cards}=project({providers,types});
  const svg=summaryCalendar(plan,cards,types[0].id);
  assert.doesNotMatch(svg,/<script>|<call>|NaN|Infinity|undefined/);
  assert.match(svg,/&lt;script&gt;/);
  assert.match(svg,/Night &lt;call&gt; &amp; service/);
  assert.match(svg,/李 明/);
});

test('all 730 nights and 40 provider codes fit the same viewBox even with colliding initials',()=>{
  const start='2027-03-21', end=date(day(start)+729);
  const providers=Array.from({length:40},(_,i)=>({id:'p'+i,name:'Test Person '+i,quotas:{}}));
  const {plan,cards}=project({start,end,providers});
  const svg=summaryCalendar(plan,cards);
  assert.equal(svg.match(/<svg /g).length,1);
  assert.equal(svg.match(/data-month=/g).length,25);
  assert.deepEqual(Array.from(svg.matchAll(/data-date="([^"]+)"/g),m=>m[1]),cards.map(c=>c.start));
  assert.equal(new Set(Array.from(svg.matchAll(/>([A-Z][0-9])<\/text>/g),m=>m[1])).size,40);
  assert.doesNotMatch(svg,/NaN|Infinity|undefined/);
});
