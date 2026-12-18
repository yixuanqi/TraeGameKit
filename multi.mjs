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
    const input=walk.keys(p,n)
    // b195cd55: the road checkpoint is directly east of the landing.
    // Leave the bridge axis first. Yield to the regular planner if blocked.
    if(!stats.checkpointExpired&&p.phase==='play'&&p.region==='east_road'&&
        stats.eastCells<10&&stats.noProgressMs<3000){
      input[0]=p.y<plan.bridge.y+810?'KeyS':'KeyD'
    }
    if(p.phase==='play'&&p.hp<55&&p.gourds>0&&n>=nextDrink){
      nextDrink=n+8
      return [input[0],'KeyQ']
    }
    return input
  }
  return {observe,keys,stats,objective:gate.stats,exploring:gate.done,
    problem:()=>gate.problem()||walk.problem()||multiProblem(gate.stats,stats,seconds)}
}
