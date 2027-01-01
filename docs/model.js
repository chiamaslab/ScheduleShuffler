// Dates are local calendar labels. Use UTC arithmetic only, even across DST.
const DAY = 86400000;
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
  week: {name:'Full week · Mon–Sun', types:[shift('week', 'Full week', [0], 7)]},
  daily: {name:'Single nights · every day', types:[shift('daily', 'Night call', all, 1)]}
};

export function sample() {
  const start = '2027-01-01', end = '2027-03-31';
  const names = ['Maya Patel', 'James Chen', 'Elena Rossi', 'Owen Brooks', 'Nora Kim', 'Sam Rivera'];
  return {
    version:1, demo:true, start, end, types:structuredClone(presets.nights.types),
    minRest:2, sameRest:0, maximize:false,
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

function check(ok, message) { if (!ok) throw new Error(message); }
function integer(n,min,max) { return Number.isInteger(n) && n >= min && n <= max; }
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

export function buildCards({start,end,types}) {
  check(validDate(start) && validDate(end) && start <= end, 'Enter a valid date range within 1900–2199.');
  const first = day(start), last = day(end);
  check(last - first < 730, 'Choose a period of up to 730 nights.');
  checkList(types,16,'shift types');
  const cards = [];
  for (const type of types) {
    const {id,name,starts,span,sameRest} = type;
    check(integer(span,1,7) && integer(sameRest,0,730), 'Check the block length and spacing for '+name+'.');
    check(Array.isArray(starts) && starts.length && starts.length <= 7 && starts.every(d => integer(d,0,6)),
      'Choose when '+name+' starts.');
    const occupied = new Set();
    for (const d of starts) {
      for (let k = 0; k < span; k++) occupied.add((d+k)%7);
    }
    check(occupied.size === starts.length * span, name+' overlaps itself. Pick fewer start days or a shorter block.');
    // Include cards that began before the first date. Charge one card per
    // intersecting block, and constrain only nights within this period.
    for (let d = first - span + 1; d <= last; d++) {
      if (!starts.includes(weekday(d))) continue;
      cards.push({id:id+'_'+date(d),type:id,label:name,sameRest,
        start:date(Math.max(d,first)),end:date(Math.min(d+span-1,last))});
    }
  }
  check(cards.length, 'No shifts fall in this period. Check the start days.');
  check(cards.length <= 1200, 'There are over 1,200 cards. Shorten the period or use fewer shift types.');
  return cards.sort((a,b) => a.start.localeCompare(b.start));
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
  if (Object.keys(plan.assignments).length) audit(plan, cards, plan.assignments);
  return cards;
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
    const latest = new Map();
    for (let i=0; i<mine.length; i++) {
      const c = mine[i], previous = mine[i-1], same = latest.get(c.type);
      if (previous) {
        const rest = day(c.start)-day(previous.end)-1;
        check(rest >= plan.minRest, p.name+' needs more rest before '+c.start+'.');
        gap = Math.min(gap,rest);
      }
      check(!same || day(c.start)-day(same.start) >= Math.max(plan.sameRest, c.sameRest),
        p.name+' repeats '+c.label+' too soon on '+c.start+'.');
      latest.set(c.type,c);
    }
    for (const t of totals) {
      const got = mine.filter(c => c.type === t.id).length, q = p.quotas[t.id];
      check(!t.error && (q == null ? got >= t.low && got <= t.high : got === q),
        'Incorrect '+t.name+' count for '+p.name+'.');
    }
  }
  return gap === Infinity ? null : gap;
}
