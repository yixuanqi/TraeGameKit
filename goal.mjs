import {plan as menu} from './probe.mjs'

// Parse numeric metadata only. Never import game modules into Node.
export function compilePlan(files){
  const src=name=>files.get('/src/'+name+'.js')?.toString('utf8')||''
  const xy=src('world/regions/plateau').match(/id:\s*'pl_east_bridge_arena'[\s\S]{0,250}?anchor:\s*\{\s*x:\s*(\d+),\s*y:\s*(\d+)/)
  const span=src('terrain/continentSpec').match(/id:\s*'bridge_east_drawbridge'[^}]*?requiresFact:\s*'has_iron_decree'[^}]*?x1:\s*(\d+),\s*y1:\s*(\d+),[^}]*?x2:\s*(\d+),\s*y2:\s*(\d+)/)
  const width=src('terrain/continentSpec').match(/id:\s*'bridge_east_drawbridge'[^}]*?halfW:\s*(\d+)/)
  if(!xy||!span||!(+width?.[1]>0)||+xy[1]>=+span[1]||+span[1]>=+span[3]||span[2]!==span[4]||!src('runtime/progressionFlow').includes("set('has_iron_decree', true)"))
    throw Error('unsupported plateau or bridge contract')
  const moves={}
  for(const m of src('combat/combatActions').matchAll(/id:\s*'(modao_\w+)'((?:(?!\bid:)[\s\S]){1,1500})/g)){
    const active=m[2].match(/activeStart:\s*([\d.]+),\s*activeEnd:\s*([\d.]+)/)
    if(active&&+active[1]>0&&+active[1]<+active[2]&&+active[2]<=1)
      moves[m[1]]={start:+active[1],end:+active[2],dodge:/unblockable:\s*true/.test(m[2])&&!/limitParryable:\s*true/.test(m[2])}
  }
  if(!moves.modao_sweep||!moves.modao_unblockable)throw Error('unsupported combat contract')
  return {arena:{x:+xy[1],y:+xy[2]},bridge:{x1:+span[1],x2:+span[3],y:+span[2],halfW:+width[1]},moves}
}

export function goalFor(plan,emit=()=>{}){
  const stats={goal:'east_road',stage:'entry',attempts:0,guards:0,drinks:0,first:{}}
  let prev,lastDrink=-1,lastTurn=0,stuck=0,side=1,detour=0,locked=false,won=false,crossed=false,engaged=false
  let baseline,latest=-1,lastAdvance
  function mark(stage,ms,p){
    if(stats.stage===stage)return
    stats.stage=stage
    stats.first[stage]??=ms
    emit('milestone',{stage,ms,gameFrame:p.gameFrame,hp:p.hp,bossHp:p.bossHp,x:p.x,y:p.y,region:p.region})
  }
  function observe(p,keys,ms){
    const old=prev;prev=p
    if(keys.includes('KeyF'))stats.guards++
    if(keys.includes('KeyQ'))stats.drinks++
    if(p.phase==='dead'||p.phase==='defeat'){
      engaged=false;won=false;locked=false;stuck=0;detour=0;latest=-1
      mark('respawn',ms,p);return
    }
    if(p.phase!=='play')return
    if(![p.x,p.y,p.gameFrame,p.hp].every(Number.isFinite)||p.hp<=0)throw Error('invalid goal telemetry')
    if(old?.phase!=='play')lastAdvance=ms
    if(p.gameFrame<=latest){
      if(ms-lastAdvance>=10000)stats.simulationStalled=true
      return
    }
    lastAdvance=ms
    latest=p.gameFrame
    const general=p.region==='plateau'&&!p.inCave&&p.bossType==='general'&&Number.isFinite(p.bossHp)
    if(general&&p.bossAwake&&p.bossHp>0&&!won){
      if(!engaged){stats.attempts++;engaged=true;baseline=p.bossHp;mark('engaged',ms,p)}
      stats.minBossHp=Math.min(stats.minBossHp??Infinity,p.bossHp)
      if(p.bossHp<baseline)mark('damage',ms,p)
    }
    if(stats.stage==='damage'&&general&&p.duel==='win'&&p.bossHp===0){
      won=true;mark('victory',ms,p)
    }
    const {x1,x2,y,halfW}=plan.bridge
    if(won&&!p.inCave&&p.x>=x1&&p.x<=x2&&Math.abs(p.y-y)<=halfW)mark('bridge',ms,p)
    if(stats.stage==='bridge'&&!p.inCave&&!old?.inCave&&p.x>x2&&p.region==='east_road'&&old?.region==='east_road'&&old.phase==='play'&&
        old.x>plan.bridge.x2&&p.gameFrame>old.gameFrame){
      crossed=true;mark('crossed',ms,p)
    }
    if(!won&&!engaged)mark('approach',ms,p)
    if(old?.phase==='play'&&p.gameFrame>old.gameFrame&&keys.some(k=>['KeyD','KeyW','KeyS'].includes(k))){
      stuck=Math.hypot(p.x-old.x,p.y-old.y)<2?stuck+1:0
      if(stuck>=4){
        if(ms-lastTurn>4000)side*=-1
        detour=5;lastTurn=ms;stuck=0
      }
    }
  }
  function keys(p,n){
    if(p?.phase!=='play')return menu(p,n)
    if(crossed)return []
    const dy=plan.bridge.y-p.y
    if(won)return [Math.abs(dy)>32?(dy>0?'KeyS':'KeyW'):'KeyD']
    const combat=p.bossType==='general'&&p.bossAwake&&p.bossHp>0
    const move=plan.moves[p.move]
    if(combat&&move&&p.pct>=move.start-.23&&p.pct<=move.end)
      return move.dodge?['Space']:['KeyF']
    if(p.hp<60&&p.gourds>0&&n>lastDrink+16&&!(combat&&move)){
      lastDrink=n;return ['KeyQ']
    }
    if(n-lastDrink<6&&lastDrink>=0)return []
    if(combat){
      if(!locked){locked=true;return ['KeyV']}
      if(p.x<plan.arena.x-180)return ['KeyD','KeyJ']
      return ['KeyJ']
    }
    if(detour>0){detour--;return [side>0?'KeyS':'KeyW','Shift']}
    const key=Math.abs(dy)>175?(dy>0?'KeyS':'KeyW'):'KeyD'
    return [key,'Shift',...(n%6===0?['Space']:[])]
  }
  function problem(){
    if(stats.simulationStalled)return 'simulation stopped for 10s'
    if(!crossed)return 'unreached goal east_road: '+stats.stage
  }
  return {keys,observe,stats,problem,done:()=>crossed}
}
