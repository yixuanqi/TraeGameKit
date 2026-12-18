// A fixed probe, never a shell or a network listener.
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {randomUUID, createHash} from 'node:crypto'
import {execFileSync, spawn} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {setTimeout as sleep} from 'node:timers/promises'
import {chromium} from 'playwright-core'
import {deadline,inspectPage,observeFrames,meter,plan,recordGame} from './probe.mjs'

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
  let browser, ctx, page, clock
  const ink=s.profile==='ink', measure=meter(), playMeter=meter()
  const event=(type,data={})=>fs.appendFileSync(path.join(job,'timeline.jsonl'),JSON.stringify({time:Date.now(),type,...data})+'\n')
  s.video=process.env.TGK_VIDEO==='1'
  if(ink)s.game={distance:0,movingSamples:0,playSamples:0,attackInputs:0,attackAnimations:0,deaths:0,respawns:0}
  s.status='running';s.pid=process.pid;s.errors=0;s.blocked=0
  const stage=name=>{s.stage=name;save(s)}
  stage('snapshot')
  try{
    const files=snapshot(folder,s)
    stage('launch')
    const opts={headless:true,chromiumSandbox:process.platform==='linux'&&process.env.TGK_ISOLATED_CI!=='1'}
    if(process.env.TGK_ISOLATED_CI==='1') opts.args=['--use-gl=angle','--use-angle=swiftshader','--in-process-gpu']
    if(process.env.TGK_BROWSER) opts.executablePath=process.env.TGK_BROWSER
    else opts.channel=process.env.TGK_CHANNEL||'chrome'
    browser=await chromium.launch(opts)
    s.browser=browser.version()
    ctx=await browser.newContext({serviceWorkers:'block',viewport:{width:960,height:540},
      recordVideo:s.video?{dir:job,size:{width:640,height:360}}:undefined})
    const origin='http://'+id+'.invalid'
    await ctx.routeWebSocket('**/*',ws=>ws.close())
    await ctx.route('**/*',async route=>{
      try{
        const u=new URL(route.request().url())
        const key=decodeURIComponent(u.pathname)
        if(u.origin!==origin||!files.has(key)){s.blocked++;event('blocked',{kind:route.request().resourceType()});return await route.abort()}
        await route.fulfill({body:files.get(key),contentType:mime[key.split('.').pop()]||'application/octet-stream'})
      }catch{await route.abort().catch(()=>{})}
    })
    page=await ctx.newPage()
    await page.addInitScript(observeFrames)
    page.on('pageerror',e=>{s.errors++;event('pageerror',{message:e.message.slice(0,300)})})
    page.on('crash',()=>{s.errors++;event('crash')})
    page.setDefaultTimeout(6000)
    event('load',{commit:s.commit,profile:s.profile,video:s.video})
    stage('load')
    const response=await page.goto(origin+'/index.html'+(ink?'?debug=1':''),{timeout:30000})
    if(!response?.ok())throw Error('entry failed')
    s.title=await deadline(page.title(),7000,'title')
    const capture=async(name='before.jpg')=>{
      const bytes=await page.screenshot({type:'jpeg',quality:65,timeout:5000})
      fs.writeFileSync(path.join(job,name),bytes)
    }
    await capture()
    stage('sampling')
    clock=Date.now()
    let nextCapture=clock+5000
    while(Date.now()-clock<s.seconds*1000 && !fs.existsSync(stop)){
      const pulse=async()=>{
        const keys=plan(s.game?.last,s.game?.playSamples)
        if(keys.length){
          event('input',{keys})
          if(keys[0]==='Enter'||keys[0]==='Escape')await page.keyboard.press(keys[0])
          else{
            await page.keyboard.down(keys[0])
            if(keys[1])await page.keyboard.press(keys[1])
          }
        }
        let attack
        if(keys.includes('KeyJ')){
          await sleep(135)
          attack=await page.evaluate(()=>window.__GAME_TEST__.getState().hero?.animState)
        }
        await sleep(keys.includes('KeyJ')?365:500)
        if(keys[0]?.startsWith('Key'))await page.keyboard.up(keys[0])
        await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(resolve)))
        const frame=await page.evaluate(inspectPage,ink)
        if(attack)frame.ink.attack=attack
        return {keys,frame}
      }
      const {keys,frame}=await deadline(pulse(),7000,'probe')
      if(frame.title!==s.title)throw Error('page changed unexpectedly')
      s.version=frame.version
      s.performance=measure(frame.deltas,frame.heap)
      if(ink){
        if(frame.ink.phase==='defeat'&&s.game.last?.phase!=='defeat')await capture('defeat.jpg')
        if(s.game.last?.phase==='play'&&frame.ink.phase==='play')
          s.playPerformance=playMeter(frame.deltas,frame.heap)
        recordGame(s.game,frame.ink)
        if(keys.includes('KeyJ'))s.game.attackInputs++
      }
      s.samples++;s.elapsed=Math.floor((Date.now()-clock)/1000)
      event('sample',{n:s.samples,elapsed:s.elapsed,game:frame.ink,heap:frame.heap,
        gapsMs:frame.deltas.map(d=>Math.round(d*10)/10)})
      save(s)
      if(Date.now()>=nextCapture){await capture();nextCapture=Date.now()+5000}
    }
    if(fs.existsSync(stop))s.status='cancelled'
    else{
      await page.screenshot({path:path.join(job,'last.png'),timeout:5000})
      if(!s.samples||!s.performance.frames)throw Error('no frame samples')
      if(s.errors||s.blocked)throw Error('page error or blocked request')
      if(ink&&(s.game.movingSamples<2||s.game.distance<10))throw Error('insufficient gameplay movement')
      if(ink&&(s.game.awaitingRespawn||s.game.last.phase!=='play'||s.game.playSamples<s.samples/2))throw Error('gameplay interrupted')
      s.status='passed'
    }
  }catch(e){
    console.error(e);s.status='failed';s.reason=e.message.split('\n')[0].slice(0,160)
    event('failure',{reason:s.reason})
  }finally{
    if(s.video&&ctx){
      try{
        await deadline(ctx.close(),12000,'video close')
        const file=await deadline(page.video().path(),5000,'video path')
        if(!fs.statSync(file).size)throw Error('empty recording')
        fs.renameSync(file,path.join(job,'recording.webm'))
      }catch(e){s.status='failed';s.reason??='video finalization failed';console.error(e)}
    }
    await browser?.close().catch(()=>{})
    event('end',{status:s.status})
    if(s.status==='failed')fs.writeFileSync(path.join(job,'failure.json'),JSON.stringify(s,null,2))
    stage('finished')
  }
}
if(launch)start()
else if(op==='worker')await run()
else if(['cancel','status','summary'].includes(op)){
  const s=current()
  if(op==='cancel'&&active(s))fs.writeFileSync(stop,'')
  console.log(JSON.stringify(op==='summary'?summary(s):s))
}else throw Error('unknown operation')
