// A finite, single-pair supervisor. No server, privileged installation or persistent service.
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {execFileSync,spawn} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {setTimeout as sleep} from 'node:timers/promises'
import {publish} from './state.mjs'
import {cleanup} from './versions.mjs'
import {reportVersions} from './version-report.mjs'

const [action,arg,folder='.',seconds='3600',mode='ink',choice,from,to]=process.argv.slice(2)
const root=path.resolve(process.env.TGK_HOME||path.join(os.homedir(),'.traegamekit','jobs'))
const create=['start','hold','prepare','guard'].includes(action)
const id=create?randomUUID():arg
const valid=v=>/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(v)
if(!valid(id))throw Error('invalid queue ID')
const dir=path.join(root,'pair-'+id),file=path.join(dir,'queue.json')
const runner=path.join(import.meta.dirname,'runner.mjs')
const read=f=>JSON.parse(fs.readFileSync(f,'utf8'))
const alive=pid=>{
  if(!Number.isSafeInteger(pid)||pid<1)return false
  try{process.kill(pid,0);return true}catch(e){return e.code!=='ESRCH'}
}
const job=j=>path.join(root,j.id)
const state=j=>path.join(job(j),'state.json')
const log=entry=>fs.appendFileSync(path.join(dir,'events.jsonl'),JSON.stringify({time:Date.now(),...entry})+'\n')
async function write(f,value){
  const tmp=f+'.'+process.pid+'.tmp'
  fs.writeFileSync(tmp,JSON.stringify(value))
  await publish(tmp,f)
}
let q
const output=()=>console.log(JSON.stringify({...q,repo:undefined}))
const save=async()=>{q.heartbeat=Date.now();await write(file,q)}
if(create){
  const versions=mode==='versions'
  if(!['page','ink','multi','versions'].includes(mode))throw Error('expected ink, multi, versions or page')
  if(!versions&&(from||to||choice&&!['commit','workspace'].includes(choice)))throw Error('invalid source mode')
  const repo=fs.realpathSync(arg)
  const segments=Number(process.env.TGK_SEGMENTS||30)
  if(!Number.isInteger(segments)||segments<2||segments>300)throw Error('invalid segment duration')
  const video=!versions||process.env.TGK_VIDEO==='1'
  if(video)execFileSync('ffmpeg',['-version'],{windowsHide:true,stdio:'ignore'})
  fs.mkdirSync(dir,{recursive:true})
  const profiles=versions?[choice||'page',choice||'page']:mode==='page'?['page','page']:[mode==='multi'?'ink-multi':'ink-explore','ink-idle']
  const jobs=[]
  try{
  for(const [i,profile] of profiles.entries()){
    const args=versions?(i===0?['commit',from||'HEAD']:to?['commit',to]:['workspace']):choice?[choice]:[]
    const row=JSON.parse(execFileSync(process.execPath,[runner,'prepare',repo,folder,seconds,profile,...args],
      {windowsHide:true,env:{...process.env,TGK_HOME:root}}))
    jobs.push({...row,status:'waiting'})
  }
  if(jobs[0].preflight.head!==jobs[1].preflight.head||(!versions&&(jobs[0].commit!==jobs[1].commit||jobs[0].tree!==jobs[1].tree)))throw Error('game changed during preparation')
  if(process.env.TGK_EXPECT_COMMIT&&jobs[0].commit!==process.env.TGK_EXPECT_COMMIT)throw Error('desktop game revision changed')
  const after=action==='guard'?process.env.TGK_AFTER_PAIR:undefined
  if(after!==undefined&&(!valid(after)||versions||choice!=='commit'))throw Error('invalid predecessor')
  q={id,repo,jobs,segments,versions,video,status:'queued',after}
  if(after)predecessor()
  await save()
  }catch(e){for(const j of jobs)if(j.version==='workspace')cleanup(job(j));throw e}
}else{
  q=read(file)
  if(q.id!==id||q.jobs.length!==2||q.jobs.some(j=>!valid(j.id)))throw Error('invalid queue')
}
const stop=path.join(dir,'cancel')
if(action==='prepare')output()
else if(action==='start'){
  const fd=fs.openSync(path.join(dir,'manager.log'),'a')
  const child=spawn(process.execPath,[import.meta.filename,'run',id],{
    detached:true,windowsHide:true,stdio:['ignore',fd,fd],env:{...process.env,TGK_HOME:root}})
  fs.closeSync(fd);child.unref();output()
}else if(action==='guard'||action==='hold'||action==='protect'){
  if(action!=='protect'){
    output()
    // Windows ties a non-detached manager to the lifetime of the launcher.
    // Still wait for exit, but keep diagnostics independent of its terminal.
    const fd=fs.openSync(path.join(dir,'manager.log'),'a')
    let manager
    try{
      manager=spawn(process.execPath,[import.meta.filename,'run',id],{
        detached:process.platform==='win32',windowsHide:true,stdio:['ignore',fd,fd],env:{...process.env,TGK_HOME:root}})
    }finally{fs.closeSync(fd)}
    await new Promise((resolve,reject)=>{
      manager.once('error',reject)
      manager.once('exit',(code,signal)=>{log({event:'manager exit',code,signal});resolve()})
    })
  }
  await protect()
  output()
}else if(action==='status'||action==='cancel'){
  if(action==='cancel'&&['queued','running'].includes(q.status)){
    fs.writeFileSync(stop,'')
    for(const j of q.jobs)if(['running','waiting'].includes(j.status))fs.writeFileSync(path.join(job(j),'cancel'),'')
  }
  if(['running','queued'].includes(q.status)&&((q.manager&&!alive(q.manager))||Date.now()-q.heartbeat>45000))q.status='stale'
  if(q.status==='stale')q.reason=alive(q.manager)?'manager heartbeat expired':q.manager?'manager missing':'manager never started'
  if(q.after&&!q.released&&['running','queued'].includes(q.status))q.waitingForControl=q.after
  // Read-through only. The owner alone can change the persisted queue.
  if(action==='status')for(const j of q.jobs){
    if(j.status==='waiting')continue
    const s=read(state(j))
    if(s.id!==j.id||s.profile!==j.profile||s.commit!==j.commit||s.tree!==j.tree)throw Error('job mismatch')
    j.elapsed=s.elapsed;j.samples=s.samples;j.reason=s.reason
    j.progress={seconds:s.seconds,stage:s.objective?.stage??s.stage,region:s.game?.last?.region,
      deaths:s.game?.deaths,respawns:s.game?.respawns,exploredPct:s.game?.last?.exploredPct,
      cells:s.navigation?.uniqueCells,eastCells:s.navigation?.eastCells,activeMs:s.navigation?.activeMs,
      returnAttempts:s.navigation?.returnAttempts,reentries:s.navigation?.reentries,
      phase:s.navigation?.phase,reroutes:s.navigation?.reroutes,targetAdvances:s.navigation?.targetAdvances,
      maxImmobileMs:s.navigation?.maxImmobileMs,maxCoverageGapMs:s.navigation?.maxCoverageGapMs,
      maxNoProgressMs:s.navigation?.maxNoProgressMs,stalled:s.navigation?.stalled,
      simulationStalled:s.navigation?.simulationStalled,incidents:s.incidents,p99Ms:s.playPerformance?.p99Ms}
    if(j.status==='running'&&((q.status==='stale'&&!alive(s.pid)&&!alive(j.pid))||!Number.isFinite(s.heartbeat)||Date.now()-s.heartbeat>45000)){
      j.status='stale';q.status='stale'
    }
  }
  output()
}else if(['run','resume'].includes(action)){
  await supervise()
  output()
}else throw Error('unknown queue operation')

// Run protect in a separate retained terminal to survive loss of the entire submitter tree.
// Never signal an orphan PID. Only resume a known queue after its writers disappear.
async function protect(){
  for(;;){
    q=read(file)
    if(!['running','queued'].includes(q.status))return
    if(alive(q.manager)||(!q.manager&&Date.now()-q.heartbeat<45000)){
      await sleep(1000);continue
    }
    const j=q.jobs.find(j=>j.status==='running')
    const s=j&&read(state(j))
    log({event:'manager lost',manager:q.manager,managerHeartbeat:q.heartbeat,
      job:j?.id,worker:s?.pid,workerHeartbeat:s?.heartbeat,guard:process.pid})
    return supervise()
  }
}
async function interrupt(j,reason,exit){
  const s=read(state(j))
  Object.assign(s,{status:'failed',stage:'interrupted',reason,exit,heartbeat:Date.now()})
  await write(path.join(job(j),'failure.json'),s)
  await write(state(j),s)
  log({job:j.id,reason,exit})
  j.status='failed'
}
// Only a desktop owner can request a serial rerun. Never trust a mailbox path.
function predecessor(){
  if(!valid(q.after)||q.after===id)throw Error('invalid predecessor')
  const prior=read(path.join(root,'pair-'+q.after,'queue.json'))
  if(prior.id!==q.after||prior.repo!==q.repo||prior.jobs.length!==2||
    prior.jobs.some((j,i)=>j.commit!==q.jobs[i].commit||j.tree!==q.jobs[i].tree||
      j.profile!==q.jobs[i].profile||j.version!=='commit'))throw Error('predecessor mismatch')
  return prior
}
async function waitForControl(){
  if(!q.after||q.released||q.jobs.some(j=>j.status!=='waiting'))return
  log({event:'waiting for control',after:q.after})
  while(!fs.existsSync(stop)){
    const prior=predecessor()
    if(['passed','failed'].includes(prior.status)&&prior.jobs[1].status==='passed'){
      q.released=Date.now()
      await save()
      log({event:'control finished',after:q.after})
      return
    }
    if(!['queued','running'].includes(prior.status)||!Number.isFinite(prior.heartbeat)||Date.now()-prior.heartbeat>45000){
      q.reason='prior control interrupted or stale'
      log({reason:q.reason,after:q.after})
      fs.writeFileSync(stop,'')
      return
    }
    await save()
    await sleep(1000)
  }
}
async function supervise(){
  let lock=path.join(dir,'manager.lock')
  // Never replace a lock. Concurrent recovery attempts compete for the same next generation.
  let generation=0
  while(fs.existsSync(lock)){
    const owner=read(lock)
    if(!['resume','guard','hold','protect'].includes(action)||alive(owner.pid))throw Error('queue already owned')
    lock=path.join(dir,'manager.'+(++generation)+'.lock')
  }
  fs.writeFileSync(lock,JSON.stringify({pid:process.pid}),{flag:'wx'})
  try{
    q=read(file)
    if(!['running','queued'].includes(q.status))throw Error('queue already closed')
    q.manager=process.pid;q.status='running';await save()
    log({event:'manager ready',manager:process.pid,parent:process.ppid,generation,action})
    await waitForControl()
    for(const j of q.jobs){
      if(!['waiting','running'].includes(j.status))continue
      let s=read(state(j))
      if(action!=='resume'&&j.status==='running'){
        const lastPid=j.pid||s.pid
        // Retain ownership while an orphan finishes. Never kill a possibly recycled PID.
        while(alive(lastPid)||alive(s.pid)){
          if(Date.now()-s.heartbeat>45000)throw Error('orphan heartbeat expired; refusing duplicate')
          if(fs.existsSync(stop))fs.writeFileSync(path.join(job(j),'cancel'),'')
          await save()
          await sleep(500)
          s=read(state(j))
        }
        s=read(state(j))
      }
      if(s.id!==j.id||s.commit!==j.commit||s.tree!==j.tree||s.profile!==j.profile)throw Error('job mismatch')
      j.samples=s.samples;j.elapsed=s.elapsed
      if(['passed','failed','cancelled'].includes(s.status)&&['finished','interrupted'].includes(s.stage))j.status=s.status
      else if(j.status==='running'||s.status==='running'){
        if(alive(s.pid)||alive(j.pid))throw Error('previous worker still running')
        await interrupt(j,'manager interrupted, worker missing',null)
      }else if(fs.existsSync(stop)||fs.existsSync(path.join(job(j),'cancel'))){
        j.status='cancelled'
        await write(state(j),{...s,status:'cancelled',stage:'finished',heartbeat:Date.now()})
      }else await monitor(j)
      if(j.version==='workspace')cleanup(job(j))
      if(j.status==='cancelled')fs.writeFileSync(stop,'')
      await save()
    }
    q.status=q.jobs.some(j=>j.status==='failed')?'failed':q.jobs.every(j=>j.status==='passed')?'passed':'cancelled'
    if(q.versions&&q.status!=='cancelled'){
      try{q.verdict=reportVersions(dir,q.jobs.map(j=>job(j)))}
      catch(e){q.status='failed';q.reason='version report failed';log({reason:e.message})}
    }else if(q.status==='passed'&&['ink-explore','ink-multi'].includes(q.jobs[0].profile)){
      try{execFileSync(process.execPath,[path.join(import.meta.dirname,'compare.mjs'),...q.jobs.map(j=>j.id)],
        {env:{...process.env,TGK_HOME:root},windowsHide:true,timeout:30000})}
      catch{q.status='failed';q.reason='comparison failed'}
    }
    await save();log({status:q.status})
  }catch(e){
    log({reason:e.message})
    throw e
  }
}
async function monitor(j){
  // Claim before spawn. Never automatically repeat an interrupted attempt.
  j.status='running';await save()
  const fd=fs.openSync(path.join(job(j),'worker.log'),'a')
  // On Windows a normal child dies with its Node parent. Keep the handle for the watchdog.
  const child=spawn(process.execPath,[runner,'worker',j.id,q.repo],{cwd:job(j),detached:process.platform==='win32',windowsHide:true,
    stdio:['ignore',fd,fd],env:{...process.env,TGK_HOME:root,TGK_VIDEO:q.video===false?'0':'1',TGK_EAST:'0',TGK_SEGMENTS:String(q.segments)}})
  fs.closeSync(fd)
  let ready=false,exit,killed=false
  child.once('error',e=>{exit={error:e.code}})
  child.once('close',(code,signal)=>{exit??={code,signal};ready=true})
  j.pid=child.pid;log({job:j.id,pid:j.pid});await save()
  let last=Date.now(),heartbeat
  while(!ready){
    const s=read(state(j))
    for(const pending of q.jobs)if(pending.status==='waiting'&&Date.now()-read(state(pending)).heartbeat>20000){
      const queued=read(state(pending))
      await write(state(pending),{...queued,heartbeat:Date.now()})
    }
    j.elapsed=s.elapsed;j.samples=s.samples
    if(s.heartbeat!==heartbeat){last=Date.now();heartbeat=s.heartbeat}
    if(fs.existsSync(stop))fs.writeFileSync(path.join(job(j),'cancel'),'')
    if(!killed&&Date.now()-last>45000){
      killed=true;log({job:j.id,reason:'heartbeat timeout'});child.kill('SIGKILL')
    }
    await save()
    if(!ready)await sleep(1000)
  }
  const s=read(state(j))
  j.elapsed=s.elapsed;j.samples=s.samples;j.exit=exit
  if(killed||exit.code!==0||s.stage!=='finished'||!['passed','failed','cancelled'].includes(s.status))
    await interrupt(j,killed?'heartbeat timeout':'unexpected worker exit',exit)
  else j.status=s.status
  log({job:j.id,status:j.status,exit})
}
