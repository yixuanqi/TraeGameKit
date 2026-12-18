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
  let needsReturn=false,returnUntil=0,approach=0,eastTicks=0,lane=1
  Object.assign(stats,{returnAttempts:0,reentries:0})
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
      if(gate.stats.simulationStalled)stats.simulationStalled=true
      if(!gate.done())return
    }
    walk.observe(p,keys,ms)
    if(p.phase==='dead'||p.phase==='defeat'){
      needsReturn=true;returnUntil=0;eastTicks=0
    }else if(p.phase==='play'){
      if(needsReturn&&p.region==='plateau'&&!p.inCave&&!returnUntil){
        stats.returnAttempts++
        returnUntil=ms+40000
        emit('return',{ms,attempt:stats.returnAttempts})
      }
      if(needsReturn&&p.region==='east_road'&&!p.inCave&&p.x>plan.bridge.x2){
        if(prev?.region==='east_road'&&prev.phase==='play'&&p.gameFrame>prev.gameFrame)eastTicks++
        else eastTicks=0
        if(eastTicks>=1){
          needsReturn=false;returnUntil=0;stats.reentries++
          lane*=-1;approach=ms
          emit('reentry',{ms,x:p.x,y:p.y,count:stats.reentries})
        }
      }else eastTicks=0
    }
    if(ms-gate.stats.first.crossed>=25000)stats.checkpointExpired=true
    if(p.phase==='play'){
      const key=[p.region,Math.floor(p.x/256),Math.floor(p.y/256)].join('/')
      if(!stats.regions.includes(p.region)){
        stats.regions.push(p.region)
        emit('region',{ms,region:p.region,x:p.x,y:p.y})
      }
      if(prev?.phase==='play'&&prev.region===p.region&&p.gameFrame>prev.gameFrame&&
        Math.hypot(p.x-prev.x,p.y-prev.y)<=512){
        stats.activeMs+=ms-lastMs
        if(p.region==='east_road'&&!p.inCave&&!visited.has(key))stats.eastCells++
      }
      visited.add(key)
    }
    prev=p;lastMs=ms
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
    if(returning()&&!p.inCave){
      const flank=p.x>=plan.arena.x-2700&&p.x<plan.arena.x-800
      const dy=plan.bridge.y+(flank?(stats.returnAttempts%2?520:-500):0)-p.y
      const align=Math.abs(dy)>(flank?90:40)
      return [align?(dy>0?'KeyS':'KeyW'):'KeyD','Shift',...(!align&&n%7===0&&p.x<plan.bridge.x1?['Space']:[])]
    }
    const input=walk.keys(p,n)
    // b195cd55: the road checkpoint is directly east of the landing.
    // Leave the bridge axis first. Yield to the regular planner if blocked.
    const revisit=approach>0&&lastMs-approach<17000
    if((revisit||(!stats.checkpointExpired&&stats.eastCells<10))&&p.phase==='play'&&p.region==='east_road'&&
        (revisit||stats.noProgressMs<3000)){
      input[0]=(p.y-plan.bridge.y)*lane<810?(lane>0?'KeyS':'KeyW'):'KeyD'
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
