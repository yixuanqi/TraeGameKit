import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {execFileSync,spawn} from 'node:child_process'
import {setTimeout as sleep} from 'node:timers/promises'
import {fileURLToPath} from 'node:url'
import {once} from 'node:events'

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
  const {id}=JSON.parse(cmd('start',root,'.','15'))
  const s=await wait(id,x=>x.status==='failed')
  assert.match(s.reason,/probe timeout/)
})
test('stale heartbeat never passes',()=>{
  const id='12345678-1234-1234-1234-123456789abc'
  const dir=path.join(env.TGK_HOME,id)
  fs.mkdirSync(dir,{recursive:true})
  fs.writeFileSync(path.join(dir,'state.json'),JSON.stringify({status:'running',heartbeat:0}))
  assert.equal(JSON.parse(cmd('status',id)).status,'stale')
})
test.after(()=>fs.rmSync(root,{force:true,recursive:true}))
