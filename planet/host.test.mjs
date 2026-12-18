import test from 'node:test'
import assert from 'node:assert/strict'
import {extraRoots,select,inspect} from './host.mjs'
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises'
import {createServer} from 'node:net'
import {once} from 'node:events'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {randomUUID} from 'node:crypto'
test('no choice on missing, invalid, or ambiguous hosts',()=>{
  const one={status:'reachable'}
  assert.equal(select([]),'NO_RECORDS')
  assert.equal(select([{status:'invalid'}]),'NO_REACHABLE_HOST')
  assert.equal(select([one,one]),'SPECIFY_DISCOVERY')
  assert.equal(select([one,{status:'unreachable'}]),one)
})
test('Beta path with spaces uses SDK discovery, not a registration test',async t=>{
  const base=await mkdtemp(join(tmpdir(),'tgk-'))
  t.after(()=>rm(base,{recursive:true,force:true}))
  const root=join(base,'Trae CN - Beta','app-dev')
  const dir=join(root,'test')
  await mkdir(dir,{recursive:true})
  await mkdir(join(base,'unrelated'))
  assert.deepEqual(await extraRoots(base),[root])
  const file=join(dir,'discovery.json')
  await writeFile(file,'{}',{mode:0o600})
  assert.equal((await inspect(base,file))[0].status,'invalid')
  assert.equal((await inspect(base)).find(h=>h.discovery_path===file).status,'invalid')
})
test('Windows named pipe reachability',{skip:process.platform!=='win32'},async t=>{
  const base=await mkdtemp(join(tmpdir(),'tgk-'))
  t.after(()=>rm(base,{recursive:true,force:true}))
  const dir=join(base,'Trae CN - Beta','app-dev','test')
  await mkdir(dir,{recursive:true})
  const file=join(dir,'discovery.json')
  const endpoint='\\\\.\\pipe\\trae-app-dev-'+randomUUID()
  const server=createServer(s=>s.end()).listen(endpoint)
  await once(server,'listening')
  t.after(()=>server.close())
  await writeFile(file,JSON.stringify({protocol:'app-dev/v1',endpoint,hostInstanceId:'test',ownerGeneration:'test'}))
  assert.equal((await inspect(base)).find(h=>h.discovery_path===file).status,'reachable')
})
