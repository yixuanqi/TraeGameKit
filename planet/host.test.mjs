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

import {checkPrivate,checkPublicUpdate} from './verify-private.mjs'
import {createHash} from 'node:crypto'

test('private receipts must agree on the active version and private target',()=>{
  const bytes=Buffer.from('fixture')
  const upload={deploy_type:'function_web',size_bytes:bytes.length,digest:createHash('sha256').update(bytes).digest('hex')}
  const release={trae_app_id:'app_test',release_id:'r',version_number:2,status:'published',is_current:true,
    deployment:{deployment_id:'d',deploy_target_id:'t',availability:'ready'},
    content:{profile:{name:'TraeGameKit'},entry:{has_global_ui:true,availability:'ready'},package:{availability:'ready'}}}
  const app={trae_app_id:'app_test',current_release:release,primary_deploy_target_id:'t',one_click_login_enabled:true,
    deployment_target:{deploy_target_id:'t',display_status:'online',access_policy:'private'},market_listing:{state:'never_published'}}
  const verify=(a,r)=>checkPrivate(a,r,upload,bytes,'app_test')
  assert.equal(verify(app,release).version,2)
  const before={...app,deployment_target:{...app.deployment_target,access_policy:'public'}}
  const next={...release,release_id:'r2',replaces_release_id:'r',version_number:'3',
    deployment:{...release.deployment,deployment_id:'d2'}}
  const after={...before,current_release:next}
  const update=(a=after,r=next)=>checkPublicUpdate(before,a,r,upload,bytes,'app_test',3)
  assert.equal(update().access,'public')
  assert.equal(update(after,{...next,status:'ready',is_current:false}).version,'3')
  assert.throws(()=>update(after,{...next,status:'failed'}),/release/)
  assert.throws(()=>update({...after,current_release:{...next,status:'ready'}}),/release/)
  assert.throws(()=>verify(before,release),/access/)
  assert.throws(()=>update({...after,one_click_login_enabled:false}),/capabilities/)
  assert.throws(()=>update({...after,current_release:{...next,replaces_release_id:'other'}}),/lineage/)
  assert.throws(()=>update(after,{...next,release_id:'unrelated'}),/release/)
  assert.throws(()=>update(before,release),/lineage/)
  assert.throws(()=>verify({...app,deployment_target:{...app.deployment_target,deploy_target_id:'other'}},release),/access/)
  assert.throws(()=>verify(app,{...release,version_number:1}),/release/)
  assert.throws(()=>verify(app,{...release,deployment:{...release.deployment,deploy_target_id:'other'}}),/deployment/)
  assert.throws(()=>verify({...app,marketplace_review:{}},release),/marketplace/)
  assert.throws(()=>checkPrivate(app,release,upload,Buffer.from('changed'),'app_test'),/upload/)
})
