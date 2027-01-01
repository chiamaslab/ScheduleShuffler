import {audit, day} from './model.js'
import {solve} from './solver.js'

const sum = values => values.reduce((a,b) => a+b, 0)

// The longest sequence of compatible neighbors is an upper bound on what
// one provider can cover. It ignores leave, other locks and conflicts beyond
// consecutive cards. Removing one endpoint of each waiver gives an ordinary
// sequence, so adding the waiver count back is conservative.
function capacities(plan, cards, deadline) {
  const slots = cards.map(c => ({
    type:c.type, start:day(c.start), end:day(c.end),
    repeat:Math.max(c.sameRest, plan.sameRest)
  })).sort((a,b) => a.start-b.start)
  const mixed = new Int32Array(slots.length)
  const single = new Int32Array(slots.length)
  const byType = new Map()
  const waived = plan.exceptions?.length ?? 0
  let total = 0
  for (const [i,c] of slots.entries()) {
    if (performance.now() >= deadline) return
    mixed[i] = single[i] = 1
    for (let j=0; j<i; j++) {
      const prev = slots[j]
      if (c.start-prev.end <= plan.minRest) continue
      if (c.type === prev.type) {
        if (c.start-prev.start < c.repeat) continue
        single[i] = Math.max(single[i], single[j]+1)
      }
      mixed[i] = Math.max(mixed[i], mixed[j]+1)
    }
    total = Math.max(total, mixed[i]+waived)
    byType.set(c.type, Math.max(byType.get(c.type) || 0, single[i]+waived))
  }
  return {total, byType}
}

// Even the largest available changes must collectively cover the deficit.
function minimum(deficit, gains) {
  if (deficit <= 0) return 0
  let edits = 0
  for (const gain of gains.sort((a,b) => b-a)) {
    deficit -= gain
    if (deficit <= 0) return edits+1
    edits++
  }
  return Infinity
}

function analyze(plan, cards, caps, keepQuotas) {
  const {providers} = plan
  const columns = plan.types.map(({id}) => {
    const group = cards.filter(c => c.type === id)
    const count = group.length
    const cap = Math.min(count, caps.byType.get(id) || 0)
    const pins = providers.map(p => group.filter(c => plan.locks[c.id] === p.id).length)
    const values = providers.map(p => p.quotas[id])
    const fixed = values.flatMap((q,i) => q == null ? [] : [i])
    // Protected exact counts still consume cards. Automatic entries always
    // remain automatic, so their shares can follow the remaining deck.
    const editable = fixed.filter(i => !keepQuotas.has(providers[i].id+'|'+id))
    const auto = providers.length-fixed.length
    const max = sum(values.map(q => q ?? cap))
    const min = sum(values.map((q,i) => q ?? pins[i]))
    const required = fixed.filter(i => values[i]<pins[i] || values[i]>cap)
    const need = required.some(i => !editable.includes(i)) ? Infinity : Math.max(
      minimum(count-max, editable.map(i => cap-values[i])),
      minimum(min-count, editable.map(i => values[i]-pins[i])),
      required.length
    )
    return {id,count,cap,pins,values,fixed,editable,auto,need}
  })
  // An unchanged provider can contribute at most their current quotas plus
  // the full capacity of every automatic type. Editing several cells on the
  // same provider still cannot exceed the mixed capacity.
  const current = providers.map((_,i) =>
    Math.min(caps.total,sum(columns.map(c => c.values[i] ?? c.cap))))
  const potential = providers.map((_,i) =>
    Math.min(caps.total,sum(columns.map(c => c.editable.includes(i) ? c.cap : c.values[i] ?? c.cap))))
  const people = minimum(cards.length-sum(current), current.map((q,i) => potential[i]-q))
  const bound = Math.max(people,sum(columns.map(c => c.need)))
  return {columns,bound}
}

// Construct a candidate for a chosen set of editable cells. Reserve the
// locked counts, then give each next card to the lightest projected load.
// Pre-existing automatic entries keep sharing the remainder by type.
function allocate(plan, columns, selected, count) {
  const loads = plan.providers.map(() => 0)
  const rows = []
  let byType = 0
  for (const col of columns) {
    const {id,values,pins,cap,auto} = col
    const free = selected.get(id) || []
    let left = col.count
    for (const i of col.fixed) {
      if (free.includes(i)) continue
      if (values[i]<pins[i] || values[i]>cap) return
      left -= values[i]
      loads[i] += values[i]
      byType += values[i]**2
    }
    if (!free.length && !auto) {
      if (left) return
      continue
    }
    if (left < 0 || left > cap*(free.length+auto)) return
    const share = left/(free.length+auto)
    for (let i=0; i<values.length; i++) {
      if (values[i]==null || free.includes(i)) loads[i] += share
    }
    rows.push({col,free,left,share})
  }
  const edits = []
  for (const {col,free,left,share} of rows) {
    const {values,pins,cap,id,auto} = col
    if (!free.length) {
      byType += left**2/auto
      continue
    }
    const target = free.map(i => pins[i])
    for (const i of free) loads[i] += pins[i]-share
    const ideal = sum(free.map(i =>
      Math.min(cap, pins[i]+Math.max(0,Math.ceil(count/loads.length-loads[i])))))
    const reserved = sum(values.map((q,i) => q==null ? pins[i] : 0))
    const budget = Math.max(sum(target),left-auto*cap,Math.min(ideal,left-reserved))
    if (budget>left-reserved || budget>cap*free.length) return
    for (let n=sum(target); n<budget; n++) {
      let best = -1
      for (let j=0; j<free.length; j++) {
        if (target[j]>=cap) continue
        if (best<0) { best=j; continue }
        const delta = loads[free[j]]-loads[free[best]]
        if (delta<0 || (delta===0 && target[j]<target[best])) best=j
      }
      target[best]++
      loads[free[best]]++
    }
    byType += sum(target.map(n => n*n)) + (auto ? (left-budget)**2/auto : 0)
    for (const [j,i] of free.entries()) {
      if (target[j]===values[i]) return
      edits.push({provider:plan.providers[i].id,type:id,value:target[j]})
    }
    if (auto) for (let i=0; i<values.length; i++) {
      if (values[i]==null) loads[i] += (left-budget)/auto-share
    }
  }
  return {edits,range:Math.max(...loads)-Math.min(...loads),byType,squares:sum(loads.map(n => n*n))}
}

// A bounded search over cell sets, not a proof by exhaustion. Only the
// capacity lower bound above is used to certify minimum edit counts.
function candidates(plan, columns, affected, count, size, deadline) {
  const selected = new Map(affected.map(c => [c.id,[]]))
  const cells = affected.flatMap(c => c.editable.map(i => [c,i]))
  const proposals = []
  let visits = 0
  function choose(start, remaining) {
    if (++visits>12000 || performance.now()>=deadline) return
    if (!remaining) {
      if (affected.some(c => selected.get(c.id).length<c.need)) return
      const proposal = allocate(plan,columns,selected,count)
      if (proposal) proposals.push(proposal)
      return
    }
    for (let k=start; k<=cells.length-remaining; k++) {
      const [col,i] = cells[k]
      const indices = selected.get(col.id)
      indices.push(i)
      choose(k+1,remaining-1)
      indices.pop()
      if (visits>12000 || performance.now()>=deadline) return
    }
  }
  choose(0,size)
  // When workload ranges tie, spread work within each shift type as well.
  return proposals.sort((a,b) => a.range-b.range || a.byType-b.byType || a.squares-b.squares)
}

export function quotaRepairs(plan,cards,{deadline=performance.now()+1500,limit=3,keepQuotas=new Set()}={}) {
  const answers = []
  if (limit<1 || performance.now()>=deadline) return answers
  const caps = capacities(plan,cards,deadline)
  if (!caps) return answers
  const {columns,bound} = analyze(plan,cards,caps,keepQuotas)
  if (!bound || !Number.isFinite(bound)) return answers
  // Automatic assignments can exhaust the team even when each column
  // individually adds up. In that case release fixed cells in those types.
  let affected = columns.filter(c => c.need)
  if (!affected.length) affected = columns.filter(c => c.auto && c.editable.length)
  const balanced = affected.flatMap(c => c.editable.map(i => ({
    provider:plan.providers[i].id,type:c.id,value:null
  })))

  function tryEdits(edits, even=false, expanded=false) {
    const providers = plan.providers.map(p => ({...p,quotas:{...p.quotas}}))
    for (const edit of edits) {
      providers.find(p => p.id===edit.provider).quotas[edit.type] = edit.value
    }
    const revised = {...plan,providers,assignments:{}}
    const timeoutMs = Math.min(80,deadline-performance.now())
    if (timeoutMs<=0) return false
    const result = solve({...revised,cards},{seed:1,timeoutMs})
    if (result.status!=='solved') return false
    audit(revised,cards,result.assignments)
    answers.push({edits,assignments:result.assignments,proven:edits.length===bound,balanced:even,expanded})
    return true
  }

  for (let n=bound; n<=balanced.length && n<=bound+2 && !answers.length; n++) {
    const proposals = candidates(plan,columns,affected,cards.length,n,deadline)
    for (const {edits} of proposals.slice(0,24)) {
      if (performance.now()>=deadline || tryEdits(edits)) break
    }
  }
  if (answers.length<limit && balanced.length) tryEdits(balanced,true)
  // A protected count can concentrate the work on too few providers.
  // Reassigning a different type (for example weekends) may free enough
  // capacity to retain the existing team. Offer a second distribution too.
  if (!answers.length && keepQuotas.size && columns.some(c=>c.editable.length && !affected.includes(c))) {
    const wider=columns.filter(c=>c.editable.length)
    const end=Math.min(sum(wider.map(c=>c.editable.length)),bound+6)
    for (let n=bound; n<=end && answers.length<Math.min(2,limit) && performance.now()<deadline; n++) {
      const proposals=candidates(plan,columns,wider,cards.length,n,deadline)
      for (const {edits} of proposals.slice(0,24)) {
        if (performance.now()>=deadline || tryEdits(edits,false,true)) break
      }
    }
  }
  return answers
}
