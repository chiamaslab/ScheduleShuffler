import {buildCards, validate, sample, deck, audit, presets, date, day, days, weekday, conflict} from './model.js';
import {parseRequests, scheduleCSV, scheduleICS} from './exchange.js';
import {icon} from './icons.js';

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
const shiftIcon = t => t.starts.every(d=>d>=4) ? 'sun' : t.span===1 ? 'moon' : 'layers';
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
function problem(message='') { $('#notice').textContent=message; }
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
  const next = {...plan,...changes,assignments:{},demo:false};
  // Keep valid assignments for edits like a name change or locking a current card.
  try {
    const current = {...next,assignments:plan.assignments};
    validate(current);
    if (plan.maximize === next.maximize) next.assignments = current.assignments;
  } catch { /* Changed constraints require a fresh schedule. */ }
  setPlan(next,{solve:auto && !Object.keys(next.assignments).length});
}
function shuffle(example=false) {
  if (job) { stopJob(); render(); toast('Search canceled.'); return; }
  problem();
  const invalid = totals.find(t=>t.error);
  if (invalid) return problem(invalid.error);
  const worker = new Worker(new URL('./worker.js',import.meta.url),{type:'module'});
  job = {worker,timer:setTimeout(()=>finish({message:'Search stopped after 8 seconds. Try again or adjust the rules.'}),8000)};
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
        lastStatus = plan.maximize ? (result.optimal ? 'Best possible spacing' : 'Time limit reached, spacing may improve') : '';
        if (!example) toast([result.message,gap == null?'':plural(gap,'night')+' off or more.'].join(' '));
      } catch (err) { problem('Schedule failed verification. '+err.message); }
    } else {
      problem((result.status==='infeasible'?'No solution. ':'')+result.message);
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
        const tip = (p?p.name:'Unassigned')+' · '+c.label+' · '+period(c)+(locked?' · Locked':'');
        body += `<button class="card ${p?shade(id):'empty'} ${filter&&filter!==id?'fade':''}" data-action="assign"
          data-card="${c.id}" data-date="${iso}" title="${esc(tip)}" aria-label="${esc(tip)}">
          <span class="who"><span>${p?esc(p.name):'Assign'}</span>${locked?icon('lock'):''}</span>
          <span class="shift">${icon(shiftIcon(t))}<span>${esc(c.label)}</span></span>
          <span class="compact">${p?esc(initial(p.name)):'+'}${locked?icon('lock'):''}</span></button>`;
      }
    }
    body+='</div>';
  }
  $('#grid').innerHTML=body;
  const gap = filled ? audit(plan,cards,owned) : null;
  const uncovered = day(plan.end)-day(plan.start)+1 -
    new Set(cards.flatMap(c=>Array.from({length:day(c.end)-day(c.start)+1},(_,i)=>day(c.start)+i))).size;
  $('#coverage').innerHTML=`<strong class="row ${filled?'good':''}">${icon(filled?'complete':'clock')}
    ${job?'Finding a schedule…':filled?filled+' of '+cards.length+' cards assigned':'Draft · '+plural(cards.length,'card')}</strong>
    <span class="row">${icon('lock')}${pins} locked</span>
    ${gap==null?'':`<span class="row">${icon('moon')}${plural(gap,'night')} off at minimum</span>`}
    ${uncovered?`<span class="warning">${plural(uncovered,'night')} without shifts</span>`:''}
    <span>${lastStatus}</span>`;
  const panelTitle = (title,action) => `<div class="between panel-title"><h2>${title}</h2>
    <button data-action="${action}" class="link">${icon('edit')}Edit</button></div>`;
  $('#roster').innerHTML=panelTitle('Providers','providers')+
    `<div class="between eyebrow"><span>Name</span><span>Cards</span></div>
      <div class="people">`+plan.providers.map(p=>{
        const mine = cards.filter(c=>owned[c.id]===p.id);
        const byType = totals.map(t=>t.name+' · '+mine.filter(c=>c.type===t.id).length).join('\n');
        return `<button draggable="true" data-action="filter" data-id="${p.id}" aria-pressed="${filter===p.id}"
          title="${esc(p.name+'\n'+byType)}">${badge(p)}<span>${esc(p.name)}</span><b>${mine.length}</b></button>`;
      }).join('')+`</div><p class="hint">Select to highlight, or drag a name onto a shift to lock it.</p>`;
  $('#deck').innerHTML=panelTitle('Shift deck','setup')+
    totals.map(t=>`<div class="metric">${icon(shiftIcon(t))}<span>${esc(t.name)}</span><b>${t.count}</b></div>`).join('')+
    `<div class="metric sum">${icon('layers')}<span>Total cards</span><b>${cards.length}</b></div>
      <hr><button data-action="setup" class="link rule">${icon('sliders')}${plural(plan.minRest,'night')} off required${plan.maximize?' · Maximize':''}</button>`;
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
    <label class="switch"><input type="checkbox" id="max" ${base.maximize?'checked':''}>Maximize time between shifts</label></div>`;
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
    setPlan({...rules(),providers,types,version:1,off:[],locks:{},assignments:{},sameRest:0},{reset:true,solve:true});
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
function previewDeck(types) {
  const next=buildCards({...rules(),types});
  const counts=types.map(t=>t.name+' · '+next.filter(c=>c.type===t.id).length);
  return plural(next.length,'card')+'   —   '+counts.join('  /  ');
}
function setup() {
  dialog('Shift rules',`${dates(plan)}
    <label>Load a pattern<select id="pattern"><option value="">Current rules</option>${presetOptions}</select></label>
    <p class="muted">Each selected weekday starts one card. A block stays with one provider. Blocks crossing the date limits are clipped to this period.</p>
    <div id="types"></div>
    ${btn('add-type','Add shift type','plus')}
    <p id="preview"></p>
    ${restFields(plan)}
    <p class="muted">Rest counts full nights between blocks. “Repeat after” is the minimum number of days between starts of the same type. Use 0 for no extra spacing.</p>`,
  'Apply rules',()=>{
    const types = readTypes();
    const updated = buildCards({...rules(),types});
    const locks = Object.fromEntries(Object.entries(plan.locks).filter(([id])=>{
      const old=cards.find(c=>c.id===id), next=updated.find(c=>c.id===id);
      return next && old.start===next.start && old.end===next.end;
    }));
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
    if ((removed || count) && !confirm(`Changing the pattern removes ${plural(count,'lock')} and ${plural(removed,'fixed quota')}. Continue?`)) return;
    edit({...rules(),types,locks,providers});
  },true);
  function addType(t) {
    const div=document.createElement('div');
    div.className='type';
    div.dataset.id=t.id;
    div.innerHTML=`<div class="type-row"><label>Shift name<input type="text" maxlength="60" value="${esc(t.name)}" required></label>
      <label>Nights<input type="number" min="1" max="7" value="${t.span}" required></label>
      <label>Repeat after (days)${numberInput('Repeat after',t.sameRest)}</label>
      ${removeButton('Remove shift type')}</div>
      <div class="day-picks" role="group" aria-label="Starts on">${days.map((d,i)=>`<label>
        <input type="checkbox" value="${i}" ${t.starts.includes(i)?'checked':''}><span>${d}</span></label>`).join('')}</div>`;
    div.querySelector('.remove').onclick=()=>{div.remove();preview();};
    $('#types').append(div);
  }
  function readTypes() {
    return all('.type').map(div=>{
      const [name,span,sameRest]=div.querySelectorAll('input');
      const starts=Array.from(div.querySelectorAll(':checked')).map(field=>Number(field.value));
      return {id:div.dataset.id,name:name.value.trim(),span:span.valueAsNumber,sameRest:sameRest.valueAsNumber,starts};
    });
  }
  function preview() {
    try { $('#preview').textContent=previewDeck(readTypes()); }
    catch (err) { $('#preview').textContent=err.message; }
  }
  function loadTypes() {
    $('#types').replaceChildren();
    (presets[$('#pattern').value]?.types||plan.types).forEach(addType);
    preview();
  }
  loadTypes();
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
function assignment(id,night) {
  const c=cards.find(c=>c.id===id), current=plan.locks[id]||plan.assignments[id];
  const absent=plan.off.filter(o=>o.start<=c.end && o.end>=c.start);
  dialog(c.label,`<p class="subtitle">${period(c)} · ${plural(day(c.end)-day(c.start)+1,'night')}</p>
    <p>Lock a provider to this entire shift. The next shuffle will keep this assignment.</p>
    <div class="choices">${plan.providers.map(p=>{
      const unavailable=absent.some(o=>o.provider===p.id);
      const clash=cards.some(other=>other.id!==id && plan.locks[other.id]===p.id && conflict(plan,c,other));
      const note=unavailable?'Time off':clash?'Rest conflict':current===p.id?(plan.locks[id]?'Locked':'Assigned'):'';
      return `<button type="button" data-action="pin" data-card="${id}" data-id="${p.id}"
        ${unavailable||clash?'disabled':''}>${badge(p)}<span>${esc(p.name)}</span><small>${note}</small>${icon('lock')}</button>`;
    }).join('')}</div>
    <div class="row wrap-actions">${plan.locks[id]?btn('unlock','Remove lock','close',`data-card="${id}"`):''}
      ${btn('requests','Time off','off',`data-date="${night}"`)}</div>`);
}
function pin(cardId,id) {
  const c=cards.find(c=>c.id===cardId);
  if (plan.off.some(o=>o.provider===id && o.start<=c.end && o.end>=c.start)) throw Error(provider(id).name+' has time off during this shift.');
  if (cards.some(other=>other.id!==cardId && plan.locks[other.id]===id && conflict(plan,c,other))) throw Error('This would conflict with another locked shift. Check spacing.');
  edit({locks:{...plan.locks,[cardId]:id}});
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

function download(content,extension,mime) {
  const url=URL.createObjectURL(new Blob([content],{type:mime+';charset=utf-8'}));
  const a=document.createElement('a');
  a.href=url;
  a.download='call-'+plan.start+'_'+plan.end+'.'+extension;
  a.click();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
}
function exportSchedule(format) {
  if (!Object.keys(plan.assignments).length || job) throw Error('Finish a shuffle before exporting a schedule.');
  audit(plan,cards,plan.assignments);
  const rows=cards.map(c=>({...c,type:c.label,provider:provider(plan.assignments[c.id]).name,locked:!!plan.locks[c.id]}));
  if (format==='print') window.print();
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
    <h3>Shuffle and review</h3>
    <p>Changes that invalidate a schedule trigger a new shuffle. The solver checks every card against time off, locks, quotas, and spacing. Each search runs for up to five seconds. With Maximize on it tries to make the shortest break as long as possible.</p>
    <p>Only configured shifts are covered. Check handoffs at both ends of the period, particularly partial blocks. This planner works in call nights, without clock times.</p>
    <h3>Keep a copy</h3>
    <p>The schedule stays in this tab. File → Save project includes all requests and locks. Exports include assignments only. Keep downloaded files private and avoid patient information.</p>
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
      case 'sample':
        if (confirm('Replace the current schedule with the example?')) setPlan(sample(),{reset:true,solve:true});
        return;
      case 'help': return help();
      case 'open': return $('#project').click();
      case 'save': return download(JSON.stringify(plan,null,2),'json','application/json');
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
