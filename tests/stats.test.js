import test from 'node:test'
import assert from 'node:assert/strict'
import {audit,buildCards,presets,sample,validate} from '../docs/model.js'
import {scheduleStats} from '../docs/stats.js'

const request=(provider,start,end=start)=>({provider,start,end})

function rotation() {
  const providers=[
    {block:1,weekend:2,week:0},
    {block:0,weekend:0,week:2},
    {block:1,weekend:0,week:0},
    {block:0,weekend:0,week:0}
  ].map((quotas,i)=>({id:'p'+i,name:'Person '+i,quotas}))
  const plan={...sample(),start:'2027-01-04',end:'2027-01-31',types:presets.mixed.types,
    providers,locks:{},off:[]}
  const cards=buildCards(plan)
  const owners=['p0','p0','p1','p2','p0','p1']
  plan.assignments=Object.fromEntries(cards.map((c,i)=>[c.id,owners[i]]))
  const [a,b]=cards.map(c=>c.id)
  plan.locks={[a]:'p0',[b]:'p0'}
  plan.exceptions=[{a,b,provider:'p0'}]
  validate(plan)
  return {plan,cards}
}

test('count actual consecutive gaps including approved adjacent cards and pool every break equally',()=>{
  const {plan,cards}=rotation()
  const unordered=cards.toReversed()
  const before=structuredClone({plan,unordered})
  const {team,providers,outside}=scheduleStats(plan,unordered)
  // The optimization excludes the waived pair. Statistics describe actual rest.
  assert.equal(audit(plan,cards,plan.assignments),7)
  assert.deepEqual(team,{
    cards:6,nights:28,requests:0,met:0,byType:{block:2,weekend:2,week:2},
    breaks:3,average:6,min:0,max:11
  })
  assert.equal(outside,0)
  assert.deepEqual(providers[0],{
    id:'p0',name:'Person 0',cards:3,nights:10,requests:0,met:0,
    byType:{block:1,weekend:2,week:0},breaks:2,average:5.5,min:0,max:11
  })
  assert.equal(providers[1].average,7)
  assert.equal(providers[1].nights,14)
  assert.equal(providers[2].cards,1)
  assert.equal(providers[3].cards,0)
  for (const row of providers.slice(2)) {
    assert.equal(row.breaks,0)
    assert.equal(row.average,null)
    assert.equal(row.min,null)
    assert.equal(row.max,null)
  }
  assert.deepEqual({plan,unordered},before)
})

test('count each request range once, including partial and overlapping requests but excluding out-of-period ranges',()=>{
  const {plan,cards}=rotation()
  plan.off=[
    request('p1','2026-12-31','2027-01-04'),
    request('p0','2027-01-11','2027-01-20'),
    request('p0','2027-01-14','2027-01-19'),
    request('p0','2027-01-31','2027-02-01'),
    request('p3','2027-01-04','2027-01-31'),
    request('p1','2027-01-03'),
    request('p2','2027-02-01')
  ]
  validate(plan)
  const stats=scheduleStats(plan,cards)
  assert.equal(stats.outside,2)
  assert.equal(stats.team.requests,5)
  assert.equal(stats.team.met,5)
  assert.deepEqual(stats.providers.map(r=>[r.requests,r.met]),[[3,3],[1,1],[0,0],[1,1]])
  assert.doesNotMatch(JSON.stringify(stats),/2027-/)
})

test('a request is missed even if only one endpoint of one card conflicts',()=>{
  const {plan,cards}=rotation()
  // Deliberately introduce conflicts after validation to exercise the metric.
  plan.off=[
    request('p0','2027-01-10','2027-01-11'),
    request('p0','2027-01-21','2027-01-22'),
    request('p0','2027-01-11','2027-01-21'),
    request('p1','2027-01-04','2027-01-31')
  ]
  const {team,providers}=scheduleStats(plan,cards)
  assert.deepEqual([team.met,team.requests],[1,4])
  assert.deepEqual([providers[0].met,providers[0].requests],[1,3])
  assert.equal(providers[1].met,0)
})

test('parallel services count all provider-nights including partial blocks and leap day',()=>{
  const primary=presets.week.types[0]
  const plan={...sample(),start:'2028-02-29',end:'2028-03-02',locks:{},off:[],
    types:[primary,{...primary,id:'backup',name:'Backup'}]}
  const cards=buildCards(plan)
  plan.assignments={[cards[0].id]:'p0',[cards[1].id]:'p1'}
  validate(plan)
  const {team}=scheduleStats(plan,cards)
  assert.deepEqual(team,{
    cards:2,nights:6,requests:0,met:0,byType:{week:1,backup:1},
    breaks:0,average:null,min:null,max:null
  })
  plan.assignments[cards[1].id]='p0'
  assert.throws(()=>scheduleStats(plan,cards),/overlapping/)
})

test('a draft, missing assignment, unknown owner or duplicate card cannot produce statistics',()=>{
  const {plan,cards}=rotation()
  for (const assignments of [{},{[cards[0].id]:'p0'},{...plan.assignments,[cards[0].id]:'unknown'}]) {
    assert.throws(()=>scheduleStats({...plan,assignments},cards))
  }
  assert.throws(()=>scheduleStats(plan,[cards[1],...cards.slice(1)]))
})
