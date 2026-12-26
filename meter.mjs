import {MAX_ROWS,LIMIT} from './engine.mjs'

export function parse(text){
  if(typeof text!=='string'||text.length>1500000) throw Error('CSV too large / 文件过大')
  const lines=text.replace(/^\uFEFF/,'').replaceAll('\r\n','\n').split('\n')
  if(lines.at(-1)==='') lines.pop()
  if(lines.shift()!=='end,wh') throw Error('CSV header / 表头 end,wh')
  if(!lines.length||lines.length>MAX_ROWS) throw Error('1…35136 intervals / 区间数')
  const end=[],load=[]
  let prev
  for(const [i,line] of lines.entries()){
    const m=/^(\d{4}-\d\d-\d\dT\d\d:\d\d),(0|[1-9]\d{0,6})$/.exec(line)
    if(!m||m[1].startsWith('0000')||Number(m[2])*4>LIMIT) throw Error('Invalid end,wh / 读数错误 #'+(i+1))
    const stamp=Date.parse(m[1]+':00Z')
    if(!Number.isFinite(stamp)||new Date(stamp).toISOString().slice(0,16)!==m[1] ||
      stamp%900000!==0 || (i && stamp-prev!==900000))
      throw Error('Expected consecutive quarter hours / 必须连续且对齐 15 分钟 #'+(i+1))
    end.push(m[1])
    load.push(Number(m[2])*4)
    prev=stamp
  }
  return {end,load}
}

export function begin(end) {
  return new Date(Date.parse(end+':00Z')-900000).toISOString().slice(0,16)
}
