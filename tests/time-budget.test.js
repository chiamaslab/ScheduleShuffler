import test from 'node:test'
import assert from 'node:assert/strict'
import {audit, sample, searchBudget, validate} from '../docs/model.js'
import {solve} from '../docs/solver.js'

test('version 1 projects without a limit retain the five-second default', () => {
  const plan = sample()
  const cards = validate(plan)
  assert.equal(plan.searchSeconds, 5)
  delete plan.searchSeconds
  assert.deepEqual(validate(plan), cards)
  assert.deepEqual(searchBudget(plan), {seconds:5, timeoutMs:5000, watchdogMs:8000})
})

test('search limits persist as whole seconds with three seconds of worker grace', () => {
  const plan = sample()
  for (const seconds of [1, 13, 300]) {
    const saved = JSON.parse(JSON.stringify({...plan, searchSeconds:seconds}))
    validate(saved)
    assert.deepEqual(searchBudget(saved), {seconds, timeoutMs:seconds*1000, watchdogMs:seconds*1000+3000})
  }
  for (const searchSeconds of [0, -1, 1.5, 301, Infinity, NaN, true, null, '5', {}, []]) {
    assert.throws(() => validate({...plan, searchSeconds}), /search limit/)
  }
})

test('changing the limit keeps an existing maximized schedule valid', () => {
  const plan = {...sample(), maximize:true}
  const cards = validate(plan)
  const result = solve({...plan, cards}, {seed:4})
  assert.equal(result.status, 'solved')
  const updated = {...plan, searchSeconds:17, assignments:result.assignments}
  assert.equal(audit(updated, validate(updated), updated.assignments), result.gap)
})

test('worker passes each project limit to the solver in milliseconds', async t => {
  // Advance the clock between starting the solver and its first deadline check.
  let first, elapsed, result
  t.mock.method(performance, 'now', () => {
    if (!first) return elapsed
    first = false
    return 0
  })
  globalThis.self = {postMessage:reply => { result = reply }}
  t.after(() => { delete globalThis.self })
  await import('../docs/worker.js')
  const input = sample()
  input.cards = validate(input)
  for (const seconds of [1, 5, 300]) {
    if (seconds === 5) delete input.searchSeconds
    else input.searchSeconds = seconds
    for (const delta of [-1, 0]) {
      first = true
      elapsed = seconds*1000 + delta
      result = undefined
      self.onmessage({data:{input, seed:1}})
      assert.equal(result.status, delta < 0 ? 'solved' : 'timeout', result.message)
      if (delta < 0) assert.equal(audit(input, input.cards, result.assignments), result.gap)
      else assert.equal(result.assignments, undefined)
    }
  }
})
