import {icon} from './icons.js';
import {scheduleStats} from './stats.js';
import {summaryCalendar} from './summary.js';

function statistics({plan,cards,esc,period}) {
  const {team,providers,outside}=scheduleStats(plan,cards);
  const met=row=>row.requests ? row.met+' of '+row.requests : '—';
  const average=row=>row.average?.toFixed(2) ?? '—';
  const columns=['Shifts','Nights','Requests met','Avg days off','Min days off','Max days off'];
  const cells=row=>[row.cards,row.nights,met(row),average(row),row.min,row.max]
    .map((value,i)=>`<td data-label="${columns[i]}">${value??'—'}</td>`).join('');
  return `<section class="statistics">
    <h2><span>Schedule statistics · </span>${period(plan)}</h2>
    <div class="stat-totals">
      <div>Time off requests met<strong>${team.requests?met(team):'None requested'}</strong></div>
      <div>Average days off<strong>${average(team)}</strong></div>
      <div>Minimum days off<strong>${team.min??'—'}</strong></div>
      <div>Maximum days off<strong>${team.max??'—'}</strong></div>
    </div>
    <div class="stats-scroll" tabindex="0" role="region" aria-label="Statistics by provider">
      <table>
        <thead><tr><th scope="col">Provider</th>${columns.map(c=>`<th scope="col">${c}</th>`).join('')}</tr></thead>
        <tbody>${providers.map(p=>`<tr><th scope="row">${esc(p.name)}</th>${cells(p)}</tr>`).join('')}</tbody>
        <tfoot><tr><th scope="row">Team</th>${cells(team)}</tr></tfoot>
      </table>
    </div>
    <p><b>Days off</b> count full days between consecutive shifts for the same provider. A multi-night shift counts once. Back-to-back shifts count as zero, including approved exceptions. The team average uses all ${team.breaks} ${team.breaks===1?'break':'breaks'}.</p>
    <p><b>Time off</b> is a firm rule. Each request counts once if it overlaps this period. Only dates within the period count. ${outside?`Excluded ${outside} outside the period. `:''}A dash means no requests or no breaks to measure.</p>
  </section>`;
}

export function showReport(format,context) {
  const {plan,cards,esc,dialog,modal,download}=context;
  const calendar=format==='summary';
  const used=new Set(cards.map(c=>c.type));
  const types=plan.types.filter(t=>used.has(t.id));
  const select=calendar && types.length>1 ? `<select aria-label="Calendar shift type">
    <option value="">All shift types</option>${types.map(t=>`<option value="${t.id}">${esc(t.name)}</option>`).join('')}</select>` : '';
  const content=calendar ? summaryCalendar(plan,cards) : statistics(context);
  dialog(calendar?'One-page calendar':'Schedule statistics',`
    <div class="row report-tools">
      ${select}
      <button type="button" class="btn" data-action="${calendar?'svg':'stats-csv'}">${icon('download')}${calendar?'Download SVG':'Statistics CSV'}</button>
      <button type="button" class="btn primary" id="print-report">${icon('print')}Print / Save PDF</button>
    </div>
    ${calendar?`<p class="muted">Print in landscape. Dates without a provider code have no call${select?' for the selected shifts':''}.${select?' Parallel shifts show the shift letter before the provider code. If labels are too small, print one shift type at a time or zoom in on the SVG.':''}</p>
      <button type="button" class="link" id="zoom-preview" aria-pressed="false">Enlarge preview</button>`:''}
    <div class="report-paper">${content}</div>`);
  modal.classList.add('report');
  modal.querySelector('#print-report').onclick=()=>window.print();
  if (!calendar) return;
  const zoom=modal.querySelector('#zoom-preview');
  zoom.onclick=()=>{
    const enlarged=modal.querySelector('.report-paper').classList.toggle('enlarged');
    zoom.setAttribute('aria-pressed',String(enlarged));
    zoom.textContent=enlarged?'Fit preview':'Enlarge preview';
  };
  let svg=content;
  const picker=modal.querySelector('select');
  if (picker) picker.onchange=()=>{
    svg=summaryCalendar(plan,cards,picker.value);
    modal.querySelector('.report-paper').innerHTML=svg;
  };
  modal.querySelector('[data-action="svg"]').onclick=()=>{
    download(svg,'svg','image/svg+xml',picker?.value?'calendar-'+picker.value:'calendar');
  };
}

// Print outside the modal's scrollable viewport, including for Ctrl/Cmd+P.
// Remove the copy immediately so printing the next month uses the main grid.
window.addEventListener('beforeprint',()=>{
  const paper=document.querySelector('dialog.report[open] .report-paper');
  if (!paper || document.getElementById('report-print')) return;
  const copy=paper.cloneNode(true);
  copy.id='report-print';
  document.body.append(copy);
});
window.addEventListener('afterprint',()=>document.getElementById('report-print')?.remove());
