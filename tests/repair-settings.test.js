import test from 'node:test'
import assert from 'node:assert/strict'
import {sample,validate} from '../docs/model.js'
import {changedPlan,keepRejected,repairProtections,respectsChoices,withRepairSettings} from '../docs/repair-plan.js'
import {suggestChanges} from '../docs/repair.js'

const blank={noRelief:false,locks:[],quotas:[]}
const all={noRelief:true,locks:'all',quotas:'all'}
const add={kind:'provider',name:'Another provider',id:'extra'}
const card='night_2027-01-04'
const second='night_2027-01-20'

function draft() {
  const p=sample()
  p.locks[card]='p0'
  p.locks[second]='p1'
  return p
}

test('existing projects retain defaults and clearing settings round trips',()=>{
  const p=sample()
  assert.equal(repairProtections(p).maxRelief,Infinity)
  assert.equal(repairProtections(p).keepLocks.size,0)
  const configured=withRepairSettings(p,all)
  assert.equal(p.repairSettings,undefined)
  const reopened=JSON.parse(JSON.stringify(configured))
  validate(reopened)
  assert.deepEqual(reopened.repairSettings,all)
  assert.deepEqual(withRepairSettings(reopened,blank),p)
})

test('validate stored references while loading, including quotas and legacy locks',()=>{
  const p=sample()
  for (const s of [
    null,{...blank,noRelief:1},{...blank,locks:'yes'},{...blank,locks:[card]},
    {...blank,quotas:['p0|absent']},{...blank,quotas:['p0|night','p0|night']},
    {...blank,quotas:['removed|night']},{...blank,quotas:{}}
  ]) assert.throws(()=>validate({...p,repairSettings:s}),/repair settings/)
})

test('individual settings follow renames and are pruned when a referenced item disappears',()=>{
  const p=draft()
  const settings={noRelief:true,locks:[card,second],quotas:['p0|night','p1|weekend']}
  p.providers[0].name='Renamed'
  assert.deepEqual(withRepairSettings(p,settings).repairSettings,settings)
  delete p.locks[second]
  delete p.locks['night_2027-01-18']
  p.off=p.off.filter(o=>o.provider!=='p1')
  p.providers=p.providers.filter(v=>v.id!=='p1')
  const next=withRepairSettings(p,settings)
  validate(next)
  assert.deepEqual(next.repairSettings,{noRelief:true,locks:[card],quotas:['p0|night']})
})

test('protect all includes new locks and new quota cells',()=>{
  const p=withRepairSettings(sample(),all)
  p.locks[card]='p0'
  p.providers.push({id:'extra',name:'Another provider',quotas:{}})
  validate(p)
  const protections=repairProtections(p)
  assert.ok(protections.keepLocks.has(card))
  assert.ok(protections.keepQuotas.has('extra|night'))
  assert.equal(protections.keepQuotas.size,p.providers.length*p.types.length)
})

test('no follow-up or direct application can bypass saved settings',()=>{
  const p=withRepairSettings(draft(),{noRelief:true,locks:[card],quotas:['p0|night']})
  const options={maxRelief:5,keepLocks:new Set(),keepQuotas:new Set()}
  const guards=repairProtections(p,options)
  assert.equal(guards.maxRelief,0)
  for (const change of [add,{kind:'unlock',card},{kind:'quota',provider:'p0',type:'night',value:7}]) {
    assert.equal(respectsChoices([change],guards),false)
    assert.throws(()=>changedPlan(p,[change]),/repair settings/)
  }
  const first=suggestChanges(p,options).options[0]
  const another=first.changes.find(c=>p.locks[c.card]==='p1')
  const keep=keepRejected(guards,first.changes,[another])
  const result=suggestChanges(p,keep)
  assert.equal(result.status,'suggestions')
  for (const o of result.options) {
    assert.ok(respectsChoices(o.changes,keep))
    const next=changedPlan(p,o.changes)
    validate({...next,assignments:o.assignments})
    assert.deepEqual(next.repairSettings,p.repairSettings)
    assert.equal(next.providers.length,p.providers.length)
    assert.equal(next.locks[card],'p0')
    assert.equal(next.locks[another.card],'p1')
  }
})

test('checking an already feasible roster keeps all protected settings',()=>{
  const plan=withRepairSettings(sample(),all)
  const r=suggestChanges(plan)
  assert.equal(r.status,'solved')
  assert.deepEqual(r.options,[])
  validate({...plan,assignments:r.assignments})
})
