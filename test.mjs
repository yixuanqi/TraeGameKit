import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {execFileSync,spawn} from 'node:child_process'
import {setTimeout as sleep} from 'node:timers/promises'
import {fileURLToPath} from 'node:url'
import {once} from 'node:events'
import {recordGame,meter,plan} from './probe.mjs'

test('exclude menus, stationary samples and region changes; distinguish combat evidence',()=>{
  const g={distance:0,playSamples:0,movingSamples:0,attackAnimations:0}
  const p={phase:'play',region:'a',x:0,y:0,gameFrame:1,exploredPct:0.4}
  for(const x of [p,{...p,phase:'paused',x:20},{...p,region:'b'},p,{...p,x:3,y:4,gameFrame:2,attack:'slash_1'}])recordGame(g,x)
  assert.equal(g.distance,5)
  assert.equal(g.attackAnimations,1)
  assert.deepEqual(plan({phase:'paused'},2),[])
  assert.ok(plan(p,2).includes('KeyJ'))
  const measure=meter()
  measure([10,10,10],1)
  const r=measure([100,200],2)
  assert.deepEqual([r.frames,r.p50Ms,r.p95Ms,r.over50,r.over100],[5,10,200,2,1])
})

const cli=fileURLToPath(new URL('./runner.mjs',import.meta.url))
const root=fs.mkdtempSync(path.join(os.tmpdir(),'tgk-'))
const env={...process.env,TGK_HOME:path.join(root,'jobs')}
const cmd=(...a)=>execFileSync(process.execPath,[cli,...a],{env,stdio:'pipe',encoding:'utf8'})
const git=(...a)=>execFileSync('git',['-C',root,...a],{encoding:'utf8'}).trim()
function commit(body){
  fs.writeFileSync(path.join(root,'index.html'),body)
  git('add','index.html')
  git('-c','user.name=M0','-c','user.email=test@example.invalid','commit','-qm','test')
  return git('rev-parse','HEAD')
}
git('init','-q')
const A=commit('<title>A</title><canvas></canvas>')
async function wait(id,check){
  for(let i=0;i<150;i++){
    const s=JSON.parse(cmd('status',id))
    if(check(s))return s
    if(!['running','queued'].includes(s.status))throw Error(JSON.stringify(s))
    await sleep(200)
  }
  throw Error('wait timeout')
}
test('respawn only on confirmed defeat, exclude teleport from distance',()=>{
  const g={distance:0,playSamples:0,movingSamples:0,deaths:0,respawns:0}
  const play={phase:'play',hp:100,x:0,y:0,gameFrame:1}
  const loss={phase:'defeat',hp:0,gameFrame:2}
  assert.deepEqual(plan(loss,3),['Escape'])
  assert.deepEqual(plan({phase:'modal'},3),[])
  for(const p of [play,{phase:'dead',hp:0},loss,loss,{...play,x:5000,gameFrame:4}])recordGame(g,p)
  assert.deepEqual([g.distance,g.deaths,g.respawns],[0,1,1])
})
test('reject traversal and malformed id',()=>{
  assert.throws(()=>cmd('start',root,'../bad'))
  assert.throws(()=>cmd('status','../../x'))
})
test('two workers, concurrent new commit, cancellation and isolated profiles',async()=>{
  const child=spawn(process.execPath,[cli,'hold',root,'.','8'],{env})
  const exited=once(child,'exit')
  const first=JSON.parse((await once(child.stdout,'data'))[0].toString())
  await wait(first.id,s=>s.samples>=1)
  const B=commit('<title>B</title>')
  const second=JSON.parse(cmd('start',root,'.','20'))
  await wait(second.id,s=>s.samples>=1)
  assert.equal(JSON.parse(cmd('status',first.id)).status,'running')
  cmd('cancel',second.id)
  const b=await wait(second.id,s=>s.status==='cancelled')
  assert.equal(b.title,'B')
  assert.equal(b.commit,B)
  assert.equal((await exited)[0],0)
  const a=await wait(first.id,s=>s.status==='passed')
  assert.equal(a.commit,A)
  assert.equal(a.title,'A')
  assert.ok(a.elapsed>=8)
  assert.equal(git('rev-parse','HEAD'),B)
  assert.ok(!JSON.parse(cmd('summary',a.id)).title)
})
test('renderer hangs after load; external timer must fail it',async()=>{
  commit('<title>Hang</title><script>setTimeout(()=>{while(true){}},1400)</script>')
  const {id}=JSON.parse(execFileSync(process.execPath,[cli,'start',root,'.','15'],{
    env:{...env,TGK_VIDEO:'1'},encoding:'utf8'}))
  const s=await wait(id,x=>x.status==='failed')
  assert.match(s.reason,/probe timeout/)
  const dir=path.join(env.TGK_HOME,id)
  assert.ok(fs.statSync(path.join(dir,'before.jpg')).size>0)
  assert.ok(fs.statSync(path.join(dir,'recording.webm')).size>0)
  const failure=JSON.parse(fs.readFileSync(path.join(dir,'failure.json')))
  assert.equal(failure.status,'failed')
  assert.ok(failure.performance.frames>0)
  assert.match(fs.readFileSync(path.join(dir,'timeline.jsonl'),'utf8'),/timeout/)
})
test('loading and pause with a responsive page are not hangs',async()=>{
  commit('<title>Load</title><canvas></canvas><script>const end=performance.now()+250;while(performance.now()<end){};let ticks=0;const timer=setInterval(()=>ticks++,30);setTimeout(()=>clearInterval(timer),1200)</script>')
  const {id}=JSON.parse(cmd('start',root,'.','3'))
  const s=await wait(id,x=>x.status==='passed')
  assert.ok(s.performance.p95Ms>0 && s.performance.p99Ms>=s.performance.p95Ms)
  assert.ok(s.performance.frames>s.samples)
  assert.equal(s.stage,'finished')
})
test('startup timeout is bounded independently of a pending renderer promise',async()=>{
  const {deadline}=await import('./probe.mjs')
  await assert.rejects(deadline(new Promise(()=>{}),20,'load'),/load timeout/)
  assert.equal(await deadline(Promise.resolve(42),20,'load'),42)
})
test('ink cannot pass on a title screen with a responsive canvas',async()=>{
  commit('<title>Menu</title><canvas></canvas><script>window.__GAME_TEST__={gameId:"ink-lab",getState:()=>({ui:{onTitleScreen:true},hero:{hp:100,x:5,y:9}})}</script>')
  const {id}=JSON.parse(cmd('start',root,'.','3','ink'))
  const s=await wait(id,x=>x.status==='failed')
  assert.match(s.reason,/movement/)
  assert.equal(s.game.distance,0)
})
test('stale heartbeat never passes',()=>{
  const id='12345678-1234-1234-1234-123456789abc'
  const dir=path.join(env.TGK_HOME,id)
  fs.mkdirSync(dir,{recursive:true})
  fs.writeFileSync(path.join(dir,'state.json'),JSON.stringify({status:'running',heartbeat:0}))
  assert.equal(JSON.parse(cmd('status',id)).status,'stale')
})
test.after(()=>fs.rmSync(root,{force:true,recursive:true}))
