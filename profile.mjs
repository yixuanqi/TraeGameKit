import fs from 'node:fs'
import path from 'node:path'

function label({functionName:name,url,lineNumber}){
  const file=/^http:\/\/[\w-]+\.invalid\/(src\/[\w./-]+\.js)(?:\?|$)/.exec(url)?.[1]
  if(!file)return ['(garbage collector)','(idle)','(program)','(root)'].includes(name)?name:'other'
  return file+':'+(lineNumber+1)+' '+(/^[\w.$ ]{1,90}$/.test(name)?name:'anonymous')
}
const add=(m,k,n=1)=>m.set(k,(m.get(k)||0)+n)
const rank=m=>[...m].sort((a,b)=>b[1]-a[1]).slice(0,20)

export function summarize(cpu,heap,origin,windows){
  const paths=new Map(),parents=new Map(),nodes=new Map(),alloc=new Map()
  for(const node of cpu.nodes){
    nodes.set(node.id,label(node.callFrame))
    for(const child of node.children||[])parents.set(child,node.id)
  }
  function stack(id){
    if(!paths.has(id))paths.set(id,parents.has(id)?[...stack(parents.get(id)),nodes.get(id)]:[nodes.get(id)])
    return paths.get(id)
  }
  function visit(node,chain){
    const path=[...chain,label(node.callFrame)]
    if(node.selfSize)add(alloc,path.slice(-6).join(' > '),node.selfSize)
    for(const child of node.children)visit(child,path)
  }
  visit(heap.head,[])
  const times=[]
  let t=cpu.startTime
  for(const dt of cpu.timeDeltas){t+=dt;times.push(t/1000-origin)}
  if(times.length!==cpu.samples.length||!times.length||!Number.isFinite(origin))throw Error('invalid CPU samples')
  function range({startMs,gap,kind}){
    const leaves=new Map(),calls=new Map(),chains=new Map()
    let samples=0,gc=0,maxStep=0
    for(let i=0;i<times.length;i++){
      if(times[i]<startMs||times[i]>=startMs+gap)continue
      const path=stack(cpu.samples[i]),leaf=path.at(-1)
      samples++;if(leaf==='(garbage collector)')gc++
      maxStep=Math.max(maxStep,cpu.timeDeltas[i]/1000)
      add(leaves,leaf)
      for(const name of new Set(path))add(calls,name)
      add(chains,path.slice(-7).join(' > '))
    }
    return {kind,startMs,gap,samples,gc,maxStep,leaves:rank(leaves),calls:rank(calls),chains:rank(chains)}
  }
  return {first:times[0],last:times.at(-1),overall:range({startMs:0,gap:times.at(-1)+1}),windows:windows.map(range),allocations:rank(alloc)}
}

export async function beginProfile(page,now){
  const client=await page.context().newCDPSession(page)
  await client.send('Performance.enable')
  await client.send('Profiler.enable')
  await client.send('Profiler.setSamplingInterval',{interval:2000})
  await client.send('HeapProfiler.startSampling',{samplingInterval:524288,includeObjectsCollectedByMajorGC:true,includeObjectsCollectedByMinorGC:true})
  const a=now(),{metrics}=await client.send('Performance.getMetrics'),b=now()
  const origin=metrics.find(m=>m.name==='Timestamp').value*1000-(a+b)/2
  await client.send('Profiler.start')
  return async job=>{
    const {profile:cpu}=await client.send('Profiler.stop')
    const {profile:heap}=await client.send('HeapProfiler.stopSampling')
    await client.detach()
    const windows=[]
    let prev
    for(const line of fs.readFileSync(path.join(job,'timeline.jsonl'),'utf8').trim().split('\n')){
      const row=JSON.parse(line)
      if(row.type!=='sample')continue
      let end=row.frameEnd
      if(row.game?.phase==='play'&&['play','defeat'].includes(prev)&&Number.isFinite(end)){
        for(const gap of row.gapsMs.slice().reverse()){
          end-=gap
          if(gap>=100)windows.push({startMs:end,gap,kind:prev==='play'?'play':'respawn'})
        }
      }
      prev=row.game?.phase
    }
    const report=summarize(cpu,heap,origin,windows)
    fs.writeFileSync(path.join(job,'profile.json'),JSON.stringify({rtt:b-a,...report}))
  }
}
