import {solve,defaults} from './engine.mjs'
import {audit,dispatch} from './audit.mjs'
import {parse,begin} from './meter.mjs'
import {estimates} from './comparisons.mjs'

const $=id=>document.getElementById(id)
const put=(id,text)=>$(id).textContent=text
const translations=[...document.querySelectorAll('[data-cn]')].map(e=>[e,e.textContent])
const tr=(en,zh)=>chinese?zh:en
const kw=w=>(w/1000).toFixed(3)+' kW'
// Round requirements up to the next whole Wh so that copying the value is safe.
const kwh=wh=>(Math.ceil(wh)/1000).toFixed(3)+' kWh'
const stamp=s=>s.replace('T',' ')
const slider=$('cursor'),chart=$('chart')
let chinese=false,seq=0,meter,filename,plan,focusPeak=false,view,example

function label(start,length) {
  const n=meter.end.length
  return stamp(begin(meter.end[start]))+' → '+stamp(meter.end[(start+length-1)%n])+
    (start+length>n?tr(' (wraps)','（跨周期）'):'')
}
function obstacle(r) {
  if(r.kind==='power') return tr('AC power short by ','交流功率还差 ')+kw(r.shortW)
  if(r.kind==='balance') return tr('Unrecoverable cycle deficit ','周期无法补足 ')+kwh(r.shortTicks/plan.scale)
  return tr('Needs ','需要 ')+kwh(r.needWh)
}
function settings(){
  const o={}
  for(const key in defaults) {
    const el=$(key),unit=key.endsWith('Pct')?1:1000,value=el.valueAsNumber*unit
    if(!el.validity.valid||!Number.isFinite(value)||Math.abs(value-Math.round(value))>1e-6)
      throw Error(el.labels[0].firstElementChild.textContent+' · '+el.min+' … '+el.max+tr(' in steps of ','，步长 ')+el.step)
    o[key]=Math.round(value)
  }
  return o
}
function clear(message=''){
  plan=null
  $('output').hidden=$('bestBox').hidden=true
  $('error').hidden=!message
  put('error',message)
}
function refresh(){
  if(!meter) return
  clear()
  const n=meter.load.length
  put('source',(filename||tr('UCI steel mill · 2018','UCI 钢厂 · 2018'))+'  /  '+n.toLocaleString('en')+tr(' intervals × 15 min',' 个时段 × 15 分钟'))
  try {
    const o=settings()
    plan=solve(meter.load,o)
    audit(meter.load,plan)
    const {peakW,bestW,target,lower}=plan
    const finite=target.kind==='finite'
    const fits=finite&&target.ticks<=o.capacityWh*plan.scale
    put('peak',kw(peakW))
    put('best',kw(bestW))
    put('bound',lower?tr('1 W lower · ','再降 1 W · ')+obstacle(lower):tr('Zero load','零负荷'))
    put('required',finite?kwh(target.needWh):tr('Infeasible','不可行'))
    put('fit',fits?tr('Fits','足够'):finite?tr('Too small','容量不足'):tr('Blocked','受限'))
    for(const id of ['fit','reason']) $(id).classList.toggle('bad',!fits)
    put('reason',!finite?obstacle(target)+tr('. More storage alone cannot help.','。单靠增加容量无法解决。'):
      target.length?tr('Capacity set by ','决定容量的时段为 ')+label(target.start,target.length)+' · '+target.length/4+tr(' h',' 小时'):
        tr('Load stays within the target.','负荷始终未超过目标。'))
    put('chartTitle',!finite?tr('Fallback at lowest cap','改看最低可行上限'):fits?tr('Target dispatch','目标调度'):tr('If storage were increased','假设已增容'))
    put('mode',tr('Grid cap ','上限 ')+kw(finite?o.capW:bestW))
    put('exportNote',(!finite?tr('Lowest feasible cap','最低可行上限'):fits?tr('Target','所选目标'):tr('Hypothetical target after expansion','增容后假设目标'))+' · '+n+tr(' intervals · CSV',' 个时段 · CSV'))
    $('output').hidden=$('bestBox').hidden=false
    compare(o,target)
    selectSpan()
  } catch(e) {clear(e.message)}
}
function compare(o,r){
  const {singleWh,episodeWh}=estimates(meter.load,o.capW,o.dischargePct)
  const rows=[[tr('Single reading','单次读数'),singleWh],[tr('Largest excess run','最大连续超额电量'),episodeWh]]
  if(r.kind==='finite') rows.push([tr('Full cycle','完整周期'),r.needWh])
  put('comparisonText',r.kind==='finite'?
    tr('Short dips may leave too little time to recharge. All sizes round up to whole Wh.','短暂回落可能不足以充回所需电量。容量均向上取整至 Wh。'):
    tr('Both estimates ignore a physical blocker at your target.','两种估算均忽略了当前目标的物理限制。'))
  if(r.kind==='finite'&&r.length) {
    let drawn=0,room=0
    for(let k=0;k<r.length;k++){
      const d=meter.load[(r.start+k)%meter.load.length]-o.capW
      drawn+=Math.max(0,d)*10000
      room+=Math.min(o.powerW,Math.max(0,-d))*o.chargePct*o.dischargePct
    }
    const dc=t=>(t/plan.scale/1000).toFixed(3)+' kWh'
    $('comparisonText').textContent+=tr(
      ' In the critical span the battery must supply '+dc(drawn)+' internally and can recover at most '+dc(room)+'.',
      ' 关键时段内电池需消耗 '+dc(drawn)+' 直流电量，最多只能补回 '+dc(room)+'。')
  }
  const max=Math.max(1,...rows.map(a=>a[1]))
  $('bars').innerHTML=rows.map(([title,value])=>'<div class="measure"><span>'+title+
    '</span><div class="track"><div class="fill" style="width:'+100*value/max+
    '%"></div></div><b>'+kwh(value)+'</b></div>').join('')
}

function selectSpan(page=0){
  const {load}=meter,n=load.length
  const r=plan.target.kind==='finite'?plan.target:plan.best
  const spike=focusPeak||!r.length
  const anchor=spike?load.indexOf(plan.peakW):r.start
  const count=Math.min(n,spike?49:Math.min(96,Math.max(32,r.length+20)))
  const offset=Math.min(spike?Math.floor(count/2):Math.max(0,Math.floor((count-r.length)/2)),count-1)
  const pages=spike?1:Math.max(1,Math.ceil(r.length/96))
  $('pager').hidden=pages===1
  $('prev').disabled=page===0
  $('next').disabled=page+1===pages
  $('prev').onclick=()=>selectSpan(page-1)
  $('next').onclick=()=>selectSpan(page+1)
  put('window',(page+1)+' / '+pages)
  const first=(anchor-offset+n+page*96)%n
  view={indices:Array.from({length:count},(_,i)=>(first+i)%n),soc:r.soc}
  put('dates',label(first,count))
  $('span').setAttribute('aria-pressed',String(!focusPeak))
  $('spike').setAttribute('aria-pressed',String(focusPeak))
  slider.max=count-1
  slider.value=offset
  draw()
}
function sample(i){
  const {settings:o,scale}=plan,{soc}=view
  const load=meter.load[i],next=soc[(i+1)%soc.length],diff=next-soc[i]
  return {load,grid:load+diff/(diff>=0?o.chargePct*o.dischargePct:10000),
    stored:soc[i]/scale,end:next/scale}
}
function draw(){
  if(!plan||!chart.clientWidth) return
  const w=chart.clientWidth,h=chart.clientHeight
  const rows=view.indices.map(sample),step=(w-50)/rows.length
  const x=i=>48+step*i
  const mw=Math.max(0,...rows.flatMap(r=>[r.load,r.grid]))
  const ms=Math.max(0,...rows.flatMap(r=>[r.stored,r.end]))
  const y=v=>h*.55-v/(mw||1)*h*.46,z=v=>h*.88-v/(ms||1)*h*.19
  let svg='<svg xmlns="http://www.w3.org/2000/svg" font-size="11" font-family="monospace" fill="#c7dddd">'
  function tick(top,label){
    svg+='<path stroke="#396068" d="M48 '+top+'H'+(w-2)+'"/><text text-anchor="end" x="42" y="'+(top+4)+'">'+label+'</text>'
  }
  const axis=v=>v>=1e7?+(v/1e6).toFixed(1)+'k':v<1?'<.001':+(v/1000).toFixed(v<10000?3:v<100000?2:v<1000000?1:0)
  if(mw) tick(y(mw),axis(mw))
  if(mw) tick(y(mw/2),axis(mw/2))
  tick(y(0),'0')
  if(ms) tick(z(ms),axis(ms))
  tick(z(0),'0')
  svg+='<text x="8" y="11">kW</text><text x="8" y="'+(h*.69-12)+'">kWh</text>'
  for(const [key,color] of [['load','#ffad72'],['grid','#6ee5bf'],['stored','#add4ff']]){
    const d=rows.map((r,i)=>key==='stored'?'L'+x(i+1)+' '+z(r.end):'V'+y(r[key])+'H'+x(i+1)).join('')
    svg+='<path d="M48 '+(key==='stored'?z(rows[0].stored):y(rows[0][key]))+d+'" fill="none" stroke="'+color+'" stroke-width="2" stroke-linejoin="round"/>'
  }
  const marks=Math.min(rows.length,w>500?6:3)
  for(let j=0;j<marks;j++){
    const i=Math.round(j*(rows.length-1)/Math.max(1,marks-1))
    svg+='<text x="'+Math.min(w-18,x(i))+'" y="'+(h-8)+'" text-anchor="middle">'+begin(meter.end[view.indices[i]]).slice(-5)+'</text>'
  }
  chart.innerHTML=svg+'<path id="marker" stroke="white" stroke-dasharray="4 3" /></svg>'
  inspect()
}
function inspect(){
  if(!plan) return
  const k=Number(slider.value),i=view.indices[k],r=sample(i)
  const x=48+(k+.5)*(chart.clientWidth-50)/view.indices.length
  $('marker').setAttribute('d','M'+x+' 10V'+chart.clientHeight*.9)
  const values=[stamp(begin(meter.end[i])),tr('Load ','负荷 ')+kw(r.load),tr('Grid ','取电 ')+kw(r.grid),
    tr('Start ','期初 ')+(r.stored/1000).toFixed(3)+' kWh']
  $('readout').innerHTML=values.map(v=>'<span>'+v+'</span>').join('')
  slider.setAttribute('aria-valuetext',values.join(', '))
}
function point(e){
  if(!plan) return
  slider.value=Math.floor((e.clientX-chart.getBoundingClientRect().left-48)/(chart.clientWidth-50)*view.indices.length)
  inspect()
}
chart.onpointerdown=point
chart.onpointermove=e=>{if(e.pointerType==='mouse'||e.buttons)point(e)}
slider.oninput=inspect
new ResizeObserver(draw).observe(chart)
for(const key in defaults) $(key).oninput=refresh
$('apply').onclick=()=>{if(plan){$('capW').value=plan.bestW/1000;refresh()}}
$('defaults').onclick=()=>{for(const key in defaults) $(key).value=$(key).defaultValue;refresh()}
$('span').onclick=()=>{focusPeak=false;selectSpan()}
$('spike').onclick=()=>{focusPeak=true;selectSpan()}
$('lang').onclick=()=>{
  chinese=!chinese
  document.documentElement.lang=tr('en','zh-CN')
  document.title=tr('PeakSpan · Battery sizing','PeakSpan · 电池容量估算')
  $('lang').lang=tr('zh-CN','en')
  put('lang',tr('简体中文','English'))
  for(const [el,en] of translations) el.textContent=tr(en,el.dataset.cn)
  refresh()
}
$('save').onclick=()=>{
  if(!plan) return
  const target=plan.target.kind==='finite'
  const blob=new Blob([dispatch(meter,plan,target)],{type:'text/csv'})
  const a=document.createElement('a')
  a.href=URL.createObjectURL(blob)
  a.download=target?'target.csv':'dispatch.csv'
  a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),30000)
}
async function openMeter(file){
  const id=++seq
  clear()
  meter=null
  put('source',tr('Reading…','读取中…'))
  try {
    if(file?.size>1500000) throw Error('CSV > 1.5 MB')
    let data
    if(file) data=await file.arrayBuffer()
    else {
      if(!example){
        const response=await fetch('./steel.csv')
        if(!response.ok) throw Error('steel.csv · '+response.status)
        example=await response.arrayBuffer()
      }
      data=example
    }
    if(id!==seq) return
    meter=parse(new TextDecoder('utf-8',{fatal:true}).decode(data))
    filename=file?.name
    focusPeak=false
    refresh()
  } catch(e){
    if(id===seq){
      put('source',file?.name||'steel.csv')
      clear(e.message)
    }
  }
}
$('import').onclick=()=>$('file').click()
$('file').onchange=()=>{
  const f=$('file').files[0]
  $('file').value=''
  if(f) openMeter(f)
}
$('reset').onclick=()=>openMeter()
openMeter()
