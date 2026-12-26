// Enumerate watts and circular intervals on short seeded traces. Run with Node.
import assert from 'node:assert/strict'
import {solve, LIMIT, MAX_ROWS} from './engine.mjs'
import {audit} from './audit.mjs'

const report={seed:918211,pairs:0,cases:0,finite:0,power:0,balance:0,wrapped:0,boundaries:[]}
let seed=report.seed
const draw=n=>(seed=(Math.imul(1664525,seed)+1013904223)>>>0)%n

// Maximum cumulative shortfall over all possible durations from each start.
function enumerate(load,o,w) {
  const n=load.length
  if(Math.max(...load)>w+o.powerW) return {kind:'power'}
  const cost=load.map(x=>x>w?(x-w)*10000:-Math.min(w-x,o.powerW)*o.chargePct*o.dischargePct)
  if(cost.reduce((a,b)=>a+b,0)>0) return {kind:'balance'}
  const soc=Array(n).fill(0)
  let ticks=0,length=0
  for(let i=0;i<n;i++) {
    let sum=0
    for(let k=1;k<=n;k++) {
      sum+=cost[(i+k-1)%n]
      soc[i]=Math.max(soc[i],sum)
      if(sum>ticks || (sum===ticks && k<length)) {ticks=sum;length=k}
    }
  }
  return {kind:'finite',ticks,length,soc}
}

function compare(actual,expected) {
  for(const key of Object.keys(expected)) assert.deepEqual(actual[key],expected[key],key)
}

function check(load,o) {
  const p=solve(load,o)
  audit(load,p)
  const target=enumerate(load,o,o.capW)
  compare(p.target,target)
  report[target.kind]++
  if(target.kind==='finite' && p.target.start+target.length>load.length) report.wrapped++
  for(let w=0;w<=Math.max(...load);w++) {
    const bound=enumerate(load,o,w)
    if(bound.kind==='finite' && bound.ticks<=o.capacityWh*400*o.dischargePct) {
      assert.equal(p.bestW,w)
      compare(p.best,bound)
      return
    }
  }
  assert.fail('Unmodified load should be feasible')
}

for(let chargePct=50;chargePct<=100;chargePct++) for(let dischargePct=50;dischargePct<=100;dischargePct++) {
  report.pairs++
  for(let trial=0;trial<10;trial++) {
    const load=Array.from({length:1+draw(15)},()=>draw(21))
    const o={chargePct,dischargePct,powerW:draw(22),capacityWh:draw(14),capW:draw(24)}
    try {check(load,o)}
    catch(error) {
      console.error(JSON.stringify({seed:report.seed,trial,load,settings:o}))
      throw error
    }
    report.cases++
  }
}
assert.ok(report.wrapped && report.power && report.balance)

// Equal high and idle half-cycles. The high block straddles the seam.
// Peak must cover round-trip losses and the capacity-limited discharge rate.
const half=MAX_ROWS/2
const load=Array.from({length:MAX_ROWS},(_,i)=>i<half/2 || i>=3*half/2 ? LIMIT : 0)
for(const [chargePct,dischargePct] of [[50,50],[51,93],[99,100],[100,100]]) {
  const o={chargePct,dischargePct,powerW:LIMIT,capacityWh:1_000_000_000,capW:4_000_000}
  const p=solve(load,o)
  audit(load,p)
  const balance=LIMIT*10000/(10000+chargePct*dischargePct)
  const capacity=LIMIT-o.capacityWh*dischargePct/(25*half)
  assert.equal(p.bestW,Math.ceil(Math.max(balance,capacity)),JSON.stringify(o))
  compare(p.target,{kind:'finite',start:3*half/2,length:half,ticks:(LIMIT-o.capW)*10000*half})
  report.boundaries.push({chargePct,dischargePct,bestW:p.bestW})
}
console.log(JSON.stringify(report,null,2))
