// Read existing telemetry only. No injected code or game/browser access.
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {pathToFileURL} from 'node:url'
import {setTimeout as sleep} from 'node:timers/promises'
import {publish} from './state.mjs'
import {digest} from './versions.mjs'

const target=1284679, lo=target-60000, hi=target+60000
export function inspect(rows){
  const shots=rows.filter(r=>r.type==='capture')
  const samples=rows.filter(r=>r.type==='sample')
  const respawns=[]
  let pendingDeathMs=null,previous
  const metrics=()=>({frames:0,over100:0,over250:0,worst:null,maxBakeMs:null,maxPending:null})
  const focus={...metrics(),from:lo,to:hi,covered:false,maxSampleGapMs:0}
  const play=metrics()
  const cache=r=>({ms:r.ms,region:r.game.region,cached:r.game.cachedChunks,pending:r.game.pendingChunks,bakeMs:r.game.bakeMs,heap:r.heap})
  const collect=(m,r,start,end,gap)=>{
    m.frames++
    if(gap>100)m.over100++
    if(gap>=250)m.over250++
    if(!m.worst||gap>m.worst.gap)m.worst={gap,startMs:Math.round(start),endMs:Math.round(end),sample:r.n,
      capture:shots.some(s=>s.start<end&&s.end>start),...cache(r)}
    for(const [k,v] of [['maxBakeMs',r.game.bakeMs],['maxPending',r.game.pendingChunks]])
      if(Number.isFinite(v))m[k]=Math.max(m[k]??0,v)
  }
  let recovery
  for(const r of samples){
    const phase=r.game.phase
    if(previous&&previous.ms<hi&&r.ms>=lo)focus.maxSampleGapMs=Math.max(focus.maxSampleGapMs,r.ms-previous.ms)
    if(phase==='dead'||phase==='defeat'){
      pendingDeathMs??=r.ms
      recovery=null
    }
    let transition=false
    if(pendingDeathMs!==null&&phase==='play'){
      recovery={deathMs:pendingDeathMs,returnMs:r.ms,before:cache(previous),returned:cache(r),transition:metrics(),after:metrics(),complete:false}
      respawns.push(recovery)
      pendingDeathMs=null
      transition=true
    }
    let end=r.frameEnd
    if(Number.isFinite(end))for(const gap of r.gapsMs.slice().reverse()){
      const start=end-gap
      if(start<hi&&end>lo)collect(focus,r,start,end,gap)
      if(phase==='play'&&previous?.game.phase==='play')collect(play,r,start,end,gap)
      if(recovery&&phase==='play'){
        if(transition)collect(recovery.transition,r,start,end,gap)
        else if(start<recovery.returnMs+5000)collect(recovery.after,r,start,end,gap)
      }
      end=start
    }
    if(recovery&&r.ms>=recovery.returnMs+5000){
      recovery.complete=true
      recovery=null
    }
    previous=r
  }
  focus.covered=!!focus.frames&&samples[0]?.ms<=lo&&previous?.ms>=hi&&focus.maxSampleGapMs<=2000
  return {focus,play,respawns,pendingDeathMs}
}

export async function monitor(home,id,watch){
  if(!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id))throw Error('invalid pair ID')
  const dir=path.join(home,'pair-'+id)
  const read=f=>JSON.parse(fs.readFileSync(f,'utf8'))
  const file=path.join(dir,'acceptance.json')
  const seen=new Map()
  for(;;){
    const q=read(path.join(dir,'queue.json'))
    if(q.id!==id||q.jobs.length!==2)throw Error('wrong queue')
    const done=!['queued','running'].includes(q.status)
    const stale=!done&&(!Number.isFinite(q.heartbeat)||Date.now()-q.heartbeat>45000)
    const jobs=q.jobs.map((j,i)=>{
      if(!/^[a-f0-9-]{36}$/.test(j.id))throw Error('invalid job')
      const base=path.join(home,j.id)
      const s=read(path.join(base,'state.json'))
      if(s.id!==j.id||s.commit!==q.jobs[0].commit||s.tree!==q.jobs[0].tree||s.version!=='commit'||
        s.profile!==['ink-multi','ink-idle'][i])throw Error('wrong version or profile')
      const summary={id:j.id,profile:s.profile,status:s.status,seconds:s.seconds,elapsed:s.elapsed,reason:s.reason,
        samples:s.samples,content:s.contentSha256,executor:s.executor,browser:s.browser,video:s.video,
        deaths:s.game?.deaths,returns:s.game?.respawns,regions:s.navigation?.regions,performance:s.playPerformance}
      if(s.status==='running'&&(!Number.isFinite(s.heartbeat)||Date.now()-s.heartbeat>45000))summary.status='stale'
      if(!s.samples)return summary
      const final=s.stage==='finished'
      const key=final?'finished':s.stage==='interrupted'||stale?'partial-'+s.samples:Math.floor(s.elapsed/60)+'-'+s.game.respawns+'-'+(s.elapsed>=1346)
      if(seen.get(j.id)?.key!==key){
        const data=fs.readFileSync(path.join(base,'timeline.jsonl'),'utf8')
        const rows=data.slice(0,data.lastIndexOf('\n')).split('\n').map(JSON.parse)
        const first=rows[0]
        if(first.type!=='load'||first.commit!==s.commit||first.tree!==s.tree||first.contentSha256!==s.contentSha256||
          digest(fs.readFileSync(path.join(base,'manifest.json')))!==s.contentSha256)throw Error('source mismatch')
        const evidence=inspect(rows)
        const last=rows.findLast(r=>r.type==='sample')
        const verified=final&&rows.at(-1).type==='end'&&rows.at(-1).status===s.status&&
          rows.filter(r=>r.type==='sample').length===s.samples&&last.n===s.samples&&
          evidence.respawns.length===s.game.respawns&&evidence.play.frames===s.playPerformance?.frames&&
          evidence.play.frames>0
        seen.set(j.id,{key,result:{throughMs:last.ms,verified,...evidence}})
      }
      return {...summary,...seen.get(j.id).result}
    })
    const same=['content','executor','browser','seconds','video'].every(k=>jobs[0][k]!=null&&jobs[0][k]===jobs[1][k])
    const complete=done&&same&&q.status==='passed'&&jobs.every(j=>j.verified&&j.elapsed>=3600&&j.focus.covered)
    const report={id,commit:q.jobs[0].commit,tree:q.jobs[0].tree,updated:new Date(),status:stale?'stale':q.status,
      complete,respawnObserved:!!jobs[0].respawns?.length,jobs}
    const tmp=file+'.'+process.pid+'.tmp'
    fs.writeFileSync(tmp,JSON.stringify(report,null,2))
    await publish(tmp,file)
    if(done||stale||!watch)return report
    await sleep(15000)
  }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const root=process.env.TGK_HOME||path.join(os.homedir(),'.traegamekit','jobs')
  const r=await monitor(root,process.argv[2],process.argv[3]==='--watch')
  console.log(JSON.stringify({id:r.id,status:r.status,complete:r.complete,respawnObserved:r.respawnObserved}))
}
