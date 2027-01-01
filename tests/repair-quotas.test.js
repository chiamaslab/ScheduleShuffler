import test from 'node:test'
import assert from 'node:assert/strict'
import {presets, validate} from '../docs/model.js'
import {quotaRepairs} from '../docs/repair-quotas.js'

function project(size, quotas, options={}) {
  const providers = Array.from({length:size}, (_,i) => ({
    id:'p'+i, name:'Person '+i, quotas:quotas(i)
  }))
  return {
    version:1, start:'2030-01-01', end:'2030-01-29', types:structuredClone(presets.nights.types),
    minRest:2, sameRest:7, maximize:true, providers, assignments:{}, locks:{}, off:[], ...options
  }
}

// Replay the proposed edits exactly as a user would. Loading the resulting
// project checks quotas, coverage, rest, locks and leave independently.
function repairs(plan, options) {
  const original = structuredClone(plan)
  const answers = quotaRepairs(plan,validate(plan),options)
  assert.deepEqual(plan,original)
  for (const {edits,assignments} of answers) {
    const revised = structuredClone(plan)
    const changed = new Set()
    for (const {provider,type,value} of edits) {
      assert.ok(!options?.keepQuotas?.has(provider+'|'+type))
      const {quotas} = revised.providers.find(p => p.id===provider)
      assert.notEqual(quotas[type],value)
      changed.add(provider+'_'+type)
      quotas[type] = value
    }
    assert.equal(changed.size,edits.length)
    assert.ok(Object.keys(assignments).length)
    validate({...revised,assignments})
  }
  return answers
}

test('each type contributes to the lower bound, with a distinct automatic alternative', () => {
  const plan = project(6, () => ({night:0,weekend:0}))
  const [exact,balanced] = repairs(plan)
  // 17 night cards need at least four people under weekly repeat spacing.
  // A fifth cell is necessary for the four weekends.
  assert.equal(exact.proven,true)
  assert.deepEqual(exact.edits.map(e => e.value).sort(),[4,4,4,4,5])
  assert.equal(balanced.balanced,true)
  assert.equal(balanced.proven,false)
  assert.equal(balanced.edits.length,12)
  assert.ok(balanced.edits.every(e => e.value===null))
})

test('a mixed workload ceiling can force a fifth edit even when four suffice by type', () => {
  const plan = project(6, i => ({night:4,weekend:i?4:5}), {
    start:'2030-01-04',end:'2030-06-21'
  })
  const [exact,balanced] = repairs(plan)
  // Four changed providers can cover at most 4*25 plus 9+8 unchanged
  // cards, short of the 121 required. Keep the heavier weekend load intact.
  assert.equal(exact.proven,true)
  assert.equal(exact.edits.length,5)
  assert.ok(exact.edits.every(e => e.provider!=='p0' && e.type==='night'))
  assert.equal(balanced.edits.length,6)
  assert.ok(balanced.edits.every(e => e.type==='night'))
})

test('reduce two overfilled columns while keeping workloads within one card', () => {
  const plan = project(6, i => ({block:i<2?3:2,weekend:i%5?2:3}), {
    start:'2030-01-04',end:'2030-03-29',types:presets.split.types,sameRest:0,minRest:5
  })
  const [answer] = repairs(plan,{limit:1})
  assert.equal(answer.proven,true)
  assert.equal(answer.edits.length,2)
  const loads = plan.providers.map(p => Object.values(answer.assignments).filter(id => id===p.id).length)
  assert.equal(Math.max(...loads)-Math.min(...loads),1)
})

test('two automatic providers can share the remainder after two distinct exact edits', () => {
  const types = ['a','b'].map(id => ({...presets.daily.types[0],id,name:id}))
  const plan = project(4, i => i<2 ? {a:0,b:0} : {}, {
    end:'2030-01-15',types,minRest:1,sameRest:0
  })
  const [answer] = repairs(plan)
  assert.equal(answer.proven,true)
  assert.deepEqual(answer.edits.map(e => e.value),[8,8])
  assert.notEqual(answer.edits[0].provider,answer.edits[1].provider)
  assert.notEqual(answer.edits[0].type,answer.edits[1].type)
  plan.providers.pop()
  assert.deepEqual(repairs(plan),[])
})

test('keeping a large exact count can raise the provable minimum for the other cells', () => {
  const plan = project(3, i => ({daily:i ? 2 : 5}), {
    end:'2030-01-05',types:presets.daily.types,minRest:0,sameRest:0
  })
  const [first] = repairs(plan)
  assert.deepEqual(first.edits,[{provider:'p0',type:'daily',value:1}])
  const keepQuotas = new Set(['p0|daily'])
  const [exact,balanced] = repairs(plan,{keepQuotas})
  assert.equal(exact.proven,true)
  assert.deepEqual(exact.edits.map(e => e.value),[0,0])
  assert.equal(balanced.balanced,true)
  assert.deepEqual(balanced.edits.map(e => e.value),[null,null])
  assert.deepEqual([...keepQuotas],['p0|daily'])
  keepQuotas.add('p1|daily')
  assert.deepEqual(repairs(plan,{keepQuotas}),[])
})

test('keeping one zero and automatic quotas still permits the opposite two-cell repair', () => {
  const types = ['a','b'].map(id => ({...presets.daily.types[0],id,name:id}))
  const plan = project(4, i => i<2 ? {a:0,b:0} : {a:null}, {
    end:'2030-01-15',types,minRest:1,sameRest:0
  })
  const [first] = repairs(plan)
  for (const {provider,type} of first.edits) {
    const keepQuotas = new Set([provider+'|'+type,'p2|a','p3|a','p2|b','p3|b'])
    const [other] = repairs(plan,{keepQuotas})
    assert.equal(other.proven,true)
    assert.deepEqual(other.edits.map(e => e.value),[8,8])
    assert.notEqual(other.edits[0].type,other.edits[1].type)
  }
})

test('a spacing exception can increase capacity, so a single edit suffices', () => {
  const a='daily_2030-01-01', b='daily_2030-01-02'
  const plan = project(2, i => ({daily:i}), {
    end:'2030-01-04',types:presets.daily.types,minRest:1,sameRest:0,
    locks:{[a]:'p0',[b]:'p0'},exceptions:[{a,b,provider:'p0'}]
  })
  const [answer] = repairs(plan)
  assert.equal(answer.proven,true)
  assert.deepEqual(answer.edits,[{provider:'p0',type:'daily',value:3}])
})

test('a failed trial is not a certificate of minimality', () => {
  const plan = project(2, () => ({daily:0}), {
    end:'2030-01-04',types:presets.daily.types,minRest:0,sameRest:0,
    off:[
      {provider:'p0',start:'2030-01-01',end:'2030-01-02'},
      {provider:'p1',start:'2030-01-03',end:'2030-01-04'}
    ]
  })
  const [answer] = repairs(plan)
  assert.equal(answer.edits.length,2)
  assert.equal(answer.proven,false)
})

test('honor the deadline, option limit and already balanced decks', () => {
  const plan = project(6, () => ({night:0,weekend:0}))
  assert.deepEqual(repairs(plan,{deadline:performance.now()}),[])
  assert.deepEqual(repairs(plan,{limit:0}),[])
  assert.equal(repairs(plan,{limit:1}).length,1)
  assert.deepEqual(repairs(project(6, () => ({}))),[])
})

test('every certificate agrees with exhaustive two-day schedules, including automatic shares', () => {
  const types = ['a','b'].map(id => ({...presets.daily.types[0],id,name:id}))
  // Two simultaneous shifts each day force one card per person per day.
  // To give both cards of a type to one of two automatic providers, one
  // quota must become exact. Otherwise only mismatched exact counts matter.
  function changes(x,y,n) {
    if (x==null && y==null) return Number(n!==1)
    return Number(x!=null && x!==n) + Number(y!=null && y!==2-n)
  }
  let certificates = 0
  const counts = [null,0,1,2,3]
  for (const a of counts) for (const b of counts) {
    for (const x of counts) for (const y of counts) for (const sameRest of [0,2]) {
      const plan = project(2, i => i ? {a:x,b:y} : {a,b}, {
        types,end:'2030-01-02',minRest:0,sameRest,maximize:false
      })
      const possible = sameRest ? [1] : [0,1,2]
      const best = Math.min(...possible.map(n => changes(a,x,n)+changes(b,y,2-n)))
      for (const answer of quotaRepairs(plan,validate(plan))) {
        if (!answer.proven) continue
        assert.equal(answer.edits.length,best)
        certificates++
      }
    }
  }
  assert.ok(certificates>0)
})
