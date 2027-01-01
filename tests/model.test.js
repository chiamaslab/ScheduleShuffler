import test from 'node:test';
import assert from 'node:assert/strict';
import {sample, buildCards, presets, deck, validate, audit, day, date} from '../docs/model.js';
import {solve} from '../docs/solver.js';

test('day math and weekly cards cover partial weeks and leap days exactly once', () => {
  for (const [start,end] of [
    ['1900-01-01','1900-03-02'], ['2028-02-29','2028-03-14'],
    ['2027-01-02','2027-01-02'], ['2027-10-28','2028-01-03']
  ]) {
    for (const {types} of Object.values(presets)) {
      const cards = buildCards({start,end,types});
      assert.equal(cards[0].start,start);
      assert.equal(cards.at(-1).end,end);
      for (let i=1; i<cards.length; i++) {
        assert.equal(cards[i].start,date(day(cards[i-1].end)+1));
      }
    }
  }
});

test('a deck of weeknight blocks cannot cover separate nights', () => {
  const plan = {...sample(),start:'2026-01-02',end:'2027-01-01',locks:{},off:[]};
  plan.providers.forEach((p,i)=>p.quotas.night=i<4?9:8);
  const cards = validate(plan);
  const [nights,weekends] = deck(plan.types,plan.providers,cards);
  assert.equal(nights.count,208);
  assert.equal(nights.manual,52);
  assert.equal(weekends.count,53);
  assert.match(nights.error,/208 cards but 52/);
  const result = solve({...plan,cards});
  assert.equal(result.status,'infeasible');
  assert.equal(result.nodes,0);
});

test('custom patterns can run in parallel but a type cannot overlap itself', () => {
  const plan = sample();
  const extra = {id:'backup',name:'Backup',starts:[5,6],span:1,sameRest:0};
  plan.types.push(extra);
  const cards = validate(plan);
  assert.equal(cards.filter(c=>c.start<='2027-01-02' && c.end>='2027-01-02').length,2);
  extra.span=2;
  assert.throws(()=>validate(plan),/overlaps itself/);
});

test('malformed data and out-of-bounds plans fail before scheduling', () => {
  for (const change of [
    p=>p.start='2027-02-29', p=>p.end='2030-04-07', p=>p.end='2026-12-31',
    p=>p.providers[0].name=p.providers[1].name.toUpperCase(),
    p=>p.providers[0].id='constructor', p=>p.locks.bad='p1', p=>p.off[0].provider='unknown',
    p=>p.minRest=-1, p=>p.providers[0].quotas.night=1.5, p=>p.types[1].span=0,
    p=>p.providers[0].quotas.missing=4, p=>p.types[0].starts=[]
  ]) {
    const p=sample();
    change(p);
    assert.throws(()=>validate(p));
  }
});

test('saved projects cannot smuggle in partial or invalid results', () => {
  const p=sample(), cards=validate(p);
  p.assignments=solve({...p,cards}).assignments;
  const copy=()=>JSON.parse(JSON.stringify(p));
  assert.equal(validate(copy()).length,64);
  const card=cards[0], restricted=cards[2];
  for (const change of [
    q=>delete q.assignments[card.id],
    q=>q.assignments[card.id]='p3',
    q=>q.off.push({provider:q.assignments[restricted.id],start:restricted.start,end:restricted.end}),
    q=>q.providers[0].quotas.night=0,
    q=>q.minRest=10,
    q=>q.types[0].sameRest=60
  ]) {
    const q=copy();
    change(q);
    assert.throws(()=>validate(q));
  }
});

// Reproduce the two deck shapes and unequal workload distributions without
// any real names, holidays, personal requests or generated assignments.
for (const [key,start,end,night,weekend,minRest,repeat,expected] of [
  ['fellows','2012-07-01','2013-06-30',[27,27,27,33,33,38,38,38],[5,5,4,7,7,8,8,8],2,0,4],
  ['split','2019-01-04','2020-01-02',[10,10,3,9,10,10],[10,9,4,10,9,10],8,21,14]
]) {
  test(key+' annual rotation with uneven fixed workloads', t=>{
    const types = structuredClone(presets[key].types);
    for (const type of types) type.sameRest=Math.max(repeat,type.sameRest);
    const providers = night.map((n,i)=>({
      id:'p'+i, name:'Provider '+i, quotas:{[types[0].id]:n,weekend:weekend[i]}
    }));
    const plan={...sample(),start,end,types,providers,minRest,off:[],locks:{},maximize:true};
    const cards=validate(plan);
    const result=solve({...plan,cards});
    assert.equal(result.status,'solved');
    assert.equal(result.optimal,true);
    assert.equal(result.gap,expected);
    assert.equal(audit(plan,cards,result.assignments),expected);
    assert.ok(result.nodes<50000);
    t.diagnostic(cards.length+' cards, '+result.nodes+' search nodes, optimal gap '+expected);
  });
}
