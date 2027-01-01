// One variable per card. A provider's domain is restricted by days off,
// locks, remaining quotas and incompatible neighbors in the calendar.
import {day, deck, exceptionKeys, pairKey, searchBudget} from './model.js'

function prepare({cards, providers, types = [], off = [], locks = {}, sameRest = 0}) {
  const P = providers.length
  if (!P || !cards.length) return {error: 'Add providers and at least one shift.'}
  const people = new Map(providers.map((p, i) => [p.id, i]))
  const ids = new Set(cards.map(c => c.id))
  for (const [id, provider] of Object.entries(locks)) {
    if (!ids.has(id) || !people.has(provider)) return {error: 'A locked assignment references a missing shift or provider.'}
  }
  const unavailable = providers.map(() => [])
  for (const r of off) {
    if (!people.has(r.provider)) return {error: 'A time-off request references a missing provider.'}
    unavailable[people.get(r.provider)].push(r)
  }

  const typeNames = new Map(types.map(t => [t.id, t.name]))
  for (const c of cards) if (!typeNames.has(c.type)) typeNames.set(c.type, c.label || c.type)
  const typeIds = [...typeNames.keys()]
  const definitions = typeIds.map(id => ({id, name:typeNames.get(id)}))
  const quotas = providers.map(p => ({quotas:p.quotas ?? {}}))
  const totals = deck(definitions, quotas, cards)
  const slots = cards.map(c => ({
    ...c, first: day(c.start), last: day(c.end), t: typeIds.indexOf(c.type),
    pin: Object.hasOwn(locks, c.id) ? people.get(locks[c.id]) : -1,
  })).sort((a,b) => a.first - b.first || a.last - b.last)
  const groups = typeIds.map(() => [])
  const repeatDays = typeIds.map(() => sameRest)
  for (const [i, c] of slots.entries()) {
    groups[c.t].push(i)
    repeatDays[c.t] = Math.max(repeatDays[c.t], c.sameRest ?? 0)
  }

  // Flat tables indexed by type * P + provider, or card * P + provider.
  // Automatic shares can take either floor or ceiling. Leave the choice
  // of who gets the extra cards to the search, so holidays can force it.
  const lower = new Int32Array(totals.length * P)
  const upper = new Int32Array(totals.length * P)
  for (const [t, type] of totals.entries()) {
    if (type.error) return {error:type.error}
    for (let p = 0; p < P; p++) {
      const q = quotas[p].quotas[type.id]
      lower[t * P + p] = q ?? type.low
      upper[t * P + p] = q ?? type.high
    }
  }

  const allowed = new Uint8Array(slots.length * P)
  const pins = new Int32Array(upper.length)
  for (const [i, c] of slots.entries()) {
    let available = 0
    for (let p = 0; p < P; p++) {
      if (c.pin !== -1 && c.pin !== p) continue
      const key = c.t * P + p
      const name = providers[p].name
      if (c.pin === p && ++pins[key] > upper[key]) {
        return {error: `${name} has more locked ${c.label || c.type} cards than their quota of ${upper[key]}. Check ${c.start}.`}
      }
      if (unavailable[p].some(r => c.start <= r.end && c.end >= r.start)) {
        if (c.pin === p) return {error: `${name} has time off during the locked ${c.label || c.type} card starting ${c.start}.`}
        continue
      }
      if (upper[key]) {
        allowed[i * P + p] = 1
        available++
      }
    }
    if (available === 0) return {error: `No provider can cover ${c.label || c.type} on ${c.start}. Check time off and quotas.`}
  }
  return {P, providers, slots, groups, allowed, lower, upper, repeatDays}
}

// A waived edge would break the assumption that all overlapping rest
// windows are cliques. Instead, charge the locks to their original quotas
// and solve just the free cards. prepare() has checked every lock's time
// off and upper bound. Neither can be waived.
function accountForLocks(model, waived, minRest, run) {
  const {P, providers, lower, upper, repeatDays} = model
  const fixed = providers.map(() => [])
  const slots = []
  const groups = model.groups.map(() => [])
  const freeRows = []
  const lockedAssignments = {}
  let lockedGap = Infinity
  const repeats = (a,b) => a.t === b.t && Math.abs(a.first-b.first) < repeatDays[a.t]
  for (const [i, c] of model.slots.entries()) {
    const p = c.pin
    if (p < 0) {
      groups[c.t].push(slots.length)
      slots.push(c)
      freeRows.push(i)
      continue
    }
    if (performance.now() >= run.deadline) return {timeout:true}
    // Waivers are not transitive. Even if A/B and B/C are both waived,
    // A/C must still pass the checks and contribute to the objective.
    for (const prior of fixed[p]) {
      const gap = c.first - prior.last - 1
      if (gap >= 0 && waived.has(pairKey(prior.id, c.id))) continue
      if (gap < minRest || repeats(prior, c)) {
        return {error:providers[p].name + ' has incompatible locks on ' + prior.start + ' and ' + c.start + '. Check overlap and spacing.'}
      }
      lockedGap = Math.min(lockedGap, gap)
    }
    fixed[p].push(c)
    lockedAssignments[c.id] = providers[p].id
    const key = c.t * P + p
    lower[key] = Math.max(0, lower[key] - 1)
    upper[key]--
  }

  for (const [t, group] of groups.entries()) {
    let required = 0
    for (let p = 0; p < P; p++) required += lower[t * P + p]
    if (required > group.length) return {error:'The locked assignments leave too few cards to meet the remaining quotas.'}
  }

  // A free card cannot have a waiver. Cache its closest distance to a
  // lock on either side for each provider, including long split blocks.
  const allowed = new Uint8Array(slots.length * P)
  const lockDistance = new Float64Array(allowed.length).fill(Infinity)
  for (const [i, c] of slots.entries()) {
    if (performance.now() >= run.deadline) return {timeout:true}
    for (let p = 0; p < P; p++) {
      const x = i * P + p
      if (!upper[c.t * P + p] || !model.allowed[freeRows[i] * P + p]) continue
      for (const lock of fixed[p]) {
        const gap = Math.max(c.first - lock.last, lock.first - c.last) - 1
        lockDistance[x] = repeats(c, lock) ? -Infinity : Math.min(lockDistance[x], gap)
      }
      if (lockDistance[x] >= minRest) allowed[x] = 1
    }
  }
  return {...model, slots, groups, allowed, lockDistance, lockedGap, lockedAssignments}
}

// Given a candidate rest interval, build the incompatibility graph. Detect
// excessive simultaneous demand before branching, even with unlimited quotas.
function conflicts({P, providers, slots, repeatDays, allowed}, rest) {
  const edges = slots.map(() => [])
  // For each card, stop at the first later card it could coexist with.
  // Later conflicts beyond that point still belong in the full graph.
  const next = Int32Array.from(slots, (_, i) => i + 1)
  const full = []
  const largest = []
  const span = Math.max(...slots.map(c => c.last - c.first))
  for (const [i, c] of slots.entries()) {
    const lookback = Math.max(rest + span, repeatDays[c.t] - 1)
    const active = [i]
    const extras = []
    for (let j = i - 1; j >= 0; j--) {
      const earlier = slots[j]
      if (c.first - earlier.first > lookback) break
      const near = c.first <= earlier.last + rest
      const repeat = c.t === earlier.t && c.first - earlier.first < repeatDays[c.t]
      if (!near && !repeat) continue
      if (c.pin !== -1 && c.pin === earlier.pin) {
        return {error: `${providers[c.pin].name} has incompatible locks on ${earlier.start} and ${c.start}. Check overlap and spacing.`}
      }
      if (near) active.push(j)
      else extras.push(j)
      if (active.length > P || extras.length >= P) {
        return {error: `Coverage around ${c.start} requires at least ${P+1} providers. Check overlaps and spacing.`}
      }
      edges[i].push(j)
      edges[j].push(i)
      if (next[j] === i) next[j]++
    }
    // Add repeated-type conflicts only if they also conflict with every
    // other card in this window. Each full window needs every provider.
    for (const j of extras) {
      if (active.every(k => edges[j].includes(k))) active.push(j)
    }
    if (active.length > P) return {error: `Too few providers to cover ${c.start} with this spacing.`}
    if (active.length > (largest[0]?.length ?? 0)) largest.length = 0
    if (!largest.length || active.length === largest[0].length) largest.push(active)
    // A week of leave can force a smaller team into a fixed rotation.
    // If the active cards have exactly enough candidates, all must work.
    const team = []
    for (let p = 0; p < P; p++) {
      if (active.some(j => allowed[j * P + p])) team.push(p)
      if (team.length > active.length) break
    }
    if (team.length < active.length) {
      return {error: `Only ${team.length} providers can cover ${active.length} incompatible cards around ${c.start}. Check time off, quotas and spacing.`}
    }
    if (team.length === active.length) full.push({cards:active, team:team.join(',')})
  }
  return {edges, full, largest, next}
}

// A provider can cover at most one card per conflict window. For example,
// a weekend can occur in two successive windows, while the intervening
// nights count once. Bound the workload implied by each provider's quotas.
function workloadConflict({P, providers, lower, slots, groups, allowed}, {largest, edges}) {
  const weight = slots.map(() => 0)
  for (const window of largest) for (const i of window) weight[i]++
  const peak = groups.map(group => Math.max(0, ...group.map(i => weight[i])))
  // Edge cards may count less than a typical card of that type. Group
  // these discounts into mutually incompatible sets: at most the largest
  // discount in each set can be taken by a single provider.
  let discount = 0
  let group = []
  let groupMax = 0
  for (const [i, c] of slots.entries()) {
    const saving = peak[c.t] - weight[i]
    if (!saving) continue
    if (!group.every(j => edges[i].includes(j))) {
      discount += groupMax
      group = []
      groupMax = 0
    }
    groupMax = Math.max(groupMax, saving)
    group.push(i)
  }
  discount += groupMax
  for (let p = 0; p < P; p++) {
    const required = peak.reduce((sum, value, t) => sum + value * lower[t * P + p], 0)
    if (required - discount > largest.length) {
      return {error:providers[p].name + ' cannot fit their required card counts with this spacing. Reduce a quota or the minimum rest.'}
    }
    // Partition this provider's available cards into groups of pairwise
    // incompatible shifts. They can take at most one in each group. This
    // remains a safe upper bound even when the partition isn't minimal.
    const needed = groups.reduce((sum, _, t) => sum + lower[t * P + p], 0)
    let capacity = 0
    const window = []
    for (let i = 0; i < slots.length && capacity < needed; i++) {
      if (!allowed[i * P + p]) continue
      if (window.some(j => !edges[i].includes(j))) window.length = 0
      if (!window.length) capacity++
      window.push(i)
    }
    if (capacity < needed) {
      return {error:`${providers[p].name} needs at least ${needed} cards from the remaining deck but can cover at most ${capacity}. Check time off, locks, quotas and spacing.`}
    }
  }
}

// Full windows differing by one card force the departing and entering
// cards to have the same owner. Detect periodic schedules incompatible
// with vacations or quotas without trying every rotation of providers.
function tighten(model, {full, edges}) {
  const {slots, groups, P, upper} = model
  const parent = slots.map((_, i) => i)
  function root(i) {
    while (i !== parent[i]) i = parent[i]
    return i
  }
  const weight = slots.map(() => 0)
  let requiredWindows = 0
  for (const [i, {cards:window, team}] of full.entries()) {
    if (window.length === P) {
      requiredWindows++
      for (const j of window) weight[j]++
    }
    if (!i || team !== full[i-1].team) continue
    const diff = full[i - 1].cards.filter(j => !window.includes(j))
    if (diff.length === 1) parent[root(window[0])] = root(diff[0])
  }
  const allowed = model.allowed.slice()
  const counts = new Map()
  const error = 'Spacing forces a rotation that conflicts with availability or quotas.'
  for (const [i, c] of slots.entries()) {
    const r = root(i)
    if (edges[i].some(j => root(j) === r)) {
      return {error:'Coverage near '+c.start+' forces a provider to repeat too soon. Check spacing and availability.'}
    }
    if (!counts.has(r)) counts.set(r, new Int32Array(groups.length))
    const size = ++counts.get(r)[c.t]
    for (let p = 0; p < P; p++) {
      if (size > upper[c.t * P + p] || !allowed[i * P + p]) allowed[r * P + p] = 0
    }
  }
  for (let i = 0; i < slots.length; i++) {
    const r = root(i)
    let n = 0
    for (let p = 0; p < P; p++) {
      allowed[i * P + p] = allowed[r * P + p]
      n += allowed[i * P + p]
    }
    if (!n) return {error}
  }
  // One card can contribute to several full windows. Bound each provider's
  // coverage by taking their highest-weight available cards in each type.
  // If even this generous bound requires more cards than exist, stop now.
  const minima = groups.map(() => 0)
  let extras = slots.length - model.lower.reduce((a,b) => a+b, 0)
  for (let p = 0; requiredWindows && p < P; p++) {
    const weights = groups.map((group,t) => group.filter(i => allowed[i * P + p])
      .map(i => weight[i]).sort((a,b) => b-a).slice(0, upper[t * P + p]))
    const surplus = weights.flat().reduce((a,b) => a+b, 0) - requiredWindows
    if (surplus < 0) return {error}
    // Each automatic share can exceed its floor by at most one. Count
    // how many of those extras are unavoidable, across all types.
    let budget = surplus
    const optional = weights.flatMap((values, t) => values.slice(model.lower[t * P + p]))
    for (const gain of optional.sort((a,b) => a-b)) {
      if (gain <= budget) budget -= gain
      else if (--extras < 0) return {error}
    }
    for (const [t, values] of weights.entries()) {
      let extra = surplus
      while (values.length && extra >= values.at(-1)) extra -= values.pop()
      minima[t] += Math.max(values.length, model.lower[t * P + p])
      if (minima[t] > groups[t].length) return {error}
    }
  }
  const peers = slots.map(() => [])
  for (let i = 0; i < slots.length; i++) peers[root(i)].push(i)
  return {...model, allowed, peers:slots.map((_, i) => peers[root(i)])}
}

// Depth-first search with reversible domain changes. Keeping a trail allows
// undoing one decision without rebuilding counts or copying the calendar.
function search(model, {edges, next}, run, restartAfter, pass) {
  const {P, providers, slots, groups, allowed, lower, upper} = model
  const N = slots.length
  // First try the smallest domain, breaking ties by date. Alternate
  // passes use chronological order, scarce types first, or reverse order.
  const smallestFirst = pass % 2 === 0
  const jitter = pass > 1
  const order = slots.map((_, i) => i)
  if (pass % 4 >= 2) order.sort((i,j) => groups[slots[i].t].length - groups[slots[j].t].length)
  if (pass % 8 >= 4) order.reverse()
  const domain = allowed.slice()
  const size = new Int32Array(N)
  const available = new Int32Array(upper.length)
  const assigned = new Int32Array(upper.length)
  const remaining = groups.map(g => g.length)
  const owner = new Int32Array(N).fill(-1)
  const trail = []
  const stack = []

  for (let i = 0; i < domain.length; i++) {
    if (domain[i]) {
      const card = Math.floor(i / P)
      size[card]++
      available[slots[card].t * P + i % P]++
    }
  }

  function remove(i, p) {
    const x = i * P + p
    if (!domain[x]) return
    trail.push(x)
    domain[x] = 0
    size[i]--
    available[slots[i].t * P + p]--
  }

  function place(i, p) {
    const t = slots[i].t
    owner[i] = p
    remaining[t]--
    for (let q = 0; q < P; q++) remove(i, q)
    for (const neighbor of edges[i]) remove(neighbor, p)
    if (model.peers) {
      for (const j of model.peers[i]) {
        if (owner[j] === -1 && (size[j] > 1 || !domain[j * P + p])) {
          for (let q = 0; q < P; q++) if (q !== p) remove(j, q)
        }
      }
    }
    const k = t * P + p
    if (++assigned[k] === upper[k]) {
      for (const card of groups[t]) remove(card, p)
    }
    // Once every remaining card is needed for a minimum, nobody can
    // exceed their minimum any further, even with a flexible quota.
    let needed = 0
    for (let q = t * P; q < (t + 1) * P; q++) needed += Math.max(0, lower[q] - assigned[q])
    if (needed === remaining[t] && remaining[t]) {
      for (let q = t * P; q < (t + 1) * P; q++) {
        if (assigned[q] >= lower[q] && available[q]) {
          for (const card of groups[t]) remove(card, q % P)
        }
      }
    }
  }

  function undo(i, mark) {
    const t = slots[i].t
    remaining[t]++
    assigned[t * P + owner[i]]--
    owner[i] = -1
    while (trail.length > mark) {
      const x = trail.pop()
      const card = Math.floor(x / P)
      domain[x] = 1
      size[card]++
      available[slots[card].t * P + x % P]++
    }
  }

  // Count how many more cards each provider can fit, given the current
  // choices. At i, skip to i+1 or take i and advance past the consecutive
  // conflicts to next[i]. Ignoring conflicts beyond that first gap gives
  // an upper bound. Every legal roster has a path through these choices.
  const prefix = new Int32Array(N + 1)
  const suffix = new Int32Array(N + 1)
  function pruneBySpacing() {
    for (let p = 0; p < P; p++) {
      let need = 0
      for (let k = p; k < lower.length; k += P) {
        need += Math.max(0, lower[k] - assigned[k])
      }
      if (!need) continue
      for (let i = N - 1; i >= 0; i--) {
        suffix[i] = domain[i * P + p]
          ? Math.max(suffix[i + 1], 1 + suffix[next[i]])
          : suffix[i + 1]
      }
      if (suffix[0] < need) return false

      prefix.fill(0)
      let furthest = 0
      for (let i = 0; i < N; i++) {
        prefix[i + 1] = Math.max(prefix[i + 1], prefix[i])
        if (!domain[i * P + p]) continue
        const take = prefix[i] + 1
        if (take + suffix[next[i]] < need) {
          remove(i, p)
          continue
        }
        // A card is mandatory only if skipping it would miss the quota
        // AND no earlier placement could jump over it. Mixed lengths can
        // make an earlier card reach further than the one just before i.
        if (furthest <= i && prefix[i] + suffix[i + 1] < need) {
          for (let q = 0; q < P; q++) if (q !== p) remove(i, q)
        }
        furthest = Math.max(furthest, next[i])
        prefix[next[i]] = Math.max(prefix[next[i]], take)
      }
    }
    return true
  }

  let failure
  function choose() {
    // Upper and lower cardinality bounds, tightened by remaining domains.
    for (let t = 0; t < groups.length; t++) {
      let capacity = 0
      let required = 0
      for (let k = t * P; k < (t + 1) * P; k++) {
        const need = Math.max(0, lower[k] - assigned[k])
        if (need > available[k]) {
          const c = slots[groups[t][0]]
          failure = `${providers[k % P].name} cannot reach their minimum of ${lower[k]} ${c.label || c.type} cards. Check availability, locks and spacing.`
          return null
        }
        required += need
        capacity += Math.min(available[k], upper[k] - assigned[k])
      }
      if (capacity < remaining[t] || required > remaining[t]) return null
    }
    let i = -1
    for (const j of order) {
      if (owner[j] !== -1) continue
      if (size[j] === 0) return null
      if (i === -1 || size[j] === 1 || (smallestFirst && size[j] < size[i])) i = j
      if (size[i] === 1) break
    }
    if (i === -1) return {owner}
    const options = []
    for (let p = 0; p < P; p++) {
      if (!domain[i * P + p]) continue
      const k = slots[i].t * P + p
      const need = lower[k] - assigned[k]
      if (need === available[k]) return {i, choices:[p], mark:trail.length}
      // Prioritize providers most in danger of missing their minimum.
      const priority = (need + 0.25 * (upper[k] - lower[k])) / available[k] * (jitter ? 1 + run.random() * 0.2 : 1)
      options.push({p, priority, tie: run.random()})
    }
    options.sort((a,b) => b.priority - a.priority || a.tie - b.tie)
    return {i, choices:options.map(o => o.p), mark:trail.length}
  }

  // Check the root once. A straight run of successful choices needs no
  // further scans. After backtracking, maintain the bounds at each step.
  let backtracking = pass > 0
  const limit = run.nodes + restartAfter
  while (true) {
    if (run.nodes >= limit) return {restart:true}
    if (performance.now() >= run.deadline) return {timeout:true}
    const blocked = (backtracking || !stack.length) && !pruneBySpacing()
    const decision = blocked ? null : choose()
    if (decision?.owner) return decision
    if (decision) stack.push(decision)
    else if (!stack.length && failure) return {error:failure}
    while (stack.length) {
      const {i, choices, mark} = stack.at(-1)
      if (owner[i] !== -1) {
        backtracking = true
        undo(i, mark)
      }
      if (choices.length) {
        run.nodes++
        place(i, choices.shift())
        break
      }
      stack.pop()
    }
    if (!stack.length) return {error:'No complete schedule fits all quotas, days off, locks and spacing rules.'}
  }
}

function attempt(model, rest, run, probe = false) {
  if (model.lockDistance) {
    if (performance.now() >= run.deadline) return {timeout:true}
    if (rest > model.lockedGap) return {error:'Locked assignments prevent a longer break.'}
    const allowed = model.allowed.slice()
    for (let x = 0; x < allowed.length; x++) {
      if (model.lockDistance[x] < rest) allowed[x] = 0
    }
    model = {...model, allowed}
  }
  const graph = conflicts(model, rest)
  if (graph.error) return graph
  const conflict = workloadConflict(model, graph)
  if (conflict) return conflict
  if (graph.full.length) {
    model = tighten(model, graph)
    if (model.error) return model
  }
  // A few bounded changes of order help escape difficult branches before
  // exhaustive search. Only an exhausted tree proves infeasibility.
  // Short retries are cheap compared with spending the whole deadline
  // on one deep branch. Keep speculative optimization probes smaller.
  const passes = probe ? 16 : 96
  for (let pass = 0; ; pass++) {
    if (probe && pass === passes) return {deferred:true}
    const budget = pass < passes ? model.slots.length * 2 + 100 : Infinity
    const result = search(model, graph, run, budget, pass)
    if (!result.restart) return result
  }
}

function summarize({slots, providers, lockedAssignments, lockedGap, lockDistance}, owner) {
  const last = providers.map(() => -Infinity)
  let gap = lockedGap ?? Infinity
  const assignments = Object.fromEntries(slots.map((card, i) => {
    const p = owner[i]
    gap = Math.min(gap, card.first - last[p] - 1)
    if (lockDistance) gap = Math.min(gap, lockDistance[i * providers.length + p])
    last[p] = card.last
    return [card.id, providers[p].id]
  }))
  if (lockedAssignments) Object.assign(assignments, lockedAssignments)
  return {assignments, gap:Number.isFinite(gap) ? gap : null}
}

/** Inputs use inclusive ISO dates. minRest counts entire nights off,
 * sameRest counts days between starts of cards of the same type.
 * Maximize uses monotone feasibility search and preserves the best valid
 * solution on timeout. A null gap means no unwaived pair shares an owner. */
export function solve(input, {timeoutMs = searchBudget(input).timeoutMs, seed = 1} = {}) {
  const run = {
    nodes: 0, deadline: performance.now() + timeoutMs,
    random() {
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
      return seed / 4294967296
    },
  }
  const fail = message => ({status:'infeasible', message, nodes:run.nodes, optimal:false, gap:null})
  const timeout = () => ({status:'timeout', message:'Search timed out before finding a schedule. Try a longer search or shuffle again.', nodes:run.nodes, optimal:false, gap:null})
  let model = prepare(input)
  if (model.error) return fail(model.error)
  const span = model.slots.at(-1).first - model.slots[0].first
  if (input.exceptions !== undefined) {
    let waived
    try { waived = exceptionKeys(input, input.cards) }
    catch (error) { return fail(error.message) }
    if (waived.size) {
      model = accountForLocks(model, waived, input.minRest ?? 0, run)
      if (model.timeout) return timeout()
      if (model.error) return fail(model.error)
    }
  }
  const first = attempt(model, input.minRest ?? 0, run)
  if (first.timeout) return timeout()
  if (first.error) return fail(first.error)
  let best = summarize(model, first.owner)
  let optimal = !!input.maximize
  if (input.maximize) {
    // Any unwaived lock pair caps the gap. With waivers, the
    // pigeonhole bound below applies only to the remaining free cards.
    let high = Math.min(span, model.lockedGap ?? Infinity)
    // In every group of P+1 consecutive cards, one provider must repeat.
    // Even the most favorable such pair limits the achievable gap.
    const {slots, P} = model
    for (let i = P; i < slots.length; i++) {
      let earliestEnd = Infinity
      for (let j = i-P; j < i; j++) earliestEnd = Math.min(earliestEnd, slots[j].last)
      high = Math.min(high, slots[i].first - earliestEnd - 1)
    }
    while (best.gap !== null && best.gap < high) {
      // Before spending the remaining time on a difficult midpoint, try
      // the next smaller improvement. A deferred trial proves nothing.
      let mid = Math.ceil((best.gap + high) / 2)
      let trial = attempt(model, mid, run, mid > best.gap + 1)
      if (trial.deferred) {
        mid = best.gap + 1
        trial = attempt(model, mid, run)
      }
      if (trial.timeout) {
        optimal = false
        break
      }
      if (trial.error) high = mid - 1
      else best = summarize(model, trial.owner)
    }
  }
  const message = input.maximize && !optimal
    ? 'Complete schedule found. The search reached its time limit before proving the largest possible gap.'
    : 'Complete schedule found.'
  return {status:'solved', ...best, optimal, message, nodes:run.nodes}
}
