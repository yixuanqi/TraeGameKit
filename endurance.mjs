import {meter,plan} from './probe.mjs'

const directions=[['KeyD',1,0],['KeyS',0,1],['KeyA',-1,0],['KeyW',0,-1]]
const cell=(p,dx=0,dy=0)=>[p.region,Math.floor(p.x/256)+dx,Math.floor(p.y/256)+dy].join('/')

export function navigatorFor(profile){
  const idle=profile==='ink-idle'
  const visits=new Map(),blocked=new Map()
  const stats={uniqueCells:0,newCells:0,revisits:0,detours:0,stalled:false,maxDrift:0,
    noProgressMs:0,maxNoProgressMs:0,simulationTicks:0}
  let prev,origin,prevMs,lastDirection,stuck=0,steps=0,explored=0,frozenMs=0
  function keys(p,n){
    if(p?.phase!=='play')return plan(p,n)
    if(idle)return []
    // Score a short corridor. Avoid repeating an edge that failed to advance.
    let best=-Infinity,chosen
    for(const [key,dx,dy] of directions){
      let score=key===lastDirection?2:0
      for(let k=1;k<=3;k++){
        const count=visits.get(cell(p,k*dx,k*dy))||0
        score+=(count?-Math.min(6,count):4)/k
      }
      if(blocked.get(cell(p)+key)>steps)score-=100
      if(score>best){best=score;chosen=key}
    }
    return [chosen,...plan(p,n).slice(1)]
  }
  function observe(p,input,ms){
    const old=prev,dt=ms-prevMs
    prev=p;prevMs=ms
    if(p.phase!=='play'){stuck=0;lastDirection=null;frozenMs=0;return}
    if(!Number.isFinite(p.x)||!Number.isFinite(p.y)||!Number.isFinite(p.gameFrame))
      throw Error('invalid game telemetry')
    origin??=p
    stats.maxDrift=Math.max(stats.maxDrift,Math.round(Math.hypot(p.x-origin.x,p.y-origin.y)))
    const key=cell(p),count=visits.get(key)||0
    visits.set(key,count+1)
    stats.uniqueCells=visits.size
    const continuous=old?.phase==='play'&&old.region===p.region
    const tick=continuous&&p.gameFrame>old.gameFrame
    const gain=Number.isFinite(p.exploredPct)&&p.exploredPct>explored
    if(Number.isFinite(p.exploredPct))explored=Math.max(explored,p.exploredPct)
    if(!continuous){stuck=0;lastDirection=null;return}
    if(tick)stats.simulationTicks++
    frozenMs=tick?0:frozenMs+dt
    if(frozenMs>=10000)stats.simulationStalled=true
    if(idle)return
    steps++
    if(tick&&key!==cell(old)){
      if(count)stats.revisits++
      else stats.newCells++
    }
    stats.noProgressMs=tick&&(!count||gain)?0:stats.noProgressMs+dt
    stats.maxNoProgressMs=Math.max(stats.maxNoProgressMs,stats.noProgressMs)
    if(stats.noProgressMs>=30000)stats.stalled=true
    const dir=directions.find(([name])=>name===input[0])
    if(!dir)return
    const [name,dx,dy]=dir
    if(lastDirection!==name)stuck=0
    lastDirection=name
    const advance=(p.x-old.x)*dx+(p.y-old.y)*dy
    stuck=advance<8?stuck+1:0
    if(stuck>=3){
      blocked.set(key+name,steps+18)
      stats.detours++
      lastDirection=null;stuck=0
    }
  }
  function problem(){
    if(idle&&stats.maxDrift>32)return 'idle drift exceeded 32 units'
    if(stats.stalled)return 'no exploration progress for 30s'
    if(stats.simulationStalled||stats.simulationTicks<2)return 'missing simulation ticks'
    if(!idle&&!stats.newCells)return 'no new cells'
  }
  return {observe,keys,stats,problem}
}

export function windowsFor(write){
  let row,measure
  function finish(){
    if(!row)return
    row.heapDelta=row.heapStart==null||row.heap==null?null:row.heap-row.heapStart
    row.cachedDelta=row.cachedStart==null||row.cachedEnd==null?null:row.cachedEnd-row.cachedStart
    write(row)
    row=null
  }
  function add(ms,gaps,heap,play,p){
    const startMs=Math.floor(ms/15000)*15000
    if(row?.startMs!==startMs){
      finish()
      measure=meter()
      row={startMs,samples:0,playSamples:0,frames:0,pendingPeak:null,bakePeakMs:null}
    }
    row.lastMs=ms;row.samples++
    if(!play)return
    row.playSamples++
    Object.assign(row,measure(gaps,heap))
    row.heapStart??=heap
    row.cachedStart??=p.cachedChunks
    row.cachedEnd=p.cachedChunks
    row.exploredPct=p.exploredPct
    if(Number.isFinite(p.pendingChunks))row.pendingPeak=Math.max(row.pendingPeak??0,p.pendingChunks)
    if(Number.isFinite(p.bakeMs))row.bakePeakMs=Math.max(row.bakePeakMs??0,p.bakeMs)
  }
  return {add,finish}
}

export function incidentsFor(write){
  const recent=[]
  let pending,number=0
  function finish(){
    if(!pending)return
    const last=pending.samples.at(-1)
    pending.truncated=!!last.terminal||last.ms<pending.ms+5000
    write(pending)
    pending=null
  }
  function add(sample,reason){
    // On timeout the final sample may already be older than the lookback.
    const anchor=sample.terminal&&recent.length?recent.at(-1).ms:sample.ms
    while(recent.length&&recent[0].ms<anchor-5000)recent.shift()
    recent.push(sample)
    if(pending){
      pending.samples.push(sample)
      if(reason)pending.events.push({ms:sample.ms,reason})
      if(!sample.terminal&&sample.ms>=pending.ms+5000)finish()
      return
    }
    if(reason&&number<12){
      pending={number:++number,ms:sample.ms,reason,events:[],samples:[...recent]}
      return number
    }
  }
  return {add,finish}
}
