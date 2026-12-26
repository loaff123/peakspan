// Validate the forward meter and a lower-bound witness without calling the solver.
import {validate} from './engine.mjs'
function expect(value,why) {
  if(!value) throw Error('Audit / 复核 · '+why)
}

// Independent capacity calculation using the largest internal interval or the
// complement of the smallest internal interval. Includes the empty interval.
export function certify(load,o,cap,claim) {
  const n=load.length
  let min=0,max=0,low=0,high=0,total=0,short=0,witness=0
  const gain=o.chargePct*o.dischargePct
  for(let i=0;i<n;i++) {
    const headroom=cap-load[i]
    short=Math.max(short,-headroom-o.powerW)
    const cost=headroom<0?-headroom*10000:-gain*Math.min(o.powerW,headroom)
    total+=cost
    low=Math.min(0,low+cost)
    high=Math.max(0,high+cost)
    min=Math.min(min,low)
    max=Math.max(max,high)
    if(claim.kind==='finite' && (n+i-claim.start)%n<claim.length) witness+=cost
  }
  if(short>0) {
    expect(claim.kind==='power' && Number.isInteger(claim.peakIndex) &&
      load[claim.peakIndex]-cap-o.powerW===short && claim.shortW===short,'power bound')
    return Infinity
  }
  if(total>0) {
    expect(claim.kind==='balance' && claim.shortTicks===total,'cycle balance')
    return Infinity
  }
  const need=Math.max(max,total-min)
  expect(claim.kind==='finite' && claim.ticks===need &&
    claim.needWh===need/(400*o.dischargePct),'capacity bound')
  expect(Number.isInteger(claim.start) && claim.start>=0 && claim.start<n &&
    Number.isInteger(claim.length) && claim.length>=0 && claim.length<=n &&
    witness===need,'interval proof')
  return need
}

function fields(object,names) {
  const keys=names.split(' ')
  expect(Object.keys(object).length===keys.length&&keys.every(k=>Object.hasOwn(object,k)),'unexpected fields')
}
function shape(r,trace){
  if(r.kind==='power') fields(r,'kind peakIndex shortW')
  else if(r.kind==='balance') fields(r,'kind shortTicks')
  else fields(r,'kind ticks needWh start length'+(trace?' soc':''))
}

export function audit(load,plan) {
  fields(plan,'bestW best lower target peakW settings scale')
  const {bestW,best,lower,target,peakW,settings,scale}=plan
  shape(best,true)
  shape(target,true)
  if(lower) shape(lower,false)
  const o=validate(load,settings)
  expect(Object.keys(o).every(k=>o[k]===settings[k]),'incomplete settings')
  expect(scale===400*o.dischargePct,'unit scale')
  expect(peakW===Math.max(...load) && Number.isInteger(bestW) && bestW>=0 && bestW<=peakW,'peak')
  const capacity=scale*o.capacityWh
  expect(certify(load,o,bestW,best)<=capacity,'proposed peak')
  if(bestW) expect(certify(load,o,bestW-1,lower)>capacity,'lower peak is possible')
  else expect(lower===null,'zero peak')
  certify(load,o,o.capW,target)
  if(target.kind==='finite') replay(load,o,o.capW,target)
  return replay(load,o,bestW,best)
}

function replay(load,o,bestW,best) {
  const gain=o.chargePct*o.dischargePct
  const s=best.soc
  expect(Array.isArray(s) && s.length===load.length,'schedule length')
  let chargeTicks=0,dischargeTicks=0
  for(let i=0;i<s.length;i++) {
    const before=s[i],diff=s[(i+1)%s.length]-before
    expect(Number.isSafeInteger(before) && before>=0 && before<=best.ticks,'state #'+(i+1))
    if(diff<0) {
      expect(-diff===10000*(load[i]-bestW) && -diff<=10000*o.powerW,'discharge #'+(i+1))
      dischargeTicks-=diff
    } else {
      expect(diff<=o.powerW*gain && load[i]*gain+diff<=bestW*gain,'charge #'+(i+1))
      chargeTicks+=diff
    }
  }
  expect(chargeTicks===dischargeTicks,'cyclic closure')
  return {chargeWh:chargeTicks/(4*gain),dischargeWh:dischargeTicks/40000,
    lossWh:chargeTicks/(4*gain)-dischargeTicks/40000}
}

export function dispatch(meter,plan,requested=false) {
  audit(meter.load,plan)
  const {settings:o,scale}=plan
  const best=requested?plan.target:plan.best
  expect(best.kind==='finite','no finite schedule')
  const rows=['end,load_w,grid_w,charge_w,discharge_w,start_wh,end_wh,start_ticks,end_ticks']
  const s=best.soc
  for(let i=0;i<s.length;i++) {
    const next=s[(i+1)%s.length],diff=next-s[i]
    const c=Math.max(diff,0)/(o.chargePct*o.dischargePct)
    const d=Math.max(-diff,0)/10000
    rows.push([meter.end[i],meter.load[i],(meter.load[i]+c-d).toFixed(6),c.toFixed(6),d,
      (s[i]/scale).toFixed(6),(next/scale).toFixed(6),s[i],next].join(','))
  }
  return rows.join('\n')+'\n'
}
