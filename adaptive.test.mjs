import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {multiFor} from './multi.mjs'
import {digest} from './versions.mjs'

const source=process.env.TGK_M251_REPLAY
function replay(){
  const read=file=>fs.readFileSync(path.join(source,file),'utf8')
  const text=read('timeline.jsonl')
  const end=text.indexOf('\n',text.indexOf('"ms":552268,'))
  assert.equal(digest(text.slice(0,end+1)),'f6d466a0e4b6732b02e6bee9fbadd560c35cc672f3d3dd7826ff4d5cd125df15')
  const nav=multiFor(JSON.parse(read('plan.json')))
  const evidence=multiFor(JSON.parse(read('plan.json')))
  let keys=[],n=0,prev
  const samples=[]
  for(const row of text.slice(0,end).split('\n').map(JSON.parse)){
    if(row.type==='input')keys=row.keys
    if(row.type!=='sample')continue
    const suggested=nav.keys(prev,n)
    nav.observe(row.game,keys,row.ms)
    evidence.observe(row.game,keys,row.ms)
    if(row.game.phase==='play')n++
    samples.push({ms:row.ms,actual:keys[0],suggested:suggested[0],p:row.game,prior:prev,delay:nav.stats.noProgressMs})
    prev=row.game;keys=[]
  }
  for(const key of ['maxImmobileMs','maxCoverageGapMs','targetAdvances','reroutes','maxNoProgressMs'])
    assert.equal(nav.stats[key],evidence.stats[key],key)
  return samples
}
const trace=source?replay():[]
test('M2.5.1: reproduce 269 blocked commands without repeating them in the candidate',{skip:!source},()=>{
  const wall=trace.filter(s=>s.ms>=173500&&s.ms<=205746)
  assert.equal(wall.filter(s=>s.actual==='KeyD').length,269)
  assert.equal(wall.filter(s=>s.suggested==='KeyD').length,0)
})
test('M2.5.1: do not keep driving east on all four recorded north-side blocks',{skip:!source},()=>{
  for(const t of [174000,295000,406000,514000]){
    const wall=trace.filter(s=>s.ms>=t&&s.ms<t+2000&&s.p.y<9200&&s.actual==='KeyD')
    assert.ok(wall.length>=8)
    assert.ok(wall.every(s=>s.suggested!=='KeyD'),String(t))
  }
})
test('M2.5.1: productive return on known terrain is not a 41.767s stall',{skip:!source},()=>{
  const trip=trace.filter(s=>s.ms>=235288&&s.ms<=279829)
  assert.equal(trip.length,229)
  assert.equal(trip.at(-1).delay,17686)
  assert.ok(Math.max(...trip.map(s=>s.delay))<30000)
  assert.ok(trace.find(s=>s.ms===205746).delay>=30000,'preserve real wall stall')
})
test('M2.5.1: select proven south approach on the second trip',{skip:!source},()=>{
  const choice=trace.find(s=>s.ms>165681&&s.prior.x>=10760&&s.prior.x<10900)
  assert.equal(choice.actual,'KeyW')
  assert.equal(choice.suggested,'KeyS')
})


const p1=process.env.TGK_M261_REPLAY
test('M2.6 P1: moving on familiar terrain after a return timeout is not a frozen game',{skip:!p1},()=>{
  const data=fs.readFileSync(path.join(p1,'timeline.jsonl'),'utf8')
  const marker=data.indexOf('"ms":1078598,')
  assert.ok(marker>=0)
  const prefix=data.slice(0,data.indexOf('\n',marker)+1)
  assert.equal(digest(prefix),'ececc532d95096c433cebde8876e2f49762884b83265482e29fa604854379b6b')
  const plan=fs.readFileSync(path.join(p1,'plan.json'))
  assert.equal(digest(plan),'75d6ca1441985110545f17ee10b723a960223a8db6761f8ce524439b4ede1a3b')
  const nav=multiFor(JSON.parse(plan),()=>{},3600)
  const observed=[]
  let keys=[]
  for(const row of prefix.trimEnd().split('\n').map(JSON.parse)){
    if(row.type==='input')keys=row.keys
    if(row.type!=='sample')continue
    nav.observe(row.game,keys,row.ms)
    keys=[]
    if(row.ms>=1028361&&row.ms<=1058543)observed.push(row.game)
  }
  assert.equal(observed.length,58)
  assert.ok(observed.every((p,i)=>p.phase==='play'&&p.region==='plateau'&&p.exploredPct===6.39&&
    (!i||p.gameFrame>observed[i-1].gameFrame)))
  assert.equal(observed.at(-1).gameFrame-observed[0].gameFrame,905)
  assert.ok(Math.hypot(observed.at(-1).x-observed[0].x,observed.at(-1).y-observed[0].y)>1500)
  assert.equal(nav.stats.maxNoProgressMs,47920)
  assert.ok(nav.stats.stalled)
  assert.ok(!nav.stats.simulationStalled)
})
