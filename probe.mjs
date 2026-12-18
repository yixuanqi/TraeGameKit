// Node-side watchdog. It continues when the browser main thread is blocked.
export async function deadline(promise,ms,stage){
  let timer
  const timeout=new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error(stage+' timeout')),ms)})
  try{return await Promise.race([promise,timeout])}
  finally{clearTimeout(timer)}
}

// Browser observers only. Never write game state or call test commands.
export function observeFrames(){
  let last
  const deltas=[]
  function tick(now){
    if(last!==undefined && now>last && deltas.length<4096)deltas.push(now-last)
    last=now
    requestAnimationFrame(tick)
  }
  window.__tgkDrain=()=>deltas.splice(0)
  const tasks=[]
  if(PerformanceObserver.supportedEntryTypes.includes('longtask')){
    new PerformanceObserver(list=>{
      for(const e of list.getEntries())if(tasks.length<128)tasks.push([e.startTime,e.duration])
    }).observe({type:'longtask'})
  }
  const animations=PerformanceObserver.supportedEntryTypes.includes('long-animation-frame')?[]:null
  if(animations)new PerformanceObserver(list=>{
    for(const e of list.getEntries())if(animations.length<128)animations.push({
      startTime:e.startTime,duration:e.duration,renderStart:e.renderStart,
      scripts:e.scripts.map(({duration,invokerType})=>({duration,invokerType}))
    })
  }).observe({type:'long-animation-frame'})
  window.__tgkTiming=()=>({last,now:performance.now(),tasks:tasks.splice(0),animations:animations?.splice(0)??null})
  requestAnimationFrame(tick)
}

export function inspectPage(ink){
  const frame={title:document.title,version:document.querySelector('meta[name="game-version"]')?.content||null,
    deltas:window.__tgkDrain(),heap:performance.memory?.usedJSHeapSize??null}
  frame.timing=window.__tgkTiming()
  if(!ink)return frame
  if(!document.querySelector('canvas'))throw Error('missing game canvas')
  const bridge=window.__GAME_TEST__
  if(bridge?.gameId!=='ink-lab')throw Error('ink-lab observation bridge unavailable; use page for black-box checks')
  const begin=performance.now()
  const {ui,hero,world,mapFog,frameCount,streaming,memory,boss}=bridge.getState()
  frame.bridgeMs=performance.now()-begin
  const phase=document.body.classList.contains('intro-active')?'intro':
    ui.cutsceneActive?'cutscene':ui.onTitleScreen?'title':
    ui.modalOpen&&ui.duelResult==='lose'&&hero?.hp===0?'defeat':ui.modalOpen?'modal':
    ui.paused||ui.mapOpen||ui.scenicResting?'paused':!hero?'loading':hero.hp<=0?'dead':'play'
  frame.ink={phase,gameFrame:frameCount,x:hero?.x,y:hero?.y,hp:hero?.hp,animation:hero?.animState,
    duel:ui.duelResult,bossType:boss?.archetype,bossMax:boss?.maxHp,move:boss?.activeMoveId,pct:boss?.activeMovePct,
    region:world?.region,inCave:world?.inCave,gourds:hero?.gourds,bossAwake:boss?.awake,bossHp:boss?.hp,
    exploredPct:mapFog?.exploredPct,cachedChunks:streaming?.cachedChunks,
    pendingChunks:streaming?.pendingChunks,bakeMs:streaming?.lastFrameBakeMs,
    canvasMB:memory?.totalGpuCanvasMB}
  return frame
}

export function plan(state,n){
  if(!state)return []
  if(state.phase==='defeat')return ['Escape']
  if(['intro','title','cutscene'].includes(state.phase))return ['Enter']
  if(state.phase!=='play')return []
  const direction=['KeyD','KeyS','KeyA','KeyW'][Math.floor(n/10)%4]
  return [direction,...(n%8===2?['KeyJ']:n%8===6?['Space']:[])]
}

export function recordGame(g,p){
  const prev=g.last
  g.last=p
  if((p.phase==='dead'||p.phase==='defeat')&&!g.awaitingRespawn){
    g.awaitingRespawn=true
    g.deaths++
  }
  if(p.phase!=='play')return
  if(g.awaitingRespawn){g.respawns++;g.awaitingRespawn=false}
  if(!g.playSamples)g.initial={x:p.x,y:p.y,hp:p.hp,exploredPct:p.exploredPct}
  if(/^slash_[123]$|^heavy_cleave$|^iaido_flash$/.test(p.attack))g.attackAnimations++
  g.playSamples++
  if(prev?.phase==='play' && prev.region===p.region && p.gameFrame>prev.gameFrame){
    const d=Math.hypot(p.x-prev.x,p.y-prev.y)
    if(Number.isFinite(d)&&d>=1){
      g.distance=Math.round((g.distance+d)*10)/10
      g.movingSamples++
    }
  }
}

// Nearest-rank percentiles of rAF gaps, rounded to milliseconds. Bounded histogram.
export function meter(){
  const bins=new Uint32Array(7002)
  let frames=0,maxMs=0,over50=0,over100=0
  function percentile(q){
    if(!frames)return null
    let target=Math.ceil(frames*q)
    for(let i=0;i<bins.length;i++)if((target-=bins[i])<=0)return i
  }
  return (deltas,heap)=>{
    for(const d of deltas){
      if(!Number.isFinite(d)||d<=0)continue
      bins[Math.min(7001,Math.round(d))]++
      frames++
      maxMs=Math.max(maxMs,Math.round(d))
      if(d>50)over50++
      if(d>100)over100++
    }
    return {frames,p50Ms:percentile(.5),p95Ms:percentile(.95),p99Ms:percentile(.99),maxMs,over50,over100,heap}
  }
}
