// Local-only diagnostic. Independent of acceptance and the paired HTML report.
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {classify} from './cost.mjs'

const root=process.env.TGK_HOME||path.join(os.homedir(),'.traegamekit','jobs')
const ids=process.argv.slice(2)
if(!ids.length)throw Error('provide task ID or four ink-cost IDs')
const jobs=ids.map(id=>{
  if(!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id))throw Error('invalid ID')
  const read=name=>fs.readFileSync(path.join(root,id,name),'utf8')
  const s=JSON.parse(read('state.json'))
  const rows=read('timeline.jsonl').trim().split('\n').map(JSON.parse)
  const samples=rows.filter(r=>r.type==='sample')
  if(s.id!==id||s.stage!=='finished'||rows.at(-1).type!=='end'||rows.at(-1).status!==s.status||
    rows[0].commit!==s.commit||samples.length!==s.samples||!samples.length)throw Error('incomplete evidence')
  const {frames,peaks}=classify(rows)
  if(frames!==s.playPerformance?.frames)throw Error('frame count mismatch')
  const shots=rows.filter(r=>r.type==='capture'&&r.name==='before.jpg')
  const playing=samples.filter((r,i)=>r.game?.phase==='play'&&samples[i-1]?.game?.phase==='play')
  const bridge=playing.map(r=>r.bridgeMs).filter(Number.isFinite)
  const tasks=samples.flatMap(r=>r.tasks??[]).filter(([t])=>t>=0)
  const max=a=>a.length?a.reduce((x,y)=>Math.max(x,y)):null
  // Observers may deliver a task on a later sample. Match by event time.
  const byMs=new Map(samples.map(r=>[r.ms,r]))
  const reads=samples.filter(r=>Number.isFinite(r.bridgeMs)&&Number.isFinite(r.readAt))
  const animations=samples.flatMap(r=>r.animations??[])
  for(const peak of peaks){
    const row=byMs.get(peak.ms)
    if(!Number.isFinite(row.frameEnd))continue
    let end=row.frameEnd
    const intervals=[]
    for(const gap of row.gapsMs.slice().reverse()){
      if(gap===peak.gap)intervals.push([end-gap,end])
      end-=gap
    }
    if(intervals.length!==1)continue
    const [start,finish]=intervals[0]
    const overlap=(t,d)=>Math.max(0,Math.min(t+d,finish)-Math.max(start,t))
    peak.startMs=Math.round(start)
    if(Array.isArray(row.animations))peak.animations=animations.filter(([t,d])=>overlap(t,d)>0)
    peak.taskOverlapMs=max([0,...tasks.map(([t,d])=>overlap(t,d))])
    peak.readOverlapMs=max([0,...reads.map(r=>overlap(r.readAt,r.bridgeMs))])
  }
  const metrics={id,profile:s.profile,status:s.status,video:s.video,periodic:s.periodicShots,seconds:s.elapsed,
    frames,performance:s.playPerformance,shots:s.periodicShots==null?null:shots.length,shotMaxMs:max(shots.map(r=>r.end-r.start)),
    bridgeMaxMs:max(bridge),longTasks:bridge.length?tasks.length:null,taskMaxMs:max(tasks.map(t=>t[1])),
    syncRtt:rows.find(r=>r.type==='sync')?.rtt,peaks}
  return {s,metrics}
})
if(jobs.length>1){
  const modes=new Set()
  for(const {s,metrics} of jobs){
    if(s.profileCPU||s.profile!=='ink-cost'||s.status!=='passed'||s.elapsed<s.seconds||s.game.deaths||!Number.isFinite(metrics.bridgeMaxMs)||
      !s.game.movingSamples||s.periodicShots!==Boolean(metrics.shots)||s.video!==Boolean(s.recording?.frames))
      throw Error('invalid patrol')
    for(const k of ['commit','tree','entrySha256','browser','executor','seconds'])
      if(!s[k]||s[k]!==jobs[0].s[k])throw Error('mismatch '+k)
    modes.add([s.video,s.periodicShots].join('/'))
  }
  if(jobs.length!==4||modes.size!==4)throw Error('need four distinct recording/screenshot modes')
}
for(const {metrics} of jobs)console.log(JSON.stringify(metrics))
