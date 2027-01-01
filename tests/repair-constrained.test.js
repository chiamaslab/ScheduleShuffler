import test from 'node:test'
import assert from 'node:assert/strict'
import {sample,presets,validate} from '../docs/model.js'
import {changedPlan,repairProtections,respectsChoices} from '../docs/repair-plan.js'
import {suggestChanges} from '../docs/repair.js'

const day=n=>'2031-01-0'+n
const card=n=>'daily_'+day(n)
const leave=(p,a,b=a)=>({provider:'p'+p,start:day(a),end:day(b)})

function daily(days,quotas,locks=[],settings={}) {
  return {...sample(),start:day(1),end:day(days),types:presets.daily.types,
    providers:quotas.map((daily,i)=>({id:'p'+i,name:'Person '+i,quotas:{daily}})),
    off:[],minRest:0,locks:Object.fromEntries(locks.map(n=>[card(n),'p0'])),
    repairSettings:{locks:[],quotas:['p0|daily'],noRelief:true,...settings}}
}

function review(plan) {
  const original=structuredClone(plan)
  const result=suggestChanges(plan)
  assert.equal(result.status,'suggestions')
  assert.ok(result.options.length)
  for (const option of result.options) {
    assert.ok(respectsChoices(option.changes,repairProtections(plan)))
    validate({...changedPlan(plan,option.changes),assignments:option.assignments})
  }
  assert.deepEqual(plan,original)
  return result.options[0]
}

function blocked(plan,reason) {
  const result=suggestChanges(plan)
  assert.equal(result.status,'blocked')
  assert.deepEqual(result.options,[])
  assert.match(result.message,reason)
}

test('release a lock against a protected zero and repair another count',()=>{
  const option=review(daily(2,[0,1],[1]))
  assert.equal(option.scope,'combined')
  assert.deepEqual(option.changes,[
    {kind:'unlock',card:card(1)},
    {kind:'quota',provider:'p1',type:'daily',value:2}
  ])
})

test('a protected short deck can require both a lock release and relief',()=>{
  const plan=daily(2,[0,1],[1],{quotas:'all'})
  blocked(plan,/cover only 1 of 2/)
  plan.repairSettings.noRelief=false
  const option=review(plan)
  assert.deepEqual(option.changes.map(c=>c.kind),['unlock','provider'])
  assert.equal(option.changes[0].card,card(1))
  assert.equal(option.proven,false)
})

test('try another excess lock when the first release cannot cover leave',()=>{
  const plan=daily(4,[2,1],[1,2,3],{locks:[card(1)]})
  plan.off=[leave(1,2)]
  const option=review(plan)
  assert.deepEqual(option.changes.filter(c=>c.kind==='unlock').map(c=>c.card),[card(3)])
  assert.equal(option.assignments[card(1)],'p0')
  plan.repairSettings.locks='all'
  blocked(plan,/locks you kept exceed/)
})

test('mandatory leave and spacing releases already count toward the excess',()=>{
  const plan=daily(3,[1,1],[1,2],{locks:[card(2)]})
  for (const rule of [{off:[leave(0,1)]},{minRest:1}]) {
    const option=review({...plan,...rule})
    assert.deepEqual(option.changes.filter(c=>c.kind==='unlock').map(c=>c.card),[card(1)])
    assert.equal(option.assignments[card(2)],'p0')
  }
})

test('protected automatic shares limit how many locks can stay with one provider',()=>{
  const plan=daily(4,[null,null],[1,2,3],{locks:'all',quotas:'all',noRelief:false})
  blocked(plan,/locks you kept exceed/)
  plan.repairSettings.locks=[card(1),card(3)]
  const option=review(plan)
  assert.deepEqual(option.changes,[{kind:'unlock',card:card(2)}])
})

test('a smaller automatic share after hiring may require an additional release',()=>{
  const plan=daily(4,[null,null],[1,2],{locks:[card(2)],quotas:'all',noRelief:false})
  plan.off=[leave(1,1,4)]
  const option=review(plan)
  // A fifth person lets one take zero cards, but limits everyone else to one.
  assert.equal(option.changes.filter(c=>c.kind==='provider').length,3)
  assert.deepEqual(option.changes.filter(c=>c.kind==='unlock').map(c=>c.card),[card(1)])
  assert.equal(option.assignments[card(2)],'p0')
})

test('report protected settings that leave no available repair',()=>{
  const auto=daily(2,[null,null],[],{locks:'all',quotas:'all'})
  auto.off=[leave(0,1,2)]
  blocked(auto,/No changes are available/)
  auto.repairSettings.noRelief=false
  assert.deepEqual(review(auto).changes.map(c=>c.kind),['provider'])
  const fixed=daily(2,[2,0],[],{locks:'all',quotas:'all',noRelief:false})
  fixed.minRest=1
  blocked(fixed,/no cards for relief staff/)
  const onLeave=daily(2,[1,1],[],{noRelief:false})
  onLeave.off=[leave(0,1,2)]
  blocked(onLeave,/time off/)
})

test('protected zeros count against the staffing available in a rest window',()=>{
  const plan=daily(2,[0,null])
  plan.minRest=1
  blocked(plan,/at least 1 additional provider/)
  plan.repairSettings.noRelief=false
  const option=review(plan)
  assert.deepEqual(option.changes.map(c=>c.kind),['provider'])
  assert.equal(option.proven,true)
})

test('an individually legal lock may have to move along with an editable zero quota',()=>{
  const plan=daily(2,[null,0],[1])
  plan.minRest=1
  plan.off=[leave(1,2)]
  const o=review(plan)
  assert.deepEqual(o.changes,[{kind:'unlock',card:card(1)},
    {kind:'quota',provider:'p1',type:'daily',value:1}])
  assert.deepEqual(o.assignments,{[card(1)]:'p1',[card(2)]:'p0'})
})

test('short fixed-roster results agree with enumerating every assignment',()=>{
  let seed=57
  const random=n=>Math.floor(((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/2**32)*n)
  const days=[1,2,3]
  for (let i=0;i<1000;i++) {
    const counts=[null,0,1,2,3,4]
    const p=daily(3,[counts[random(6)],counts[random(6)]])
    const protectedQuota=p.providers.filter(()=>random(2))
    p.repairSettings.quotas=protectedQuota.map(v=>v.id+'|daily')
    p.minRest=random(3)
    for (const n of days) {
      if (random(3)) {
        p.locks[card(n)]='p'+random(2)
        if (random(2)) p.repairSettings.locks.push(card(n))
      }
      if (random(3)) p.off.push(leave(random(2),n))
    }
    // Any editable quota may match the assigned count. Protected automatic
    // entries must still share their remaining work within one card.
    const possible=Array.from({length:8},(_,mask)=>mask).some(mask=>{
      const owners=days.map(n=>'p'+((mask>>(n-1))&1))
      for (const [j,owner] of owners.entries()) {
        const id=card(j+1)
        if (p.repairSettings.locks.includes(id) && p.locks[id]!==owner) return false
        if (p.off.some(o=>o.provider===owner && o.start===day(j+1))) return false
        if (owners.slice(Math.max(0,j-p.minRest),j).includes(owner)) return false
      }
      const auto=[]
      for (const v of protectedQuota) {
        const n=owners.filter(id=>id===v.id).length
        if (v.quotas.daily==null) auto.push(n)
        else if (v.quotas.daily!==n) return false
      }
      return Math.max(...auto)-Math.min(...auto)<=1
    })
    const r=suggestChanges(p)
    assert.notEqual(r.status,'unknown')
    assert.equal(r.status==='solved' || r.status==='suggestions',possible,'calendar '+i)
    for (const o of r.options) validate({...changedPlan(p,o.changes),assignments:o.assignments})
  }
})
