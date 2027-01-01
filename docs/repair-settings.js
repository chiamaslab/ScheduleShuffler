import {repairProtections,withRepairSettings} from './repair-plan.js'
import {icon} from './icons.js'

// The form edits a copy. A canceled search never writes these selections
// back to the live project. The caller commits only on Save or Apply.
export function editRepairSettings({plan,cards,dialog,modal,esc,period,saveSettings,find}) {
  const $=s=>modal.querySelector(s)
  const people=new Map(plan.providers.map(p=>[p.id,p.name]))
  const paired=new Set((plan.exceptions||[]).flatMap(e=>[e.a,e.b]))
  const keep=repairProtections(plan)
  const locks=cards.filter(c=>plan.locks[c.id]).map(c=>({
    key:c.id,title:people.get(plan.locks[c.id])+' · '+c.label,
    detail:period(c)+(paired.has(c.id)?' · Approved exception':''),
    special:paired.has(c.id)
  }))
  const quotas=plan.providers.flatMap(p=>plan.types.map(t=>({
    key:p.id+'|'+t.id,title:p.name+' · '+t.name,
    detail:p.quotas[t.id]==null?'Automatic':p.quotas[t.id]===0?'0 · Excluded':String(p.quotas[t.id]),
    special:p.quotas[t.id]===0
  })))
  function group(id,label,description,items,special) {
    return `<div class="protect-group" id="protect-${id}">
      <label class="switch"><input type="checkbox" class="protect-all">${label}</label>
      <p class="muted">${description}</p>
      ${items.length?`<details>
        <summary>${icon('down')}Choose individually <span class="protect-count"></span></summary>
        <div class="between protect-tools">
          ${items.some(item=>item.special)?`<button type="button" class="link protect-special">${special}</button>`:'<span></span>'}
          <button type="button" class="link protect-clear">Clear</button>
        </div>
        <div class="protect-list">${items.map(item=>`<label class="switch">
          <input type="checkbox" value="${esc(item.key)}"><span>${esc(item.title)} <small>${esc(item.detail)}</small></span>
        </label>`).join('')}</div>
      </details>`:'<small>No locked shifts yet.</small>'}
    </div>`
  }
  dialog('Repair settings',`<div id="repair-settings">
    <p>Check what must stay fixed. Dates, coverage, time off and spacing are always protected.</p>
    <div class="protect-group">
      <label class="switch"><input type="checkbox" id="no-relief" ${keep.maxRelief===0?'checked':''}>No additional providers</label>
      <p class="muted">Use only the ${plan.providers.length} ${plan.providers.length===1?'provider':'providers'} already on this roster.</p>
    </div>
    ${group('locks','Protect all locked shifts','Keep preassigned providers on their shifts.',locks,'Protect exception pairs')}
    ${group('quotas','Protect all quotas','Keep exact counts and exclusions. Automatic shares can still vary.',quotas,'Protect zero quotas')}
    <p class="muted">${find?'Search without changing the project. Apply a repair or save settings to keep these choices.':'These settings guide repair suggestions. You can still edit the schedule manually.'}</p>
    </div>`,find?'Find suggestions':'Save settings',()=>submit(find || saveSettings),true)

  function connect(id,items,selected) {
    const container=$('#protect-'+id)
    const all=container.querySelector('.protect-all')
    const boxes=Array.from(container.querySelectorAll('.protect-list input'))
    const tally=container.querySelector('.protect-count')
    boxes.forEach(box=>box.checked=selected.has(box.value))
    let whole=plan.repairSettings?.[id]==='all'
    function refresh() {
      const n=boxes.filter(box=>box.checked).length
      all.checked=whole
      all.indeterminate=!whole && n>0
      if (tally) tally.textContent=`${n} of ${boxes.length} protected`
    }
    function select(value) {
      whole=value
      boxes.forEach(box=>box.checked=value)
      refresh()
    }
    all.onchange=()=>select(all.checked)
    if (boxes.length) {
      container.querySelector('.protect-clear').onclick=()=>select(false)
      container.querySelector('.protect-list').onchange=()=>{whole=false;refresh()}
      const special=container.querySelector('.protect-special')
      if (special) special.onclick=()=>{
        boxes.forEach((box,i)=>{if (items[i].special) box.checked=true})
        refresh()
      }
    }
    refresh()
    return ()=>whole?'all':boxes.filter(box=>box.checked).map(box=>box.value)
  }
  const lockValues=connect('locks',locks,keep.keepLocks)
  const quotaValues=connect('quotas',quotas,keep.keepQuotas)
  function submit(action) {
    action(withRepairSettings(plan,{noRelief:$('#no-relief').checked,locks:lockValues(),quotas:quotaValues()}))
  }
  if (find) {
    $('.dialog-foot').insertAdjacentHTML('afterbegin','<button type="button" class="btn" id="save-protections">Save settings</button>')
    $('#save-protections').onclick=()=>submit(saveSettings)
  }
}
