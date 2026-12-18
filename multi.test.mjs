import test from 'node:test'
import assert from 'node:assert/strict'
import {multiFor} from './multi.mjs'
import {checkPair} from './compare.mjs'
import {execFileSync} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

const plan={arena:{x:13460,y:9600},bridge:{x1:14280,x2:14920,y:9600,halfW:72},moves:{}}
test('queue status reads worker progress and flags expired worker independently',t=>{
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'tgk-status-'))
  t.after(()=>fs.rmSync(home,{force:true,recursive:true}))
  const id=randomUUID(),folder=path.join(home,'pair-'+id)
  const jobs=['ink-multi','ink-idle'].map((profile,i)=>({id:randomUUID(),profile,status:i?'waiting':'running',elapsed:0,samples:0}))
  fs.mkdirSync(folder)
  fs.writeFileSync(path.join(folder,'queue.json'),JSON.stringify({id,jobs,status:'running',heartbeat:Date.now()}))
  for(const j of jobs){
    fs.mkdirSync(path.join(home,j.id))
    fs.writeFileSync(path.join(home,j.id,'state.json'),JSON.stringify({...j,repo:'private-path',samples:33,elapsed:12,heartbeat:Date.now()-50000,navigation:{eastCells:11},objective:{stage:'crossed'}}))
  }
  const raw=execFileSync(process.execPath,['queue.mjs','status',id],{encoding:'utf8',env:{...process.env,TGK_HOME:home}})
  assert.ok(!raw.includes('private-path'))
  const q=JSON.parse(raw)
  assert.equal(q.status,'stale')
  assert.equal(q.jobs[0].elapsed,12)
  assert.equal(q.jobs[0].samples,33)
  assert.equal(q.jobs[0].progress.eastCells,11)
  assert.equal(q.jobs[1].status,'waiting')
})
function start(){
  const nav=multiFor(plan)
  let ms=0
  const sample=(x,fields={},dt=500)=>{
    ms+=dt
    nav.observe({phase:'play',hp:90,region:'east_road',x,y:9600,gameFrame:ms,...fields},['KeyD'],ms)
  }
  const general={region:'plateau',bossType:'general',bossAwake:true}
  sample(13400,{...general,bossHp:560})
  sample(13400,{...general,bossHp:510})
  sample(13400,{...general,bossHp:0,duel:'win'})
  sample(14500,{region:'plateau'})
  sample(16400);sample(16450)
  return {nav,sample}
}
test('crossing starts a new exploration budget and never ends the multi run',()=>{
  const {nav,sample}=start()
  assert.equal(nav.exploring(),true)
  assert.equal(nav.done?.()??false,false)
  assert.ok(nav.problem())
  for(let i=1;i<=64;i++)sample(16450+i*100)
  assert.equal(nav.problem(),undefined)
  assert.ok(nav.stats.eastCells>=10)
  assert.ok(nav.stats.activeMs>=30000)
})
test('respawn jump, repeated frames and menus cannot earn east coverage',()=>{
  const {nav,sample}=start()
  sample(16450,{phase:'defeat'})
  assert.deepEqual(nav.keys({phase:'defeat'},1),['Escape'])
  sample(20000)
  sample(20226,{gameFrame:4000})
  sample(20500,{phase:'paused'},35000)
  assert.equal(nav.stats.eastCells,0)
  assert.equal(nav.stats.activeMs,0)
  assert.ok(nav.problem())
})
test('return mode expires, death resets it, reentry requires advancing frames',()=>{
  const {nav,sample}=start()
  sample(16500,{phase:'dead',hp:0})
  const camp={region:'plateau',x:9810,y:9675,phase:'play',hp:100}
  sample(9810,camp)
  assert.equal(nav.returning(),true)
  sample(9810,camp,41000)
  assert.equal(nav.returning(),false)
  sample(9810,{phase:'defeat'})
  sample(9810,camp)
  assert.equal(nav.returning(),true)
  const flank={...camp,x:11000,y:9600}
  sample(11000,flank)
  assert.equal(nav.keys(flank,31)[0],'KeyW')
  sample(16400,{gameFrame:60000})
  sample(16410,{gameFrame:60000})
  assert.equal(nav.stats.reentries,0)
  sample(16420,{gameFrame:60001})
  assert.equal(nav.stats.reentries,1)
  assert.equal(nav.stats.returnAttempts,2)
  assert.equal(nav.stats.eastCells,0)
  assert.ok(nav.stats.stalled)
})
test('30s stalled exploration stays failed after movement resumes',()=>{
  const {nav,sample}=start()
  for(let i=0;i<63;i++)sample(16450)
  for(let i=1;i<=65;i++)sample(16450+i*100)
  assert.match(nav.problem(),/no exploration progress/)
})
test('clear the east checkpoint to the south before probing eastward, with a time limit',()=>{
  const {nav,sample}=start()
  const p={phase:'play',x:16450,y:9600,hp:95,region:'east_road'}
  assert.equal(nav.keys(p,1)[0],'KeyS')
  sample(16450,{y:10030})
  assert.equal(nav.keys({...p,y:10030},2)[0],'KeyS')
  sample(16450,{y:10440})
  assert.equal(nav.keys({...p,y:10440},3)[0],'KeyD')
  sample(16450,{},26000)
  assert.ok(nav.stats.checkpointExpired)
})
test('after dying on approach, skirt the camp before returning to the arena',()=>{
  const nav=multiFor(plan)
  const p={phase:'play',region:'plateau',hp:100,x:11000,y:9600,gameFrame:11}
  nav.observe(p,[],500)
  nav.observe({...p,phase:'dead',hp:0},[],1000)
  nav.observe({...p,phase:'defeat',hp:0},[],1500)
  nav.observe({...p,gameFrame:12},[],2000)
  assert.equal(nav.keys(p,23)[0],'KeyS')
  assert.equal(nav.keys({...p,y:10100},24)[0],'KeyD')
  assert.equal(nav.keys({...p,x:12950,y:10100},25)[0],'KeyW')
})
test('post-crossing duration must scale with the requested endurance run',()=>{
  const a={profile:'ink-multi',status:'passed',commit:'a',tree:'t',browser:'c',executor:'e',entrySha256:'h',video:true,seconds:3600,elapsed:3600,startTime:1,endTime:3600001,playPerformance:{frames:1}}
  const b={...a,profile:'ink-idle',startTime:3601000,endTime:7201000}
  assert.throws(()=>checkPair({...a,navigation:{eastCells:15,activeMs:32000},objective:{stage:'crossed'}},b))
})
test('comparison requires completed goal and continued east exploration',()=>{
  const a={profile:'ink-multi',status:'passed',commit:'a',tree:'t',browser:'c',executor:'e',entrySha256:'h',video:true,seconds:100,elapsed:100,startTime:1,endTime:100001,playPerformance:{frames:1}}
  const b={...a,profile:'ink-idle',startTime:101000,endTime:201000}
  assert.throws(()=>checkPair(a,b))
  const {nav,sample}=start()
  for(let i=1;i<=64;i++)sample(16450+i*100)
  checkPair({...a,navigation:nav.stats,objective:nav.objective},b)
  assert.throws(()=>checkPair({...a,navigation:nav.stats,objective:nav.objective,elapsed:80},b),/short multi/)
  assert.throws(()=>checkPair({...a,navigation:nav.stats,objective:{stage:'damage'}},b),/confirmed crossing/)
})
