import {validate} from './model.js'

// Only these edits are allowed in a repair. Rebuild every preview from the
// original project so switching options or clearing a checkbox is reversible.
export function changedPlan(plan, changes) {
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
