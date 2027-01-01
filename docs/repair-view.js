import {changedPlan,keepRejected,repairProtections,respectsChoices} from './repair-plan.js'
import {editRepairSettings} from './repair-settings.js'
import {audit,searchBudget,day} from './model.js'
import {icon} from './icons.js'

const titles = {
  locks:'Release locks', quotas:'Adjust quotas', staff:'Add relief staff', combined:'Release locks and adjust quotas'
}
const proof = {
  locks:'Fewest permitted lock releases with quotas fixed',
  quotas:'Fewest permitted quota edits with locks fixed',
  staff:'Minimum additional staff with locks fixed'
}

// The live project is read-only until Apply. Each revision checks the exact
// selection in a fresh worker, discarding late answers from older selections.
export function reviewRepairs({plan,cards,dialog,modal,esc,period,plural,apply,saveSettings}) {
  const $=s=>modal.querySelector(s)
  const budget=searchBudget(plan)
  const owner=id=>plan.providers.find(p=>p.id===id)
  const byCard=new Map(cards.map(c=>[c.id,c]))
  let worker,timer,ready
  function stop() {
    clearTimeout(timer)
    worker?.terminate()
    worker=null
  }
  modal.addEventListener('close',stop,{once:true})
  function run(input,checkOnly,done,protections) {
    stop()
    const task=new Worker(new URL('./repair-worker.js',import.meta.url),{type:'module'})
    worker=task
    function finish(result) {
      if (!modal.open || worker!==task) return
      stop()
      try {done(result)}
      catch (e) { $('.dialog-error').textContent=e.message }
    }
    task.onmessage=event=>finish(event.data)
    task.onerror=()=>finish({status:'error',message:'Could not load the repair search. Reload the page and try again.'})
    timer=setTimeout(()=>finish({status:'timeout'}),budget.watchdogMs)
    task.postMessage({plan:input,checkOnly,protections})
  }
  const dismiss='<button type="button" class="btn" data-action="close">Cancel</button>'
  function configure() {
    stop()
    ready=null
    editRepairSettings({plan,cards,dialog,modal,esc,period,saveSettings,find:next=>{
      plan=next
      search(repairProtections(plan),configure)
    }})
  }
  function protectionsPanel(keep,back) {
    const lines=[]
    for (const id of keep.keepLocks) {
      const c=byCard.get(id)
      lines.push(`Keep ${owner(plan.locks[id]).name} · ${c.label} · ${period(c)}`)
    }
    for (const key of keep.keepQuotas) {
      const [id,t]=key.split('|')
      const p=owner(id), type=plan.types.find(x=>x.id===t)
      lines.push(`Keep ${p.name} · ${type.name} · ${p.quotas[t]??'Automatic'}`)
    }
    if (Number.isFinite(keep.maxRelief)) lines.push(keep.maxRelief ?
      'Allow at most '+plural(keep.maxRelief,'additional provider') : 'No additional providers')
    const list=`<ul>${lines.map(line=>`<li>${esc(line)}</li>`).join('')}</ul>`
    const link=`<button class="link" type="button" id="repair-back">${back===configure?'Edit settings':'Back to choices'}</button>`
    if (!lines.length) return `<div class="between"><span>Standard repair settings</span>${link}</div>`
    return `<div id="repair-kept"><div class="between"><strong>${plural(lines.length,'protected setting')}</strong>${link}</div>
      ${lines.length>4?`<details><summary>Show protections</summary>${list}</details>`:list}</div>`
  }
  function search(keep,back) {
    ready=null
    const title=back===configure?'Suggest changes':'Finding another solution'
    const panel=protectionsPanel(keep,back)
    dialog(title,`${panel}<p role="status">Checking locks, quotas and staffing for up to ${plural(budget.seconds,'second')}…</p>
      <p class="muted">Your calendar, time off and spacing rules stay fixed.</p>${dismiss}`)
    $('#repair-back').onclick=back
    run(plan,false,result=>{
      if (result.status==='suggestions') return show(result,keep,back)
      if (result.status==='solved') {
        const next={...plan,assignments:result.assignments}
        audit(plan,cards,next.assignments)
        return dialog('No changes needed','<p>All shifts can be assigned with the current settings.</p>',
          'Use this schedule',()=>apply(next))
      }
      const text=result.status==='timeout'
        ? 'Search timed out. A solution may still exist. Try a longer search in Shift rules.'
        : result.message || 'No verified option was found within this search. Other repairs may exist. Review the settings or increase the time limit in Shift rules.'
      const heading=result.status==='blocked'?'Protected settings conflict':'No alternative found'
      const reason=result.status==='unknown' && result.reason?`<p class="repair-reason">${esc(result.reason)}</p>`:''
      dialog(heading,`${panel}${reason}<p id="repair-message" role="status">${esc(text)}</p>${dismiss}`)
      $('#repair-back').onclick=back
    },keep)
  }
  configure()
  function describe(c) {
    if (c.kind==='provider') return [`Add ${c.name}`,'Placeholder · confirm availability before using this schedule.']
    if (c.kind==='quota') {
      const p=owner(c.provider)
      const name=plan.types.find(t=>t.id===c.type).name
      const from=p.quotas[c.type]
      const warning=from===0?' · Confirm eligibility for this shift type.':''
      return [p.name+' · '+name,`Cards  ${from??'Automatic'} → ${c.value??'Automatic'}${warning}`]
    }
    const card=byCard.get(c.card)
    return ['Release '+owner(plan.locks[c.card]).name+' · '+card.label, period(card)]
  }
  function show(result,keep,back,selected=0,unchecked=[]) {
    stop()
    const {reason,options}=result
    if (options.some(o=>!respectsChoices(o.changes,keep))) throw Error('A protected setting would change.')
    const names=options.map((o,i)=>{
      const title=o.balanced ? (o.scope==='staff'?'Relief staff and automatic quotas':'Use automatic quotas') : titles[o.scope]
      const dates=o.scope==='locks' ? ' · '+o.changes.map(c=>byCard.get(c.card).start).join(', ') : ''
      return `${i+1}. ${title} · ${plural(o.changes.length,'change')}${dates}`
    })
    dialog(back===configure?'Suggested changes':'Alternative changes',`${protectionsPanel(keep,back)}
      <p class="repair-reason">${esc(reason)}</p>
      <label ${options.length===1?'hidden':''}>Compare verified options
       <select id="repair-option">${names.map((name,i)=>`<option value="${i}">${esc(name)}</option>`).join('')}</select></label>
      <div class="between"><h3 id="repair-heading"></h3><button type="button" class="link" id="toggle-changes"></button></div>
      <div id="repair-edits"></div>
      <div id="repair-result" role="status"></div>
      <p class="muted" id="repair-help"></p>`,
      'Apply changes',()=>{
        if (!ready) return
        if (!Object.keys(ready.assignments).length &&
          !confirm('This selection has no verified schedule. Save just these edits as an unassigned draft?')) return
        apply(ready)
      },true)
    if (back) $('#repair-back').onclick=back
    const choose=$('#repair-option'), list=$('#repair-edits'), status=$('#repair-result')
    const submit=$('button[type=submit]'), toggle=$('#toggle-changes')
    submit.insertAdjacentHTML('afterend','<button class="btn" type="button" id="repair-next">Find another solution</button>')
    const nextButton=$('#repair-next')
    choose.value=String(selected)
    const fields=()=>Array.from(list.querySelectorAll('input'))
    const option=()=>options[Number(choose.value)]
    nextButton.onclick=()=>{
      const index=Number(choose.value), proposed=option().changes
      const rejected=fields().flatMap((el,i)=>el.checked?[]:[i])
      if (!rejected.length) return
      const updated=keepRejected(keep,proposed,rejected.map(i=>proposed[i]))
      search(updated,()=>show(result,keep,back,index,rejected))
    }
    function draw(excluded=[]) {
      const o=option()
      list.innerHTML=o.changes.map((c,i)=>{
        const [what,detail]=describe(c)
        return `<label class="switch"><input type="checkbox" ${excluded.includes(i)?'':'checked'}><span>${esc(what)}<br><small>${esc(detail)}<span class="replacement"></span></small></span></label>`
      }).join('')
      update()
    }
    function update() {
      stop()
      ready=null
      submit.disabled=true
      submit.textContent='Apply changes'
      $('.dialog-error').textContent=''
      const o=option(), checks=fields()
      const changes=o.changes.filter((c,i)=>checks[i].checked)
      const all=changes.length===checks.length
      nextButton.hidden=all
      nextButton.classList.toggle('primary',!all)
      submit.classList.toggle('primary',all)
      submit.hidden=!changes.length
      const declinedStaff=o.changes.some((c,i)=>c.kind==='provider' && !checks[i].checked)
      const limit=changes.filter(c=>c.kind==='provider').length
      $('#repair-help').textContent=all
        ? 'Uncheck edits to keep those settings and search again. Coverage, time off and spacing stay fixed.'
        : 'The next search preserves unchecked locks and quotas. Checked changes remain optional.'+
          (declinedStaff?' Allow at most '+plural(limit,'additional provider')+'.':'')
      toggle.textContent=all?'Clear all':'Select all'
      const replacements=list.querySelectorAll('.replacement')
      for (const el of replacements) el.textContent=''
      $('#repair-heading').textContent=!all ? `${changes.length} of ${checks.length} changes selected` :
        o.proven ? proof[o.scope]+(o.scope==='staff' && changes.some(c=>c.kind==='quota')?' · fewest quota edits at this staffing level':'') :
        o.balanced ? 'Automatic allocation · minimum unproven' : 'Verified option · minimum unproven'
      status.className=''
      if (!changes.length) {
        status.textContent='All edits declined. Search again or select a change to preview it.'
        return
      }
      const next=changedPlan(plan,changes)
      const removed=(plan.exceptions?.length||0)-(next.exceptions?.length||0)
      const effects=removed?`<p>Releasing these locks also removes ${plural(removed,'linked exception')}.</p>`:''
      function preview(result) {
        if (result.status==='error') {
          status.textContent=result.message
          return
        }
        if (result.status==='solved') {
          const assignments=result.assignments
          const gap=audit(next,cards,assignments)
          o.changes.forEach((c,i)=>{
            if (!checks[i].checked || c.kind!=='unlock') return
            const p=next.providers.find(p=>p.id===assignments[c.card])
            replacements[i].textContent=' · Covered by '+p.name
          })
          const workload=next.providers.map(p=>{
            const mine=cards.filter(c=>assignments[c.id]===p.id)
            return {name:p.name,count:mine.length,nights:mine.reduce((sum,c)=>sum+day(c.end)-day(c.start)+1,0)}
          })
          const low=Math.min(...workload.map(p=>p.count)), high=Math.max(...workload.map(p=>p.count))
          const waivers=next.exceptions?.length||0
          status.className='verified'
          const coverage=cards.length===1?'1 card covered':`All ${cards.length} cards covered`
          const loads=low===high?plural(low,'card'):`${low}–${high} cards`
          status.innerHTML=`<strong class="row">${icon('complete')}${coverage}</strong>
            <p>${loads} per provider${gap===null?'':' · '+plural(gap,'night')+' off at minimum'+(waivers?' outside exceptions':'')}</p>
            ${effects}
            <details><summary>Preview provider totals</summary>
              <table><thead><tr><th>Provider</th><th>Cards</th><th>Nights</th></tr></thead>
              <tbody>${workload.map(w=>`<tr><td>${esc(w.name)}</td><td>${w.count}</td><td>${w.nights}</td></tr>`).join('')}</tbody></table>
            </details>${next.maximize?'<p>Shuffle after applying to optimize spacing.</p>':''}`
          ready={...next,assignments}
          submit.textContent='Apply & schedule'
          submit.classList.add('primary')
          nextButton.classList.remove('primary')
        } else {
          const msg=result.status==='timeout'?'The selection timed out. It may still work.':result.message
          status.className='unverified'
          status.innerHTML=`<strong>Selection has no verified schedule</strong><p>${esc(msg)}</p>${effects}
            <p>Search again or save the checked edits to a draft.</p>`
          submit.textContent='Save edits to draft'
          ready=next
        }
        submit.disabled=false
      }
      if (all) preview({status:'solved',assignments:o.assignments})
      else {
        status.textContent='Checking selected changes…'
        run(next,true,preview)
      }
    }
    list.onchange=update
    choose.onchange=()=>draw()
    toggle.onclick=()=>{
      const checks=fields(), all=checks.every(c=>c.checked)
      checks.forEach(c=>{c.checked=!all})
      update()
    }
    draw(unchecked)
  }
}
