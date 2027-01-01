// Repair only locked assignments. A released card stays in the deck, and
// loses any spacing exceptions attached to its former assignment.
import {audit, conflict, deck, exceptionKeys, overlaps, pairKey} from './model.js'
import {solve} from './solver.js'

// Check many candidate sets without rebuilding the solver for each one.
// Among free cards, taking i rules out all cards up to (but not including)
// next[i]. Ignoring any later conflicts gives an upper bound on capacity.
function capacityCheck(next, edges, minimum, expired) {
  const N = edges.length, P = minimum.length
  const prefix = new Int32Array(N + 1), suffix = new Int32Array(N + 1)
  return (fixed, available, count) => {
    const need = minimum.slice()
    for (const p of fixed) if (p >= 0) need[p]--
    let changed = true
    function remove(i, p) {
      if (!available[i*P+p]) return
      available[i*P+p] = 0
      count[i]--
      changed = true
    }
    while (changed) {
      if (expired()) return false
      changed = false
      for (let i = 0; i < N; i++) {
        if (count[i] === 0) return false
        if (count[i] !== 1) continue
        for (let p = 0; p < P; p++) {
          if (available[i*P+p]) for (const j of edges[i]) remove(j,p)
        }
      }
      for (let p = 0; p < P; p++) {
        if (need[p] <= 0) continue
        for (let i = N-1; i >= 0; i--) {
          suffix[i] = available[i*P+p] ? Math.max(suffix[i+1], 1+suffix[next[i]]) : suffix[i+1]
        }
        if (suffix[0] < need[p]) return false
        prefix.fill(0)
        for (let i = 0; i < N; i++) {
          prefix[i+1] = Math.max(prefix[i+1], prefix[i])
          if (!available[i*P+p]) continue
          const take = prefix[i]+1
          // Even the best compatible prefix and suffix would fall short.
          if (take + suffix[next[i]] < need[p]) remove(i,p)
          else prefix[next[i]] = Math.max(prefix[next[i]], take)
        }
      }
    }
    return true
  }
}

export function lockRepairs(plan, cards, {deadline = performance.now()+1500, limit = 3, keepLocks = new Set()} = {}) {
  const {providers, locks, exceptions = []} = plan
  const expired = () => performance.now() >= deadline
  if (limit <= 0 || !Object.keys(locks).length || expired()) return []
  const totals = deck(plan.types, providers, cards)
  if (totals.some(t => t.error)) return []
  const P = providers.length, N = cards.length
  const minimum = providers.map(p => totals.reduce((n,t) => n+(p.quotas[t.id] ?? t.low), 0))
  const high = new Map(totals.map(t => [t.id,t.high]))
  const off = providers.map(p => plan.off.filter(r => r.provider === p.id))
  const waived = exceptionKeys(plan, cards)
  const edges = cards.map(() => [])
  const next = cards.map((_,i) => i+1)
  const eligible = [], pins = [], mandatory = [], pairs = []
  const fixed = new Int32Array(N).fill(-1)
  for (const [i,c] of cards.entries()) {
    if (expired()) return []
    const row = []
    for (const [p,person] of providers.entries()) {
      if ((person.quotas[c.type] ?? high.get(c.type)) && !off[p].some(r => overlaps(r,c))) row.push(p)
    }
    if (!row.length) return []
    eligible.push(row)
    if (Object.hasOwn(locks,c.id)) {
      const p = providers.findIndex(person => person.id === locks[c.id])
      if (!row.includes(p)) {
        if (keepLocks.has(c.id)) return []
        mandatory.push(i)
      } else {
        // Protected locks still consume quota and block nearby cards, but
        // never enter the list of optional releases.
        fixed[i] = p
        if (!keepLocks.has(c.id)) pins.push(i)
      }
    }
    for (let j = 0; j < i; j++) {
      if (!conflict(plan,c,cards[j])) continue
      edges[i].push(j)
      edges[j].push(i)
      if (next[j] === i) next[j]++
      if (fixed[i] >= 0 && fixed[i] === fixed[j] && !waived.has(pairKey(c.id,cards[j].id))) pairs.push([i,j])
    }
  }

  const original = fixed.slice()
  const available = new Uint8Array(N*P), count = new Int32Array(N)
  const possible = capacityCheck(next,edges,minimum,expired)
  const blocked = new Uint8Array(P)
  function blockers() {
    for (const [i,j] of pairs) if (fixed[i] >= 0 && fixed[j] >= 0) return [[i],[j]]
    available.fill(0)
    count.fill(-1)
    for (let i = 0; i < N; i++) {
      if (fixed[i] >= 0) continue
      count[i] = 0
      blocked.fill(0)
      // A minimum release set must change the owner of every released
      // card. Otherwise we can restore its lock (and any linked waiver)
      // without changing the assignment. Prune those redundant branches.
      if (original[i] >= 0) blocked[original[i]] = 1
      for (const j of edges[i]) if (fixed[j] >= 0) blocked[fixed[j]] = 1
      for (const p of eligible[i]) {
        if (blocked[p]) continue
        available[i*P+p] = 1
        count[i]++
      }
      // A free card has no exception. To assign it to a given provider,
      // every incompatible lock held by that provider must be released.
      if (!count[i]) return eligible[i].filter(p => p !== original[i])
        .map(p => edges[i].filter(j => fixed[j] === p))
    }
    return null
  }

  const results = []
  let unknown = Infinity, unchanged = false, attempts = 0
  function attempt(ids) {
    const remaining = {...locks}
    for (const id of ids) delete remaining[id]
    const trial = {...plan, cards, locks:remaining, maximize:false,
      exceptions:exceptions.filter(e => remaining[e.a] && remaining[e.b])}
    // Allow a longer search for the first few candidates, then share
    // the budget across more alternatives in large release sets.
    const timeoutMs = Math.min(++attempts <= 16 ? 25 : 8, deadline-performance.now())
    if (timeoutMs <= 0) return
    const result = solve(trial, {timeoutMs})
    if (result.status === 'timeout') unknown = Math.min(unknown,ids.length)
    if (result.status !== 'solved') return
    audit(trial,cards,result.assignments)
    // Reinstate any released locks that kept their owners. This can
    // only restore additional exceptions for the very same assignments.
    const changed = ids.filter(id => result.assignments[id] !== locks[id])
    if (!changed.length) { unchanged = true; return }
    const best = results[0]?.ids.length ?? Infinity
    if (changed.length < best) results.length = 0
    if (changed.length > best || results.some(r => changed.every(id => r.ids.includes(id)))) return
    results.push({ids:changed, assignments:result.assignments, proven:unknown >= changed.length})
  }

  // Iterative deepening proves minimality only if no smaller candidate
  // timed out. Branch on a necessary release first, then enumerate the
  // remaining combinations in order to avoid permuting the same choices.
  const stop = () => unchanged || results.length >= limit || expired()
  function visit(left, first) {
    if (stop()) return
    const groups = blockers()
    if (!left) {
      if (!groups && possible(fixed,available,count)) {
        attempt([...mandatory, ...pins.filter(i => fixed[i] < 0)].map(i => cards[i].id))
      }
      return
    }
    if (groups) {
      for (const group of groups) {
        // Both conflicting pairs and blocked cards require whole groups.
        if (group.length > left || group.some(i => i < first || keepLocks.has(cards[i].id))) continue
        const owner = fixed[group[0]]
        for (const i of group) fixed[i] = -1
        visit(left-group.length, first)
        for (const i of group) fixed[i] = owner
        if (stop()) return
      }
    } else {
      for (const i of pins) {
        if (i < first || fixed[i] < 0) continue
        const owner = fixed[i]
        fixed[i] = -1
        visit(left-1, i+1)
        fixed[i] = owner
        if (stop()) return
      }
    }
  }
  for (let n = 0; n <= pins.length && !stop() && !results.length; n++) visit(n,0)
  return unchanged ? [] : results
}
