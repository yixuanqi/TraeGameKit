import {plan} from './probe.mjs'

export function animationBreakdown({startTime,duration,renderStart,scripts}){
  const longest=scripts.reduce((a,b)=>a.duration>b.duration?a:b,{duration:0})
  const render=renderStart>=startTime&&renderStart>0?Math.max(0,startTime+duration-renderStart):null
  return [startTime,duration,render,longest.duration,longest.invokerType??null]
}

export function patrol(){
  let direction='KeyA'
  return (p,n)=>{
    if(p?.phase!=='play')return plan(p,n)
    if(p.y>9480)return ['KeyW']
    if(p.y<9350)return ['KeyS']
    if(p.x<9360)direction='KeyD'
    if(p.x>9870)direction='KeyA'
    return [direction]
  }
}

export function classify(rows){
  const shots=rows.filter(r=>r.type==='capture'),peaks=[]
  let prev,frames=0,over100=0
  for(const r of rows){
    if(r.type!=='sample')continue
    const kind=prev==='play'?'play':prev==='defeat'?'respawn':null
    prev=r.game?.phase
    if(!kind||prev!=='play')continue
    let end=r.frameEnd
    for(const gap of r.gapsMs.slice().reverse()){
      const start=end-gap
      if(kind==='play'){frames++;if(gap>100)over100++}
      if(gap>=250)peaks.push({ms:r.ms,kind,gap,capture:Number.isFinite(end)?
        shots.some(s=>s.start<end&&s.end>start):null})
      end=start
    }
  }
  return {frames,over100,peaks}
}
