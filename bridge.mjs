import {readFileSync} from 'node:fs'
import {solve} from './engine.mjs'
const batch=JSON.parse(readFileSync(0,'utf8'))
console.log(JSON.stringify(batch.map(({load,...settings})=>{
  const {bestW,target}=solve(load,settings)
  return {bestW,needWh:target.needWh??null}
})))
