import assert from 'node:assert/strict'
import test from 'node:test'
import {audit, date, day, sample, validate} from '../docs/model.js'
import {solve} from '../docs/solver.js'

const on = i => date(day('2034-01-02') + i)
const shift = (id, type, start, end=start) => ({id, type, start:on(start), end:on(end)})
const provider = (id, quotas) => ({id, name:id, quotas})

test('taking an earlier long shift can bypass the last available short shift', () => {
  const cards = [shift('long','a',0,6), shift('single','a',4)]
  const providers = [provider('x',{a:1}), provider('y',{a:1})]
  const result = solve({cards, providers, locks:{long:'x'}})
  assert.equal(result.status,'solved')
  assert.deepEqual(result.assignments,{long:'x',single:'y'})
})

test('a same-type conflict does not block an intervening compatible duty', () => {
  const cards = [shift('first','a',0), shift('middle','b',2), shift('last','a',4)]
  const providers = [provider('x',{a:1,b:1}), provider('y',{a:1,b:0})]
  const result = solve({cards, providers, sameRest:7, locks:{first:'x'}})
  assert.equal(result.status,'solved')
  assert.deepEqual(result.assignments,{first:'x',middle:'x',last:'y'})
})

test('a tight alternating rotation with scattered leave solves across search orders', () => {
  // Make exact quotas from a known five-person rotation with a relief
  // provider every eleventh night. Block random alternatives on each date.
  const plan = {...sample(),start:on(0),end:on(79),minRest:4,off:[],locks:{}}
  plan.types = ['a','b'].map((id,n) => ({
    id, name:id, span:1, cycle:14, sameRest:0, starts:Array.from({length:7},(_,i) => 2*i+n)
  }))
  plan.providers = Array.from({length:6},(_,i) => provider('p'+i,{a:0,b:0}))
  const cards = validate(plan)
  let state = 34
  for (const [i,c] of cards.entries()) {
    const owner = i%11 === 0 ? 5 : i%5
    plan.providers[owner].quotas[c.type]++
    for (let j=0; j<6; j++) {
      if (j === owner) continue
      state = state * 16807 % 2147483647
      if (state % 7 < 2) plan.off.push({provider:'p'+j,start:c.start,end:c.end})
    }
  }
  const input = {...plan, cards:validate(plan)}
  for (let seed=1; seed<=100; seed++) {
    const result = solve(input,{seed})
    assert.equal(result.status,'solved','seed '+seed)
    assert.equal(audit(plan,cards,result.assignments),4)
    assert.ok(result.nodes<2000,'excessive backtracking at seed '+seed)
  }
})
