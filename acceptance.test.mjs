import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {randomUUID} from 'node:crypto'
import {digest} from './versions.mjs'

import test from 'node:test'
import assert from 'node:assert/strict'
import {inspect,monitor} from './acceptance.mjs'

const sample=(ms,phase='play',gap=10)=>({type:'sample',ms,frameEnd:ms,gapsMs:[gap],game:{phase,cachedChunks:10,pendingChunks:2,bakeMs:7}})
test('checks the exact historical offset and correlates overlapping capture only',()=>{
  const t=1284679
  const a=inspect([sample(t-65000),{type:'capture',start:t-50,end:t+10},sample(t,'play',716.6),sample(t+1e5)])
  assert.equal(a.focus.worst.gap,716.6)
  assert.equal(a.focus.worst.capture,true)
  assert.equal(a.focus.frames,1)
  assert.equal(a.focus.covered,false)
  assert.equal(a.respawns.length,0)
})
test('dead and defeat count once, include the transition frame and flag incomplete recovery',()=>{
  const a=inspect([sample(100),sample(200,'dead'),sample(250,'defeat'),sample(600,'play',300),sample(800),sample(900,'dead')])
  assert.equal(a.respawns.length,1)
  assert.equal(a.respawns[0].transition.worst.gap,300)
  assert.equal(a.respawns[0].after.maxBakeMs,7)
  assert.equal(a.respawns[0].complete,false)
  assert.equal(a.pendingDeathMs,900)
  assert.equal(a.focus.worst,null)
})
test('full historical window with no long frames',()=>{
  const a=inspect(Array.from({length:141},(_,i)=>sample(1214679+i*1000)))
  assert.equal(a.focus.covered,true)
  assert.equal(a.focus.over250,0)
})

test('stale and interrupted runs retain partial frame evidence, never certify',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'tgk-evidence-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  const id=randomUUID(), heartbeat=Date.now()-50000
  const jobs=['ink-multi','ink-idle'].map(profile=>({id:randomUUID(),profile,commit:'test',tree:'fixture',version:'commit'}))
  const put=(dir,name,data)=>{
    fs.mkdirSync(path.join(root,dir),{recursive:true})
    fs.writeFileSync(path.join(root,dir,name),JSON.stringify(data))
  }
  put('pair-'+id,'queue.json',{id,jobs,status:'running',heartbeat})
  put(jobs[1].id,'state.json',{...jobs[1],samples:0,status:'queued'})
  const first=jobs[0], contentSha256=digest('{}')
  put(first.id,'manifest.json',{})
  const rows=[{...first,type:'load',contentSha256},sample(1284679)]
  fs.writeFileSync(path.join(root,first.id,'timeline.jsonl'),rows.map(r=>JSON.stringify(r)).join('\n')+'\n{"t')
  for(const [status,stage] of [['running','sampling'],['failed','interrupted']]){
    put(first.id,'state.json',{...first,heartbeat,status,stage,contentSha256,samples:1,game:{respawns:0}})
    const result=await monitor(root,id,false)
    assert.equal(result.status,'stale')
    assert.equal(result.jobs[0].status,status==='running'?'stale':'failed')
    assert.equal(result.jobs[0].focus.worst.gap,10)
    assert.equal(result.jobs[0].verified,false)
    assert.equal(result.complete,false)
  }
})
