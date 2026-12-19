import test from 'node:test'
import assert from 'node:assert/strict'
import {navigatorFor} from './endurance.mjs'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {spawn,execFileSync} from 'node:child_process'
import {once} from 'node:events'
import {setTimeout as sleep} from 'node:timers/promises'

test('escape plateau lip and keep moving past the neighbouring cell',()=>{
  const nav=navigatorFor('ink-explore')
  let x=9700,y=9118,min=x,escaped=false
  for(let n=0;n<65;n++){
    const p={phase:'play',region:'plateau',x,y,gameFrame:n,exploredPct:1}
    if(!n)nav.observe(p,[],0)
    const keys=nav.keys(p,n)
    const k=keys[0]
    // Approach from the east and hit the west lip. North and south are blocked.
    if(n<11)keys[0]='KeyA'
    x=Math.max(8827,x+(keys[0]==='KeyA'?-80:k==='KeyD'?80:0))
    min=Math.min(min,x)
    if(x>9300&&min===8827)escaped=true
    nav.observe({...p,x,gameFrame:n+1},keys,(n+1)*550)
  }
  assert.ok(escaped)
  assert.ok(nav.stats.recoveries>0)
  assert.equal(nav.stats.stalled,false)
})

test('original M2 trace no longer reverses at 607809 ms',{skip:!process.env.TGK_TRACE},()=>{
  const nav=navigatorFor('ink-explore')
  let input=[],prev
  for(const e of fs.readFileSync(process.env.TGK_TRACE,'utf8').trim().split('\n').map(JSON.parse)){
    if(e.type==='input')input=e.keys
    if(e.type!=='sample')continue
    if(e.ms===607809){
      assert.equal(input[0],'KeyA')
      assert.notEqual(nav.keys(prev,e.n)[0],'KeyA')
      return
    }
    nav.observe(e.game,input,e.ms)
    prev=e.game;input=[]
  }
  assert.fail('missing reversal')
})
test('M2.1 trace does not immediately return south to blocked cliff',{skip:!process.env.TGK_TRACE2},()=>{
  const nav=navigatorFor('ink-explore')
  let input=[],prev
  for(const line of fs.readFileSync(process.env.TGK_TRACE2,'utf8').split('\n')){
    const e=JSON.parse(line)
    if(e.type==='input')input=e.keys
    if(e.type!=='sample')continue
    const key=nav.keys(prev,e.n)[0]
    if(e.ms===363873){
      assert.equal(input[0],'KeyS')
      assert.notEqual(key,'KeyS')
      return
    }
    nav.observe(e.game,input,e.ms);prev=e.game;input=[]
  }
  assert.fail('missing cliff')
})
test('plateau uses gourd, prioritizes east arena on stalled route and never acts in idle',()=>{
  const nav=navigatorFor('ink-explore')
  const p={phase:'play',region:'plateau',x:9700,y:9600,hp:32,gourds:1,bossHp:300,bossAwake:false}
  for(let n=0;n<=26;n++)nav.observe({...p,gameFrame:n},[],500*n)
  assert.ok(!nav.keys(p,27).includes('KeyQ'))
  const arena=navigatorFor('ink-explore',{east:true})
  for(let n=0;n<=26;n++)arena.observe({...p,gameFrame:n},[],500*n)
  assert.deepEqual(arena.keys(p,27),['KeyD','KeyQ'])
  assert.equal(arena.keys({...p,gourds:0},28)[0],'KeyD')
  assert.deepEqual(arena.keys({...p,x:13200,hp:80,bossAwake:true},29),['KeyD','KeyJ'])
  assert.deepEqual(arena.keys({...p,phase:'modal'},30),[])
  assert.deepEqual(navigatorFor('ink-idle').keys(p,27),[])
})
const home=fs.mkdtempSync(path.join(os.tmpdir(),'tgk-m21-'))
const env={...process.env,TGK_HOME:home,TGK_SEGMENTS:'2'}
const call=(...args)=>JSON.parse(execFileSync(process.execPath,['queue.mjs',...args],{env,encoding:'utf8',stdio:'pipe'}))
async function until(fn){
  for(let i=0;i<160;i++){const v=fn();if(v)return v;await sleep(200)}
  throw Error('condition timed out')
}
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'))
test('manager survives submitter, saves interrupted worker, starts second job and retains video',async()=>{
  const q=call('start','.','fixture','12','page')
  const status=()=>call('status',q.id)
  const first=path.join(home,q.jobs[0].id)
  const video=path.join(first,'part-00000.webm')
  await until(()=>fs.existsSync(path.join(first,'part-00001.webm')))
  const state=read(path.join(first,'state.json'))
  assert.equal(state.status,'running')
  assert.equal(status().jobs[1].status,'waiting')
  process.kill(state.pid,'SIGKILL')
  await until(()=>status().jobs[1].status==='running')
  const failed=read(path.join(first,'failure.json'))
  assert.equal(failed.status,'failed')
  assert.match(failed.reason,/worker exit/)
  assert.ok(failed.samples>0)
  assert.ok(Number(execFileSync('ffprobe',['-v','error','-count_frames','-show_entries','stream=nb_read_frames','-of','csv=p=0',video]))>0)
  await until(()=>status().status==='failed')
  assert.equal(status().jobs[1].status,'passed')
  assert.equal(status().jobs[0].status,'failed')
})
test('restart detects dead manager and lost worker without retrying the first job',async()=>{
  const q=call('start','.','fixture','6','page')
  const status=()=>call('status',q.id)
  const dir=path.join(home,q.jobs[0].id)
  const worker=await until(()=>{const s=read(path.join(dir,'state.json'));return s.samples&&s.pid})
  const pid=status().manager
  assert.throws(()=>call('resume',q.id))
  process.kill(pid,'SIGKILL')
  await until(()=>status().status==='stale')
  try{process.kill(worker,'SIGKILL')}catch(e){if(e.code!=='ESRCH')throw e}
  await until(()=>{try{process.kill(worker,0);return false}catch{return true}})
  const result=call('resume',q.id)
  assert.equal(result.jobs[0].status,'failed')
  assert.equal(result.jobs[1].status,'passed')
  assert.equal(result.status,'failed')
  assert.equal(read(path.join(dir,'state.json')).pid,worker)
  assert.throws(()=>call('resume',q.id))
})
test('hold prints the queue ID immediately and cancel also cancels waiting job',async()=>{
  const c=spawn(process.execPath,['queue.mjs','hold','.','fixture','12','page'],{env})
  const exit=once(c,'exit')
  const q=JSON.parse((await once(c.stdout,'data'))[0])
  assert.equal(q.status,'queued')
  call('cancel',q.id)
  assert.equal((await exit)[0],0)
  assert.deepEqual(call('status',q.id).jobs.map(j=>j.status),['cancelled','cancelled'])
})
test('desktop owner accepts one pinned request after the submitting client exits',async()=>{
  const host=spawn(process.execPath,['desktop.mjs','listen','.','fixture','page'],{env})
  const exit=once(host,'exit')
  const started=await Promise.race([once(host.stdout,'data'),exit])
  assert.match(String(started[0]),/ready/)
  const send=(repo)=>JSON.parse(execFileSync(process.execPath,['desktop.mjs','submit',repo,'4'],{env,stdio:'pipe'}))
  assert.throws(()=>send(home))
  const receipt=send('.')
  assert.equal(receipt.status,'queued')
  assert.equal((await exit)[0],0)
  const q=call('status',receipt.id)
  assert.equal(q.status,'passed')
  assert.deepEqual(q.jobs.map(j=>j.status),['passed','passed'])
  const states=q.jobs.map(j=>read(path.join(home,j.id,'state.json')))
  assert.equal(states[0].executor,states[1].executor)
  assert.throws(()=>send('.'))
})
test('watchdog terminates a nonresponsive worker and records the failure',async()=>{
  const preload=path.join(home,'pause.cjs')
  fs.writeFileSync(preload,`if(process.argv[2]==='worker'&&require('fs').existsSync('pause-once')){
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,65000)
  }`)
  const q=call('prepare','.','fixture','4','page')
  fs.writeFileSync(path.join(home,q.jobs[0].id,'pause-once'),'')
  const result=JSON.parse(execFileSync(process.execPath,['queue.mjs','resume',q.id],{
    env:{...env,NODE_OPTIONS:'--require="'+preload.split(path.sep).join('/')+'"'},encoding:'utf8',timeout:90000}))
  assert.deepEqual(result.jobs.map(j=>j.status),['failed','passed'])
  assert.equal(read(path.join(home,q.jobs[0].id,'failure.json')).reason,'heartbeat timeout')
})

test('desktop owner matches the requested mode and waits for the prior control',async t=>{
  const prior=call('prepare','.','fixture','4','page','commit')
  const prevFile=path.join(home,'pair-'+prior.id,'queue.json')
  const previous=read(prevFile)
  const host=spawn(process.execPath,['desktop.mjs','listen','.','fixture','page','commit'],{
    env:{...env,TGK_AFTER_PAIR:prior.id},stdio:['ignore','pipe','inherit']})
  const exit=once(host,'exit')
  const ready=JSON.parse((await once(host.stdout,'data'))[0])
  const send=(mode,version='commit')=>JSON.parse(execFileSync(process.execPath,
    ['desktop.mjs','submit','.', '4',mode,version],{env:{...env,TGK_AFTER_PAIR:prior.id},stdio:'pipe'}))
  let receipt
  t.after(async()=>{
    if(host.exitCode===null){
      if(receipt){call('cancel',receipt.id);await exit}
      else host.kill()
    }
  })
  assert.equal(ready.after,prior.id)
  assert.throws(()=>send('multi'))
  assert.throws(()=>send('page','workspace'))
  receipt=send('page')
  assert.equal(receipt.after,prior.id)
  const pair=path.join(home,'pair-'+receipt.id)
  await sleep(1350)
  const waiting=call('status',receipt.id)
  assert.deepEqual(waiting.jobs.map(j=>j.status),['waiting','waiting'])
  assert.equal(waiting.waitingForControl,prior.id)
  assert.ok(waiting.manager)
  assert.notEqual(waiting.manager,host.pid)
  assert.ok(waiting.heartbeat>receipt.heartbeat)
  assert.equal(previous.status,'queued')
  assert.equal(call('run',prior.id).status,'passed')
  assert.equal((await exit)[0],0)
  assert.equal(read(path.join(pair,'queue.json')).status,'passed')
  assert.equal(read(prevFile).status,'passed')
})

test('desktop guard refuses stale or mismatched predecessors without launching a browser',()=>{
  const prior=call('prepare','.','fixture','4','page','commit')
  const file=path.join(home,'pair-'+prior.id,'queue.json')
  const before=read(file)
  const guard=()=>execFileSync(process.execPath,['queue.mjs','guard','.','fixture','4','page','commit'],{
    env:{...env,TGK_AFTER_PAIR:prior.id},encoding:'utf8',stdio:'pipe',timeout:15000})
  before.heartbeat=Date.now()-60000
  fs.writeFileSync(file,JSON.stringify(before))
  const last=JSON.parse(guard().trim().split('\n').at(-1))
  assert.equal(last.reason,'prior control interrupted or stale')
  assert.equal(last.status,'cancelled')
  assert.ok(last.jobs.every(j=>j.status==='cancelled'&&!j.pid))
  before.jobs[0].tree='different'
  fs.writeFileSync(file,JSON.stringify(before))
  assert.throws(guard,/predecessor mismatch/)
})

test('cancelling the desktop wait leaves the prior queue untouched',async()=>{
  const prior=call('prepare','.','fixture','4','page','commit')
  const child=spawn(process.execPath,['queue.mjs','guard','.','fixture','4','page','commit'],{
    env:{...env,TGK_AFTER_PAIR:prior.id}})
  const exit=once(child,'exit')
  const queued=JSON.parse((await once(child.stdout,'data'))[0])
  call('cancel',queued.id)
  assert.equal((await exit)[0],0)
  const cancelled=call('status',queued.id)
  assert.equal(cancelled.status,'cancelled')
  assert.ok(cancelled.jobs.every(j=>j.status==='cancelled'&&!j.pid))
  assert.equal(call('status',prior.id).status,'queued')
})
test.after(()=>fs.rmSync(home,{recursive:true,force:true}))
