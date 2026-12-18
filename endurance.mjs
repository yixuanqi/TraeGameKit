import {meter,plan} from './probe.mjs'

const directions=[['KeyD',1,0],['KeyS',0,1],['KeyA',-1,0],['KeyW',0,-1]]
const cell=(p,dx=0,dy=0)=>[p.region,Math.floor(p.x/256)+dx,Math.floor(p.y/256)+dy].join('/')

export function navigatorFor(profile,{east=false}={}){
  const idle=profile==='ink-idle'
  const visits=new Map(),blocked=new Map()
  const graph=new Map(),recent=[],hazards=[]
  let escape,until=0,route=[],nextPlan=0,eastUntil=0,nextEast=0,nextDrink=0
  // Search only observed crossings. The final step probes an unknown neighbour.
  function frontier(start){
    const queue=[start],from=new Map([[start,null]])
    let fallback
    for(const at of queue){
      const node=graph.get(at)
      for(const [key,dx,dy] of directions){
        if(blocked.get(at+key)>steps)continue
        if(visits.has(cell(node.p,dx,dy)))continue
        const path=[{at,key}]
        for(let edge=from.get(at);edge;edge=from.get(edge.at))path.push(edge)
        path.reverse()
        // Prefer a different stretch of boundary, even when the nearest probe
        // points into an unvisited cell just behind the same cliff.
        if(hazards.some(h=>h.until>steps&&h.p.region===node.p.region&&
          Math.hypot(node.p.x+dx*256-h.p.x,node.p.y+dy*256-h.p.y)<580)){
          fallback??=path
          continue
        }
        return path
      }
      for(const [key,to] of node.edges){
        if(from.has(to)||blocked.get(at+key)>steps)continue
        from.set(to,{at,key,to});queue.push(to)
      }
    }
    return fallback||[]
  }
  const stats={uniqueCells:0,newCells:0,revisits:0,detours:0,stalled:false,maxDrift:0,
    noProgressMs:0,maxNoProgressMs:0,simulationTicks:0,recoveries:0,plans:0}
  let prev,origin,prevMs,lastDirection,stuck=0,steps=0,explored=0,frozenMs=0
  const canMove=(p,k)=>!(blocked.get(cell(p)+k)>steps)
  const recovery=p=>escape&&steps<until&&canMove(p,escape)?escape:null
  function keys(p,n,seekFrontier=false){
    if(p?.phase!=='play')return plan(p,n)
    if(idle)return []
    const at=cell(p),free=k=>canMove(p,k)
    const plateau=east&&p.region==='plateau'&&!p.inCave&&Number.isFinite(p.bossHp)
    const combat=plateau&&p.bossAwake&&p.bossHp>0&&p.x>12500
    const move=k=>{
      if(plateau&&p.hp<=45&&p.gourds>0&&steps>=nextDrink){
        nextDrink=steps+6
        return [k,'KeyQ']
      }
      if(combat)return [k,n%5===0?'Space':'KeyJ']
      return [k,...plan(p,n).slice(1)]
    }
    if(recovery(p))return move(escape)
    // Ink Lab b195cd55: exits require the iron decree. Use normal inputs
    // toward the east arena, with a bounded attempt and cooldown.
    if(plateau&&stats.noProgressMs>=12000&&steps>=nextEast){
      eastUntil=steps+55;nextEast=eastUntil+30;route=[]
      stats.eastAttempts=(stats.eastAttempts||0)+1
    }
    if(plateau&&(steps<eastUntil||combat)){
      const dx=(p.bossHp>0?13460:14140)-p.x,dy=9600-p.y
      const x=dx>=0?'KeyD':'KeyA',y=dy>=0?'KeyS':'KeyW'
      const preferred=Math.abs(dy)>380||Math.abs(dx)<80?[y,x]:[x,y]
      const choice=preferred.find(free)
      if(choice)return move(choice)
    }
    if(route[0]?.to===at)route.shift()
    if(route[0]?.at!==at||!free(route[0].key))route=[]
    if(!route.length&&(seekFrontier||stats.noProgressMs>=6000)&&steps>=nextPlan){
      route=frontier(at);nextPlan=steps+6;stats.plans++
    }
    if(route.length)return move(route[0].key)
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
    return move(chosen)
  }
  function observe(p,input,ms,targetAdvance=false){
    const old=prev,dt=ms-prevMs
    prev=p;prevMs=ms
    if(p.phase!=='play'){stuck=0;lastDirection=null;frozenMs=0;escape=null;route=[];recent.length=0;return}
    if(!Number.isFinite(p.x)||!Number.isFinite(p.y)||!Number.isFinite(p.gameFrame))
      throw Error('invalid game telemetry')
    origin??=p
    stats.maxDrift=Math.max(stats.maxDrift,Math.round(Math.hypot(p.x-origin.x,p.y-origin.y)))
    const key=cell(p),count=visits.get(key)||0
    visits.set(key,count+1)
    if(!graph.has(key))graph.set(key,{p,edges:new Map()})
    stats.uniqueCells=visits.size
    const continuous=old?.phase==='play'&&old.region===p.region
    const tick=continuous&&p.gameFrame>old.gameFrame
    const gain=Number.isFinite(p.exploredPct)&&p.exploredPct>explored
    if(Number.isFinite(p.exploredPct))explored=Math.max(explored,p.exploredPct)
    if(!continuous){stuck=0;lastDirection=null;escape=null;route=[];recent.length=0;return}
    if(tick)stats.simulationTicks++
    frozenMs=tick?0:frozenMs+dt
    if(frozenMs>=10000)stats.simulationStalled=true
    if(idle)return
    steps++
    const valid=tick&&Math.hypot(p.x-old.x,p.y-old.y)<=512
    if(valid&&key!==cell(old)){
      if(count)stats.revisits++
      else stats.newCells++
    }
    stats.noProgressMs=valid&&(!count||gain||targetAdvance)?0:stats.noProgressMs+dt
    stats.maxNoProgressMs=Math.max(stats.maxNoProgressMs,stats.noProgressMs)
    if(stats.noProgressMs>=30000)stats.stalled=true
    const dir=directions.find(([name])=>name===input[0])
    if(!dir||!valid){stuck=0;lastDirection=null;return}
    const [name,dx,dy]=dir
    if(key!==cell(old)&&cell(old,dx,dy)===key){
      graph.get(cell(old)).edges.set(name,key)
      graph.get(key).edges.set(directions[(directions.indexOf(dir)+2)%4][0],cell(old))
      recent.push(key)
      if(recent.length>6)recent.shift()
      if(recent.length===6&&new Set(recent).size<=2){
        escape=name;until=steps+6;recent.length=0;route=[];stats.recoveries++
      }
    }
    if(lastDirection!==name)stuck=0
    lastDirection=name
    const advance=(p.x-old.x)*dx+(p.y-old.y)*dy
    stuck=advance<8?stuck+1:0
    if(stuck>=3){
      blocked.set(key+name,steps+120)
      hazards.push({p,until:steps+120})
      if(hazards.length>40)hazards.shift()
      route=[];nextPlan=steps
      const back=directions[(directions.indexOf(dir)+2)%4][0]
      escape=blocked.get(key+back)>steps?null:back
      until=steps+(stats.noProgressMs>=10000?16:7)
      stats.recoveries++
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
  return {observe,keys,stats,problem,canMove,recovery}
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
