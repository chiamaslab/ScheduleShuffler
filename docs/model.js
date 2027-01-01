// Dates are local calendar labels. Use UTC arithmetic only, even across DST.
const DAY = 86400000;
const defaultSearchSeconds = 5;
export const day = iso => Date.parse(iso + 'T00:00:00Z') / DAY;
export const date = n => new Date(n * DAY).toISOString().slice(0, 10);
export const weekday = n => ((n + 3) % 7 + 7) % 7;
export const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
export const validDate = s => typeof s === 'string' && /^(19|20|21)\d\d-\d\d-\d\d$/.test(s) &&
  Number.isInteger(day(s)) && date(day(s)) === s;

const all = [0, 1, 2, 3, 4, 5, 6];
function shift(id, name, starts, span, sameRest = 0) {
  return {id, name, starts, span, sameRest};
}
export const presets = {
  nights: {name:'Nightly + weekends', types:[
    shift('night', 'Night call', all.slice(0, 4), 1),
    shift('weekend', 'Weekend', [4], 3)
  ]},
  fellows: {name:'Fellowship · Sun–Thu nights, Fri–Sat pairs', types:[
    shift('night', 'Night call', [6, 0, 1, 2, 3], 1),
    shift('weekend', 'Weekend', [4], 2, 21)
  ]},
  split: {name:'Split week · Mon–Thu, Fri–Sun', types:[
    shift('block', 'Weeknight block', [0], 4),
    shift('weekend', 'Weekend', [4], 3)
  ]},
  mixed: {name:'Alternating · split week, full week', types:[
    {...shift('block','Weeknight block',[0],4),cycle:14},
    {...shift('weekend','Weekend',[4],3),cycle:14},
    {...shift('week','Full week',[7],7),cycle:14}
  ]},
  week: {name:'Full week · Mon–Sun', types:[shift('week', 'Full week', [0], 7)]},
  fortnight: {name:'Two weeks · 14 nights', types:[{...shift('fortnight','Two weeks',[0],14),cycle:14}]},
  daily: {name:'Single nights · every day', types:[shift('daily', 'Night call', all, 1)]}
};

export function sample() {
  const start = '2027-01-01', end = '2027-03-31';
  const names = ['Maya Patel', 'James Chen', 'Elena Rossi', 'Owen Brooks', 'Nora Kim', 'Sam Rivera'];
  return {
    version:1, demo:true, start, end, types:structuredClone(presets.nights.types),
    minRest:2, sameRest:0, maximize:false, searchSeconds:defaultSearchSeconds,
    providers:names.map((name,i) => ({id:'p'+i, name, quotas:{}})),
    off:[
      {provider:'p4',start:'2027-01-05',end:'2027-01-06'},
      {provider:'p2',start:'2027-01-14',end:'2027-01-15'},
      {provider:'p1',start:'2027-01-25',end:'2027-01-25'},
      {provider:'p3',start:'2027-02-08',end:'2027-02-12'}
    ],
    locks:{'weekend_2027-01-01':'p0', 'night_2027-01-18':'p1', 'weekend_2027-02-12':'p5'},
    assignments:{}
  };
}

export function mixedSample() {
  const a='block_2027-02-01', b='weekend_2027-02-05';
  return {
    ...sample(), start:'2027-01-04', end:'2027-03-28', types:structuredClone(presets.mixed.types),
    blocks:[{id:'holiday',type:'week',start:'2027-01-18',end:'2027-01-24',replace:['block','weekend']}],
    locks:{[a]:'p0',[b]:'p0',custom_holiday:'p2'},
    exceptions:[{a,b,provider:'p0'}]
  };
}

function check(ok, message) { if (!ok) throw new Error(message); }
function integer(n,min,max) { return Number.isInteger(n) && n >= min && n <= max; }
// Earlier version 1 projects used a fixed five-second search.
export function searchBudget({searchSeconds = defaultSearchSeconds}) {
  check(integer(searchSeconds,1,300), 'Enter a search limit of 1–300 whole seconds.');
  const timeoutMs = searchSeconds * 1000;
  return {seconds:searchSeconds, timeoutMs, watchdogMs:timeoutMs+3000};
}

function record(obj) { return obj && typeof obj === 'object' && !Array.isArray(obj); }
function checkList(list, limit, description) {
  check(Array.isArray(list) && integer(list.length,1,limit), 'Use 1–'+limit+' '+description+'.');
  const ids = new Set(), names = new Set();
  for (const item of list) {
    check(record(item) && typeof item.id === 'string' && /^[a-z][a-z0-9-]{0,39}$/.test(item.id)
      && !(item.id in Object.prototype) && !ids.has(item.id), 'Invalid or duplicate ID in '+description+'.');
    check(typeof item.name === 'string' && item.name.trim() && item.name.length <= 60 &&
      !/[\x00-\x1f\x7f]/.test(item.name), 'Enter a name for each entry in '+description+' (up to 60 characters).');
    const name = item.name.trim().normalize().toLowerCase();
    check(!names.has(name), 'Use different names in '+description+'. Duplicate “'+item.name+'”.');
    names.add(name);
    ids.add(item.id);
  }
  return ids;
}

// Date-specific blocks replace just the selected recurring services. Split an
// intersected card around the range so coverage outside it stays intact.
function applyBlocks(blocks,types,start,end,recurring) {
  check(Array.isArray(blocks) && blocks.length<=1200,'Use up to 1,200 custom blocks.');
  const byType=new Map(types.map(t=>[t.id,t]));
  const ids=new Set();
  const removed=new Map(types.map(t=>[t.id,new Set()]));
  const cards=[];
  for (const b of blocks) {
    check(record(b) && typeof b.id==='string' && /^[a-z][a-z0-9-]{0,39}$/.test(b.id) && !ids.has(b.id),
      'Each custom block needs a unique ID.');
    ids.add(b.id);
    check(validDate(b.start) && validDate(b.end) && b.start>=start && b.end<=end && b.start<=b.end &&
      day(b.end)-day(b.start)<14, 'Choose 1–14 nights inside the schedule for each custom block.');
    const t=byType.get(b.type);
    check(t && Array.isArray(b.replace) && b.replace.length<=types.length &&
      b.replace.every(id=>byType.has(id) && !byType.get(id).manual),
      'Choose valid shift types for each custom block.');
    for (const type of b.replace) {
      const nights=removed.get(type);
      for (let d=day(b.start);d<=day(b.end);d++) {
        check(!nights.has(d),'Two blocks replace the same service on '+date(d)+'. Edit the existing block first.');
        nights.add(d);
      }
    }
    cards.push({id:'custom_'+b.id,blockId:b.id,type:t.id,label:t.name,sameRest:t.sameRest,start:b.start,end:b.end});
  }
  for (const c of recurring) {
    const nights=removed.get(c.type);
    if (!nights.size) { cards.push(c); continue; }
    const first=day(c.start), last=day(c.end);
    for (let d=first; d<=last;) {
      if (nights.has(d)) {d++;continue;}
      const from=d;
      while (d<=last && !nights.has(d)) d++;
      cards.push({...c,id:from===first?c.id:c.id+'_'+date(from),start:date(from),end:date(d-1)});
    }
  }
  return cards;
}

export function buildCards({start,end,types,blocks=[]}) {
  check(validDate(start) && validDate(end) && start <= end, 'Enter a valid date range within 1900–2199.');
  const first = day(start), last = day(end);
  check(last - first < 730, 'Choose a period of up to 730 nights.');
  checkList(types,16,'shift types');
  const recurring = [];
  const monday = first-weekday(first);
  for (const type of types) {
    const {id,name,starts,span,sameRest,cycle=7,manual=false} = type;
    check(typeof manual==='boolean' && [7,14].includes(cycle) && integer(span,1,14) && integer(sameRest,0,730),
      'Check the block length and spacing for '+name+'.');
    if (manual) {
      check(Array.isArray(starts) && !starts.length,'A custom-only type cannot also have recurring starts.');
      continue;
    }
    check(span<=cycle,'Choose a two-week pattern for '+name+' to use more than seven nights.');
    check(Array.isArray(starts) && starts.length && starts.length <= cycle && starts.every(d => integer(d,0,cycle-1)),
      'Choose when '+name+' starts.');
    const occupied = new Set();
    for (const d of starts) {
      for (let k = 0; k < span; k++) occupied.add((d+k)%cycle);
    }
    check(occupied.size === starts.length * span, name+' overlaps itself. Pick fewer start days or a shorter block.');
    // Include cards that began before the first date. Charge one card per
    // intersecting block, and constrain only nights within this period.
    for (let d = first - span + 1; d <= last; d++) {
      if (!starts.includes((d-monday+cycle)%cycle)) continue;
      recurring.push({id:id+'_'+date(d),type:id,label:name,sameRest,
        start:date(Math.max(d,first)),end:date(Math.min(d+span-1,last))});
    }
  }
  const cards=applyBlocks(blocks,types,start,end,recurring);
  check(cards.length, 'No shifts fall in this period. Check the start days.');
  check(cards.length <= 1200, 'There are over 1,200 cards. Shorten the period or use fewer shift types.');
  cards.sort((a,b) => a.start.localeCompare(b.start));
  const latest=new Map();
  for (const c of cards) {
    check(!latest.has(c.type) || latest.get(c.type)<c.start,
      c.label+' overlaps itself on '+c.start+'. Replace that recurring type or use a different type.');
    latest.set(c.type,c.end);
  }
  return cards;
}

// Count exact cards first. An automatic target is either the floor or ceiling
// of the remaining share, letting the solver choose who receives extra cards.
export function deck(types, providers, cards) {
  return types.map(type => {
    const count = cards.filter(c => c.type === type.id).length;
    const exact = providers.map(p => p.quotas[type.id]).filter(q => q != null);
    const manual = exact.reduce((a,b) => a+b,0), auto = providers.length - exact.length;
    const left = count - manual, share = auto ? Math.max(0,left)/auto : 0;
    const error = left < 0 || (!auto && left > 0)
      ? type.name+' has '+count+' cards but '+manual+' were requested. Adjust the counts or leave some blank.' : '';
    return {...type, count, manual, auto, low:Math.floor(share), high:Math.ceil(share), error};
  });
}

export function validate(plan) {
  check(record(plan) && plan.version === 1, 'Choose a ScheduleShuffler project file (version 1).');
  searchBudget(plan);
  const cards = buildCards(plan);
  const providers = checkList(plan.providers,40,'providers');
  const types = new Set(plan.types.map(t => t.id));
  for (const p of plan.providers) {
    check(!/[\p{Cc}\p{Zl}\p{Zp}]|^[=+\-@＝＋－＠]|^\d{4}-\d{2}-\d{2}$/u.test(p.name.trim()),
      'Use a provider name without control characters, leading formula signs or a date as the entire name.');
    check(record(p.quotas) && Object.entries(p.quotas).every(([t,q]) => types.has(t) && (q == null || integer(q,0,1200))),
      'Check card counts for '+p.name+'. Use whole numbers or leave blank for automatic allocation.');
  }
  check(integer(plan.minRest,0,730) && integer(plan.sameRest,0,730) && typeof plan.maximize === 'boolean',
    'Enter valid spacing rules.');
  check(Array.isArray(plan.off) && plan.off.length <= 5000 && plan.off.every(o =>
    record(o) && providers.has(o.provider) && validDate(o.start) && validDate(o.end) && o.start <= o.end),
    'Check the dates and providers for time off.');
  const ids = new Set(cards.map(c => c.id));
  for (const map of [plan.locks,plan.assignments]) {
    check(record(map) && Object.entries(map).every(([c,p]) => ids.has(c) && providers.has(p)),
      'An assignment refers to an unknown shift or provider.');
  }
  if (plan.repairSettings!==undefined) {
    const s=plan.repairSettings
    const valid=(items,keys)=>items==='all' || (Array.isArray(items) && items.length<=keys.size &&
      new Set(items).size===items.length && items.every(key=>keys.has(key)))
    const cells=new Set(plan.providers.flatMap(p=>plan.types.map(t=>p.id+'|'+t.id)))
    check(record(s) && typeof s.noRelief==='boolean' &&
      valid(s.locks,new Set(Object.keys(plan.locks))) && valid(s.quotas,cells),
      'Check the protected locks, provider quotas and staffing rule in repair settings.')
  }
  exceptionKeys(plan,cards);
  if (Object.keys(plan.assignments).length) audit(plan, cards, plan.assignments);
  return cards;
}

export const pairKey = (a,b) => [a,b].sort().join('|');
export const overlaps = (a,b) => a.start <= b.end && b.start <= a.end;

// An exception belongs to two particular locks, never to a person or a whole
// date range. The provider is recorded so a later reassignment can't inherit it.
export function exceptionKeys(plan,cards) {
  const result = new Set();
  if (plan.exceptions === undefined) return result;
  check(Array.isArray(plan.exceptions),'Expected a list of spacing exceptions.');
  const byId = new Map(cards.map(c=>[c.id,c]));
  for (const item of plan.exceptions) {
    check(record(item),'Invalid spacing exception.');
    const {a,b,provider} = item;
    check(byId.has(a) && byId.has(b) && typeof provider==='string' &&
      plan.locks?.[a]===provider && plan.locks?.[b]===provider,
      'Both shifts in a spacing exception must be locked to the same provider.');
    check(!overlaps(byId.get(a),byId.get(b)), 'A spacing exception cannot allow overlapping shifts.');
    const key=pairKey(a,b);
    check(!result.has(key),'Duplicate spacing exception.');
    result.add(key);
  }
  return result;
}

export function conflict(plan, a, b) {
  if (a.start > b.start) [a,b] = [b,a];
  return day(b.start)-day(a.end)-1 < plan.minRest ||
    (a.type === b.type && day(b.start)-day(a.start) < Math.max(plan.sameRest, a.sameRest));
}

// Check finished schedules independently, including when opening a saved file.
// A partial result never becomes an exportable roster.
export function audit(plan, cards, assignments) {
  check(Object.keys(assignments).length === cards.length, 'The schedule is incomplete.');
  const exceptions = exceptionKeys(plan,cards);
  let gap = Infinity;
  const byProvider = new Map(plan.providers.map(p => [p.id,[]]));
  for (const c of cards) {
    const id = assignments[c.id];
    check(byProvider.has(id), 'Missing provider on '+c.start+'.');
    check(!plan.locks[c.id] || plan.locks[c.id] === id, 'Lock violated on '+c.start+'.');
    check(!plan.off.some(o => o.provider === id && o.start <= c.end && o.end >= c.start), 'Time off violated on '+c.start+'.');
    byProvider.get(id).push(c);
  }
  const totals = deck(plan.types,plan.providers,cards);
  for (const p of plan.providers) {
    const mine = byProvider.get(p.id);
    // Check beyond the immediate predecessor when a pair is waived. An
    // intervening exception cannot hide a conflict with an earlier card.
    const timed = mine.map(c=>({...c,first:day(c.start),last:day(c.end)})).sort((a,b)=>a.first-b.first);
    for (const [i,c] of timed.entries()) {
      for (let j=i-1; j>=0; j--) {
        const previous=timed[j];
        const rest=c.first-previous.last-1;
        check(rest>=0, p.name+' has overlapping shifts on '+c.start+'.');
        if (exceptions.size && exceptions.has(pairKey(c.id,previous.id))) continue;
        check(rest >= plan.minRest, p.name+' needs more rest before '+c.start+'.');
        gap = Math.min(gap,rest);
        if (previous.type === c.type) {
          check(c.first-previous.first >= Math.max(plan.sameRest,c.sameRest),
            p.name+' repeats '+c.label+' too soon on '+c.start+'.');
          break;
        }
        if (c.first-previous.first >= Math.max(plan.sameRest,c.sameRest)) break;
      }
    }
    for (const t of totals) {
      const got = mine.filter(c => c.type === t.id).length, q = p.quotas[t.id];
      check(!t.error && (q == null ? got >= t.low && got <= t.high : got === q),
        'Incorrect '+t.name+' count for '+p.name+'.');
    }
  }
  return gap === Infinity ? null : gap;
}
