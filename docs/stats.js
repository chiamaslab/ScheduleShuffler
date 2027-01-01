import {day,overlaps,validDate} from './model.js'

function gaps(values) {
  const breaks=values.length
  return {
    breaks,
    average:breaks ? values.reduce((sum,n)=>sum+n,0)/breaks : null,
    min:breaks ? Math.min(...values) : null,
    max:breaks ? Math.max(...values) : null
  }
}

// Use the full, validated project and its generated cards, regardless of
// the selected month or person. Keep requests and their dates out of the
// returned rows. Every assigned provider-night counts for parallel services.
export function scheduleStats(plan,cards) {
  const {assignments,providers,types}=plan
  if (!cards.length || !assignments || Object.keys(assignments).length!==cards.length) {
    throw Error('Finish assigning every shift before viewing statistics.')
  }
  const empty=()=>({cards:0,nights:0,requests:0,met:0,byType:Object.fromEntries(types.map(t=>[t.id,0]))})
  const team=empty()
  const rows=providers.map(({id,name})=>({id,name,...empty()}))
  const byId=new Map(rows.map(row=>[row.id,{row,shifts:[]}]))
  const seen=new Set()
  for (const card of cards) {
    const entry=byId.get(assignments[card.id])
    if (!entry || seen.has(card.id) || !Object.hasOwn(team.byType,card.type) ||
        !validDate(card.start) || !validDate(card.end) || card.start>card.end ||
        card.start<plan.start || card.end>plan.end) {
      throw Error('Check the schedule for missing or invalid shifts.')
    }
    seen.add(card.id)
    entry.shifts.push(card)
    const nights=day(card.end)-day(card.start)+1
    for (const row of [entry.row,team]) {
      row.cards++
      row.nights+=nights
      row.byType[card.type]++
    }
  }

  // One range is one request. The cards are already clipped to the
  // project period, so only its in-period portion can intersect a shift.
  let outside=0
  for (const request of plan.off) {
    if (!overlaps(plan,request)) {outside++;continue}
    const entry=byId.get(request.provider)
    if (!entry) throw Error('Unknown provider on a time-off request.')
    entry.row.requests++
    team.requests++
    if (!entry.shifts.some(card=>overlaps(card,request))) {
      entry.row.met++
      team.met++
    }
  }

  const pooled=[]
  for (const {row,shifts} of byId.values()) {
    shifts.sort((a,b)=>a.start.localeCompare(b.start))
    const breaks=[]
    // Adjacent cards count even when a lock exception waives the rest rule.
    for (let i=1;i<shifts.length;i++) {
      const off=day(shifts[i].start)-day(shifts[i-1].end)-1
      if (off<0) throw Error('A provider has overlapping shifts.')
      breaks.push(off)
      pooled.push(off)
    }
    Object.assign(row,gaps(breaks))
  }
  return {team:{...team,...gaps(pooled)},providers:rows,outside}
}
