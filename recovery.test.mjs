import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {spawn,execFileSync} from 'node:child_process'
import {once} from 'node:events'
import {setTimeout as sleep} from 'node:timers/promises'

for(const loss of ['both','manager','both-cancel','hold','host'])test('independent guard recovers '+loss,async t=>{
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'tgk-guard-'))
  const env={...process.env,TGK_HOME:home}
  const call=(...args)=>JSON.parse(execFileSync(process.execPath,['queue.mjs',...args],{env,stdio:'pipe'}))
  const host=['hold','host'].includes(loss)?spawn(process.execPath,['queue.mjs','hold','.','fixture','4','page'],{env}):null
  const q=host?JSON.parse((await once(host.stdout,'data'))[0]):call('start','.','fixture','4','page')
  const base=path.join(home,'pair-'+q.id)
  const read=f=>JSON.parse(fs.readFileSync(f,'utf8'))
  const state=()=>read(path.join(home,q.jobs[0].id,'state.json'))
  const c=loss==='hold'?host:spawn(process.execPath,['queue.mjs','protect',q.id],{env,stdio:'ignore'})
  const exited=once(c,'exit')
  t.after(async()=>{
    if(c.exitCode===null)c.kill()
    if(['failed','passed','cancelled'].includes(call('status',q.id).status))fs.rmSync(home,{recursive:true,force:true})
    else call('cancel',q.id)
  })
  for(let n=0;n<150&&!state().samples;n++)await sleep(100)
  assert.ok(state().samples)
  const worker=state().pid
  const manager=call('status',q.id).manager
  const initial=state().samples
  if(loss==='host'){
    const closed=once(host,'exit')
    assert.ok(host.kill())
    await closed
  }else process.kill(manager,'SIGKILL')
  if(loss.startsWith('both'))process.kill(worker,'SIGKILL')
  if(loss==='both-cancel')call('cancel',q.id)
  assert.equal((await Promise.race([exited,sleep(30000,null,{ref:false})]))?.[0],0)
  const result=call('status',q.id)
  assert.deepEqual(result.jobs.map(j=>j.status),[!loss.startsWith('both')?'passed':'failed',loss==='both-cancel'?'cancelled':'passed'])
  assert.equal(result.status,!loss.startsWith('both')?'passed':'failed')
  assert.equal(state().pid,worker)
  assert.equal(state().samples,result.jobs[0].samples)
  assert.ok(state().samples>0)
  if(loss==='host'){
    assert.equal(result.manager,manager)
    assert.ok(state().samples>initial)
    assert.doesNotMatch(fs.readFileSync(path.join(base,'events.jsonl'),'utf8'),/manager lost/)
    return
  }
  assert.match(fs.readFileSync(path.join(base,'events.jsonl'),'utf8'),/manager lost/)
})
