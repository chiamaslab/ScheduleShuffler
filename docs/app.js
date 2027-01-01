import {buildCards, validate, sample, mixedSample, deck, audit, presets, date, day, days, weekday, conflict, overlaps, pairKey, searchBudget} from './model.js';
import {parseRequests, scheduleCSV, scheduleICS, dailyCSV, statsCSV} from './exchange.js';
import {scheduleStats} from './stats.js';
import {showReport} from './reports.js';
import {icon} from './icons.js';
import {reviewRepairs} from './repair-view.js';
import {editRepairSettings} from './repair-settings.js';
import {withRepairSettings} from './repair-plan.js';

const $ = selector => document.querySelector(selector);
const all = selector => Array.from(document.querySelectorAll(selector));
const modal = $('#modal');
const esc = text => String(text).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
  .replaceAll('"','&quot;').replaceAll("'",'&#39;');
const uid = () => 'x'+Math.random().toString(36).slice(2);
const fmt = (iso, options) => new Date(day(iso)*86400000).toLocaleDateString('en-US',{timeZone:'UTC',...options});
const short = (iso,year=false) => fmt(iso,{month:'short',day:'numeric',year:year?'numeric':undefined});
const range = (a,b) => a===b ? short(a,true) : short(a,a.slice(0,4)!==b.slice(0,4))+' – '+short(b,true);
const period = plan => range(plan.start,plan.end);
const plural = (n,unit) => n+' '+unit+(n===1?'':'s');
const initial = name => name.trim().split(/\s+/).map(s => s[0]).slice(0,2).join('').toUpperCase();
const provider = id => plan.providers.find(p=>p.id===id);
const shade = id => 'tone'+(plan.providers.findIndex(p=>p.id===id)%10);
const badge = p => `<span class="avatar ${shade(p.id)}">${esc(initial(p.name))}</span>`;
const shiftIcon = t => t.manual ? 'layers' : t.starts.every(d=>d%7>=4) ? 'sun' : t.span===1 ? 'moon' : 'layers';
const storageKey = 'ScheduleShuffler.tab.v1';
const history = [];
let plan, month, cards, totals, filter, job, toastTimer;
let lastStatus = '';
for (const el of all('[data-icon]')) el.outerHTML = icon(el.dataset.icon);
function saveSession() {
  try { sessionStorage.setItem(storageKey,JSON.stringify(plan)); }
  catch { $('#privacy').textContent='Tab storage unavailable. Save your project before refreshing.'; }
}
function toast(text) {
  $('#toast').textContent = text;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(()=>$('#toast').textContent='',4500);
}
function problem(message='',suggest=false) {
  const notice=$('#notice');
  notice.textContent=message;
  if (suggest) notice.insertAdjacentHTML('beforeend',btn('suggest','Suggest changes','sliders'));
}
function remember() {
  history.push(plan);
  if (history.length>20) history.shift();
}
function stopJob() {
  if (!job) return;
  clearTimeout(job.timer);
  job.worker.terminate();
  job = null;
}
function setPlan(next,{reset=false, solve=false, undo=false}={}) {
  const nextCards = validate(next);
  stopJob();
  if (!undo) remember();
  plan = next;
  cards = nextCards;
  lastStatus = '';
  if (reset || month < plan.start.slice(0,7) || month > plan.end.slice(0,7)) month=plan.start.slice(0,7);
  filter = '';
  modal.close();
  problem();
  saveSession();
  render();
  if (solve) shuffle();
}
function edit(changes,auto=true) {
  let next = {...plan,...changes,assignments:{},demo:false};
  if (next.repairSettings) next=withRepairSettings(next,next.repairSettings);
  next.exceptions = (next.exceptions||[]).filter(e=>next.locks[e.a]===e.provider && next.locks[e.b]===e.provider);
  // Keep valid assignments for edits like a name change or locking a current card.
  try {
    const current = {...next,assignments:plan.assignments};
    validate(current);
    if (!next.maximize && !plan.maximize) next.assignments = current.assignments;
  } catch { /* Changed constraints require a fresh schedule. */ }
  setPlan(next,{solve:auto && !Object.keys(next.assignments).length});
}
function shuffle(example=false) {
  if (job) { stopJob(); render(); toast('Search canceled.'); return; }
  problem();
  const invalid = totals.find(t=>t.error);
  if (invalid) return problem(invalid.error,true);
  const {seconds,watchdogMs} = searchBudget(plan);
  const worker = new Worker(new URL('./worker.js',import.meta.url),{type:'module'});
  const timer = setTimeout(()=>finish({
    message:`The solver did not respond within ${watchdogMs/1000} seconds. Try another shuffle.`
  }),watchdogMs);
  job = {worker,timer,seconds};
  render();
  function finish(result) {
    if (job?.worker !== worker) return;
    stopJob();
    if (result.status === 'solved') {
      try {
        const gap = audit(plan,cards,result.assignments);
        if (!example && Object.keys(plan.assignments).length) remember();
        plan = {...plan,assignments:result.assignments};
        saveSession();
        lastStatus = plan.maximize ? (result.optimal ? 'Best possible spacing' : `${seconds}-second limit reached, spacing may improve`) : '';
        if (!example) toast([result.message,gap == null?'':plural(gap,'night')+' off or more'+(plan.exceptions?.length?' outside exceptions':'')+'.'].join(' '));
      } catch (err) { problem('Schedule failed verification. '+err.message); }
    } else if (result.status === 'timeout') {
      const retry = seconds < 300 ? 'Try a longer search in Shift rules or shuffle again.' : 'Try another shuffle or review your rules.';
      problem(`Search timed out after ${plural(seconds,'second')} without finding a complete schedule. ${retry}`);
    } else {
      problem((result.status==='infeasible'?'No solution. ':'')+result.message,result.status==='infeasible');
    }
    render();
  }
  worker.onmessage = e=>finish(e.data);
  worker.onerror = ()=>finish({message:'Could not load the solver. Reload the page and try again.'});
  worker.postMessage({input:{...plan,cards},seed:example?1:Math.floor(Math.random()*2**32)});
}
$('#jump').onchange = e=>{month=e.target.value; render();};
function stepMonth(n) {
  const anchor = day(month+'-01');
  month = date(anchor+(n>0?32:-1)).slice(0,7);
  render();
}
function render() {
  totals = deck(plan.types,plan.providers,cards);
  const filled = Object.keys(plan.assignments).length;
  const pins = Object.keys(plan.locks).length;
  const owned = filled ? plan.assignments : plan.locks;
  $('#heading').textContent=fmt(month+'-01',{month:'long',year:'numeric'});
  const jump=$('#jump');
  if (jump.dataset.period!==period(plan)) {
    jump.dataset.period=period(plan);
    jump.replaceChildren();
    for (let m=plan.start.slice(0,7); m<=plan.end.slice(0,7); m=date(day(m+'-01')+32).slice(0,7)) {
      jump.add(new Option(fmt(m+'-01',{month:'long',year:'numeric'}),m));
    }
  }
  jump.value=month;
  $('#demo').hidden = !plan.demo;
  $('[data-action="prev"]').disabled = month<=plan.start.slice(0,7);
  $('[data-action="next"]').disabled = month>=plan.end.slice(0,7);
  $('[data-action="undo"]').disabled = !history.length;
  $('#period').innerHTML=icon('calendar')+period(plan)+icon('down');
  $('#offCount').textContent=plan.off.length;
  $('#shuffle').innerHTML=job ? icon('close')+'Cancel' : icon('shuffle')+'Shuffle';
  const start = day(month+'-01');
  const first = start-weekday(start);
  let body = days.map(d=>`<div class="weekday">${d}</div>`).join('');
  for (let n=first; n<start || date(n).slice(0,7)===month || weekday(n)!==0; n++) {
    const iso = date(n);
    const inPeriod = iso>=plan.start && iso<=plan.end;
    const outside = iso.slice(0,7)!==month;
    const shifts = cards.filter(c=>c.start<=iso && c.end>=iso);
    const absent = [...new Set(plan.off.filter(o=>o.start<=iso && o.end>=iso).map(o=>o.provider))];
    const absence = absent.length ? `<button class="absent" data-action="requests" data-date="${iso}"
      title="Off · ${esc(absent.map(id=>provider(id).name).join(', '))}">${icon('userOff')}${absent.length}</button>` : '';
    body += `<div class="cell${outside||!inPeriod?' dim':''}">
      <div class="date"><span>${Number(iso.slice(-2))}</span>${!outside&&inPeriod?absence:''}</div>`;
    if (!outside && inPeriod) {
      if (!shifts.length) body+=' <span class="no-shift">No call</span>';
      for (const c of shifts) {
        const id = owned[c.id], p = provider(id), locked = plan.locks[c.id];
        const t = totals.find(t=>t.id===c.type);
        const label = c.label==='Weeknight block' && c.start!==c.end
          ? days[weekday(day(c.start))]+'–'+days[weekday(day(c.end))] : c.label;
        const tip = (p?p.name:'Unassigned')+' · '+c.label+' · '+period(c)+(locked?' · Locked':'');
        body += `<button class="card ${p?shade(id):'empty'} ${filter&&filter!==id?'fade':''}" data-action="assign"
          data-card="${c.id}" data-date="${iso}" title="${esc(tip)}" aria-label="${esc(tip)}">
          <span class="who"><span>${p?esc(p.name):'Assign'}</span>${locked?icon('lock'):''}</span>
          <span class="shift">${icon(c.blockId?'layers':shiftIcon(t))}<span>${esc(label)}</span>${c.end!==c.start?`<small>${day(iso)-day(c.start)+1}/${day(c.end)-day(c.start)+1}</small>`:''}</span>
          <span class="compact">${p?esc(initial(p.name)):'+'}${locked?icon('lock'):''}</span></button>`;
      }
    }
    body+='</div>';
  }
  $('#grid').innerHTML=body;
  const gap = filled ? audit(plan,cards,owned) : null;
  const waived = plan.exceptions?.length||0;
  const pairs = lockedPairs(plan.locks);
  const shortest = waived ? pairs.reduce((n,p)=>p.waived?Math.min(n,p.rest):n,gap??Infinity) : gap;
  const uncovered = day(plan.end)-day(plan.start)+1 -
    new Set(cards.flatMap(c=>Array.from({length:day(c.end)-day(c.start)+1},(_,i)=>day(c.start)+i))).size;
  $('#coverage').innerHTML=`<strong class="row ${filled?'good':''}">${icon(filled?'complete':'clock')}
    ${job?'Finding a schedule… up to '+plural(job.seconds,'second'):filled?filled+' of '+cards.length+' cards assigned':'Draft · '+plural(cards.length,'card')}</strong>
    <span class="row">${icon('lock')}${pins} locked</span>
    ${!filled||shortest==null?'':`<span class="row">${icon('moon')}${plural(shortest,'night')} off at minimum${waived && gap!=null?' · '+gap+' excluding exceptions':''}</span>`}
    ${waived||pairs.length?`<button class="link warning" data-action="exceptions">${plural(waived,'exception')}${pairs.length>waived?' · '+(pairs.length-waived)+' to review':''}</button>`:''}
    ${uncovered?`<span class="warning">${plural(uncovered,'night')} without shifts</span>`:''}
    <span>${lastStatus}</span>`;
  const panelTitle = (title,action) => `<div class="between panel-title"><h2>${title}</h2>
    <button data-action="${action}" class="link">${icon('edit')}Edit</button></div>`;
  $('#roster').innerHTML=panelTitle('Providers','providers')+
    `<div class="between eyebrow"><span>Name</span><span>Cards · Nights</span></div>
      <div class="people">`+plan.providers.map(p=>{
        const mine = cards.filter(c=>owned[c.id]===p.id);
        const nights = mine.reduce((n,c)=>n+day(c.end)-day(c.start)+1,0);
        const load = plural(mine.length,'card')+' · '+plural(nights,'night');
        const byType = totals.map(t=>t.name+' · '+mine.filter(c=>c.type===t.id).length).join('\n');
        return `<button draggable="true" data-action="filter" data-id="${p.id}" aria-pressed="${filter===p.id}"
          title="${esc(p.name+'\n'+load+'\n'+byType)}">${badge(p)}<span>${esc(p.name)}</span><b aria-label="${load}">${mine.length} <small>· ${nights}</small></b></button>`;
      }).join('')+`</div><p class="hint">Select to highlight, or drag a name onto a shift to lock it.</p>`+
      (filled && !job ? `<button class="link view-stats" data-action="stats">${icon('stats')}View statistics</button>` : '');
  $('#deck').innerHTML=panelTitle('Shift deck','setup')+
    totals.map(t=>`<div class="metric">${icon(shiftIcon(t))}<span>${esc(t.name)}</span><b>${t.count}</b></div>`).join('')+
    `<div class="metric sum">${icon('layers')}<span>Total cards</span><b>${cards.length}</b></div>
      <hr><button data-action="setup" class="link rule">${icon('sliders')}${plural(plan.minRest,'night')} off required${plan.maximize?' · Maximize':''}</button>
      <button data-action="blocks" class="link rule">${icon('layers')}Custom blocks (${plan.blocks?.length||0})</button>
      <button data-action="exceptions" class="link rule">${icon('lock')}Lock exceptions (${waived})</button>
      ${!job ? `<button data-action="repair-settings" class="link rule">${icon('shield')}Repair settings${plan.repairSettings?.noRelief?' · Current team only':''}</button>` : ''}
      ${!job && !filled ? `<button data-action="suggest" class="link rule">${icon('sliders')}Suggest changes</button>` : ''}`;
}

function saveSettings(next) {
  const draft=!Object.keys(plan.assignments).length;
  setPlan(next);
  if (draft) problem('Repair settings saved. Review suggestions when ready.',true);
  else toast('Repair settings saved with this project.');
}
function dialog(title,body,save='',action=null,wide=false) {
  modal.className=wide?'wide':'';
  modal.innerHTML=`<form autocomplete="off">
    <div class="between dialog-head"><h2 id="title">${esc(title)}</h2>
      <button type="button" class="square" aria-label="Close" data-action="close">${icon('close')}</button></div>
    <div class="dialog-body">${body}</div>
    <div class="dialog-error" role="alert"></div>
    ${save?`<div class="dialog-foot row"><button type="button" class="btn" data-action="close">Cancel</button>
      <button class="btn primary" type="submit">${save}</button></div>`:''}</form>`;
  $('dialog form').onsubmit = event => {
    event.preventDefault();
    if (action) safely(action);
  };
  if (!modal.open) modal.showModal();
  $('.dialog-body').scrollTop=0;
}
function safely(fn) {
  try { fn(); }
  catch (err) {
    if (modal.open) $('.dialog-error').textContent=err.message;
    else problem(err.message);
  }
}
function btn(id,text,symbol,extra='') {
  return `<button type="button" class="btn" data-action="${id}" ${extra}>${icon(symbol)}${text}</button>`;
}
function removeButton(label) {
  return `<button type="button" class="square remove" aria-label="${esc(label)}">${icon('trash')}</button>`;
}
function dateInput(id,label,value='',optional=false) {
  return `<label>${label}<input type="date" min="1900-01-01" max="2199-12-31" id="${id}" value="${value}" ${optional?'':'required'}></label>`;
}
function numberInput(name,value,max=730) {
  return `<input aria-label="${name}" type="number" min="0" max="${max}" value="${value}" required>`;
}
function options(selected='',list=plan.providers) {
  return list.map(p=>`<option value="${p.id}" ${p.id===selected?'selected':''}>${esc(p.name)}</option>`).join('');
}

const presetOptions = Object.entries(presets).map(([id,p])=>`<option value="${id}">${p.name}</option>`).join('');
const dates = base => `<div class="fields">${dateInput('start','First night',base.start)}${dateInput('end','Last night',base.end)}</div>`;
const restFields = base => `<div class="fields"><label id="min">Minimum nights off${numberInput('Minimum nights off',base.minRest)}</label>
    <label class="switch"><input type="checkbox" id="max" ${base.maximize?'checked':''}>Maximize time between shifts</label></div>
    <div class="fields"><label>Search limit (seconds)<input type="number" id="searchSeconds" min="1" max="300" step="1" value="${searchBudget(base).seconds}" aria-describedby="searchHelp" required></label>
    <p class="muted" id="searchHelp">Allow 1–300 seconds per shuffle. You can cancel at any time.</p></div>`;
const rules = () => ({start:$('#start').value,end:$('#end').value,minRest:$('#min input').valueAsNumber,maximize:$('#max').checked});
function newPlan() {
  const now = new Date();
  const start = date(Date.UTC(now.getFullYear(),now.getMonth()+1,1)/86400000);
  const end = date(Date.UTC(now.getFullYear(),now.getMonth()+2,0)/86400000);
  dialog('New schedule',`${dates({start,end})}
    <label>Shift pattern<select id="pattern">${presetOptions}</select></label>
    <p id="preview"></p>${restFields({minRest:2})}
    <label>Providers, one name per line<textarea id="names" rows="5" required placeholder="Maya Patel&#10;James Chen&#10;Elena Rossi"></textarea></label>
    <p class="muted">Cards are shared evenly by type. Set individual counts in Providers. Save your current project first if you want to keep it.</p>`,
  'Create & shuffle',()=>{
    const providers=$('#names').value.split('\n').map(s=>s.trim()).filter(Boolean).map(name=>({name,id:uid(),quotas:{}}));
    const types=structuredClone(presets[$('#pattern').value].types);
    setPlan({...rules(),searchSeconds:$('#searchSeconds').valueAsNumber,providers,types,version:1,off:[],locks:{},assignments:{},sameRest:0},{reset:true,solve:true});
  });
  function preview() {
    try {
      const types=presets[$('#pattern').value].types;
      $('#preview').textContent=previewDeck(types);
    } catch (err) { $('#preview').textContent=err.message; }
  }
  $('dialog form').oninput=preview;
  preview();
}
function previewDeck(types,blocks=[]) {
  const next=buildCards({...rules(),types,blocks});
  const counts=types.map(t=>t.name+' · '+next.filter(c=>c.type===t.id).length);
  return plural(next.length,'card')+'   —   '+counts.join('  /  ');
}
// A shortened card can keep its old ID. Match both dates and the category
// before retaining a lock or its spacing exceptions.
function retainedLocks(updated) {
  const byId = new Map(updated.map(c=>[c.id,c]));
  return Object.fromEntries(cards.filter(c=>{
    const next=byId.get(c.id);
    return plan.locks[c.id] && next && c.start===next.start && c.end===next.end && c.type===next.type;
  }).map(c=>[c.id,plan.locks[c.id]]));
}
function setup() {
  dialog('Shift rules',`${dates(plan)}
    <label>Load a pattern<select id="pattern"><option value="">Current rules</option>${presetOptions}</select></label>
    <p class="muted">Each start creates one card for one provider. Blocks are clipped to the schedule dates. Week A starts on the Monday of the first calendar week.</p>
    <div id="types"></div>
    ${btn('add-type','Add shift type','plus')}
    <p id="preview"></p>
    ${restFields(plan)}
    <label id="same">Repeat after (all types, days)${numberInput('Repeat after (all types)',plan.sameRest)}</label>
    <p class="muted">Rest counts full nights between blocks. “Repeat after” sets days between starts of the same type. The larger of the general and per-type values applies. Use 0 for no extra spacing.</p>`,
  'Apply rules',()=>{
    const settings = readSettings(), searchSeconds = $('#searchSeconds').valueAsNumber;
    // Compare what the form displayed, since it normalizes imported type fields.
    // Changing only the time limit leaves a completed Maximize search intact.
    if (Object.keys(plan.assignments).length && JSON.stringify(settings) === originalSettings) {
      return setPlan({...plan,searchSeconds,demo:false});
    }
    const {types} = settings, blocks=usableBlocks(types);
    const updated = buildCards({...settings,blocks});
    const locks = retainedLocks(updated);
    let removed = 0;
    const providers = plan.providers.map(p=>{
      const quotas={};
      for (const [id,q] of Object.entries(p.quotas)) {
        if (types.some(t=>t.id===id)) quotas[id]=q;
        else if (q!=null) removed++;
      }
      return {...p,quotas};
    });
    const count=Object.keys(plan.locks).length-Object.keys(locks).length;
    const lost=(plan.blocks?.length||0)-blocks.length;
    if ((removed || count || lost) && !confirm(`Changing the pattern removes ${plural(lost,'custom block')}, ${plural(count,'lock')} (and related exceptions) and ${plural(removed,'fixed quota')}. Continue?`)) return;
    edit({...settings,searchSeconds,locks,providers,blocks});
  },true);
  function readSettings() {
    return {...rules(),types:readTypes(),sameRest:$('#same input').valueAsNumber};
  }
  function usableBlocks(types) {
    const {start,end}=rules();
    return (plan.blocks||[]).filter(b=>b.start>=start && b.end<=end && types.some(t=>t.id===b.type) &&
      b.replace.every(id=>types.some(t=>t.id===id && !t.manual)));
  }
  function addType(t) {
    const div=document.createElement('div');
    div.className='type';
    div.dataset.id=t.id;
    const picks = offset => `<div class="day-picks" role="group" aria-label="Week ${offset?'B':'A'} starts">
      <b>${offset?'B':'A'}</b>${days.map((d,i)=>`<label><input type="checkbox" value="${i+offset}" ${t.starts.includes(i+offset)?'checked':''}><span>${d}</span></label>`).join('')}</div>`;
    div.innerHTML=`<div class="type-row"><label>Shift name<input type="text" maxlength="60" value="${esc(t.name)}" required></label>
      <label ${t.manual?'hidden':''}>Nights<input type="number" min="1" max="14" value="${t.span}" required></label>
      <label>Repeat after (days)${numberInput('Repeat after',t.sameRest)}</label>
      ${removeButton('Remove shift type')}</div>
      ${t.manual?'<p class="muted">Custom blocks only · set dates on the calendar</p>':
      `<label class="switch cycle"><input type="checkbox" ${t.cycle===14?'checked':''}>Two-week pattern</label>${picks(0)}${picks(7)}`}`;
    if (!t.manual) {
      const cycle=div.querySelector('.cycle input');
      const span=div.querySelector('input[type=number]');
      const [a,b]=div.querySelectorAll('.day-picks');
      function toggle() {
        b.hidden=!cycle.checked;
        a.classList.toggle('weekly',!cycle.checked);
      }
      cycle.oninput=toggle;
      span.oninput=()=>{if (span.valueAsNumber>7) cycle.checked=true;toggle();};
      toggle();
    }
    div.querySelector('.remove').onclick=()=>{div.remove();preview();};
    $('#types').append(div);
  }
  function readTypes() {
    return all('.type').map(div=>{
      const [name,span,sameRest]=div.querySelectorAll('input');
      const cycle=div.querySelector('.cycle input');
      const starts=Array.from(div.querySelectorAll('.day-picks:not([hidden]) :checked')).map(field=>Number(field.value));
      return {id:div.dataset.id,name:name.value.trim(),span:span.valueAsNumber,sameRest:sameRest.valueAsNumber,starts,
        ...(!cycle?{manual:true}:cycle.checked?{cycle:14}:{})};
    });
  }
  function preview() {
    try {
      const types=readTypes(), blocks=usableBlocks(types);
      const lost=(plan.blocks?.length||0)-blocks.length;
      const start=day(rules().start);
      $('#preview').textContent=previewDeck(types,blocks)+
        (types.some(t=>t.cycle===14)?' · Week A begins '+short(date(start-weekday(start)),true):'')+
        (lost?' · Removes '+plural(lost,'custom block'):'');
    } catch (err) { $('#preview').textContent=err.message; }
  }
  function loadTypes() {
    $('#types').replaceChildren();
    const base=presets[$('#pattern').value]?.types;
    (base?[...base,...plan.types.filter(t=>t.manual && !base.some(b=>b.id===t.id))]:plan.types).forEach(addType);
    preview();
  }
  loadTypes();
  const originalSettings = JSON.stringify(readSettings());
  $('#pattern').onchange=loadTypes;
  $('[data-action="add-type"]').onclick=()=>{
    addType({id:uid(),name:'',span:1,sameRest:0,starts:[]});
    all('.type').at(-1).querySelector('input').focus();
    preview();
  };
  $('dialog form').oninput=preview;
}
function providersDialog() {
  dialog('Providers & cards',`<p>Set exact counts, or leave a box blank to share the remaining cards evenly. Use 0 to exclude someone from a shift type.</p>
    <div class="scroll"><table><thead><tr><th>Provider</th>${totals.map(t=>`<th>${esc(t.name)}<small>${plural(t.count,'card')}</small></th>`).join('')}<th></th></tr></thead>
    <tbody></tbody></table></div>
    ${btn('add-provider','Add provider','plus')}<p id="preview"></p>`,'Save providers',()=>{
    const providers=read();
    const locks=Object.fromEntries(Object.entries(plan.locks).filter(([,id])=>providers.some(p=>p.id===id)));
    const off=plan.off.filter(o=>providers.some(p=>p.id===o.provider));
    const lost=Object.keys(plan.locks).length-Object.keys(locks).length+plan.off.length-off.length;
    if (lost && !confirm('Removing providers will also remove '+lost+' associated locks or requests. Continue?')) return;
    const renamedSample=plan.demo && providers.some(p=>provider(p.id) && provider(p.id).name!==p.name);
    if (renamedSample && (off.length||Object.keys(locks).length) &&
      confirm('Remove the example time off and locked shifts for your new roster?')) {
      return edit({providers,locks:{},off:[]});
    }
    edit({providers,locks,off});
  },true);
  function add(p) {
    const tr=document.createElement('tr');
    tr.dataset.id=p.id;
    tr.innerHTML=`<td><input aria-label="Provider name" type="text" value="${esc(p.name)}" maxlength="60" required></td>`+
      totals.map(t=>{
        const assigned=cards.filter(c=>c.type===t.id && plan.assignments[c.id]===p.id).length;
        const actual=Object.keys(plan.assignments).length && provider(p.id)?`<small>${assigned} assigned</small>`:'';
        return `<td><input type="number" aria-label="${esc(t.name)} cards" min="0" max="1200" value="${p.quotas[t.id]??''}">${actual}</td>`;
      }).join('')+
      `<td>${removeButton('Remove provider')}</td>`;
    tr.querySelector('.remove').onclick=()=>{tr.remove();preview();};
    $('tbody').append(tr);
  }
  function read() {
    return all('tbody tr').map(tr=>{
      const quotas={};
      tr.querySelectorAll('input[type=number]').forEach((field,i)=>{
        if (field.value!=='') quotas[totals[i].id]=field.valueAsNumber;
      });
      return {name:tr.querySelector('input').value.trim(),id:tr.dataset.id,quotas};
    });
  }
  function preview() {
    const stats=deck(plan.types,read(),cards);
    for (const tr of all('tbody tr')) tr.querySelectorAll('input[type=number]').forEach((input,i)=>{
      const {low,high}=stats[i];
      input.placeholder=low===high?String(low):low+'–'+high;
    });
    $('#preview').textContent=stats.find(t=>t.error)?.error || 'Grey counts show the automatic share for each provider.';
  }
  plan.providers.forEach(add);
  $('[data-action="add-provider"]').onclick=()=>{
    add({id:uid(),name:'',quotas:{}});
    all('tbody tr').at(-1).querySelector('input').focus();
    preview();
  };
  $('dialog form').oninput=preview;
  preview();
}
function blocksDialog() {
  const list=[...(plan.blocks||[])].sort((a,b)=>a.start.localeCompare(b.start));
  dialog('Custom blocks',`<p>Use one card for any 1–14 nights. Edit a block here or select it on the calendar.</p>
    ${btn('block','Add block','plus')}
    <div class="choices">${list.map(b=>`<button type="button" data-action="block" data-id="${b.id}">
      ${icon('layers')}<span>${esc(plan.types.find(t=>t.id===b.type).name)}<br>${period(b)}</span><small>Edit</small></button>`).join('')}</div>`);
}
function blockDialog(blockId,night,cardId) {
  const existing=plan.blocks||[];
  const block=existing.find(b=>b.id===blockId);
  const id=block?.id||uid(), newType=uid();
  const start=block?.start||night||(month+'-01'<plan.start?plan.start:month+'-01');
  const end=block?.end||date(Math.min(day(plan.end),day(start)+6));
  const regular=plan.types.filter(t=>!t.manual);
  const source=cards.find(c=>c.id===cardId);
  let lastEnd='';
  const parallel=cards.some(c=>{
    if (c.blockId) return false;
    if (c.start<=lastEnd) return true;
    lastEnd=c.end;
    return false;
  });
  const replace=block?.replace||(parallel?[source?.type||regular[0]?.id]:regular.map(t=>t.id));
  const selected=block?.type;
  dialog(block?'Edit block':'Add block',`<p>Make one assignment for up to 14 nights. Dates include the last night on call.</p>
    <div class="fields block-dates">${dateInput('from','First night',start)}
      <label>Nights<input id="length" type="number" min="1" max="14" required value="${day(end)-day(start)+1}"></label>
      ${dateInput('through','Last night',end)}</div>
    <label>Count as<select id="category"><option value="">New shift type…</option>${options(selected,plan.types)}</select></label>
    <label id="new-type">New shift name<input id="label" maxlength="60" value="Full week" required></label>
    <div><h3>Replace on these nights</h3>
      <div class="replacements">${regular.map(t=>`<label class="switch"><input type="checkbox" value="${t.id}" ${replace.includes(t.id)?'checked':''}>${esc(t.name)}</label>`).join('')}</div>
      <p class="muted">Unselected shifts stay in place. Any portion outside this block stays as a separate card.</p></div>
    <p id="preview"></p>
    ${block?btn('restore','Remove block & restore pattern','undo'):''}`,
    block?'Save block':'Add block',()=>commit(false));
  const from=$('#from'), through=$('#through'), length=$('#length'), label=$('#label');
  for (const field of [from,through]) {field.min=plan.start;field.max=plan.end;}
  function proposal(remove) {
    const blocks=existing.filter(b=>b.id!==id);
    const types=[...plan.types];
    const type=$('#category').value||newType;
    const b={id,type,start:from.value,end:through.value,replace:all('.replacements :checked').map(el=>el.value)};
    if (!remove) {
      if (type===newType) types.push({id:type,name:label.value.trim(),starts:[],manual:true,span:1,sameRest:0});
      blocks.push(b);
    }
    const updated=buildCards({...plan,types,blocks});
    const locks=retainedLocks(updated);
    const lost=cards.filter(c=>plan.locks[c.id] && !locks[c.id]);
    let warning='';
    if (lost.length) {
      const owner=plan.locks[lost[0].id];
      // A single contained commitment may extend to the entire new block,
      // but only after the coordinator has reviewed the change.
      const transfer=!remove && lost.every(c=>plan.locks[c.id]===owner && b.start<=c.start && c.end<=b.end) &&
        !plan.off.some(o=>o.provider===owner && overlaps(o,b)) &&
        !updated.some(c=>locks[c.id]===owner && overlaps(c,b));
      if (transfer) locks['custom_'+id]=owner;
      warning=transfer?`Lock ${provider(owner).name} for this entire block? This replaces ${plural(lost.length,'lock')} and clears related exceptions.`:
        `This removes ${plural(lost.length,'lock')} and related exceptions. Continue?`;
    }
    const exceptions=(plan.exceptions||[]).filter(e=>!lost.some(c=>c.id===e.a || c.id===e.b));
    const totals=deck(types,plan.providers,updated);
    const change=totals.filter(t=>t.count || cards.some(c=>c.type===t.id))
      .map(t=>t.name+' · '+t.count).join(' / ');
    const error=totals.find(t=>t.error)?.error||'';
    return {changes:{types,blocks,locks,exceptions},warning,summary:`${cards.length} → ${plural(updated.length,'card')}  —  ${change}  ${error}  ${warning}`};
  }
  function commit(remove) {
    const {changes,warning}=proposal(remove);
    if (warning && !confirm(warning)) return;
    edit(changes);
    if (!remove) {month=from.value.slice(0,7);render();}
  }
  let chooseType=!block;
  function preview(event) {
    if (event?.target===through) length.value=day(through.value)-day(from.value)+1;
    else if ([from,length].includes(event?.target) && from.value && length.validity.valid) {
      through.value=date(day(from.value)+length.valueAsNumber-1);
    }
    if (event?.target===label || event?.target===$('#category')) chooseType=false;
    if (chooseType) {
      label.value=length.value==='7'?'Full week':length.value==='14'?'Two weeks':'Custom call';
      $('#category').value=plan.types.find(t=>t.name.toLowerCase()===label.value.toLowerCase())?.id||'';
    }
    label.disabled=$('#new-type').hidden=!!$('#category').value;
    try { $('#preview').textContent=proposal(false).summary; }
    catch (err) { $('#preview').textContent=err.message; }
  }
  if (block) $('[data-action="restore"]').onclick=()=>safely(()=>commit(true));
  $('dialog form').oninput=preview;
  preview();
}

function lockedPairs(locks) {
  const waived=new Set((plan.exceptions||[]).filter(e=>locks[e.a]===e.provider && locks[e.b]===e.provider).map(e=>pairKey(e.a,e.b)));
  const pairs=[], previous=new Map();
  for (const b of cards) {
    const id=locks[b.id];
    if (!id) continue;
    if (!previous.has(id)) previous.set(id,[]);
    for (const a of previous.get(id)) {
      const allowed=waived.size>0 && waived.has(pairKey(a.id,b.id));
      if (allowed || conflict(plan,a,b)) {
        pairs.push({a,b,provider:id,waived:allowed,rest:day(b.start)-day(a.end)-1});
      }
    }
    previous.get(id).push(b);
  }
  return pairs;
}
function exceptionsDialog(locks=plan.locks,cardId) {
  const pairs=lockedPairs(locks).filter(p=>!cardId || p.a.id===cardId || p.b.id===cardId);
  if (!pairs.length) return dialog('Lock exceptions','<p>There are no spacing conflicts between locked shifts. If you lock two shifts too close together, you can approve an exception for just that pair.</p>');
  const label=c=>`${esc(c.label)} · ${period(c)}`;
  dialog(cardId?'Review this lock':'Lock exceptions',`<p>Check a pair to waive spacing between these two locked shifts only. Time off, overlaps, card counts and all other spacing rules still apply.</p>
    <div class="pairs">${pairs.map(({a,b,provider:id,rest,waived})=>{
      const repeat=a.type===b.type?Math.max(plan.sameRest,a.sameRest):0;
      const note=rest<0?'Overlap · unlock one shift':plural(rest,'night')+' off · '+plan.minRest+' required'+
        (repeat?' · starts '+(day(b.start)-day(a.start))+' days apart, '+repeat+' required':'');
      return `<label class="switch"><input type="checkbox" ${waived?'checked':''} ${rest<0?'disabled':''}>
        <span><strong>${esc(provider(id).name)}</strong><br>${label(a)}<br>${label(b)}<br><small>${note}</small></span></label>`;
    }).join('')}</div>
    <p class="muted">Removing an exception keeps both locks. If they still conflict, unlock one shift to finish the schedule.</p>`,
    cardId?'Approve & lock':'Save exceptions',()=>{
      const keep=new Map((plan.exceptions||[]).map(e=>[pairKey(e.a,e.b),e]));
      all('.pairs input').forEach((field,i)=>{
        const {a,b,provider}=pairs[i], key=pairKey(a.id,b.id);
        if (field.checked) keep.set(key,{a:a.id,b:b.id,provider});
        else if (cardId) throw Error('Approve each listed exception to add this lock, or cancel and choose another provider.');
        else keep.delete(key);
      });
      edit({locks,exceptions:[...keep.values()]});
    });
}
function assignment(id,night) {
  const c=cards.find(c=>c.id===id), current=plan.locks[id]||plan.assignments[id];
  const absent=plan.off.filter(o=>overlaps(o,c));
  dialog(c.label,`<p class="subtitle">${period(c)} · ${plural(day(c.end)-day(c.start)+1,'night')}</p>
    <p>Lock a provider to this entire shift. The next shuffle will keep this assignment.</p>
    <div class="choices">${plan.providers.map(p=>{
      const unavailable=absent.some(o=>o.provider===p.id);
      const other=cards.filter(o=>o.id!==id && plan.locks[o.id]===p.id);
      const overlap=other.some(o=>overlaps(c,o));
      const clash=other.some(o=>conflict(plan,c,o));
      const note=unavailable?'Time off':overlap?'Overlap':plan.locks[id]===p.id?'Locked':clash?'Review rest':current===p.id?'Assigned':'';
      return `<button type="button" data-action="pin" data-card="${id}" data-id="${p.id}"
        ${unavailable||overlap?'disabled':''}>${badge(p)}<span>${esc(p.name)}</span><small>${note}</small>${icon('lock')}</button>`;
    }).join('')}</div>
    <div class="row wrap-actions">${plan.locks[id]?btn('unlock','Remove lock','close',`data-card="${id}"`):''}
      ${btn('block',c.blockId?'Edit block':'Make custom block','layers',`data-date="${night}" data-id="${c.blockId||''}" data-card="${id}"`)}
      ${btn('requests','Time off','off',`data-date="${night}"`)}</div>`);
}
function pin(cardId,id) {
  const c=cards.find(c=>c.id===cardId);
  if (plan.off.some(o=>o.provider===id && overlaps(o,c))) throw Error(provider(id).name+' has time off during this shift.');
  const other=cards.filter(o=>o.id!==cardId && plan.locks[o.id]===id);
  if (other.some(o=>overlaps(c,o))) throw Error('A provider cannot work overlapping shifts.');
  const locks={...plan.locks,[cardId]:id};
  if (other.some(o=>conflict(plan,c,o))) return exceptionsDialog(locks,cardId);
  edit({locks});
}
function requestsDialog(iso) {
  const off=[...plan.off];
  const url=new URL('./request.html',location.href);
  url.search=new URLSearchParams({start:plan.start,end:plan.end});
  dialog('Time off',`<div class="between share">
    <div><b>Collect requests</b><p class="muted">Send providers a <a href="${esc(url.href)}" target="_blank" rel="noopener">blank form</a> with just the schedule dates.</p></div>
    ${btn('copy-link','Copy link','link')}</div>
    <label>Provider<select id="off-provider"><option value="">Use names in imported text</option>${options(filter)}</select></label>
    <div class="fields">${dateInput('from','First night',iso||'',true)}${dateInput('until','Last night (optional)','',true)}</div>
    <details class="import" ${iso?'':'open'}><summary>Paste text or import CSV</summary>
      <label for="paste">One request per line, using YYYY-MM-DD dates</label>
      <textarea id="paste" rows="3" placeholder="${esc(plan.providers[0].name)}: ${plan.start} to ${plan.end}&#10;${esc(plan.providers[0].name)},${plan.start},${plan.end}"></textarea>
      <input type="file" id="csv-input" accept=".csv,.txt,.tsv"></details>
    ${btn('add-off','Add requests','plus')}
    <div id="off-list"></div>`,'Save time off',()=>{
    if ($('#from').value || $('#until').value || $('#paste').value.trim()) addRequests();
    edit({off});
  });
  function showList() {
    $('#off-list').innerHTML=`<h3>Requests (${off.length})</h3>`+off.map(o=>
      `<div class="request row">${badge(provider(o.provider))}<span>${esc(provider(o.provider).name)}</span>
      <small>${period(o)}${o.end<plan.start||o.start>plan.end?' · outside period':''}</small>${removeButton('Remove request')}</div>`).join('');
    all('.request .remove').forEach((b,i)=>b.onclick=()=>{off.splice(i,1);showList();});
  }
  function addRequests() {
    const from=$('#from').value, until=$('#until').value;
    if (until && !from) throw Error('Enter a first night.');
    const text=[$('#paste').value,from?from+(until?' to '+until:''):''].join('\n');
    const {requests,errors}=parseRequests(text,plan.providers,$('#off-provider').value);
    if (errors.length) throw Error(errors.slice(0,4).join(' '));
    for (const o of requests) {
      if (o.start<plan.start || o.end>plan.end) throw Error('Choose dates within '+period(plan)+'.');
      if (cards.some(c=>plan.locks[c.id]===o.provider && c.start<=o.end && c.end>=o.start))
        throw Error(provider(o.provider).name+' has a locked shift during '+period(o)+'. Remove the lock first.');
    }
    for (const o of requests) {
      if (!off.some(r=>r.provider===o.provider && r.start===o.start && r.end===o.end)) off.unshift(o);
    }
    for (const input of all('#paste,#from,#until,#csv-input')) input.value='';
    $('.dialog-error').textContent='';
    showList();
  }
  showList();
  $('[data-action="copy-link"]').onclick=async event=>{
    const button=event.currentTarget;
    try { await navigator.clipboard.writeText(url.href); button.textContent='Copied'; }
    catch { prompt('Copy this form link',url.href); }
  };
  $('[data-action="add-off"]').onclick=()=>safely(addRequests);
  $('#csv-input').onchange=async e=>{
    const file=e.target.files[0], paste=$('#paste');
    if (!file) return;
    if (file.size>512000) { $('.dialog-error').textContent='Choose a file under 500 KB.'; return; }
    paste.value+=(paste.value?'\n':'')+await file.text();
  };
}

function download(content,extension,mime,prefix='call') {
  const url=URL.createObjectURL(new Blob([content],{type:mime+';charset=utf-8'}));
  const a=document.createElement('a');
  a.href=url;
  a.download=prefix+'-'+plan.start+'_'+plan.end+'.'+extension;
  a.click();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
}
function exportSchedule(format) {
  if (!Object.keys(plan.assignments).length || job) throw Error('Finish a shuffle before exporting a schedule.');
  audit(plan,cards,plan.assignments);
  if (format==='print') return window.print();
  if (format==='daily-csv') return download(dailyCSV(plan,cards),'csv','text/csv','daily-coverage');
  if (format==='stats-csv') return download(statsCSV(plan,scheduleStats(plan,cards)),'csv','text/csv','statistics');
  if (format==='stats' || format==='summary') {
    return showReport(format,{plan,cards,dialog,modal,esc,period,download});
  }
  const rows=cards.map(c=>({...c,type:c.label,provider:provider(plan.assignments[c.id]).name,locked:!!plan.locks[c.id]}));
  if (format==='ics') download(scheduleICS(rows),format,'text/calendar');
  if (format==='csv') download(scheduleCSV(rows),format,'text/csv');
}
$('#project').onchange=async event=>{
  const file=event.target.files[0];
  if (!file) return;
  event.target.value='';
  try {
    if (file.size>2000000) throw Error('Choose a project file under 2 MB.');
    const next=JSON.parse(await file.text());
    validate(next);
    if (plan.demo || confirm('Replace the current schedule with the selected project?')) setPlan(next,{reset:true});
  } catch (error) { problem('Could not open project. '+error.message); }
};
function help() {
  dialog('How it works',`<div class="help">
    <h3>Start with the calendar</h3>
    <p>Use File → New schedule. Each card is one assignment, even if it covers several nights. Set your dates and patterns under Shift rules. The counts cover the whole period.</p>
    <h3>Deal the cards</h3>
    <p>Set exact counts under Providers, or let the solver split each shift type as evenly as possible. Click a shift or drag a name onto it to lock a holiday. Use Time off to collect and import requests.</p>
    <h3>Mix full weeks and shorter shifts</h3>
    <p>Choose the alternating pattern or turn on Two-week pattern in Shift rules to set starts in weeks A and B. Use Add block for a one-time run of 1–14 nights. Choose which recurring shifts it replaces and which type gets the card. Select any night in a custom block to edit or remove it.</p>
    <p>Two separate locked shifts can have a spacing exception. Select the provider, check the exact pair and approve. Review these under Shift deck → Lock exceptions. Unlocking either shift clears the exception. Maximize skips approved pairs.</p>
    <h3>Shuffle and review</h3>
    <p>Changes that invalidate a schedule trigger a new shuffle. The solver checks every card against time off, locks, quotas, and spacing. With Maximize on it tries to make the shortest break as long as possible.</p>
    <p>This project allows up to ${plural(searchBudget(plan).seconds,'second')} per shuffle. Set 1–300 seconds in Shift rules. The default is 5 seconds. You can cancel a search at any time. If time runs out, another shuffle may still find a schedule.</p>
    <p>Only configured shifts are covered. Check handoffs at both ends of the period, particularly partial blocks. This planner works in call nights, without clock times.</p>
    <h3>Review a conflict</h3>
    <p>Choose Shift deck → Repair settings, or Suggest changes on a draft. Select No additional providers to use just your current roster. Protect all locked shifts or quotas, or choose individual ones. Protect both locks to preserve a spacing exception. Automatic quotas keep sharing the remaining work.</p>
    <p>Save settings keeps your choices with the project. Find suggestions tries them first. Uncheck edits to preview just the remaining changes. Choose Find another solution to protect unchecked locks and quotas and search again. Declining relief staff caps additions at the number left checked.</p>
    <p>Back to choices lets you reconsider. Applying a repair saves your initial settings. Further rejections last for this review. Undo restores the previous project. Try File → Conflict example.</p>
    <h3>Print and export</h3>
    <p>Choose Export → One-page calendar for the entire period. Print it in landscape, save as PDF or download the calendar as an SVG image. Choose a single shift type for a simpler view. Print this month keeps the monthly detail.</p>
    <p>View statistics shows requests met and days off between shifts for each provider and the team. Download Statistics CSV for counts by shift type. Daily coverage CSV has one row per date. Schedule CSV and Calendar (.ics) have one entry per card.</p>
    <h3>Keep a copy</h3>
    <p>The schedule stays in this tab. File → Save project includes all requests and locks. Statistics include request counts. Exports omit time-off dates. Keep downloaded files private and avoid patient information.</p>
    ${btn('new','New schedule','plus')}</div>`);
}
document.addEventListener('click',event=>{
  const button=event.target.closest('[data-action]');
  for (const el of all('.files details[open]')) if (!el.contains(event.target)||button) el.open=false;
  if (!button) return;
  const {action,id,card,date:iso}=button.dataset;
  safely(()=>{
    switch(action) {
      case 'new': return newPlan();
      case 'setup': return setup();
      case 'block': return blockDialog(id,iso,card);
      case 'blocks': return blocksDialog();
      case 'exceptions': return exceptionsDialog();
      case 'calendar': filter='';return render();
      case 'providers': return providersDialog();
      case 'requests':
        if (button.classList.contains('absent')) {
          requestsDialog();
          const i=plan.off.findIndex(o=>o.start<=iso && o.end>=iso);
          all('.request')[i]?.scrollIntoView({block:'center'});
          return;
        }
        return requestsDialog(iso);
      case 'shuffle': return shuffle();
      case 'repair-settings':
        if (!job) return editRepairSettings({plan,cards,dialog,modal,esc,period,saveSettings});
        return;
      case 'suggest':
        if (!job) return reviewRepairs({plan,cards,dialog,modal,esc,period,plural,saveSettings,apply:next=>{
          setPlan(next);
          if (Object.keys(next.assignments).length) toast('Schedule verified and applied. Undo restores the previous project.');
          else problem('Selected changes saved to the draft. More changes may be needed.',true);
        }});
        return;
      case 'prev': return stepMonth(-1);
      case 'next': return stepMonth(1);
      case 'filter': filter=filter===id?'':id;return render();
      case 'assign': return assignment(card,iso);
      case 'pin': return pin(card,id);
      case 'unlock': {
        const locks={...plan.locks};
        delete locks[card];
        return edit({locks});
      }
      case 'close': return modal.close();
      case 'undo': if (history.length) setPlan(history.pop(),{undo:true});return;
      case 'sample': case 'mixed-sample':
        if (confirm('Replace the current schedule with the example?')) setPlan(action==='sample'?sample():mixedSample(),{reset:true,solve:true});
        return;
      case 'repair-sample': {
        if (!confirm('Replace the current schedule with a fictional example that has conflicting locks?')) return;
        const example=sample();
        example.locks['night_2027-01-04']='p0';
        example.locks['night_2027-01-20']='p1';
        return setPlan(example,{reset:true,solve:true});
      }
      case 'help': return help();
      case 'open': return $('#project').click();
      case 'save': return download(JSON.stringify(plan,null,2),'json','application/json');
      case 'summary': case 'stats': case 'stats-csv': case 'daily-csv':
      case 'csv': case 'ics': case 'print': return exportSchedule(action);
    }
  });
});
document.addEventListener('keydown',e=>{
  if (e.key==='Escape') for (const el of all('.files details[open]')) el.open=false;
});
let dragging;
document.addEventListener('dragstart',e=>{
  const btn=e.target.closest('[draggable=true]');
  if (!btn) return;
  dragging=btn.dataset.id;
  e.dataTransfer.setData('text/plain',dragging);
  e.dataTransfer.effectAllowed='copy';
});
document.addEventListener('dragover',e=>{
  const target=e.target.closest('.card');
  if (dragging && target) {
    e.preventDefault();
    target.classList.add('hover');
  }
});
document.addEventListener('dragleave',e=>e.target.closest('.card')?.classList.remove('hover'));
document.addEventListener('dragend',()=>{
  dragging=null;
  for (const el of all('.card.hover')) el.classList.remove('hover');
});
document.addEventListener('drop',e=>{
  const target=e.target.closest('.card');
  if (!target || !dragging) return;
  e.preventDefault();
  target.classList.remove('hover');
  safely(()=>pin(target.dataset.card,dragging));
  dragging=null;
});

try {
  plan=JSON.parse(sessionStorage.getItem(storageKey));
  cards=validate(plan);
} catch {
  plan=sample();
  cards=validate(plan);
}
month=plan.start.slice(0,7);
render();
if (plan.demo && !Object.keys(plan.assignments).length) shuffle(true);
