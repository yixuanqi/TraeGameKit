import test from 'node:test'
import assert from 'node:assert/strict'
import {extraRoots,select,inspect} from './host.mjs'
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises'
import {createServer} from 'node:net'
import {once} from 'node:events'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {randomUUID} from 'node:crypto'
import {activation,diagnosis} from './diagnose.mjs'
test('3.4.30 early exit, unknown builds, redaction and live precedence',()=>{
  const source='async function activate(context) { if (process.platform !== "darwin" && process.platform !== "linux" || !await vscode2.commands.executeCommand("icube.isAgentWindow")) return; }'
  const gate=activation(source,'win32')
  assert.equal(gate,'WINDOWS_EXCLUDED')
  assert.equal(activation(source,'linux'),'UNKNOWN')
  assert.equal(activation(source.replace('linux','win32'),'win32'),'UNKNOWN')
  assert.equal(activation('','win32'),'UNKNOWN')
  assert.equal(diagnosis([],gate,0).finding,'WINDOWS_EXCLUDED')
  assert.equal(diagnosis([],gate,1).finding,'PIPE_WITHOUT_RECORD')
  const h={status:'reachable',discovery_path:'private'}
  assert.equal(diagnosis([h],gate,1).finding,'REACHABLE')
  assert.equal(diagnosis([h,h],gate,2).finding,'SPECIFY_DISCOVERY')
  assert.equal(diagnosis([{...h,status:'invalid'}],gate,0).finding,'NO_REACHABLE_HOST')
  assert.ok(!JSON.stringify(diagnosis([h],gate,1)).includes('private'))
})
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
