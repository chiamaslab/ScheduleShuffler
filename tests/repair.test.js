import test from 'node:test'
import assert from 'node:assert/strict'
import {sample, mixedSample, presets, validate, audit} from '../docs/model.js'
import {suggestChanges} from '../docs/repair.js'
import {changedPlan,keepRejected,respectsChoices} from '../docs/repair-plan.js'

function daily(count, quotas, overrides={}) {
  return {
    ...sample(), start:'2027-01-01', end:'2027-01-0'+count, types:presets.daily.types,
    providers:quotas.map((q,i)=>({id:'p'+i,name:'Person '+i,quotas:q==null?{}:{daily:q}})),
    off:[], locks:{}, minRest:0, maximize:true, ...overrides
  }
}
const id=n=>'daily_2027-01-0'+n
const off=(p,start,end=start)=>({provider:'p'+p,start:'2027-01-0'+start,end:'2027-01-0'+end})
function review(plan,keep) {
  const before=structuredClone(plan)
  const answer=suggestChanges(plan,keep)
  assert.equal(answer.status,'suggestions')
  assert.ok(answer.options.length)
  let last=0
  for (const o of answer.options) {
    assert.ok(respectsChoices(o.changes,keep))
    assert.ok(o.changes.length>=last)
    last=o.changes.length
    const edited=changedPlan(plan,o.changes)
    const cards=validate({...edited,assignments:o.assignments})
    assert.equal(audit(edited,cards,o.assignments),o.gap)
    for (const key of ['types','blocks','start','end','off','minRest','sameRest','maximize','searchSeconds']) {
      assert.deepEqual(edited[key],plan[key])
    }
    for (const edit of o.changes) {
      const partial=changedPlan(plan,[edit])
      assert.deepEqual(partial.assignments,{})
      validate(partial)
    }
  }
  assert.deepEqual(plan,before)
  return answer.options
}

test('a solvable schedule and an exhausted search never trigger changes',()=>{
  const plan=mixedSample()
  const solved=suggestChanges(plan)
  assert.equal(solved.status,'solved')
  validate({...plan,assignments:solved.assignments})
  assert.deepEqual(solved.options,[])
  const expired=suggestChanges(plan,{timeoutMs:0})
  assert.equal(expired.status,'timeout')
  assert.deepEqual(expired.options,[])
})

test('return multiple minimum alternatives and rebuild each subset from the original draft',()=>{
  const plan=sample()
  plan.locks['night_2027-01-04']='p0'
  plan.locks['night_2027-01-20']='p1'
  const results=review(plan)
  assert.ok(results.length>=2)
  for (const choice of results) {
    assert.equal(choice.scope,'locks')
    assert.equal(choice.proven,true)
    assert.equal(choice.changes.length,2)
    assert.equal(Object.keys(changedPlan(plan,[choice.changes[0]]).locks).length,4)
  }
  assert.equal(Object.keys(plan.locks).length,5)
})

test('a two-cell transfer and a split transfer can keep all locks intact',()=>{
  const pair=daily(4,[2,2],{off:[off(0,2,4)]})
  const two=review(pair)[0]
  assert.equal(two.scope,'quotas')
  assert.equal(two.proven,true)
  assert.deepEqual(two.changes.map(c=>c.value),[1,3])
  const split=daily(4,[2,2,0],{off:[off(0,2,4),off(1,1),off(1,3,4)],locks:{[id(1)]:'p0'}})
  const three=review(split)[0]
  assert.equal(three.scope,'quotas')
  assert.equal(three.proven,true)
  assert.deepEqual(three.changes.map(c=>c.value).sort(),[1,1,2])
  assert.deepEqual(changedPlan(split,three.changes).locks,split.locks)
})

test('one change to an automatic allocation can avoid an unnecessary hire',()=>{
  const p=daily(2,[null,null],{off:[off(0,1,2)]})
  const o=review(p)[0]
  assert.equal(o.scope,'quotas')
  assert.equal(o.proven,true)
  assert.equal(o.changes.length,1)
  assert.equal(o.changes[0].kind,'quota')
})

test('simultaneous services may need relief staff and quota corrections',()=>{
  const types=['a','b'].map(id=>({...presets.daily.types[0],id,name:id}))
  const p=daily(3,[null,null],{types,minRest:1})
  p.providers[1].name='Relief 1'
  const first=review(p)[0]
  assert.equal(first.scope,'staff')
  assert.equal(first.proven,true)
  assert.deepEqual(first.changes.map(c=>c.name),['Relief 2','Relief 3'])
  for(const person of p.providers) person.quotas={a:0,b:0}
  const second=review(p)[0]
  assert.equal(second.proven,true)
  assert.deepEqual(second.changes.map(c=>c.kind),['provider','provider','quota','quota'])
})

test('approved exceptions cannot inflate a staffing bound or transfer to a new owner',()=>{
  const a=id(1),b=id(2)
  const p=daily(2,[1],{locks:{[a]:'p0',[b]:'p0'},minRest:1,exceptions:[{a,b,provider:'p0'}]})
  const o=review(p)[0]
  assert.equal(o.scope,'quotas')
  assert.deepEqual(o.changes,[{kind:'quota',provider:'p0',type:'daily',value:2}])
  assert.deepEqual(changedPlan(p,o.changes).exceptions,p.exceptions)
  assert.deepEqual(changedPlan(p,[{kind:'unlock',card:a}]).exceptions,[])
  assert.equal(p.exceptions.length,1)
})

test('mixed conflicts can require both lock releases and quota edits',()=>{
  for (const overrides of [
    {locks:{[id(1)]:'p0'},off:[off(0,1)]},
    {locks:{[id(1)]:'p0',[id(2)]:'p0'},minRest:1}
  ]) {
    const first=review(daily(2,[0,0],overrides))[0]
    assert.equal(first.scope,'combined')
    assert.equal(first.proven,false)
    assert.equal(first.changes[0].kind,'unlock')
    assert.ok(first.changes.some(c=>c.kind==='quota'))
  }
})

test('only specific, valid changes can be applied to a draft',()=>{
  const p=daily(2,[0,2])
  const q={kind:'quota',provider:'p0',type:'daily',value:null}
  assert.deepEqual(changedPlan(p,[q]).providers[0].quotas,{})
  for (const edits of [[q,q],[{...q,value:-1}],[{...q,provider:'missing'}],
    [{kind:'unlock',card:'missing'}],[{kind:'off'}],[{kind:'minRest',value:0}]]) {
    assert.throws(()=>changedPlan(p,edits))
  }
})

test('a multi-service fallback can keep the existing team without claiming a minimum',()=>{
  const types=['a','b'].map(id=>({...presets.daily.types[0],id,name:id}))
  const p=daily(2,[null,null,null],{types,off:[off(0,1,2)]})
  p.providers[0].quotas={a:1,b:1}
  p.providers[1].quotas={a:1,b:0}
  p.providers[2].quotas={a:0,b:1}
  const o=review(p)[0]
  assert.equal(o.scope,'quotas')
  assert.equal(o.proven,false)
  assert.equal(o.changes.length,4)
})

test('repeated rejections protect locks across searches and allow backtracking',()=>{
  const plan=sample()
  plan.locks['night_2027-01-04']='p0'
  plan.locks['night_2027-01-20']='p1'
  const a=review(plan)[0].changes
  const keep=keepRejected(null,a,[a[0]])
  const b=review(plan,structuredClone(keep))[0].changes
  const other=b.find(c=>plan.locks[c.card]!==plan.locks[a[0].card])
  const both=keepRejected(keep,b,[other])
  assert.equal(keep.keepLocks.size,1)
  assert.equal(both.keepLocks.size,2)
  const c=review(plan,both)[0]
  const next=changedPlan(plan,c.changes)
  for(const card of both.keepLocks) {
    assert.equal(next.locks[card],plan.locks[card])
    assert.equal(c.assignments[card],plan.locks[card])
  }
  const impossible=keepRejected(both,c.changes,[c.changes[0]])
  const result=suggestChanges(plan,impossible)
  assert.equal(result.status,'blocked')
  assert.deepEqual(result.options,[])
  assert.equal(review(plan,keep)[0].changes.length,2)
})

test('declining a quota transfer freezes that cell for every other proposal',()=>{
  const plan=daily(4,[2,1,1],{off:[off(0,2,4)]})
  const first=review(plan)[0].changes
  const recipient=first.find(c=>c.provider!=='p0')
  const keep=keepRejected(undefined,first,[recipient])
  const options=review(plan,keep)
  assert.ok(options.every(o=>o.scope==='quotas' && o.changes.length===2))
  for (const o of options) {
    const p=changedPlan(plan,o.changes).providers.find(p=>p.id===recipient.provider)
    assert.equal(p.quotas.daily,1)
  }
  assert.equal(respectsChoices([{...recipient,value:null}],keep),false)
  assert.equal(respectsChoices([{...recipient,value:3}],keep),false)
})

test('automatic quotas stay automatic and a previously excluded provider can stay excluded',()=>{
  const p=daily(2,[null,null],{off:[off(0,1,2)]})
  const first=review(p)[0].changes
  const keep=keepRejected(null,first,first)
  const next=review(p,keep)[0].changes
  assert.notEqual(next[0].provider,first[0].provider)
  assert.equal(next.length,1)
  const zeros=daily(3,[0,0,0])
  const edit=review(zeros)[0].changes
  const options=review(zeros,keepRejected(null,edit,edit))
  assert.ok(options.some(o=>o.balanced))
  for (const o of options) {
    const before=edit[0].provider
    assert.equal(changedPlan(zeros,o.changes).providers.find(p=>p.id===before).quotas.daily,0)
  }
})

test('declined relief reduces the staffing cap even if a placeholder is renamed',()=>{
  const p=daily(3,[null],{minRest:2})
  const edits=review(p)[0].changes
  assert.equal(edits.length,2)
  const rules=keepRejected(null,edits,[edits[0]])
  assert.equal(rules.maxRelief,1)
  assert.equal(respectsChoices([edits[0]],rules),false)
  assert.equal(respectsChoices([edits[1]],rules),true)
  assert.equal(respectsChoices([edits[1],{kind:'provider',id:'different'}],rules),false)
  const result=suggestChanges(p,rules)
  assert.equal(result.status,'blocked')
  assert.match(result.message,/at least 2/)
  assert.equal(keepRejected(rules,[edits[1]],[edits[1]]).maxRelief,0)
})

test('a protected lock that clashes with leave cannot be repaired with new providers',()=>{
  const p=daily(2,[null,null],{off:[off(0,1)],locks:{[id(1)]:'p0'}})
  const first=review(p)[0].changes
  const result=suggestChanges(p,keepRejected(null,first,first))
  assert.equal(result.status,'blocked')
  assert.match(result.message,/time off/)
  assert.deepEqual(result.options,[])
})

test('a protected lock can force relief even with flexible quotas, unless a waiver applies',()=>{
  const p=daily(2,[null,null],{minRest:1,off:[off(1,2)],locks:{[id(1)]:'p0'}})
  const release=review(p)[0].changes
  const keep=keepRejected(null,release,release)
  const o=review(p,keep)[0]
  assert.equal(o.scope,'staff')
  assert.equal(o.changes.length,1)
  assert.equal(o.assignments[id(1)],'p0')
  assert.equal(suggestChanges(p,{...keep,maxRelief:0}).status,'blocked')
  p.locks[id(2)]='p0'
  p.exceptions=[{a:id(1),b:id(2),provider:'p0'}]
  const result=review(p,{keepLocks:new Set(Object.keys(p.locks)),maxRelief:0})
  assert.equal(result[0].scope,'quotas')
})

test('combined repairs respect protected locks and quotas simultaneously',()=>{
  const plan=daily(2,[0,0,0],{minRest:1,locks:{[id(1)]:'p0',[id(2)]:'p0'}})
  const keep={keepLocks:new Set([id(1)]),keepQuotas:new Set(['p1|daily']),maxRelief:0}
  const o=review(plan,keep)[0]
  assert.equal(o.scope,'combined')
  assert.equal(o.assignments[id(1)],'p0')
  assert.equal(o.assignments[id(2)],'p2')
  assert.equal(suggestChanges(plan,{...keep,keepQuotas:new Set(['p0|daily'])}).status,'blocked')
})

test('moving work in a second service avoids adding staff when the first quota is protected',()=>{
  const types=['a','b'].map(id=>({...presets.daily.types[0],id,name:id}))
  const p=daily(2,[null,null],{types})
  p.providers[0].quotas={a:0,b:0}
  p.providers[1].quotas={a:0,b:2}
  const opts=review(p,{keepQuotas:new Set(['p0|a'])})
  const regular=opts.find(o=>o.scope==='quotas')
  assert.equal(regular.changes.length,3)
  assert.deepEqual(changedPlan(p,regular.changes).providers.map(v=>v.quotas),[{a:0,b:2},{a:2,b:0}])
  assert.ok(opts.some(o=>o.scope==='staff'))
  const noRelief=review(p,{keepQuotas:new Set(['p0|a']),maxRelief:0})
  assert.ok(noRelief.every(o=>o.scope==='quotas'))
})
