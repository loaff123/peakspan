// Instantaneous controls are continuous. Endpoints and energy use integer units.
export const LIMIT = 5_000_000
export const MAX_ROWS = 35136
export const defaults = {powerW:250000,capacityWh:500000,chargePct:95,dischargePct:95,capW:400000}

function integer(x,min,max,tag) {
  if(!Number.isSafeInteger(x)||x<min||x>max) throw Error(tag+' ∈ '+min+'…'+max)
}

export function validate(load,options) {
  if(!Array.isArray(load)) throw Error('Expected load array')
  integer(load.length,1,MAX_ROWS,'Intervals / 区间数')
  for(let i=0;i<load.length;i++) integer(load[i],0,LIMIT,'W #'+(i+1))
  const o={...defaults,...options}
  if(Object.keys(o).some(k=>!Object.hasOwn(defaults,k))) throw Error('Unknown setting / 未知设置')
  integer(o.powerW,0,LIMIT,'Power W / 功率')
  integer(o.capacityWh,0,1000000000,'Capacity Wh / 容量')
  integer(o.chargePct,50,100,'Charge % / 充电效率')
  integer(o.dischargePct,50,100,'Discharge % / 放电效率')
  integer(o.capW,0,LIMIT,'Target W / 目标')
  return o
}

// DC state uses 400 * dischargePct ticks per Wh. In a quarter hour,
// 1 W discharged costs 10000 ticks and 1 W charged adds chargePct*dischargePct.
function scan(load,o,capW,trace=false) {
  const n=load.length, gain=o.chargePct*o.dischargePct
  const scale=400*o.dischargePct
  const flow=new Float64Array(n)
  let net=0,peakIndex=0
  for(let i=0;i<n;i++) {
    const excess=load[i]-capW
    if(load[i]>load[peakIndex]) peakIndex=i
    flow[i]=excess>=0?excess*10000:-Math.min(-excess,o.powerW)*gain
    net+=flow[i]
  }
  const shortW=load[peakIndex]-capW-o.powerW
  if(shortW>0) return {kind:'power',peakIndex,shortW}
  if(net>0) return {kind:'balance',shortTicks:net}
  // Two reverse laps include every future interval up to one full turn.
  // Further full turns cannot increase the required reserve when net <= 0.
  const soc=trace?new Array(n):null
  let reserve=0,run=0,ticks=0,start=0,length=0
  for(let i=2*n-1;i>=0;i--) {
    reserve=Math.max(0,reserve+flow[i%n])
    run=reserve>0?run+1:0
    if(i>=n) continue
    if(soc) soc[i]=reserve
    if(reserve>ticks||(reserve===ticks && run<length)) {
      ticks=reserve
      start=i
      length=run
    }
  }
  const result={kind:'finite',ticks,needWh:ticks/scale,start,length}
  if(trace) result.soc=soc
  return result
}

export function sizeAt(load,options={}) {
  const o=validate(load,options)
  return scan(load,o,o.capW)
}

export function solve(load,options={}) {
  const o=validate(load,options)
  const scale=400*o.dischargePct
  let left=0,right=0
  for(const w of load) right=Math.max(right,w)
  const peakW=right
  while(left<right) {
    const mid=Math.floor((left+right)/2)
    const r=scan(load,o,mid)
    if(r.kind==='finite'&&r.ticks<=o.capacityWh*scale) right=mid
    else left=mid+1
  }
  const best=scan(load,o,left,true)
  return {settings:o,scale,peakW,bestW:left,target:scan(load,o,o.capW,true),
    lower:left?scan(load,o,left-1):null,best}
}
