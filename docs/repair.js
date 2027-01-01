import {day, deck, overlaps, searchBudget, validate, audit, conflict, exceptionKeys, pairKey} from './model.js'
import {solve} from './solver.js'
import {changedPlan, respectsChoices} from './repair-plan.js'
import {lockRepairs} from './repair-locks.js'
import {quotaRepairs} from './repair-quotas.js'

const unlock = card => ({kind:'unlock',card})
const quota = ({provider,type,value}) => ({kind:'quota',provider,type,value})
const feasible = (plan,cards,deadline,cap=150) => solve({...plan,cards,maximize:false},
  {timeoutMs:Math.min(cap,Math.max(0,deadline-performance.now()))})

// A balanced column of exact targets cannot change just one cell. Check
// every two-cell transfer, smallest amounts first, before splitting a
// transfer between two donors or two recipients. An interrupted search
// cannot establish a minimum at the next size.
function transfers(plan, cards, totals, deadline, keepQuotas) {
  const providers = plan.providers.map(p=>({...p,quotas:{...p.quotas}}))
  if (totals.some(t=>t.auto || t.error)) return []
  const columns=totals.map(({id})=>({
    id,editable:providers.filter(p=>!keepQuotas.has(p.id+'|'+id))
  })).filter(t=>t.editable.length>=2)
  const out = []
  let complete = true
  function tryDeltas(type, deltas, proven) {
    for (const [p,d] of deltas) p.quotas[type] += d
    const result = feasible({...plan,providers},cards,deadline,80)
    if (result.status==='timeout') complete=false
    if (result.status==='solved') {
      const edits = deltas.map(([p])=>({provider:p.id,type,value:p.quotas[type]}))
      out.push({edits,assignments:result.assignments,proven})
    }
    for (const [p,d] of deltas) p.quotas[type] -= d
  }
  const max = Math.max(...totals.map(t=>t.count))
  for (let n=1; n<=max; n++) {
    for (const {id,editable} of columns) for (const from of editable) {
      if (from.quotas[id]<n) continue
      for (const to of editable) {
        if (performance.now()>=deadline) return out
        if (from===to) continue
        tryDeltas(id,[[from,-n],[to,n]],true)
        if (out.length>=2) return out
      }
    }
    if (out.length) return out
  }
  const pairsExhausted = complete
  for (let n=2; n<=max; n++) {
    for (const {id,editable} of columns) for (const one of editable) {
      for (const [i,a] of editable.entries()) {
        if (a===one) continue
        for (let j=i+1; j<editable.length; j++) {
          const b=editable[j]
          if (b===one) continue
          for (let part=1; part<n; part++) for (const sign of [1,-1]) {
            if (performance.now()>=deadline) return out
            const ds=[[one,n*sign],[a,-part*sign],[b,-(n-part)*sign]]
            if (ds.some(([p,d])=>p.quotas[id]+d<0)) continue
            tryDeltas(id,ds,pairsExhausted)
            if (out.length>=2) return out
          }
        }
      }
    }
    if (out.length) return out
  }
  return out
}

// A provider on leave may be unable to reach even their automatic share.
// Try making one quota explicit or changing one fixed count. A verified
// one-cell fix is minimal because the unchanged draft already failed.
function singleQuota(plan,cards,totals,deadline,originalCount,keepQuotas) {
  const providers=plan.providers.map(p=>({...p,quotas:{...p.quotas}}))
  const editable=providers.slice(0,originalCount)
  const answers=[]
  for (const {id,auto,count,low,high,manual} of totals) {
    if (!auto) continue
    for (let d=1; d<=count+manual; d++) {
      for (const p of editable) {
        if (keepQuotas.has(p.id+'|'+id)) continue
        const was=p.quotas[id]
        for (const value of [(was??low)-d,(was??high)+d]) {
          if (performance.now()>=deadline) return answers
          if (value<0 || value>count-manual+(was??0)) continue
          p.quotas[id]=value
          const result=feasible({...plan,providers},cards,deadline,80)
          p.quotas[id]=was
          if (result.status==='solved') {
            answers.push({edits:[{provider:p.id,type:id,value}],assignments:result.assignments,proven:true})
            if (answers.length>=2) return answers
          }
        }
      }
      if (answers.length) return answers
    }
  }
  return answers
}

// Several shift types may need to change together. Try sharing each type
// among available providers, then propose only the fixed counts that
// actually differ. The remaining automatic shares still differ by at most
// one card. This gives a verified fallback, without a minimum guarantee.
function rebalance(plan,cards,deadline,originalCount,keepQuotas) {
  const providers=plan.providers.map((p,i)=>{
    const quotas={}
    const absences=plan.off.filter(o=>o.provider===p.id)
    if (i<originalCount) for (const t of plan.types) {
      if (keepQuotas.has(p.id+'|'+t.id)) {
        if (p.quotas[t.id]!=null) quotas[t.id]=p.quotas[t.id]
      } else if (absences.length && !cards.some(c=>c.type===t.id && !absences.some(o=>overlaps(c,o)))) {
        quotas[t.id]=0
      }
    }
    return {...p,quotas}
  })
  const result=feasible({...plan,providers},cards,deadline)
  if (result.status!=='solved') return
  const edits=[]
  for (const [i,p] of plan.providers.entries()) for (const {id:type} of plan.types) {
    if (p.quotas[type]==null && providers[i].quotas[type]==null) continue
    const value=cards.filter(c=>c.type===type && result.assignments[c.id]===p.id).length
    if (value!==p.quotas[type]) edits.push({provider:p.id,type,value})
  }
  if (edits.length) return {edits,assignments:result.assignments}
}

// Every pair in one of these windows conflicts. Exclude an endpoint of
// each approved exception so a pair sharing a provider never counts twice.
function staffingBound(plan,cards) {
  const leave=plan.providers.map(p=>plan.off.filter(o=>o.provider===p.id))
  const excluded=new Set((plan.exceptions||[]).map(e=>e.b))
  const active=[], byType=new Map()
  let extra=0,missing=0
  function measure(window) {
    if (window.length<=extra) return
    let available=0, eligible=0
    for (const [i,absences] of leave.entries()) {
      let present=false
      for (const c of window) {
        if (absences.some(o=>overlaps(c,o))) continue
        present=true
        if (plan.providers[i].quotas[c.type]!==0) {eligible++; break}
      }
      if (present) available++
    }
    extra=Math.max(extra,window.length-available)
    // A person with zero quotas for every available card in this window
    // cannot help until a quota changes. One edit enables at most one person.
    missing=Math.max(missing,window.length-eligible)
  }
  for (const c of cards) {
    if (excluded.has(c.id)) continue
    const start=day(c.start)
    for (let j=active.length-1;j>=0;j--) {
      if (day(active[j].end)+plan.minRest<start) active.splice(j,1)
    }
    active.push(c)
    measure(active)
    const repeated=byType.get(c.type)||[]
    const days=Math.max(plan.sameRest,c.sameRest)
    while (repeated.length && start-day(repeated[0].start)>=days) repeated.shift()
    repeated.push(c)
    byType.set(c.type,repeated)
    measure(repeated)
    if (plan.providers.length+extra>40) break
  }
  return {extra,missing}
}

// A protected assignment can break a tight rotation several shifts away.
// Try to cover a small neighborhood with this team, ignoring all quotas
// and all unprotected locks. Even allow the original waivers if their
// owners work both cards. Only an exhaustive failure proves a shortage.
function needsRelief(plan,cards,keepLocks,waived,deadline) {
  const off=plan.providers.map(p=>plan.off.filter(o=>o.provider===p.id))
  for (const [center,card] of cards.entries()) {
    if (performance.now()>=deadline) break
    if (!keepLocks.has(card.id)) continue
    const window=cards.slice(Math.max(0,center-12),center+13)
    const eligible=window.map(c=>plan.providers.flatMap((p,i)=>{
      if (keepLocks.has(c.id) && plan.locks[c.id]!==p.id) return []
      if (off[i].some(o=>overlaps(c,o))) return []
      return [p.id]
    }))
    const edges=window.map((c,i)=>window.slice(0,i).flatMap((other,j)=>{
      if (!conflict(plan,c,other)) return []
      return [{j,except:waived.has(pairKey(c.id,other.id))?plan.locks[c.id]:null}]
    }))
    const owners=[]
    function cover(i) {
      if (i===window.length) return true
      if (performance.now()>=deadline) return null
      for (const p of eligible[i]) {
        if (edges[i].some(({j,except})=>owners[j]===p && p!==except)) continue
        owners[i]=p
        const result=cover(i+1)
        if (result!==false) return result
      }
      return false
    }
    if (cover(0)===false) return true
  }
  return false
}

// Leave and mutually incompatible locks cannot be repaired by changing
// quotas or hiring staff. For mixed conflicts try a few ways to cover
// every incompatible pair. Only the dedicated lock search proves a minimum.
function releaseChoices(plan,cards,deadline,keepLocks) {
  const waived=exceptionKeys(plan,cards)
  const mandatory=[], pins=[], pairs=[]
  for (const c of cards) {
    const p=plan.locks[c.id]
    if (!p) continue
    if (plan.off.some(o=>o.provider===p && overlaps(c,o))) {
      mandatory.push(unlock(c.id))
      continue
    }
    if (performance.now()>=deadline) return []
    for (const other of pins) {
      if (plan.locks[other.id]===p && conflict(plan,c,other) && !waived.has(pairKey(c.id,other.id))) {
        pairs.push([c.id,other.id])
      }
    }
    pins.push(c)
  }
  let choices=[new Set()]
  for (const [a,b] of pairs) {
    if (performance.now()>=deadline) return []
    const allowed=[a,b].filter(id=>!keepLocks.has(id))
    choices=choices.flatMap(s=>s.has(a)||s.has(b)?[s]:allowed.map(id=>new Set(s).add(id)))
      .sort((a,b)=>a.size-b.size).slice(0,6)
  }
  return choices.map(s=>[...mandatory,...Array.from(s,unlock)])
}

function relief(plan,count,skipRelief) {
  const changes=[]
  for (let i=1; changes.length<count; i++) {
    const id='relief-'+i, name='Relief '+i
    if (!skipRelief.has(id) && !plan.providers.some(p=>p.id===id || p.name.trim().toLowerCase()===name.toLowerCase())) {
      changes.push({kind:'provider',id,name})
    }
  }
  return changes
}

// A suggestion is a verified witness under a specific class of edits.
// These searches never change dates, coverage, leave, or spacing rules.
export function suggestChanges(plan, {timeoutMs=searchBudget(plan).timeoutMs, keepLocks=new Set(),
  keepQuotas=new Set(), maxRelief=Infinity, skipRelief=new Set()}={}) {
  const deadline=performance.now()+timeoutMs
  const cards=validate(plan)
  const options=[]
  const original=feasible(plan,cards,deadline,timeoutMs)
  if (original.status!=='infeasible') {
    return {status:original.status,assignments:original.assignments,options}
  }
  let reason=original.message
  let {extra,missing}=staffingBound(plan,cards)
  const blocked=message=>({status:'blocked',message,options})
  if (extra>maxRelief) {
    const limit=maxRelief===0?'You ruled out relief staff.':`You allowed at most ${maxRelief}.`
    return blocked(`Coverage and spacing require at least ${extra} additional provider${extra===1?'':'s'} with the current availability. ${limit}`)
  }
  const kept=cards.filter(c=>keepLocks.has(c.id))
  const waived=exceptionKeys(plan,cards)
  for (const [i,c] of kept.entries()) {
    const id=plan.locks[c.id]
    if (plan.off.some(o=>o.provider===id && overlaps(c,o))) {
      return blocked(`The lock on ${c.start} conflicts with time off. Keeping both makes coverage impossible.`)
    }
    for (let j=0;j<i;j++) {
      const b=kept[j]
      if (id===plan.locks[b.id] && conflict(plan,c,b) && !waived.has(pairKey(c.id,b.id))) {
        return blocked(`The locks on ${b.start} and ${c.start} conflict. At least one must be released under these rules.`)
      }
    }
  }
  for (const {id,name} of plan.types) {
    const group=cards.filter(c=>c.type===id)
    let total=0
    for (const p of plan.providers) {
      if (!keepQuotas.has(p.id+'|'+id) || p.quotas[id]==null) continue
      total+=p.quotas[id]
      if (kept.filter(c=>c.type===id && plan.locks[c.id]===p.id).length>p.quotas[id]) {
        return blocked(`The locks you kept exceed the protected ${name} quota for ${p.name}.`)
      }
    }
    if (total>group.length) return blocked(`The protected ${name} quotas require ${total} cards, but there are only ${group.length}.`)
  }
  if (!extra && kept.length && needsRelief(plan,cards,keepLocks,waived,Math.min(deadline,performance.now()+60))) {
    reason='The current team cannot cover the shifts around the protected locks while honoring time off and spacing, even with flexible quotas.'
    if (maxRelief===0) return blocked(reason+' You ruled out relief staff.')
    extra=1
  }
  const seen=new Set()
  let compareRelief=false
  function add(scope,changes,answer) {
    if (!changes.length) return
    if (!respectsChoices(changes,{keepLocks,keepQuotas,maxRelief,skipRelief})) {
      throw Error('A proposed change conflicts with a protected setting.')
    }
    const key=changes.map(c=>JSON.stringify(c)).sort().join('|')
    if (seen.has(key)) return
    const next=changedPlan(plan,changes)
    const gap=audit(next,cards,answer.assignments)
    seen.add(key)
    options.push({scope,changes,assignments:answer.assignments,gap,
      proven:!!answer.proven,balanced:!!answer.balanced})
  }
  function counts(base,initial,scope,until,canProve) {
    const totals=deck(base.types,base.providers,cards)
    function include(r) {
      if (scope==='quotas' && r.expanded) compareRelief=true
      const changes=[...initial,...r.edits.map(quota)]
      add(scope,changes,{...r,proven:canProve && (r.proven || changes.length===missing)})
    }
    const before=options.length
    if (totals.every(t=>!t.error && !t.auto)) {
      const stop=performance.now()+0.7*(until-performance.now())
      for (const r of transfers(base,cards,totals,stop,keepQuotas)) include(r)
      if (options.length>before) return
    }
    if (performance.now()<until) {
      const found=quotaRepairs(base,cards,{deadline:until,limit:3,keepQuotas})
      if (totals.some(t=>t.auto) && !found.some(r=>r.proven)) {
        const stop=performance.now()+0.8*(until-performance.now())
        for (const r of singleQuota(base,cards,totals,stop,plan.providers.length,keepQuotas)) include(r)
      }
      for (const r of found) include(r)
      if (options.length===before && performance.now()<until) {
        const r=rebalance(base,cards,until,plan.providers.length,keepQuotas)
        if (r) include(r)
      }
    }
  }
  const badTotals=deck(plan.types,plan.providers,cards).some(t=>t.error)
  if (!extra && !badTotals && Object.keys(plan.locks).length) {
    const until=performance.now()+0.5*(deadline-performance.now())
    for (const r of lockRepairs(plan,cards,{deadline:until,limit:3,keepLocks})) {
      add('locks',r.ids.map(unlock),r)
    }
  }
  const choices=releaseChoices(plan,cards,deadline,keepLocks)
  if (!extra) {
    for (const edits of choices) {
      if (performance.now()>=deadline || (edits.length && options.length)) break
      const base=edits.length?changedPlan(plan,edits):plan
      counts(base,edits,edits.length?'combined':'quotas',deadline,!edits.length)
    }
  }
  // Compare a single relief slot with widespread changes across shift types.
  const limit=Math.min(maxRelief,40-plan.providers.length,compareRelief?1:Infinity)
  for (let count=Math.max(1,extra); (!options.length || compareRelief) && count<=limit && performance.now()<deadline; count++) {
    const before=options.length
    for (const releases of choices) {
      if (performance.now()>=deadline) break
      const changes=[...releases,...relief(plan,count,skipRelief)]
      const staffed=changedPlan(plan,changes)
      const canProve=count===extra && !releases.length
      const result=feasible(staffed,cards,deadline)
      if (result.status==='solved') {
        add('staff',changes,{...result,proven:canProve})
      } else {
        counts(staffed,changes,'staff',deadline,canProve && result.status==='infeasible')
      }
      if (options.length>before) break
    }
  }
  options.sort((a,b)=>a.changes.length-b.changes.length || Number(b.proven)-Number(a.proven))
  return {status:options.length?'suggestions':'unknown',reason,options}
}
