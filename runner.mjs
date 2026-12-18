// A fixed probe, never a shell or a network listener.
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {randomUUID, createHash} from 'node:crypto'
import {execFileSync, spawn} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {setTimeout as sleep} from 'node:timers/promises'
import {chromium} from 'playwright-core'

const [op,arg,folder='.',length='12',profile='page'] = process.argv.slice(2)
const root = process.env.TGK_HOME || path.join(os.homedir(),'.traegamekit','jobs')
const launch = ['start','hold'].includes(op)
const id = launch ? randomUUID() : arg
if(!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id||'')) throw Error('start <repo> <web-dir> [seconds] [page|ink] | status|summary|cancel <id>')
const job=path.join(root,id), state=path.join(job,'state.json'), stop=path.join(job,'cancel')
const read=()=>JSON.parse(fs.readFileSync(state,'utf8'))
function save(s){
  fs.writeFileSync(state+'.tmp',JSON.stringify({...s,heartbeat:Date.now()}))
  fs.renameSync(state+'.tmp',state)
}
const active=s=>['queued','running'].includes(s.status)
function current(){
  const s=read()
  if(active(s) && Date.now()-s.heartbeat>45000) s.status='stale'
  return s
}
function summary(s){
  return {id:s.id,commit:s.commit,tree:s.tree,profile:s.profile,status:s.status,samples:s.samples,elapsed:s.elapsed}
}
function git(dir,...args){
  return execFileSync('git',['--no-replace-objects','-C',dir,...args],{maxBuffer:64*1024*1024})
}
function start(){
  const repo=fs.realpathSync(arg), seconds=Number(length)
  if(!Number.isInteger(seconds)||seconds<3||seconds>3600||!['ink','page'].includes(profile)) throw Error('seconds 3..3600; page or ink')
  if(folder!=='.' && !folder.split('/').every(x=>/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(x))) throw Error('invalid relative directory')
  const commit=git(repo,'rev-parse','--verify','HEAD^{commit}').toString().trim()
  const tree=git(repo,'rev-parse','--verify',commit+':'+(folder==='.'?'':folder)).toString().trim()
  if(!/^[0-9a-f]{40,64}$/.test(tree)) throw Error('invalid tree')
  const entry=git(repo,'ls-tree',tree,'--','index.html').toString()
  if(!/^100(644|755) blob /.test(entry)) throw Error('committed static index.html required')
  fs.mkdirSync(root,{recursive:true,mode:0o700})
  fs.mkdirSync(job,{mode:0o700})
  const s={id,commit,tree,seconds,profile,status:'queued',samples:0,elapsed:0}
  save(s)
  const log=fs.openSync(path.join(job,'worker.log'),'a')
  const child=spawn(process.execPath,[fileURLToPath(import.meta.url),'worker',id,repo],{
    detached:true,windowsHide:true,stdio:['ignore',log,log],cwd:job
  })
  fs.closeSync(log)
  if(op==='start') child.unref()
  else child.on('exit',()=>console.log(JSON.stringify(summary(current()))))
  console.log(JSON.stringify({...summary(s),pid:child.pid}))
}

const mime={html:'text/html',js:'text/javascript',mjs:'text/javascript',css:'text/css',json:'application/json',wasm:'application/wasm',png:'image/png',svg:'image/svg+xml',jpg:'image/jpeg',webp:'image/webp',mp3:'audio/mpeg',ogg:'audio/ogg'}
function snapshot(repo,s){
  const files=new Map()
  let bytes=0
  for(const line of git(repo,'ls-tree','-rz',s.tree).toString().split('\0').filter(Boolean)){
    const hit=/^100(?:644|755) blob ([a-f0-9]+)\t(.+)$/.exec(line)
    if(!hit || files.size>=2000) throw Error('unsupported entry or too many files')
    const [,hash,name]=hit
    if(name.split('/').some(p=>p.startsWith('.'))) continue
    const data=git(repo,'cat-file','blob',hash)
    if((bytes+=data.length)>128*1024*1024) throw Error('snapshot too large')
    files.set('/'+name,data)
  }
  s.entrySha256=createHash('sha256').update(files.get('/index.html')).digest('hex')
  return files
}
async function run(){
  const s=read()
  if(s.status!=='queued') throw Error('not queued')
  let browser, clock, limit
  s.status='running';s.pid=process.pid;s.errors=0;s.blocked=0
  save(s)
  try{
    const files=snapshot(folder,s)
    const opts={headless:true,chromiumSandbox:process.platform==='linux'&&process.env.TGK_ISOLATED_CI!=='1'}
    if(process.env.TGK_ISOLATED_CI==='1') opts.args=['--use-gl=angle','--use-angle=swiftshader','--in-process-gpu']
    if(process.env.TGK_BROWSER) opts.executablePath=process.env.TGK_BROWSER
    else opts.channel=process.env.TGK_CHANNEL||'chrome'
    browser=await chromium.launch(opts)
    s.browser=browser.version()
    const ctx=await browser.newContext({serviceWorkers:'block',viewport:{width:960,height:540}})
    const origin='http://'+id+'.invalid'
    await ctx.routeWebSocket('**/*',ws=>ws.close())
    await ctx.route('**/*',async route=>{
      try{
        const u=new URL(route.request().url())
        const key=decodeURIComponent(u.pathname)
        if(u.origin!==origin||!files.has(key)){s.blocked++;return await route.abort()}
        await route.fulfill({body:files.get(key),contentType:mime[key.split('.').pop()]||'application/octet-stream'})
      }catch{await route.abort().catch(()=>{})}
    })
    const page=await ctx.newPage()
    page.on('pageerror',e=>{s.errors++;console.error(e.message.slice(0,300))})
    page.setDefaultTimeout(6000)
    const response=await page.goto(origin+'/index.html',{timeout:30000})
    if(!response?.ok())throw Error('entry failed')
    s.title=await page.title()
    if(s.profile==='ink'){
      await page.locator('canvas').first().waitFor({state:'attached'})
      await page.keyboard.press('Enter')
      await page.waitForTimeout(900)
      if(await page.locator('#lore-scroll.visible').count()) await page.keyboard.press('Escape')
    }
    clock=Date.now()
    while(Date.now()-clock<s.seconds*1000 && !fs.existsSync(stop)){
      const key=['KeyD','KeyS','KeyA','KeyW'][s.samples%4]
      const pulse=async()=>{
        if(s.profile==='ink'){await page.keyboard.down(key);await page.keyboard.press('Space')}
        await sleep(500)
        if(s.profile==='ink')await page.keyboard.up(key)
        const frame=await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>resolve({
          title:document.title,canvas:document.querySelectorAll('canvas').length,
          version:document.querySelector('meta[name="game-version"]')?.content||null
        }))))
        if(frame.title!==s.title || (s.profile==='ink'&&!frame.canvas))throw Error('page changed unexpectedly')
        s.version=frame.version
      }
      try{await Promise.race([pulse(),new Promise((_,reject)=>{limit=setTimeout(()=>reject(Error('probe timeout')),7000)})])}
      finally{clearTimeout(limit)}
      s.samples++;s.elapsed=Math.floor((Date.now()-clock)/1000);save(s)
    }
    if(fs.existsSync(stop))s.status='cancelled'
    else{
      await page.screenshot({path:path.join(job,'last.png'),timeout:5000})
      s.status=s.samples>0&&!s.errors&&!s.blocked?'passed':'failed'
    }
  }catch(e){console.error(e);s.status='failed';s.reason=e.message.split('\n')[0].slice(0,160)}
  finally{
    await browser?.close().catch(()=>{})
    save(s)
  }
}
if(launch)start()
else if(op==='worker')await run()
else if(['cancel','status','summary'].includes(op)){
  const s=current()
  if(op==='cancel'&&active(s))fs.writeFileSync(stop,'')
  console.log(JSON.stringify(op==='summary'?summary(s):s))
}else throw Error('unknown operation')
