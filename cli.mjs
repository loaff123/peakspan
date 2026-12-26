import {readFileSync,existsSync,writeFileSync,mkdirSync,statSync} from 'node:fs'
import {join} from 'node:path'
import {parse,begin} from './meter.mjs'
import {solve} from './engine.mjs'
import {audit,dispatch} from './audit.mjs'

function read(path,limit) {
  const stat=statSync(path)
  if(!stat.isFile()||stat.size>limit) throw Error('Invalid file or size')
  return new TextDecoder('utf-8',{fatal:true}).decode(readFileSync(path))
}
function settings(path) {
  const raw=read(path,2048)
  const obj=JSON.parse(raw)
  const keys=Array.from(raw.matchAll(/("(?:[^"\\]|\\.)*")\s*:/g),m=>JSON.parse(m[1]))
  if(!obj||typeof obj!=='object'||Array.isArray(obj)||keys.length!==new Set(keys).size)
    throw Error('Expected one settings object with unique keys')
  return obj
}
function status(p) {
  const configuredWh=p.settings.capacityWh,possible=p.target.kind==='finite'
  const targetFits=possible && p.target.ticks<=configuredWh*p.scale
  return {configuredWh,targetFits,targetSchedule:!possible?'blocked':targetFits?'within capacity':'requires expansion',totalsForW:p.bestW}
}
function main(args) {
  const action=args.shift()
  if(!['demo','plan','check'].includes(action)) throw Error('Use demo | plan METER [--settings FILE] [--out NEW_DIR] | check METER DIR')
  const meter=parse(read(action==='demo'?new URL('./steel.csv',import.meta.url):args.shift(),1500000))
  if(action==='check') {
    if(args.length!==1) throw Error('Expected CSV and result directory')
    const raw=read(join(args[0],'plan.json'),2000000)
    const plan=JSON.parse(raw)
    if(JSON.stringify(plan)+'\n'!==raw) throw Error('Noncanonical plan.json')
    const summary=audit(meter.load,plan)
    if(read(join(args[0],'dispatch.csv'),8000000)!==dispatch(meter,plan)) throw Error('CSV replay mismatch')
    if(plan.target.kind==='finite' &&
       read(join(args[0],'target.csv'),8000000)!==dispatch(meter,plan,true)) throw Error('Target replay mismatch')
    if(plan.target.kind!=='finite' && existsSync(join(args[0],'target.csv'))) throw Error('Unexpected target.csv')
    console.log(JSON.stringify({verified:true,bestW:plan.bestW,...status(plan),...summary}))
    return
  }
  let out,opts
  while(args.length) {
    const key=args.shift(),file=args.shift()
    if(file && key==='--settings' && !opts) opts=settings(file)
    else if(file && key==='--out' && !out) out=file
    else throw Error('Missing value, unknown or repeated option')
  }
  const plan=solve(meter.load,opts)
  const totals=audit(meter.load,plan)
  if(out) {
    const rows=dispatch(meter,plan)
    const extra=plan.target.kind==='finite'?dispatch(meter,plan,true):null
    mkdirSync(out)
    writeFileSync(join(out,'plan.json'),JSON.stringify(plan)+'\n',{flag:'wx'})
    writeFileSync(join(out,'dispatch.csv'),rows,{flag:'wx'})
    if(extra) writeFileSync(join(out,'target.csv'),extra,{flag:'wx'})
  }
  const {peakW,bestW,best,lower,scale,settings:rules}=plan
  const {soc,...target}=plan.target
  const wraps=r=>!!(r?.length&&r.start+r.length>meter.end.length)
  const span=r=>r?.length?[begin(meter.end[r.start]),meter.end[(r.start+r.length-1)%meter.end.length]]:null
  console.log(JSON.stringify({intervals:meter.load.length,peakW,bestW,needWh:best.needWh,
    binding:span(best),bindingWraps:wraps(best),scale,oneWattLower:lower,requestedW:rules.capW,target,
    targetSpan:span(target),targetWraps:wraps(target),...status(plan),...totals},null,2))
}
try {main(process.argv.slice(2))}
catch(e) {console.error(e.message);process.exitCode=2}
