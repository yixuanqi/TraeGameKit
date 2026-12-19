// Run the built App Kit locally. No TRAE login or marketplace session implied.
import assert from 'node:assert/strict'
import {spawn,execFileSync} from 'node:child_process'
import {setTimeout as delay} from 'node:timers/promises'
import {fileURLToPath} from 'node:url'
import {createServer} from 'node:net'
import {once} from 'node:events'
const cli=fileURLToPath(new URL('../runner.mjs',import.meta.url))
const read=(id)=>JSON.parse(execFileSync(process.execPath,[cli,'summary',id],{encoding:'utf8'}))
const socket=createServer().listen(0,'127.0.0.1')
await once(socket,'listening')
const port=String(socket.address().port)
await new Promise(r=>socket.close(r))
const app=spawn(process.execPath,['dist/server.mjs'],{cwd:import.meta.dirname,env:{...process.env,PORT:port,HOST:'127.0.0.1'},stdio:'inherit'})
let seq=0
async function send(method,params){
  const res=await fetch('http://127.0.0.1:'+port+'/__trae_mcp',{method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json, text/event-stream'},body:JSON.stringify({jsonrpc:'2.0',method,params,...(method.startsWith('notifications/')?{}:{id:++seq})}),signal:AbortSignal.timeout(5000)})
  assert.ok(res.ok,'HTTP '+res.status)
  const text=await res.text()
  if(!text)return
  const line=text.split('\n').find(x=>x.startsWith('data:'))
  return JSON.parse(line?line.slice(5):text)
}
const tool=(name,args)=>send('tools/call',{name,arguments:args})
try{
  let ready
  for(let n=0;n<50;n++){
    if(app.exitCode!==null)throw Error('server exited')
    try{ready=await send('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'probe-test',version:'1'}});break}
    catch(e){if(!e.cause||e.cause.code!=='ECONNREFUSED')throw e;await delay(200)}
  }
  assert.equal(ready?.result?.serverInfo?.name,'game-probe')
  await send('notifications/initialized',{})
  const tools=(await send('tools/list',{})).result.tools
  assert.ok(tools.find(t=>t.name==='present_probe')?._meta?.ui?.resourceUri)
  assert.equal((await tool('probe_contract',{})).result.structuredContent.localAccess,false)
  console.log('MCP contract OK')
  let id=process.argv[2]
  if(id==='--run'){
    const child=spawn(process.execPath,[cli,'hold',...process.argv.slice(3)],{stdio:['ignore','pipe','inherit']})
    const finish=once(child,'exit')
    const first=JSON.parse((await once(child.stdout,'data'))[0].toString())
    id=first.id
    console.log('Started',first)
    assert.equal((await finish)[0],0)
  }
  const report=read(id)
  const reply=await tool('present_probe',report)
  assert.deepEqual(reply.result?.structuredContent?.report,report)
  const textReceipt=await tool('present_probe_json',{json:JSON.stringify(report)})
  assert.deepEqual(textReceipt.result?.structuredContent?.report,report)
  assert.equal(tools.find(t=>t.name==='present_probe_json')._meta.ui.resourceUri,tools.find(t=>t.name==='present_probe')._meta.ui.resourceUri)
  const exposed=tools.filter(t=>t._meta?.ui?.resourceUri&&t._meta.ui.visibility.includes('model')&&t.inputSchema.properties.json)
  assert.deepEqual(exposed.map(t=>t.name),['receipt'])
  assert.deepEqual(tools.find(t=>t.name==='present_probe')._meta.ui.visibility,['app'])
  const latest=await tool('receipt',{json:JSON.stringify(report)})
  assert.deepEqual(latest.result.structuredContent.report,report)
  assert.ok(latest.result.content[0].text.includes(report.id))
  assert.ok(latest.result.content[0].text.includes(report.elapsed+' 秒'))
  const panel=tools.find(t=>t.name==='receipt')._meta['trae/ui']
  assert.equal(panel?.resultPresentation?.initial?.surface,'tool-panel')
  assert.deepEqual(panel,tools.find(t=>t.name==='show_app')._meta['trae/ui'])
  assert.equal((await tool('read_state',{})).result.structuredContent.report,null)
  for(const json of ['{','null','[]',JSON.stringify({...report,samples:'12'}),JSON.stringify({...report,elapsed:0}),JSON.stringify({...report,path:'forbidden'}),' '.repeat(1025)]){
    const invalid=await tool('receipt',{json})
    assert.ok(invalid.error||invalid.result?.isError,'invalid JSON receipt accepted')
  }
  console.log('MCP receipt OK',report)
  for(const invalid of [{...report,source:'forbidden'},{...report,status:'passed',samples:0}]){
    const r=await tool('present_probe',invalid)
    assert.ok(r.error||r.result?.isError, 'invalid report accepted')
  }
  console.log('Invalid reports rejected')
  const uri=tools.find(t=>t.name==='present_probe')._meta.ui.resourceUri
  const resource=await send('resources/read',{uri})
  const html=resource.result?.contents.find(c=>c.uri===uri)?.text
  assert.ok(html,'MCP UI resource missing')
  const {verifyCard}=await import('./verify-card.mjs')
  await verifyCard(html,latest.result,report,async()=> (await tool('read_state',{})).result)
  console.log('Local MCP Apps bridge: summary rendered',report.version??'legacy','(no TRAE host)')
  assert.equal(report.status,'passed')
}finally{app.kill()}
