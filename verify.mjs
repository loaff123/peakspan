import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {spawnSync} from 'node:child_process'
import {parse} from './meter.mjs'
import {solve} from './engine.mjs'
import {audit,dispatch} from './audit.mjs'
import {estimates} from './comparisons.mjs'

const read=p=>readFileSync(p,'utf8')
const seam=parse(read('examples/seam.csv'))
const options=JSON.parse(read('examples/seam.json'))

test('file order, units, bounds and cadence',()=>{
  assert.deepEqual(seam.load,[2000,0,0,2000])
  assert.throws(()=>parse(read('examples/damaged.csv')),/quarter hours/)
  for(const row of ['2025-02-29T00:15,1','0000-01-01T00:15,1','2025-01-01T24:00,1',
    '2025-01-01T00:05,1','2025-01-01T00:15,1.0','2025-01-01T00:15,-1',
    '2025-01-01T00:15,1250001','2025-01-01T00:15,10\n2025-01-01T00:15,10'])
    assert.throws(()=>parse('end,wh\n'+row))
  assert.throws(()=>parse('end,kwh\n2025-01-01T00:15,1'))
  assert.deepEqual(parse('\uFEFFend,wh\r\n2024-02-29T00:00,1\r\n').load,[4])
})
test('reject out of domain loads and assumptions',()=>{
  for(const l of [[],[-1],[0.5],[NaN],[5000001],Array(35137).fill(0)]) assert.throws(()=>solve(l))
  for(const o of [{powerW:-1},{chargePct:49},{powerKW:1},{dischargePct:100.1},{capacityWh:1e10}])
    assert.throws(()=>solve([0],o))
})
test('the last and first intervals draw on the same storage',()=>{
  const p=solve(seam.load,options)
  assert.equal(p.bestW,1000)
  assert.deepEqual([p.target.start,p.target.length,p.target.needWh],[3,2,500])
  assert.deepEqual(estimates(seam.load,1000,100),{singleWh:250,episodeWh:500,longestWh:500})
  assert.deepEqual(estimates([101,101,101,0,115,0,104,104,104,0],100,100),
    {singleWh:3.75,episodeWh:3.75,longestWh:3})
  assert.equal(audit(seam.load,p).lossWh,0)
  assert.equal(solve(seam.load,{...options,capacityWh:499}).bestW,1002)
})
test('one interval, idle, power and balance failures',()=>{
  for(const l of [[0],[5],[1,1],[1,5]]) {
    const p=solve(l,{powerW:0,capW:0})
    assert.equal(p.bestW,Math.max(...l))
    audit(l,p)
  }
  assert.equal(solve([1,5],{capW:2,powerW:2}).target.kind,'power')
  assert.equal(solve([1,5],{capW:3,powerW:2}).target.kind,'balance')
  assert.throws(()=>dispatch(seam,solve(seam.load,{capW:0}),true))
})
test('reject damaged boundary transition, span, units and one-watt certificate',()=>{
  for(const mutate of [p=>p.best.soc[0]--,p=>p.target.soc[3]--,p=>p.scale++,
    p=>p.lower.shortW++,p=>p.best.start=0,p=>p.settings.capacityWh--,
    p=>p.target.needWh++,p=>p.target.soc.pop(),p=>p.bestW++]) {
    const p=solve(seam.load,options)
    mutate(p)
    assert.throws(()=>audit(seam.load,p),/Audit/)
  }
  const p=solve(seam.load,{...options,capW:900})
  p.target.soc=[-10]
  assert.throws(()=>audit(seam.load,p),/fields/)
})
test('annual results and activation of both storage constraints',()=>{
  const {load}=parse(read('steel.csv'))
  assert.equal(load.length,35040)
  assert.equal(load.reduce((a,b)=>a+b)/4,959636710)
  const p=solve(load)
  audit(load,p)
  assert.equal(p.bestW,396567)
  assert.equal(p.target.ticks,17700054000)
  assert.equal(p.lower.ticks,19000092100)
  assert.ok(p.best.ticks<=500000*p.scale&&p.lower.ticks>500000*p.scale)
  assert.equal(Math.ceil(p.target.needWh),465791)
  assert.equal(solve(load,{capacityWh:465791}).bestW,400000)
  assert.ok(solve(load,{capacityWh:465790}).bestW>400000)
})
test('CLI replay, settings, stale target, non-clobber and corrupted files',t=>{
  const dir=mkdtempSync(join(tmpdir(),'peakspan-test-'))
  t.after(()=>rmSync(dir,{recursive:true}))
  function run(status,...args) {
    const r=spawnSync(process.execPath,['cli.mjs',...args],{encoding:'utf8'})
    assert.equal(r.status,status,r.stderr)
    return status===0?JSON.parse(r.stdout):r.stderr
  }
  const csv='examples/seam.csv',file=join(dir,'params.json')
  const out=join(dir,'run')
  const plan=['plan',csv,'--settings',file,'--out',out]
  for(const raw of ['null','[]','{"capW":1,"capW":2}','{"unknown":3}']){
    writeFileSync(file,raw)
    run(2,...plan)
  }
  writeFileSync(file,JSON.stringify({...options,capacityWh:499}))
  const result=run(0,...plan)
  assert.equal(result.targetSchedule,'requires expansion')
  assert.equal(result.targetWraps,true)
  run(2,...plan)
  assert.equal(run(0,'check',csv,out).targetFits,false)
  for(const name of ['dispatch.csv','target.csv','plan.json']){
    const path=join(out,name),original=read(path)
    writeFileSync(path,original+' ')
    run(2,'check',csv,out)
    writeFileSync(path,original)
  }
  writeFileSync(file,JSON.stringify({...options,capW:900}))
  run(0,...plan.slice(0,-1),out+'2')
  assert.equal(run(0,'check',csv,out+'2').targetSchedule,'blocked')
  writeFileSync(join(out+'2','target.csv'),'stale')
  run(2,'check',csv,out+'2')
})
