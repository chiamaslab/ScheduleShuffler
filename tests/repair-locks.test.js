import assert from 'node:assert/strict'
import test from 'node:test'
import {audit, date, day} from '../docs/model.js'
import {lockRepairs} from '../docs/repair-locks.js'

const iso = n => date(day('2034-01-01')+n)
const off = (provider,n) => ({provider,start:iso(n),end:iso(n)})
function schedule(n,locks,people=['p','q']) {
  return {
    cards:Array.from({length:n},(_,i) => ({id:String(i),type:'a',start:iso(i),end:iso(i),sameRest:0})),
    types:[{id:'a',name:'Primary'},{id:'b',name:'Backup'}],
    providers:people.map(id => ({id,name:id,quotas:{}})),
    locks,minRest:0,sameRest:0,maximize:true,off:[],assignments:{}
  }
}

function checked(plan,options={}) {
  const copy=structuredClone(plan)
  const kept=structuredClone(options.keepLocks)
  const results=lockRepairs(plan,plan.cards,options)
  assert.deepEqual(plan,copy)
  assert.deepEqual(options.keepLocks,kept)
  for (const {ids,assignments} of results) {
    const locks={...plan.locks}
    assert.equal(ids.length,new Set(ids).size)
    for (const id of ids) {
      assert.ok(Object.hasOwn(locks,id))
      assert.ok(!kept?.has(id))
      assert.notEqual(locks[id],assignments[id])
      delete locks[id]
    }
    const exceptions=plan.exceptions?.filter(e => locks[e.a] && locks[e.b])
    audit({...plan,locks,exceptions},plan.cards,assignments)
  }
  return results
}
const keys = results => results.map(r => r.ids.slice().sort().join(',')).sort()

test('a forced time-off release also needs a second release to preserve quotas',()=>{
  const plan=schedule(4,{0:'p',1:'q',2:'p',3:'q'})
  plan.off=[off('p',0)]
  plan.providers[0].quotas.a=2
  const results=checked(plan)
  assert.deepEqual(keys(results),['0,1','0,3'])
  assert.ok(results.every(r=>r.proven))
  assert.equal(checked(plan,{limit:1}).length,1)
  assert.deepEqual(checked(plan,{limit:0}),[])
  assert.deepEqual(checked(plan,{keepLocks:new Set(['0'])}),[])
  assert.deepEqual(keys(checked(plan,{keepLocks:new Set(['1'])})),['0,3'])
})

test('keeping the middle of two conflicting pairs changes the proven minimum',()=>{
  const plan=schedule(3,{0:'p',1:'p',2:'p'})
  plan.minRest=1
  assert.deepEqual(keys(checked(plan)),['1'])
  const result=checked(plan,{keepLocks:new Set(['1'])})
  assert.deepEqual(keys(result),['0,2'])
  assert.equal(result[0].proven,true)
  assert.deepEqual(result[0].assignments,{0:'q',1:'p',2:'q'})
  assert.deepEqual(checked(plan,{keepLocks:new Set(['0','1'])}),[])
})

test('covering a free card can require releasing both neighboring locks together',()=>{
  const plan=schedule(3,{0:'p',2:'p'})
  plan.minRest=1
  plan.off=[off('q',1)]
  const [r]=checked(plan)
  assert.deepEqual(r.ids,['0','2'])
  assert.equal(r.proven,true)
  assert.deepEqual(r.assignments,{0:'q',1:'p',2:'q'})
  assert.deepEqual(checked(plan,{keepLocks:new Set(['2'])}),[])
})

test('releasing one lock cancels only the exceptions attached to it',()=>{
  const plan=schedule(6,{0:'p',1:'p',2:'q',3:'q'},['p','q','r'])
  plan.minRest=1
  plan.off=[off('p',0)]
  plan.exceptions=[{a:'0',b:'1',provider:'p'},{a:'2',b:'3',provider:'q'}]
  const results=checked(plan)
  assert.deepEqual(keys(results),['0'])
  assert.equal(results[0].proven,true)
})

test('overlap and repeated-type conflicts are distinct from leave and quotas',()=>{
  const plan=schedule(4,{0:'p',1:'p'})
  plan.cards[1]={...plan.cards[0],type:'b',id:'1'}
  assert.deepEqual(keys(checked(plan)),['0','1'])
  plan.cards[1]={...plan.cards[1],start:iso(1),end:iso(1),type:'a'}
  plan.sameRest=2
  assert.deepEqual(keys(checked(plan)),['0','1'])
  plan.off=[off('p',1),off('q',1)]
  assert.deepEqual(checked(plan),[])
})

test('already feasible plans and invalid deck totals produce no suggestions',()=>{
  const plan=schedule(3,{0:'p'})
  assert.deepEqual(checked(plan),[])
  plan.providers[0].quotas.a=0
  assert.deepEqual(keys(checked(plan)),['0'])
  assert.deepEqual(checked(plan,{keepLocks:new Set(['0'])}),[])
  plan.providers[1].quotas.a=4
  assert.deepEqual(checked(plan),[])
  assert.deepEqual(checked(schedule(2,{})),[])
})

test('expired budgets stop and a smaller timed-out trial cannot prove minimality',t=>{
  const plan=schedule(40,{0:'q'})
  assert.deepEqual(checked(plan,{deadline:performance.now()-1}),[])
  // The first solve exceeds its short time slice before finishing all
  // 40 cards. Keep the clock still during the next solve.
  let tick=0
  t.mock.method(performance,'now',()=>Math.min(80,tick++))
  const [r]=checked(plan,{deadline:1000})
  assert.ok(r)
  assert.equal(r.proven,false)
})

// Enumerate owners, not released subsets. Only locks whose owner changes
// count, and a waiver can be used only by its original pair and owner.
function exhaustive(plan,keepLocks) {
  const {cards,providers}=plan
  const owner=[]
  let best=Infinity
  const sets=new Set()
  function search(i) {
    if (i<cards.length) {
      const c=cards[i]
      for (const {id} of providers) {
        if (keepLocks.has(c.id) && plan.locks[c.id]!==id) continue
        if (plan.off.some(o=>o.provider===id && c.start<=o.end && c.end>=o.start)) continue
        let ok=true
        for (let j=0;j<i;j++) {
          if (owner[j]!==id) continue
          const d=cards[j]
          if (plan.exceptions.some(w=>w.a===d.id && w.b===c.id && w.provider===id)) continue
          if (i-j<=plan.minRest || (c.type===d.type && i-j<Math.max(plan.sameRest,c.sameRest))) ok=false
        }
        if (ok) { owner[i]=id; search(i+1) }
      }
      return
    }
    for (const t of plan.types) {
      const auto=[]
      for (const p of providers) {
        const n=cards.filter((c,j)=>c.type===t.id && owner[j]===p.id).length
        if (p.quotas[t.id]==null) auto.push(n)
        else if (p.quotas[t.id]!==n) return
      }
      if (Math.max(...auto)-Math.min(...auto)>1) return
    }
    const ids=Object.keys(plan.locks).filter(k=>owner[k]!==plan.locks[k])
    if (ids.length<best) { best=ids.length; sets.clear() }
    if (ids.length===best) sets.add(ids.sort().join(','))
  }
  search(0)
  return best===0 ? [] : [...sets].sort()
}

test('all minimum release sets agree with exhaustive small schedules',()=>{
  let seed=730
  const random=n=>{ seed=(Math.imul(1664525,seed)+1013904223)>>>0; return Math.floor(seed/2**32*n) }
  const team=['p','q','r']
  let repaired=0,protectedRepairs=0
  for (let i=0;i<160;i++) {
    const plan=schedule(4+random(3),{},team)
    plan.minRest=random(3)
    plan.sameRest=random(4)
    const sameRest=random(4)
    plan.exceptions=[]
    for (const c of plan.cards) {
      if (random(3)) { c.type='b'; c.sameRest=sameRest }
      if (random(4)) plan.locks[c.id]=team[random(3)]
      if (!random(4)) plan.off.push(off(team[random(3)],Number(c.id)))
      for (let j=0;j<Number(c.id);j++) {
        const p=plan.locks[j]
        if (p && p===plan.locks[c.id] && !random(3)) plan.exceptions.push({a:String(j),b:c.id,provider:p})
      }
    }
    if (random(2)) plan.providers[random(3)].quotas.b=random(3)
    const ids=Object.keys(plan.locks)
    const cases=[new Set(),...ids.map(id=>new Set([id]))]
    if (ids.length>=3) cases.push(new Set(ids.filter((_,j)=>j%2===0)))
    for (const keepLocks of cases) {
      const expected=exhaustive(plan,keepLocks)
      const results=checked(plan,{limit:64,keepLocks})
      assert.deepEqual(keys(results),expected,'example '+i+' keeping '+[...keepLocks])
      assert.ok(results.every(r=>r.proven))
      if (!keepLocks.size && results.length) repaired++
      if (keepLocks.size && results.length) protectedRepairs++
    }
  }
  assert.ok(repaired>20)
  assert.ok(protectedRepairs>20)
})
