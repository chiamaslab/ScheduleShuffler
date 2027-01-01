import test from 'node:test'
import assert from 'node:assert/strict'
import {solve} from '../docs/solver.js'
import {sample, buildCards, presets, day, date, audit} from '../docs/model.js'

function planFor(preset, end, people = 6) {
  const plan = {
    ...sample(), end, types:presets[preset].types,
    off:[], locks:{}, maximize:true,
  }
  plan.providers = plan.providers.slice(0, people)
  plan.cards = buildCards(plan)
  return plan
}

function check(plan, options) {
  const result = solve(plan, options)
  assert.equal(result.status, 'solved', result.message)
  assert.equal(result.gap, audit(plan, plan.cards, result.assignments))
  return result
}

test('the same input and seed reproduce the schedule without mutating the input', () => {
  const plan = sample()
  plan.cards = buildCards(plan)
  const before = structuredClone(plan)
  const first = check(plan, {seed:7})
  assert.deepEqual(plan, before)
  assert.deepEqual(check(plan, {seed:7}), first)
  assert.notDeepEqual(check(plan, {seed:8}).assignments, first.assignments)
})

test('automatic remainders can go to the provider constrained by holiday locks', () => {
  const plan = planFor('daily', '2027-01-08', 3)
  plan.minRest = 1
  plan.providers[0].quotas.daily = 3
  for (const i of [0, 3, 6]) plan.locks[plan.cards[i].id] = 'p2'
  const result = check(plan)
  assert.equal(result.optimal, true)
  assert.equal(result.gap, 2)
  assert.equal(Object.values(result.assignments).filter(p => p === 'p2').length, 3)
})

test('zero assignments, exact counts and unsatisfiable deck totals', () => {
  const plan = planFor('daily', '2027-01-06', 4)
  plan.providers.forEach((p, i) => { p.quotas.daily = i ? 2 : 0 })
  const result = check(plan)
  assert.ok(!Object.values(result.assignments).includes('p0'))
  for (const q of [1,3]) {
    plan.providers[2].quotas.daily = q
    const failure = solve(plan)
    assert.equal(failure.status, 'infeasible')
    assert.match(failure.message, /Night call.*6 cards/i)
    assert.equal(failure.nodes, 0)
  }
})

test('an off request on any night of a locked block conflicts, including the final night', () => {
  const plan = planFor('week', '2027-01-10', 2)
  plan.locks[plan.cards[1].id] = 'p1'
  for (const start of ['2027-01-04', '2027-01-08', '2027-01-10']) {
    plan.off = [{provider:'p1', start, end:start}]
    const result = solve(plan)
    assert.equal(result.status, 'infeasible')
    assert.match(result.message, /time off.*locked.*2027-01-04/i)
    assert.equal(result.nodes, 0)
  }
})

test('overlap is forbidden even without rest and two free nights means two full nights', () => {
  const plan = planFor('daily', '2027-01-04', 2)
  const [a, b, c, d] = plan.cards
  plan.minRest = 0
  plan.locks = {[a.id]:'p0', [b.id]:'p0'}
  check(plan)
  a.end = b.start
  assert.equal(solve(plan).status, 'infeasible')
  a.end = a.start
  plan.cards = [a, c]
  plan.providers = plan.providers.slice(0, 1)
  plan.locks = {}
  plan.minRest = 2
  assert.equal(solve(plan).status, 'infeasible')
  plan.cards = [a, d]
  assert.equal(check(plan).gap, 2)
})

test('weekend start spacing applies independently of night call', () => {
  const plan = planFor('fellows', '2027-02-28', 6)
  const weekends = plan.cards.filter(c => c.type === 'weekend')
  plan.locks = {[weekends[0].id]:'p0', [weekends[2].id]:'p0'}
  assert.match(solve(plan).message, /incompatible locks/)
  plan.locks = {[weekends[0].id]:'p0', [weekends[3].id]:'p0'}
  check(plan)
  plan.sameRest = 22
  assert.equal(solve(plan).status, 'infeasible')
})

test('an expired search never reports infeasibility or returns a partial schedule', () => {
  const result = solve(planFor('daily', '2027-02-28'), {timeoutMs:0})
  assert.equal(result.status, 'timeout')
  assert.equal(result.assignments, undefined)
  assert.equal(result.optimal, false)
})

test('a period with no repeated providers has no finite minimum gap', () => {
  const plan = planFor('nights', '2027-01-07')
  const result = check(plan)
  assert.equal(result.gap, null)
  assert.equal(result.optimal, true)
})

test('reject a full rotation that cannot respect per-type quotas without enumerating permutations', () => {
  const plan = planFor('split', '2027-12-31')
  plan.minRest = 17
  const result = solve(plan)
  assert.equal(result.status, 'infeasible')
  assert.equal(result.nodes, 0)
})

function annualPlan(preset) {
  const plan = planFor(preset, '2027-12-31')
  const d = i => date(day(plan.start) + i)
  plan.off = plan.providers.flatMap(({id:provider}, i) => [0, 165].map(offset => ({
    provider, start:d(11 + i*16 + offset), end:d(17 + i*16 + offset),
  })))
  return plan
}

test('a split year with fixed per-type quotas and six preassigned blocks', t => {
  const plan = annualPlan('split')
  plan.sameRest = 7
  plan.providers.forEach((p,i) => {
    p.quotas = {block:i < 4 ? 9 : 8, weekend:i === 0 ? 8 : 9}
  })
  const pinned = [0,23,37,70,85,103]
  plan.locks = Object.fromEntries(pinned.map((j,i) => [plan.cards[j].id, 'p'+i]))
  const result = check(plan)
  assert.equal(result.optimal, true)
  assert.equal(result.gap, 14)
  assert.ok(result.nodes < 50000)
  t.diagnostic(`105 cards, 12 weeks of leave, six locks, ${result.nodes} search nodes`)
})

// Reproducible benchmarks. Keep the dates and staffing fictional. Node counts
// are a more portable regression check than elapsed time across CI machines.
for (const [preset, gap] of Object.entries({daily:4, split:14, nights:4, fellows:4, week:28})) {
  test('annual ' + preset + ' rotation with holidays and two weeks off per provider', t => {
    const plan = annualPlan(preset)
    plan.locks = {[plan.cards[0].id]:'p0', [plan.cards.at(-2).id]:'p3'}
    const result = check(plan)
    assert.equal(result.optimal, true)
    assert.equal(result.gap, gap)
    assert.ok(result.nodes < 50000)
    t.diagnostic(`${plan.cards.length} cards, ${result.nodes} search nodes, optimal gap ${gap}`)
  })
}

test('if optimization times out, the last complete schedule is still usable', t => {
  let tick = 0
  t.mock.method(performance, 'now', () => tick++)
  const plan = planFor('daily', '2027-01-15', 3)
  plan.minRest = 0
  const baseline = check({...plan, maximize:false})
  const result = check(plan, {timeoutMs:tick})
  assert.deepEqual(result.assignments, baseline.assignments)
  assert.equal(result.optimal, false)
  assert.match(result.message, /time limit/)
})

test('an unavailable provider can force a local rotation that violates weekend spacing', () => {
  const plan = planFor('fellows', '2027-12-31', 4)
  // Leave covers part of two weekends. With two nights of rest required,
  // three providers must cycle through the seven cards, repeating the
  // same weekend owner sooner than the three-week rule allows.
  plan.off = [{provider:'p1', start:'2027-01-02', end:'2027-01-08'}]
  const failure = solve(plan)
  assert.equal(failure.status, 'infeasible')
  assert.match(failure.message, /repeat too soon/)
  assert.equal(failure.nodes, 0)
})

test('a positive quota on a type absent from this period cannot be silently ignored', () => {
  const plan = planFor('nights', '2027-01-03')
  plan.providers[0].quotas.night = 1
  const result = solve(plan)
  assert.equal(result.status, 'infeasible')
  assert.match(result.message, /Night call.*0 cards/)
})

test('the workload bound includes unpaired nights at both ends of a period', () => {
  const plan = planFor('fellows', '2027-01-24')
  plan.start = '2027-01-03'
  plan.cards = buildCards(plan)
  plan.minRest = 5
  plan.maximize = false
  plan.providers = Array.from({length:9}, (_,i) => ({id:'p'+i, name:'Provider '+i, quotas:{}}))
  // Two weekend-to-weekend windows plus an opening Sun–Thu and final
  // Sunday. The opening nights conflict with the first weekend and
  // the closing night with the last. Each edge can add only one card.
  plan.providers[0].quotas = {night:2, weekend:1}
  check(plan)
  plan.providers[0].quotas.night++
  const result = solve(plan)
  assert.equal(result.status, 'infeasible')
  assert.match(result.message, /Provider 0 cannot fit/)
  assert.equal(result.nodes, 0)
})

test('spacing can make a quota impossible even with enough available nights', () => {
  const plan = planFor('daily','2027-01-12',4)
  plan.minRest = 2
  plan.providers[0].quotas.daily = 4
  plan.off = [{provider:'p0',start:'2027-01-10',end:'2027-01-12'}]
  const result = solve(plan)
  assert.equal(result.status,'infeasible')
  assert.match(result.message,/needs at least 4 cards.*at most 3/)
  assert.equal(result.nodes,0)
  plan.off[0].start = '2027-01-11'
  assert.equal(check(plan).gap,2)
})
