import {day, date, days, weekday} from './model.js';

// Standalone SVG keeps the same layout and selectable text in the preview,
// downloaded calendar and browser printout. Coordinates are landscape units.
const width=1500, height=1000;
const ink='#172e39', muted='#526672', teal='#00695f';
const palette=[
  ['#ddf3ee','#106657'],['#e3edff','#27579a'],['#f0e8fc','#7445a0'],
  ['#fce9de','#934620'],['#fbe5ee','#9e385f'],['#e8f2d6','#4b6925'],
  ['#fff2cd','#765419'],['#e2eff2','#326778'],['#f9e4e1','#98382e'],['#e5e8fe','#414980']
];
const xml = value => String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const round = n => Math.round(n*100)/100;
const rect = (x,y,w,h,fill,r=0) =>
  `<rect x="${round(x)}" y="${round(y)}" width="${round(w)}" height="${round(h)}" fill="${fill}" rx="${r}"/>`;
function text(value,x,y,size,fill=ink,bold=false,anchor='start',limit=Infinity) {
  // Constrain long names without dropping the distinguishing part of a name.
  const fit=Array.from(String(value)).length*size*.68>limit
    ? ` textLength="${round(limit)}" lengthAdjust="spacingAndGlyphs"` : '';
  return `<text x="${round(x)}" y="${round(y+size*.34)}" font-size="${round(size)}" fill="${fill}" text-anchor="${anchor}"${bold?' font-weight="bold"':''}${fit}>${xml(value)}</text>`;
}

// Keep codes stable when changing the shift filter, even for duplicate initials.
function keyFor(providers) {
  const initials=providers.map(p=>{
    const words=p.name.toUpperCase().match(/[A-Z]+/g) || [];
    return words.length>1 ? words[0][0]+words.at(-1)[0] : words[0]?.slice(0,2);
  });
  const used=new Set();
  return new Map(providers.map((p,i)=>{
    const letters=initials[i];
    let code=letters;
    // A letter and digit cannot collide with initials or look like a date.
    if (!letters || initials.indexOf(letters)!==initials.lastIndexOf(letters)) {
      const first=letters?.[0] || 'P';
      let n=0;
      do {
        code=String.fromCharCode(65+(first.charCodeAt(0)-65+Math.floor(n/9))%26)+(n%9+1);
        n++;
      } while (used.has(code));
    }
    used.add(code);
    return [p.id,{code,name:p.name,colors:palette[i%palette.length]}];
  }));
}

function dayCell(n,entries,w,h,parallel) {
  const iso=date(n), number=Number(iso.slice(-2));
  const single=entries.length===1 && !parallel;
  const fill=single ? entries[0].person.colors[0] : '#f0f4f5';
  const stacked=h>w*.92;
  const size=stacked ? Math.min(31,w*.42,h*.26) : Math.min(30,w*.27,h*.66);
  const left=stacked?0:w*.36, top=stacked?h*.36:0;
  let out=`<g data-date="${iso}">`+rect(1,1,w-2,h-2,fill,3);
  out+=text(number,stacked?w/2:left/2,stacked?top/2:h/2,size,muted,false,'middle');
  const line=(h-top)/Math.max(1,entries.length);
  entries.forEach(({person,type},i)=>{
    const label=parallel ? type.code+'·'+person.code : person.code;
    const wide=label.includes('W');
    const font=Math.min(38,(w-left)/(parallel?(wide?3.4:2.9):(wide?2.12:1.9)),line*.83);
    out+=`<g><title>${xml(iso+' · '+type.name+' · '+person.name)}</title>`+
      text(label,(w+left)/2,top+line*(i+.5),font,person.colors[1],true,'middle')+'</g>';
  });
  return out+'</g>';
}

function monthGrid(month,dates,w,h,weeks,parallel) {
  const start=day(month+'-01'), offset=weekday(start);
  const label=new Date(start*86400000).toLocaleDateString('en-US',{month:'long',year:'numeric',timeZone:'UTC'});
  const heading=Math.min(32,h*.086), cw=w/7, ch=(h-heading*2.45)/weeks;
  let out=text(label,1,heading*.55,heading,ink,true);
  days.forEach((d,i)=>{
    out+=text(d,cw*(i+.5),heading*1.8,Math.min(21,heading*.72),i>=5?teal:muted,true,'middle');
  });
  for (let n=start;date(n).startsWith(month);n++) {
    const entries=dates.get(n);
    if (!entries) continue;
    const pos=offset+n-start;
    out+=`<g transform="translate(${round(cw*(pos%7))} ${round(heading*2.45+ch*Math.floor(pos/7))})">`+
      dayCell(n,entries,cw,ch,parallel)+'</g>';
  }
  return out;
}

// Each configured night appears exactly once, including gaps in coverage.
// An optional single-service calendar still covers the entire project period.
export function summaryCalendar(plan,cards,filter='') {
  const people=keyFor(plan.providers);
  const types=new Map(plan.types.map((t,i)=>[t.id,{name:t.name,code:String.fromCharCode(65+i)}]));
  const selected=cards.filter(c=>!filter || c.type===filter);
  if (!selected.length) throw Error('No shifts to display.');
  const dates=new Map(), months=new Set(), active=new Set(), services=new Set();
  for (let n=day(plan.start);n<=day(plan.end);n++) {
    dates.set(n,[]);
    months.add(date(n).slice(0,7));
  }
  for (const card of selected) {
    const person=people.get(plan.assignments[card.id]), type=types.get(card.type);
    if (!person || !type) throw Error('The schedule is incomplete.');
    active.add(person);
    services.add(type);
    for (let n=day(card.start);n<=day(card.end);n++) dates.get(n).push({person,type});
  }
  const parallel=Array.from(dates.values()).some(entries=>entries.length>1);
  const legend=[...people.values()].filter(p=>active.has(p));
  if (parallel) legend.push(...Array.from(types.values()).filter(t=>services.has(t)));
  const perLine=Math.min(legend.length,legend.length>24?7:6);
  const slot=width/perLine;
  const lineHeight=legend.some(item=>item.name.length*10>slot-55)?40:legend.length>12?29:37;
  const keyTop=height-Math.ceil(legend.length/perLine)*lineHeight-8;
  const cols=months.size<=2?months.size:months.size===4?2:months.size<=9?3:months.size<=16?4:5;
  const rows=Math.ceil(months.size/cols);
  const gutter=18, w=(width+gutter)/cols, h=(keyTop-68)/rows;
  const title=filter ? 'On-call calendar  /  '+types.get(filter).name : 'On-call calendar';
  const range=[plan.start,plan.end].map(iso=>new Date(day(iso)*86400000)
    .toLocaleDateString('en-US',{year:'numeric',month:'short',day:'numeric',timeZone:'UTC'})).join(' – ');
  let out=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" class="summary-calendar" role="img" font-family="Arial, sans-serif">`+
    `<title>${xml(title+' · '+range)}</title>`+rect(0,0,width,height,'white')+
    text(title,0,24,34,teal,true,'start',960)+text(range,width,24,26,ink,true,'end')+
    rect(0,51,width,3,teal);
  // Share week rows within each band of months. Some need a sixth week.
  const weekCounts=Array(rows).fill(0);
  for (const [i,month] of Array.from(months).entries()) {
    const start=day(month+'-01');
    const next=day(date(start+32).slice(0,7)+'-01');
    const row=Math.floor(i/cols);
    weekCounts[row]=Math.max(weekCounts[row],Math.ceil((weekday(start)+next-start)/7));
  }
  Array.from(months).forEach((month,i)=>{
    const x=(i%cols)*w, y=66+Math.floor(i/cols)*h;
    out+=`<g data-month="${month}" transform="translate(${round(x)} ${round(y)})">`+
      monthGrid(month,dates,w-gutter,h-14,weekCounts[Math.floor(i/cols)],parallel)+'</g>';
  });
  out+=rect(0,keyTop-4,width,2,'#a9c6c2');
  legend.forEach(({name,code,colors},i)=>{
    const x=(i%perLine)*slot, y=keyTop+(Math.floor(i/perLine)+.5)*lineHeight;
    const [bg,fg]=colors || ['#e5eaed',ink];
    out+=rect(x,y-12,38,24,bg,4)+text(code,x+19,y,17,fg,true,'middle');
    if (name.length*10>slot-55) {
      const letters=Array.from(name), mid=Math.ceil(letters.length/2);
      const cut=letters.findIndex((c,j)=>j>=mid-3 && j<=mid+3 && c===' ');
      const lines=[letters.slice(0,cut>0?cut:mid),letters.slice(cut>0?cut:mid)];
      lines.forEach((line,j)=>out+=text(line.join('').trim(),x+45,y-9+j*18,15,ink,false,'start',slot-55));
    } else out+=text(name,x+45,y,lineHeight>30?19:16,ink,false,'start',slot-55);
  });
  return out+'</svg>';
}
