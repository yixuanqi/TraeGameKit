import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {execFileSync,spawn} from 'node:child_process'
import {setTimeout as sleep} from 'node:timers/promises'
import {fileURLToPath} from 'node:url'
import {once} from 'node:events'
import {publish} from './state.mjs'
import {recordGame,meter,plan} from './probe.mjs'
import {navigatorFor,windowsFor,incidentsFor} from './endurance.mjs'

const hero={phase:'play',x:120,y:120,hp:100,region:'a',gameFrame:1,exploredPct:1}
test('blocked directions are avoided, pauses and respawn jumps earn no travel',()=>{
  const route=navigatorFor('ink-explore')
  route.observe(hero,[],0)
  const first=route.keys(hero,0)
  for(let i=1;i<=3;i++)route.observe({...hero,gameFrame:i+1},first,i*500)
  assert.notEqual(route.keys(hero,3)[0],first[0])
  assert.equal(route.stats.uniqueCells,1)
  assert.equal(route.stats.detours,1)
  route.observe({phase:'paused'},[],35000)
  route.observe({...hero,x:5000},[],36000)
  assert.equal(route.stats.newCells,0)
  assert.equal(route.stats.stalled,false)
})
test('idle has no gameplay inputs and fails on drift; frozen simulation never passes',()=>{
  const idle=navigatorFor('ink-idle')
  assert.deepEqual(idle.keys(hero,2),[])
  assert.deepEqual(idle.keys({phase:'title'},0),['Enter'])
  idle.observe(hero,[],0)
  idle.observe({...hero,x:180,gameFrame:2},[],600)
  assert.match(idle.problem(),/drift/)
  const nav=navigatorFor('ink-explore')
  for(let i=0;i<80;i++)nav.observe({...hero,gameFrame:i},['KeyD'],i*500)
  assert.equal(nav.stats.stalled,true)
  assert.match(nav.problem(),/progress/)
})
test('window boundaries separate load from play, compute heap and streaming deltas',()=>{
  const rows=[],w=windowsFor(row=>rows.push(row))
  w.add(500,[400],10,false,hero)
  w.add(1000,[16,22],20,true,{...hero,cachedChunks:3})
  w.add(14999,[16],32,true,{...hero,cachedChunks:7})
  w.add(15000,[99],42,true,hero)
  w.finish()
  assert.equal(rows.length,2)
  assert.deepEqual([rows[0].maxMs,rows[0].heapDelta,rows[0].cachedDelta,rows[1].frames],[22,12,4,1])
})
test('incident retains nearby inputs, closes after five seconds and marks truncation',()=>{
  const out=[],i=incidentsFor(r=>out.push(r))
  i.add({ms:0})
  i.add({ms:5000,keys:['KeyD']})
  i.add({ms:6000},'slow')
  i.add({ms:11000})
  assert.deepEqual(out[0].samples.map(s=>s.ms),[5000,6000,11000])
  assert.equal(out[0].truncated,false)
  i.add({ms:12000},'timeout')
  i.finish()
  assert.equal(out[1].truncated,true)
})
test('a seven second watchdog timeout retains the last good samples',()=>{
  const out=[],i=incidentsFor(r=>out.push(r))
  i.add({ms:500,keys:['KeyS']})
  i.add({ms:7500,terminal:true},'probe timeout')
  i.finish()
  assert.equal(out[0].samples[0].ms,500)
})
test('terminal event is not a valid post-incident sample',()=>{
  const out=[],i=incidentsFor(r=>out.push(r))
  i.add({ms:1000},'long frame')
  i.add({ms:8000,terminal:true},'probe timeout')
  i.finish()
  assert.equal(out[0].truncated,true)
})
test('idle rejects a stopped simulation even with responsive rAF',()=>{
  const nav=navigatorFor('ink-idle')
  for(let n=0;n<30;n++)nav.observe({...hero,gameFrame:Math.min(n,5)},[],500*n)
  assert.match(nav.problem(),/simulation/)
})
test('paired comparisons reject different builds, recording settings and failed runs',async()=>{
  const {checkPair}=await import('./compare.mjs')
  const a={profile:'ink-explore',status:'passed',tree:'a',commit:'xyz',video:true,seconds:75,browser:'Chrome',executor:'v1',playPerformance:{frames:60}}
  Object.assign(a,{startTime:1,endTime:75001,entrySha256:'entry'})
  const b={...a,profile:'ink-idle',startTime:76000,endTime:151000}
  checkPair(a,b)
  checkPair({...a,startTime:152000,endTime:227000},b)
  for(const diff of [{startTime:74000},{startTime:undefined},{endTime:75000},{entrySha256:'other'}])
    assert.throws(()=>checkPair(a,{...b,...diff}))
  for(const diff of [{tree:'b'},{video:false},{status:'failed'},{seconds:60},{profile:'ink'},{executor:'v2'}])
    assert.throws(()=>checkPair(a,{...b,...diff}))
})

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
test('Windows reader holding state briefly cannot terminate the worker',{skip:process.platform!=='win32'},async()=>{
  fs.mkdirSync(env.TGK_HOME,{recursive:true})
  const file=path.join(env.TGK_HOME,'reader.json')
  fs.writeFileSync(file,'{}')
  const child=spawn('powershell.exe',['-NoProfile','-Command',
    "$f=[IO.File]::Open($env:TGK_LOCK_FILE,'Open','Read','ReadWrite');try{[Console]::WriteLine('ready');Start-Sleep -Milliseconds 160}finally{$f.Dispose()}"],
    {windowsHide:true,env:{...env,TGK_LOCK_FILE:file}})
  const exited=once(child,'exit')
  const temp=file+'.tmp'
  fs.writeFileSync(temp,'{"ok":true}')
  assert.match(String((await once(child.stdout,'data'))[0]),/ready/)
  try{await publish(temp,file)}finally{await exited}
  assert.equal(JSON.parse(fs.readFileSync(file)).ok,true)
})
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
  let error=''
  child.stderr.on('data',chunk=>{error+=chunk})
  const [line]=await Promise.race([once(child.stdout,'data'),exited])
  assert.ok(Buffer.isBuffer(line),error||'worker exited without receipt')
  const first=JSON.parse(line.toString())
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
  const incident=JSON.parse(fs.readFileSync(path.join(dir,'incident-1.json')))
  assert.equal(incident.truncated,true)
  assert.ok(incident.samples.some(s=>!s.terminal))
  assert.match(incident.reason,/timeout/)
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
test('recoverable long frame keeps screenshots and post-event samples',async()=>{
  commit(`<title>Recover</title><canvas></canvas><script>
    let n=1
    window.__GAME_TEST__={gameId:'ink-lab',getState:()=>({ui:{},frameCount:n++,hero:{x:12,y:0,hp:100}})}
    setTimeout(()=>{const end=performance.now()+450;while(performance.now()<end){}},1800)
  </script>`)
  const {id}=JSON.parse(cmd('start',root,'.','9','ink-idle'))
  const s=await wait(id,x=>x.status==='passed')
  const dir=path.join(env.TGK_HOME,id)
  assert.ok(s.incidents>=1)
  const event=JSON.parse(fs.readFileSync(path.join(dir,'incident-1.json')))
  assert.equal(event.reason,'long frame')
  assert.ok(event.samples.some(x=>x.ms<event.ms))
  assert.ok(event.samples.at(-1).ms>=event.ms+5000)
  for(const suffix of ['before','after'])assert.ok(fs.statSync(path.join(dir,'incident-1-'+suffix+'.jpg')).size>0)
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
