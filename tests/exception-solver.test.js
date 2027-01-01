import assert from 'node:assert/strict'
import test from 'node:test'
import {audit} from '../docs/model.js'
import {solve} from '../docs/solver.js'

const iso = day => '2032-05-' + String(day).padStart(2,'0')
const pair = (a,b,provider='p') => ({a,b,provider})
const card = (id,first,last=first,type='one',sameRest=0) =>
  ({id,type,sameRest,start:iso(first),end:iso(last)})
function plan(cards, names=['p']) {
  return {
    cards, types:[{id:'one',name:'Call'}, {id:'two',name:'Secondary'}],
    providers:names.map(id=>({id,name:id,quotas:{}})),
    locks:{a:'p',b:'p'}, exceptions:[pair('a','b')], off:[],
    minRest:2, sameRest:0, maximize:true
  }
}
function check(input, expectedGap) {
  const result=solve(input)
  assert.equal(result.status,'solved',result.message)
  assert.equal(result.gap,expectedGap)
  assert.equal(result.optimal,true)
  assert.equal(audit(input,input.cards,result.assignments),expectedGap)
  return result
}
function reject(input) {
  const result=solve(input)
  assert.equal(result.status,'infeasible',result.message)
  assert.equal(result.assignments,undefined)
}

test('an approved pair alone can bypass rest and same-type spacing',()=>{
  const input=plan([card('a',1,14),card('b',15,28)])
  input.sameRest=21
  const before=structuredClone(input)
  assert.deepEqual(check(input,null).assignments,input.locks)
  assert.deepEqual(input,before)
  reject({...input,exceptions:[]})
  reject({...input,off:[{provider:'p',start:iso(14),end:iso(14)}]})
  reject({...input,cards:[card('a',1,15),card('b',15,28)]})
  reject({...input,exceptions:[pair('a','a')]})
  reject({...input,exceptions:[pair('a','b'),pair('b','a')]})
  reject({...input,exceptions:[pair('a','missing')]})
  reject({...input,exceptions:[pair('a','b','other')]})
  reject({...input,locks:{a:'p'}})
})

test('exceptions never transfer to another owner or remove quota charges',()=>{
  const input=plan([card('a',2),card('b',3)],['p','q'])
  reject(input) // Automatic shares require one card each.
  reject({...input,locks:{a:'p',b:'q'}})
  input.providers[0].quotas.one=2
  check(input,null)
  // Every pin fits its upper bound, but the third provider still needs a card.
  const crowded=plan([card('a',2),card('b',3),card('c',4),card('d',9)],['p','q','r'])
  crowded.locks={a:'p',b:'p',c:'q',d:'q'}
  reject(crowded)
})

test('two consecutive exceptions do not exempt the outer lock pair',()=>{
  const input=plan([card('a',2),card('b',3),card('c',4)])
  input.locks.c='p'
  input.exceptions.push(pair('c','b'))
  reject(input)
  input.minRest=1
  check(input,1)
  input.sameRest=3
  reject(input)
  input.exceptions.push(pair('a','c'))
  check(input,null)
})

test('free cards obey spacing on either side of a pair, including across types',()=>{
  const a=card('a',8,10,'one',7), b=card('b',11,13,'two')
  for (const c of [card('c',1,6),card('c',15),card('c',14,14,'one',7),card('c',13)]) {
    reject(plan([a,b,c]))
  }
  const input=plan([a,b,card('c',16,16,'one',7),card('d',1,5,'one',7)])
  check(input,2)
  input.minRest=0
  input.cards.push(card('e',6,8,'two'))
  reject(input)
})

test('a waived pair does not cap the gap of a newly assigned card',()=>{
  const input=plan([card('a',1),card('b',2),card('c',3),card('d',4),card('e',23)],['p','q','r'])
  const result=check(input,19)
  assert.equal(result.assignments.c,result.assignments.e)
  const loose=plan([card('a',1),card('b',7),card('c',20)])
  check(loose,12)
})

test('timeout distinguishes no result from an unproven but complete schedule',t=>{
  let tick=0
  t.mock.method(performance,'now',()=>tick++)
  const input=plan([card('a',1),card('b',2),card('c',6),card('d',8),card('e',14)],['p','q'])
  assert.equal(solve(input,{timeoutMs:0}).status,'timeout')
  tick=0
  const first=solve({...input,maximize:false})
  assert.equal(first.status,'solved')
  const result=solve(input,{timeoutMs:tick})
  assert.equal(result.status,'solved')
  assert.deepEqual(result.assignments,first.assignments)
  assert.equal(result.optimal,false)
  assert.equal(audit(input,input.cards,result.assignments),result.gap)
})

// Exhaustive reference uses original quotas, not the solver's residual
// bounds. All comparisons are on the same small, synthetic calendar.
function score(input,owners) {
  const {cards,providers,minRest,sameRest,off,locks,exceptions}=input
  let gap=Infinity
  for (const [i,c] of cards.entries()) {
    const p=owners[i]
    if (!providers.some(person=>person.id===p) || (locks[c.id] && locks[c.id]!==p)) return -1
    if (off.some(o=>o.provider===p && c.start<=o.end && o.start<=c.end)) return -1
    for(let j=0;j<i;j++){
      if (owners[j]!==p) continue
      const [left,right]=c.start<cards[j].start?[c,cards[j]]:[cards[j],c]
      if (left.end>=right.start) return -1
      if (exceptions.some(e=>e.provider===p && [e.a,e.b].includes(left.id) && [e.a,e.b].includes(right.id))) continue
      const d=s=>Number(s.slice(-2))
      if (left.type===right.type && d(right.start)-d(left.start)<Math.max(sameRest,left.sameRest)) return -1
      gap=Math.min(gap,d(right.start)-d(left.end)-1)
      if (gap<minRest) return -1
    }
  }
  for(const type of ['one','two']) {
    const auto=[]
    for(const p of providers){
      const got=cards.filter((c,i)=>c.type===type && owners[i]===p.id).length
      if (p.quotas[type]==null) auto.push(got)
      else if (p.quotas[type]!==got) return -1
    }
    if (Math.max(...auto)-Math.min(...auto)>1) return -1
  }
  return gap
}
function enumerate(input,owners=[]) {
  const c=input.cards[owners.length]
  if (!c) return score(input,owners)
  const pinned=input.locks[c.id]
  return Math.max(...(pinned?[pinned]:input.providers.map(p=>p.id)).map(p=>enumerate(input,[...owners,p])))
}

test('exception optimization agrees with exhaustive search on 1,000 small plans',()=>{
  let state=4051
  const draw=n=>Math.floor((state=state*16807%2147483647)*n/2147483647)
  for(let seed=1;seed<=1000;seed++){
    const spacing={one:draw(8),two:draw(8)}
    const names=['p','q','r'].slice(0,1+draw(3))
    const cards=Array.from({length:2+draw(6)},(_,i)=>{
      const first=i===0?2:i===1?6:1+draw(27)
      const type=draw(2)?'one':'two'
      return card('abcdefg'[i],first,first+draw(3),type,spacing[type])
    })
    const input=plan(cards,names)
    input.sameRest=draw(6)
    input.minRest=draw(4)
    const who=()=>names[draw(names.length)]
    if (!draw(2)) input.off.push({provider:who(),start:iso(11),end:iso(14)})
    for(const p of input.providers) for (const type of ['one','two']) {
      if (!draw(5)) p.quotas[type]=draw(4)
    }
    for(const c of cards.slice(2)) if (!draw(4)) {
      const p=who()
      input.locks[c.id]=p
      if(p==='p' && c.start>cards[1].end && draw(2)) input.exceptions.push(pair(c.id,'b'))
    }
    if (draw(2)) cards.reverse()
    const best=enumerate(input)
    const result=solve(input,{seed})
    assert.equal(result.status,best<0?'infeasible':'solved','case '+seed)
    if(best<0) continue
    assert.equal(result.optimal,true,'case '+seed)
    assert.equal(result.gap??Infinity,best,'case '+seed)
    assert.equal(score(input,cards.map(c=>result.assignments[c.id])),best,'case '+seed)
  }
})
