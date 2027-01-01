import {validate} from './model.js'

// 'all' also includes future locks or quota cells. Individual selections
// follow stable IDs through renames. Manual deletions retire their settings.
export function withRepairSettings(plan,settings) {
  const next={...plan}
  const cells=new Set(plan.providers.flatMap(p=>plan.types.map(t=>p.id+'|'+t.id)))
  const locks=settings.locks==='all'?'all':settings.locks.filter(id=>Object.hasOwn(plan.locks,id))
  const quotas=settings.quotas==='all'?'all':settings.quotas.filter(key=>cells.has(key))
  if (settings.noRelief || locks.length || quotas.length) {
    next.repairSettings={noRelief:settings.noRelief,locks,quotas}
  } else delete next.repairSettings
  return next
}

// A later round can add protections but cannot drop the initial ones.
export function repairProtections(plan,choices={}) {
  const settings=plan.repairSettings
  const keepLocks=new Set(choices.keepLocks)
  const keepQuotas=new Set(choices.keepQuotas)
  if (settings) {
    for (const id of settings.locks==='all'?Object.keys(plan.locks):settings.locks) keepLocks.add(id)
    if (settings.quotas==='all') {
      for (const p of plan.providers) for (const t of plan.types) keepQuotas.add(p.id+'|'+t.id)
    } else for (const key of settings.quotas) keepQuotas.add(key)
  }
  return {keepLocks,keepQuotas,skipRelief:new Set(choices.skipRelief),
    maxRelief:settings?.noRelief?0:choices.maxRelief??Infinity}
}

// Rejections belong to one review, never to the saved project. A declined
// quota protects that cell (including automatic), not just one proposed
// number. Relief slots are interchangeable, so also cap the total additions.
export function keepRejected(previous, proposed, rejected) {
  const keepLocks=new Set(previous?.keepLocks)
  const keepQuotas=new Set(previous?.keepQuotas)
  const skipRelief=new Set(previous?.skipRelief)
  let maxRelief=previous?.maxRelief ?? Infinity
  for (const edit of rejected) {
    if (edit.kind==='unlock') keepLocks.add(edit.card)
    if (edit.kind==='quota') keepQuotas.add(edit.provider+'|'+edit.type)
    if (edit.kind==='provider') skipRelief.add(edit.id)
  }
  if (rejected.some(c=>c.kind==='provider')) {
    const allowed=proposed.filter(c=>c.kind==='provider' && !skipRelief.has(c.id)).length
    maxRelief=Math.min(maxRelief,allowed)
  }
  return {keepLocks,keepQuotas,skipRelief,maxRelief}
}

export function respectsChoices(changes, {keepLocks,keepQuotas,skipRelief,maxRelief=Infinity}={}) {
  let count=0
  for (const c of changes) {
    if (c.kind==='unlock' && keepLocks?.has(c.card)) return false
    if (c.kind==='quota' && keepQuotas?.has(c.provider+'|'+c.type)) return false
    if (c.kind==='provider' && (skipRelief?.has(c.id) || ++count>maxRelief)) return false
  }
  return true
}

// Only these edits are allowed in a repair. Rebuild every preview from the
// original project so switching options or clearing a checkbox is reversible.
export function changedPlan(plan, changes) {
  if (plan.repairSettings && !respectsChoices(changes,repairProtections(plan))) {
    throw Error('A selected change conflicts with the project’s repair settings.')
  }
  const locks = {...plan.locks}
  const providers = plan.providers.map(p => ({...p, quotas:{...p.quotas}}))
  const seen = new Set()
  function once(key) {
    if (seen.has(key)) throw Error('A change was listed twice.')
    seen.add(key)
  }
  for (const c of changes) {
    if (c.kind === 'provider') {
      providers.push({id:c.id,name:c.name,quotas:{}})
    } else if (c.kind === 'unlock') {
      if (!Object.hasOwn(locks,c.card)) throw Error('This assignment is no longer locked.')
      delete locks[c.card]
    } else if (c.kind === 'quota') {
      const p = providers.find(v=>v.id===c.provider)
      if (!p || !plan.types.some(t=>t.id===c.type)) throw Error('Unknown quota.')
      once(c.provider+'|'+c.type)
      if (c.value === null) delete p.quotas[c.type]
      else if (Number.isInteger(c.value)) p.quotas[c.type] = c.value
      else throw Error('Invalid card count.')
    } else throw Error('Unknown schedule change.')
  }
  const next = {...plan, demo:false, locks, providers, assignments:{}}
  // A waiver belongs to exactly two locks, never to a future assignment.
  if (plan.exceptions) next.exceptions = plan.exceptions.filter(e =>
    locks[e.a]===e.provider && locks[e.b]===e.provider)
  validate(next)
  return next
}
