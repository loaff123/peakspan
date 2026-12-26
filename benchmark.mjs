import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {performance} from 'node:perf_hooks'
import {parse} from './meter.mjs'
import {solve,sizeAt,defaults} from './engine.mjs'
import {audit} from './audit.mjs'
import {estimates} from './comparisons.mjs'

const {load}=parse(readFileSync(new URL('./steel.csv',import.meta.url),'utf8'))
function quality() {
  const rows=[]
  const periods={year:load}
  let offset=0
  for(const [i,days] of [31,28,31,30,31,30,31,31,30,31,30,31].entries()) {
    periods['month'+(i+1)]=load.slice(offset,offset+days*96)
    offset+=days*96
  }
  assert.equal(offset,load.length)
  for(const [period,series] of Object.entries(periods)) {
    for(const capW of [380000,400000,420000,460000]) {
      const plan=solve(series,{capW})
      audit(series,plan)
      const {soc,...target}=plan.target
      const controls=estimates(series,capW,defaults.dischargePct)
      const row={period,capW,peakW:plan.peakW,bestW:plan.bestW,...controls,target}
      if(target.kind==='finite') {
        assert.ok(controls.singleWh<=controls.episodeWh && controls.episodeWh<=target.needWh+1e-7)
        for(const key of ['single','episode','longest']) {
          const alt=solve(series,{capW,capacityWh:Math.ceil(controls[key+'Wh'])})
          audit(series,alt)
          row[key+'AchievedW']=alt.bestW
        }
      }
      rows.push(row)
    }
  }
  const counts={finite:0,singleMiss:0,longestMiss:0,episodeMiss:0,episodeTie:0}
  for(const r of rows) {
    if(r.target.kind!=='finite') continue
    counts.finite++
    assert.ok(r.longestWh<=r.episodeWh)
    if(r.longestAchievedW>r.capW) counts.longestMiss++
    if(r.singleAchievedW>r.capW) counts.singleMiss++
    if(r.episodeAchievedW>r.capW) counts.episodeMiss++
    else counts.episodeTie++
  }
  assert.ok(counts.episodeMiss>0)
  // Incorrectly sorting the 00:00 row to the start of its labelled day.
  const sorted=load.map((_,i)=>load[i%96===0?i+95:i-1])
  const midnight=solve(sorted)
  const lossless=solve(load,{chargePct:100,dischargePct:100})
  const brief=plan=>({bestW:plan.bestW,needWh:plan.target.needWh,start:plan.target.start})
  return {counts,sortedMidnight:brief(midnight),lossless:brief(lossless),rows}
}

function profile(){
  const functions={
    controls:()=>estimates(load,defaults.capW,defaults.dischargePct),
    fixedTarget:()=>sizeAt(load),
    fullPlan:()=>solve(load)
  }
  const samples={controls:[],fixedTarget:[],fullPlan:[]}
  for(let round=0;round<5;round++){
    const keys=Object.keys(functions),r=round%3
    for(const key of [...keys.slice(r),...keys.slice(0,r)]){
      const t=performance.now()
      const result=functions[key]()
      samples[key].push(+(performance.now()-t).toFixed(4))
      if(key==='fullPlan') audit(load,result)
    }
  }
  const medianMs=Object.fromEntries(Object.entries(samples).map(([k,s])=>[k,[...s].sort((a,b)=>a-b)[2]]))
  const peakKiB=process.resourceUsage().maxRSS
  console.log(JSON.stringify({node:process.version,arch:process.arch,platform:process.platform,
    n:load.length,samples,medianMs,peakKiB},null,2))
  assert.ok(medianMs.fullPlan<2000 && peakKiB<262144)
}
if(process.argv[2]==='--stress') profile()
else console.log(JSON.stringify(quality(),null,2))
