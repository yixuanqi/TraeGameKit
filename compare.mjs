// Offline evidence viewer. Only reads two explicit local job directories.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {pathToFileURL} from 'node:url'
import {multiFor,multiProblem} from './multi.mjs'

export function checkPair(a,b){
  if(a.profileCPU||b.profileCPU)throw Error('CPU diagnostic cannot be a baseline')
  if(!['ink-explore','ink-multi'].includes(a.profile)||b.profile!=='ink-idle')throw Error('expected exploration then ink-idle')
  if(a.profile==='ink-multi'){
    const reason=multiProblem(a.objective,a.navigation,a.seconds)
    if(reason)throw Error(reason)
    if(![a,b].every(s=>s.elapsed>=s.seconds))throw Error('short multi pair')
  }
  for(const s of [a,b])if(s.status!=='passed'||!s.playPerformance?.frames)throw Error('pair incomplete or failed')
  for(const s of [a,b])
    if(!Number.isFinite(s.startTime)||!Number.isFinite(s.endTime)||s.startTime>=s.endTime)
      throw Error('missing or invalid time range')
  if(a.startTime<b.endTime&&b.startTime<a.endTime)throw Error('overlapping jobs')
  if(a.segmentSeconds!==b.segmentSeconds)throw Error('mismatched video segments')
  if(a.eastExperiment)throw Error('experimental arena run is not a standard exploration baseline')
  for(const k of ['commit','tree','entrySha256','browser','video','seconds','executor'])
    if(a[k]==null||a[k]!==b[k])throw Error('mismatched '+k)
}

const root=process.env.TGK_HOME||path.join(os.homedir(),'.traegamekit','jobs')
function read(id){
  if(!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id))throw Error('invalid task ID')
  const file=name=>fs.readFileSync(path.join(root,id,name),'utf8')
  const state=JSON.parse(file('state.json'))
  if(state.id!==id)throw Error('task ID mismatch')
  const lines=name=>file(name+'.jsonl').trim().split('\n').map(line=>JSON.parse(line))
  const windows=lines('windows')
  const events=lines('timeline')
  const first=events[0],last=events.at(-1)
  if(first.type!=='load'||first.commit!==state.commit||first.profile!==state.profile||
     last.type!=='end'||last.status!==state.status)throw Error('incomplete timeline')
  const samples=events.filter(x=>x.type==='sample')
  if(samples.length!==state.samples||windows.reduce((n,w)=>n+w.samples,0)!==samples.length||
     windows.reduce((n,w)=>n+w.frames,0)!==state.playPerformance?.frames)throw Error('inconsistent evidence')
  if(state.profile==='ink-multi'&&state.status==='passed'){
    const plan=JSON.parse(file('plan.json'))
    if(plan.commit!==state.commit)throw Error('mismatched goal plan')
    const nav=multiFor(plan,undefined,state.seconds)
    let keys=[]
    for(const row of events){
      if(row.type==='input')keys=row.keys
      if(row.type!=='sample')continue
      nav.observe(row.game,keys,row.ms)
      keys=[]
    }
    if(state.navigation?.targetAdvances!=null){
      for(const k of ['targetAdvances','maxCoverageGapMs','maxImmobileMs','maxNoProgressMs','reroutes'])
        if(nav.stats[k]!==state.navigation[k])throw Error('inconsistent navigation metric '+k)
    }
    if(nav.problem()||nav.objective.first.crossed!==state.objective?.first?.crossed||
        nav.stats.eastCells!==state.navigation?.eastCells||nav.stats.activeMs!==state.navigation?.activeMs)
      throw Error('inconsistent multi-region evidence')
  }
  return {...state,windows,samples,startTime:first.time,endTime:last.time}
}
const fmt=n=>Number.isFinite(n)?Number(n.toFixed(2)):'—'
const mb=n=>Number.isFinite(n)?fmt(n/1048576):'—'
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')

function map(samples){
  const points=samples.map(s=>s.game).filter(p=>p.phase==='play')
  const xs=points.map(p=>p.x),ys=points.map(p=>p.y)
  const left=Math.min(...xs),top=Math.min(...ys)
  const width=Math.max(1,Math.max(...xs)-left),height=Math.max(1,Math.max(...ys)-top)
  const scale=Math.min(740/width,220/height)
  const pos=p=>[400+(p.x-left-width/2)*scale,130+(p.y-top-height/2)*scale]
  let prev,d=''
  for(const {game:p} of samples){
    if(p.phase!=='play'){prev=null;continue}
    d+=(prev?.region===p.region?'L':'M')+pos(p).map(fmt).join(' ')
    prev=p
  }
  const dot=(p,c)=>{const [x,y]=pos(p);return `<circle cx="${x}" cy="${y}" r="6" fill="${c}"/>`}
  return `<svg viewBox="0 0 800 260" role="img" aria-label="探索路径，绿色起点，橙色终点"><path d="${d}" fill="none" stroke="#157574" stroke-width="3"/>${dot(points[0],'#4bb388')}${dot(points.at(-1),'#dd652d')}</svg>`
}

function table(s,name){
  const g=s.game,p=s.playPerformance
  const rows=s.windows.map(w=>`<tr><td>${fmt(w.startMs/1000)}–${fmt(w.lastMs/1000)}</td>
    <td>${w.frames}</td><td>${fmt(w.p95Ms)}</td><td>${fmt(w.p99Ms)}</td><td>${fmt(w.maxMs)}</td>
    <td>${mb(w.heap)}</td><td>${mb(w.heapDelta)}</td><td>${fmt(w.cachedEnd)}</td><td>${fmt(w.pendingPeak)}</td></tr>`).join('')
  return `<section><h2>${name} · ${s.seconds} 秒</h2>
    <p>探索率 ${fmt(g.initial.exploredPct)}% → ${fmt(g.last.exploredPct)}%　${s.profile==='ink-multi'?'过桥后':''}经过 ${s.navigation.uniqueCells} 格　回营 ${g.respawns} 次</p>
    ${s.profile==='ink-multi'?`<p>进入东路 ${fmt(s.objective.first.crossed/1000)} 秒　东路新增 ${s.navigation.eastCells} 格　后续有效玩法 ${fmt(s.navigation.activeMs/1000)} 秒　最长无进展 ${fmt(s.navigation.maxNoProgressMs/1000)} 秒</p>
    ${s.navigation.targetAdvances==null?'':`<p>返程有效推进 ${fmt(s.navigation.targetAdvances)} 次　路线冷却 ${fmt(s.navigation.reroutes)} 次　最长连续低位移 ${fmt(s.navigation.maxImmobileMs/1000)} 秒　最长未新增网格 ${fmt(s.navigation.maxCoverageGapMs/1000)} 秒</p>`}
    <p>过桥后区域　${s.navigation.regions.map(esc).join('、')}。决斗和赶路阶段使用更高采样频率，整场统计包含该阶段。</p>`:''}
    <p>玩法 P95 / P99 为 ${p.p95Ms} / ${p.p99Ms} ms　最长 ${p.maxMs} ms　超过 100 ms 共 ${p.over100} 次</p>
    <div><table><thead><tr>${['采样时间（秒）','间隔数','P95','P99','最大','堆末值','堆变化','缓存块','待加载峰值'].map(h=>'<th>'+h+'</th>').join('')}</tr></thead><tbody>${rows}</tbody></table></div>
    <small>任务 ${esc(s.id)}</small></section>`
}
function render(a,b){
  checkPair(a,b)
  return `<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
  <title>赤沙悬墨 · 探索与静置</title><style>
  body{font:15px/1.7 system-ui;color:#253940;background:#f6f5ef;margin:4% auto;padding:0 4%;max-width:960px;font-variant-numeric:tabular-nums}
  h1,h2{line-height:1.25}section{border-top:2px solid #157574;margin-top:2em}small{color:#576866;overflow-wrap:anywhere}
  svg{max-height:310px;width:100%;background:#e7eeea}div{overflow:auto}table{border-collapse:collapse;width:100%;white-space:nowrap}
  th,td{text-align:right;padding:7px;border-bottom:1px solid #d6dad6}th{color:#157574}td:first-child,th:first-child{text-align:left}
  </style><body><small>TraeGameKit　/　${a.navigation.targetAdvances!=null?'M2.5.2':a.profile==='ink-multi'?'M2.3':'M1.1'}　·　${esc(a.commit)}　·　Chrome ${esc(a.browser)}　·　录像${a.video?'开启':'关闭'}</small>
  <h1>赤沙悬墨 · 探索与静置</h1><p>探索轨迹　绿色起点，橙色终点。跨区域、死亡或中断处断开。避障转向 ${a.navigation.detours} 次。</p>
  ${map(a.samples)}${table(a,'探索')}${table(b,'静置')}
  <p>以采样结束时间划分 15 秒窗口。只汇总相邻两次均在玩法中的 rAF 间隔，单位为 ms。JS 堆以 MiB 计，缓存与待加载数量取自游戏采样。末窗可能不足 15 秒。单次对照无法判定内存泄漏。</p>
  <small>执行器 SHA-256　${esc(a.executor)}</small></body></html>`
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [a,b]=process.argv.slice(2).map(read)
  const html=render(a,b)
  const out=path.join(root,a.id,'comparison-'+b.id+'.html')
  fs.writeFileSync(out,html)
  console.log(out)
}
