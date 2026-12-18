import {goalFor} from './goal.mjs'
import {navigatorFor} from './endurance.mjs'

export function multiProblem(objective,stats,seconds=0){
  if(objective?.stage!=='crossed'||objective.simulationStalled) return 'missing confirmed crossing'
  const required=Math.max(30000,seconds*750-90000)
  if(!(stats?.activeMs>=required&&stats.eastCells>=10))return 'insufficient exploration beyond bridge'
  if(stats.stalled||stats.simulationStalled)return 'interrupted exploration'
}

export function multiFor(plan,emit=()=>{},seconds=0){
  const gate=goalFor(plan,emit),walk=navigatorFor('ink-explore')
  const stats=Object.assign(walk.stats,{eastCells:0,activeMs:0,regions:[]})
  const visited=new Set()
  const grid=p=>[p.region,Math.floor(p.x/256),Math.floor(p.y/256)].join('/')
  function corridor(p,sign){
    const known=new Set()
    for(let i=1;i<=6;i++){
      const y=plan.bridge.y+sign*Math.min(i*256,810)
      const key=grid({...p,x:p.x+Math.max(0,i-4)*256,y})
      if(visited.has(key))known.add(key)
    }
    return known.size
  }
  let needsReturn=false,returnUntil=0,approach=0,lane=1
  // Route memory belongs to this run only. Positive Y is south.
  const lanes=[1,-1].map(sign=>({sign,wins:0,blockedUntil:0}))
  let selected=lanes[0],traversed,switchedAt=-Infinity
  const flank=p=>p.x>=plan.arena.x-2700&&p.x<plan.arena.x-800
  function choose(ms){
    const open=lanes.filter(l=>ms>=l.blockedUntil)
    if(!open.length)return lanes.reduce((a,b)=>a.blockedUntil<=b.blockedUntil?a:b)
    return open.reduce((a,b)=>a.wins>=b.wins?a:b)
  }
  function avoid(l,ms,reason){
    if(ms<l.blockedUntil)return
    l.blockedUntil=ms+120000
    selected=choose(ms)
    stats.reroutes++
    emit('avoid',{ms,lane:l.sign,reason,until:l.blockedUntil})
  }
  Object.assign(stats,{lanes,reroutes:0,returnAttempts:0,reentries:0,
    phase:'approach',targetAdvances:0,maxImmobileMs:0,immobileMs:0,coverageGapMs:0,maxCoverageGapMs:0})
  let bestX,advanceMs
  function returning(){return lastMs<returnUntil&&prev?.phase==='play'&&prev.region==='plateau'}
  let prev,lastMs,nextDrink=0,retries=0,until=0
  function observe(p,keys,ms){
    if(!gate.done()){
      if((p.phase==='dead'||p.phase==='defeat')&&gate.stats.stage==='approach'){
        retries++;until=ms+18000
        emit('reroute',{ms,retries,x:p.x,y:p.y})
      }
      lastMs=ms
      gate.observe(p,keys,ms)
      stats.phase=p.phase!=='play'?p.phase:p.bossAwake&&p.bossHp>0?'combat':gate.stats.stage
      if(gate.stats.simulationStalled)stats.simulationStalled=true
      if(!gate.done())return
    }
    const moving=p.phase==='play'&&prev?.phase==='play'&&p.region===prev.region
    const distance=moving?Math.hypot(p.x-prev.x,p.y-prev.y):0
    const valid=moving&&p.gameFrame>prev.gameFrame&&distance<=512
    const dt=ms-lastMs
    stats.immobileMs=valid&&distance<8&&keys[0]?.match(/^Key[WASD]$/)?stats.immobileMs+dt:0
    stats.maxImmobileMs=Math.max(stats.maxImmobileMs,stats.immobileMs)
    // Only a new high-water mark on the eastbound leg earns target progress.
    // A jump or a new life cannot transfer displacement into an adjacent sample.
    const outbound=returning()&&ms<returnUntil&&!p.inCave&&p.region==='plateau'
    if(outbound&&!valid&&p.phase==='play')bestX=Math.max(bestX,p.x)
    const advance=outbound&&valid&&p.x>prev.x&&p.x>=bestX+64
    if(advance){
      bestX=p.x;advanceMs=ms;stats.targetAdvances++
    }
    const detours=stats.detours,cells=stats.newCells
    walk.observe(p,keys,ms,advance)
    if(valid){
      stats.coverageGapMs=stats.newCells>cells?0:stats.coverageGapMs+dt
      stats.maxCoverageGapMs=Math.max(stats.maxCoverageGapMs,stats.coverageGapMs)
    }
    if(returnUntil&&ms>=returnUntil){
      avoid(traversed??selected,ms,'timeout')
      returnUntil=0
      needsReturn=false
    }
    if(p.phase==='dead'||p.phase==='defeat'){
      needsReturn=true;returnUntil=0;traversed=null
    }else if(p.phase==='play'){
      if(needsReturn&&p.region==='plateau'&&!p.inCave&&!returnUntil){
        stats.returnAttempts++
        returnUntil=ms+40000
        bestX=p.x;advanceMs=ms
        selected=choose(ms);traversed=null
        emit('return',{ms,attempt:stats.returnAttempts,lane:selected.sign})
      }
      if(returnUntil&&p.region==='plateau'&&!p.inCave&&flank(p)){
        if(Math.abs(p.y-plan.bridge.y)>300)traversed=lanes.find(l=>l.sign===Math.sign(p.y-plan.bridge.y))
        const blocked=stats.detours>detours&&keys[0]==='KeyD'
        if(valid&&(blocked||ms-advanceMs>=6000)&&ms-switchedAt>1500){
          avoid(traversed??selected,ms,blocked?'blocked':'not converging')
          switchedAt=ms
          advanceMs=ms
        }
      }
      if(needsReturn&&valid&&p.region==='east_road'&&!p.inCave&&!prev.inCave&&
          Math.min(p.x,prev.x)>plan.bridge.x2){
        needsReturn=false;returnUntil=0;stats.reentries++
        if(traversed)traversed.wins++
        const south=corridor(p,1),north=corridor(p,-1)
        lane=south===north?-lane:south<north?1:-1
        approach=ms
        emit('reentry',{ms,x:p.x,y:p.y,count:stats.reentries})
      }
    }
    if(ms-gate.stats.first.crossed>=25000)stats.checkpointExpired=true
    if(p.phase==='play'){
      const key=grid(p)
      if(!stats.regions.includes(p.region)){
        stats.regions.push(p.region)
        emit('region',{ms,region:p.region,x:p.x,y:p.y})
      }
      if(valid){
        stats.activeMs+=ms-lastMs
        if(p.region==='east_road'&&!p.inCave&&!visited.has(key))stats.eastCells++
      }
      visited.add(key)
    }
    prev=p;lastMs=ms
    stats.phase=p.phase!=='play'?p.phase:returning()?'return':
      p.bossAwake&&p.bossHp>0?'combat':'explore'
  }
  function keys(p,n){
    if(!gate.done()){
      // Alternate the south approach and the direct line after failed attempts.
      if(retries%2&&lastMs<until&&gate.stats.stage==='approach'&&p.phase==='play'&&p.region==='plateau'&&
          !p.bossAwake&&p.x>=plan.arena.x-2700&&p.x<plan.arena.x-800){
        const dy=plan.arena.y+520-p.y
        return [Math.abs(dy)<100?'KeyD':dy>0?'KeyS':'KeyW','Shift',...(n%6===0?['Space']:[])]
      }
      return gate.keys(p,n)
    }
    const escape=p.phase==='play'&&walk.recovery(p)
    if(escape)return [escape]
    if(returning()&&!p.inCave){
      const dy=plan.bridge.y+(flank(p)?(selected.sign>0?520:-500):0)-p.y
      const align=Math.abs(dy)>(flank(p)?90:40)
      const dir=align?(dy>0?'KeyS':'KeyW'):'KeyD'
      if(!walk.canMove(p,dir)||lastMs<selected.blockedUntil)return walk.keys(p,n)
      return [dir,'Shift',...(!align&&n%7===0&&p.x<plan.bridge.x1?['Space']:[])]
    }
    const input=walk.keys(p,n,p.region==='east_road'&&stats.noProgressMs>=3000)
    // b195cd55: the road checkpoint is directly east of the landing.
    // Leave the bridge axis first. Yield to the regular planner if blocked.
    const revisit=approach>0&&lastMs-approach<17000
    if((revisit||(!stats.checkpointExpired&&stats.eastCells<10))&&p.phase==='play'&&p.region==='east_road'&&
        stats.noProgressMs<3000){
      const dir=(p.y-plan.bridge.y)*lane<810?(lane>0?'KeyS':'KeyW'):'KeyD'
      if(walk.canMove(p,dir))input[0]=dir
    }
    if(p.phase==='play'&&p.hp<55&&p.gourds>0&&n>=nextDrink){
      nextDrink=n+8
      return [input[0],'KeyQ']
    }
    return input
  }
  return {observe,keys,stats,objective:gate.stats,exploring:gate.done,returning,
    problem:()=>gate.problem()||walk.problem()||multiProblem(gate.stats,stats,seconds)}
}
