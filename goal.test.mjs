import test from 'node:test'
import assert from 'node:assert/strict'
import {goalFor,compilePlan} from './goal.mjs'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
const plan={arena:{x:13460,y:9600},bridge:{x1:14280,x2:14920,y:9600,halfW:72},moves:{modao_sweep:{start:.36,end:.56}}}
const play={phase:'play',region:'plateau',x:13400,y:9600,hp:100,bossType:'general',bossAwake:true,bossHp:560,bossMax:560,gameFrame:10}
test('nested telegraph cannot hide hit window or leak fields across attacks',()=>{
  const files=new Map([
    ['/src/world/regions/plateau.js',"id:'pl_east_bridge_arena', anchor:{x:13460,y:9600}"],
    ['/src/terrain/continentSpec.js',"id:'bridge_east_drawbridge',requiresFact:'has_iron_decree',x1:14280,y1:9600,x2:14920,y2:9600,halfW:72"],
    ['/src/runtime/progressionFlow.js',"app.worldFacts.set('has_iron_decree', true)"],
    ['/src/combat/combatActions.js',"id:'modao_sweep',activeStart:0.36,activeEnd:0.56,id:'modao_unblockable',telegraph:{kind:'cone'},activeStart:0.46,activeEnd:0.60,unblockable:true"]
  ])
  const config=compilePlan(files)
  assert.equal(config.moves.modao_sweep.dodge,false)
  assert.equal(config.moves.modao_unblockable.dodge,true)
  assert.equal(config.bridge.x2,14920)
  assert.equal(config.bridge.halfW,72)
})
test('unknown inputs fail closed, menus are not fights',()=>{
  assert.throws(()=>compilePlan(new Map()))
  const nav=goalFor(plan)
  assert.deepEqual(nav.keys({...play,phase:'modal'},1),[])
  assert.ok(nav.problem())
})
test('damage alone, dead hero or unconfirmed exit cannot pass',()=>{
  const nav=goalFor(plan)
  nav.observe(play,[],1)
  nav.observe({...play,bossHp:200,gameFrame:11},[],100)
  assert.equal(nav.stats.minBossHp,200)
  assert.ok(nav.problem())
  nav.observe({...play,phase:'dead',hp:0,duel:'win'},[],200)
  nav.observe({...play,region:'east_road',x:15100},[],300)
  assert.ok(nav.problem())
})
test('confirm crossing with advancing frames after a real win',()=>{
  const nav=goalFor(plan)
  nav.observe(play,[],1)
  nav.observe({...play,bossHp:200,gameFrame:11},[],100)
  nav.observe({...play,bossHp:0,duel:'win',gameFrame:12},[],200)
  nav.observe({...play,x:14500,gameFrame:13},[],250)
  const far={...play,region:'east_road',x:15200,gameFrame:14}
  nav.observe(far,[],300)
  assert.ok(nav.problem())
  nav.observe({...far,gameFrame:15},[],400)
  assert.equal(nav.problem(),undefined)
})
test('reject stale victory, null hp, skipped bridge and deaths mid-crossing',()=>{
  for(const fault of ['stale','null','skip','dead','prefought']){
    const nav=goalFor(plan)
    const sample=(gameFrame,fields)=>nav.observe({...play,gameFrame,...fields},[],gameFrame*100)
    sample(1,{bossHp:fault==='prefought'?200:560})
    sample(2,{bossHp:200})
    sample(fault==='stale'?2:3,{bossHp:fault==='null'?null:0,duel:'win'})
    sample(4,{x:14500,y:fault==='skip'?9800:9600})
    if(fault==='dead')sample(5,{phase:'dead',hp:0})
    for(const n of [6,7])sample(n,{region:'east_road',x:16440})
    assert.ok(nav.problem(),fault)
  }
})
test('a 10s simulation freeze remains a failure after recovery',()=>{
  const nav=goalFor(plan)
  nav.observe(play,[],100)
  nav.observe(play,[],10100)
  nav.observe({...play,gameFrame:11},[],10200)
  assert.match(nav.problem(),/simulation/)
})
const replay=process.env.TGK_GOAL_REPLAY
test('real goal trace confirms ordered milestones',{skip:!replay},()=>{
  const read=file=>readFileSync(join(replay,file),'utf8')
  const stages=[]
  const nav=goalFor(JSON.parse(read('plan.json')),(_,row)=>stages.push(row.stage))
  for(const line of read('timeline.jsonl').trim().split('\n')){
    const row=JSON.parse(line)
    if(row.type==='sample')nav.observe(row.game,[],row.ms)
  }
  assert.equal(nav.problem(),undefined)
  assert.deepEqual(stages.slice(-5),['engaged','damage','victory','bridge','crossed'])
})
test('respond to incoming sweep with guard and never attack on unknown modal',()=>{
  const nav=goalFor(plan)
  nav.observe(play,[],1)
  assert.ok(nav.keys({...play,move:'modao_sweep',pct:.31},1).includes('KeyF'))
})
