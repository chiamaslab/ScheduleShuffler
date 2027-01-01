import test from 'node:test';
import assert from 'node:assert/strict';
import {audit, buildCards, date, day, deck, presets, sample, mixedSample, validate} from '../docs/model.js';
import {solve} from '../docs/solver.js';

const jan = n => '2028-01-' + String(n).padStart(2, '0');
const holiday = {id:'special', name:'Special call', manual:true, starts:[], span:1, sameRest:0};
const block = (id, first, last, replace=[]) =>
  ({id, type:holiday.id, start:jan(first), end:jan(last), replace});
const planFor = pattern => ({
  ...sample(), start:jan(3), end:jan(16), types:structuredClone(presets[pattern].types),
  off:[], locks:{}, blocks:[], maximize:true
});
const describe = cards => cards.map(c => [c.type, c.start, c.end]);

test('mixed example distinguishes two adjacent locks from one continuous week', () => {
  const plan = mixedSample(), cards = validate(plan);
  assert.equal(cards.length,17);
  assert.equal(cards.filter(c=>c.blockId).length,1);
  assert.equal(solve({...plan,cards,exceptions:[]}).status,'infeasible');
  const result = solve({...plan,cards});
  assert.equal(result.status,'solved');
  assert.equal(result.gap,audit(plan,cards,result.assignments));
  assert.equal(result.assignments.custom_holiday,plan.locks.custom_holiday);
});

test('all 1–14 night lengths produce one card per occurrence, including custom-only shifts', () => {
  for (let span=1; span<=14; span++) {
    const period = {start:jan(3), end:jan(30)};
    const recurring = {...presets.fortnight.types[0], span};
    const output = buildCards({...period, types:[recurring]});
    assert.deepEqual(describe(output), [
      ['fortnight', jan(3), jan(2+span)],
      ['fortnight', jan(17), jan(16+span)]
    ]);
    const custom = buildCards({...period, types:[holiday], blocks:[block('first',3,2+span)]});
    assert.deepEqual(describe(custom), [['special',jan(3),jan(2+span)]]);
    assert.equal(custom[0].blockId,'first');
  }
});

test('alternating weeks start with the Monday containing the first night and include leap day', () => {
  const p = {...planFor('mixed'), start:'2028-02-29', end:'2028-03-17'};
  const cards = validate(p);
  assert.deepEqual(describe(cards), [
    ['block','2028-02-29','2028-03-02'],
    ['weekend','2028-03-03','2028-03-05'],
    ['week','2028-03-06','2028-03-12'],
    ['block','2028-03-13','2028-03-16'],
    ['weekend','2028-03-17','2028-03-17']
  ]);
  assert.deepEqual(deck(p.types,p.providers,cards).map(t=>t.count), [2,2,1]);
});

test('a nine-night block starting on the second Friday clips at both boundaries', () => {
  const p = planFor('fortnight');
  Object.assign(p.types[0], {starts:[11], span:9});
  const cards = validate(p);
  assert.deepEqual(describe(cards), [
    ['fortnight',jan(3),jan(8)],
    ['fortnight',jan(14),jan(16)]
  ]);
  assert.equal(cards[0].id, 'fortnight_2027-12-31');
  assert.equal(validate({...p,start:jan(5)})[0].id, cards[0].id);
});

test('two date-specific replacements leave three separate, independently counted pieces', () => {
  const p = planFor('fortnight');
  p.types.push(holiday);
  p.blocks = [block('later',10,13,['fortnight']), block('earlier',6,6,['fortnight'])];
  const cards = validate(p);
  assert.deepEqual(describe(cards), [
    ['fortnight',jan(3),jan(5)], ['special',jan(6),jan(6)],
    ['fortnight',jan(7),jan(9)], ['special',jan(10),jan(13)],
    ['fortnight',jan(14),jan(16)]
  ]);
  assert.equal(new Set(cards.map(c=>c.id)).size,5);
  assert.deepEqual(deck(p.types,p.providers,cards).map(t=>t.count),[3,2]);
  assert.deepEqual(validate({...p,blocks:p.blocks.toReversed()}),cards);
  assert.equal(validate({...p,blocks:[]}).length,1);
});

test('a holiday can replace several services while parallel coverage stays intact', () => {
  const p = planFor('split');
  const backup = {...presets.week.types[0], id:'backup', name:'Backup'};
  p.types.push(holiday,backup);
  p.blocks = [block('override',6,11,['block','weekend'])];
  const cards = validate(p);
  assert.deepEqual(describe(cards.filter(c=>c.type!=='backup')), [
    ['block',jan(3),jan(5)], ['special',jan(6),jan(11)],
    ['block',jan(12),jan(13)], ['weekend',jan(14),jan(16)]
  ]);
  assert.deepEqual(describe(cards.filter(c=>c.type==='backup')), [
    ['backup',jan(3),jan(9)], ['backup',jan(10),jan(16)]
  ]);
  p.locks.custom_override = 'p0';
  const solved = solve({...p,cards});
  assert.equal(solved.status,'solved',solved.message);
  assert.equal(audit(p,cards,solved.assignments),solved.gap);
  for (const c of cards.filter(c=>c.type==='backup')) assert.notEqual(solved.assignments[c.id],'p0');
  const clash = {...p, minRest:0, locks:{...p.locks,'backup_2028-01-03':'p0'}};
  assert.equal(solve({...clash,cards}).status,'infeasible');
  assert.throws(()=>audit(clash,cards,{...solved.assignments,...clash.locks}),/overlap/);
  p.off.push({provider:'p0',start:jan(11),end:jan(11)});
  assert.equal(solve({...p,cards}).status,'infeasible');
  assert.throws(()=>audit(p,cards,solved.assignments),/Time off/);
});

test('every replacement interval trims only its own nights, including across cycle boundaries', () => {
  const p = {...planFor('mixed'), end:jan(30)};
  p.types.push(holiday);
  const original = buildCards(p);
  const recurring = p.types.filter(t=>!t.manual).map(t=>t.id);
  const nights = Array.from({length:28},(_,i)=>date(day(p.start)+i));
  const coverage = cards => cards.flatMap(c=>nights.filter(d=>c.start<=d && d<=c.end).map(d=>[d,c.type]));
  const baseline = coverage(original);
  for (let start=3; start<=30; start++) {
    for (let end=start; end<=Math.min(30,start+13); end++) {
      const b = block('custom',start,end,recurring);
      const cards = buildCards({...p,blocks:[b]});
      assert.deepEqual(coverage(cards),baseline.map(([d,t])=>[d,d>=b.start && d<=b.end?b.type:t]));
    }
  }
});

test('project round-trip preserves locks, exceptions, quotas and custom assignment IDs', () => {
  const p = planFor('fortnight');
  p.types.push(holiday);
  p.blocks = [block('winter',6,8,['fortnight'])];
  p.providers.length = 2;
  p.providers[0].quotas = {fortnight:1,special:1};
  const [before,custom,after] = validate(p);
  p.locks = {[before.id]:'p0',[custom.id]:'p0'};
  p.exceptions = [{a:custom.id,b:before.id,provider:'p0'}];
  const cards = validate(p);
  const result = solve({...p,cards});
  assert.equal(result.status,'solved',result.message);
  assert.deepEqual(result.assignments,{...p.locks,[after.id]:'p1'});
  const copy = JSON.parse(JSON.stringify({...p,assignments:result.assignments}));
  assert.deepEqual(validate(copy),cards);
  assert.equal(audit(copy,cards,copy.assignments),null);
  assert.throws(()=>validate({...copy,exceptions:[]}),/more rest/);
  assert.throws(()=>validate({...copy,blocks:[]}),/unknown shift/);
  assert.throws(()=>validate({...copy,assignments:{...copy.assignments,[after.id]:'p0'}}));
});

test('invalid cycles, ranges, duplicate replacements and self-overlaps are rejected', () => {
  const p = planFor('fortnight');
  const recurring = p.types[0];
  for (const change of [
    {span:15}, {span:8,cycle:7}, {span:1,cycle:8}, {span:1,starts:[14]},
    {span:3,starts:[13,0]}, {manual:true}, {manual:'true'}, {starts:[0,0]}
  ]) assert.throws(()=>buildCards({...p,types:[{...recurring,...change}]}));
  p.types.push(holiday);
  const first = block('x',5,9,['fortnight']);
  for (const blocks of [
    null, [block('x',2,4)], [block('x',15,17)], [block('x',8,4)],
    [{...first,type:'absent'}], [{...first,replace:['absent']}],
    [{...first,replace:['special']}], [{...first,type:'fortnight',replace:[]}],
    [first,block('x',11,12)], [first,block('y',9,10)],
    [first,{...block('y',8,11,['fortnight']),type:'fortnight'}]
  ]) assert.throws(()=>validate({...p,blocks}));
  assert.throws(()=>validate({...p,end:jan(30),blocks:[block('large',3,17)]}),/1–14/);
  assert.throws(()=>buildCards({...p,types:[holiday]}),/No shifts/);
});
