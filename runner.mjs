// A fixed probe, never a shell or a network listener.
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {randomUUID, createHash} from 'node:crypto'
import {spawn} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {setTimeout as sleep} from 'node:timers/promises'
import {chromium} from 'playwright-core'
import {publish} from './state.mjs'
import {recordParts} from './segments.mjs'
import {beginProfile} from './profile.mjs'
import {git,check,eligible,freeze,digest,unpack,cleanup} from './versions.mjs'
import {goalFor,compilePlan} from './goal.mjs'
import {multiFor} from './multi.mjs'
import {patrol,animationBreakdown} from './cost.mjs'
import {deadline,inspectPage,observeFrames,meter,plan,recordGame} from './probe.mjs'
import {navigatorFor,windowsFor,incidentsFor} from './endurance.mjs'

const [op,arg,folder='.',length='12',profile='page',version,revision] = process.argv.slice(2)
const root = path.resolve(process.env.TGK_HOME || path.join(os.homedir(),'.traegamekit','jobs'))
const launch = ['start','hold','prepare'].includes(op)
const id = launch||op==='check' ? randomUUID() : arg
const profiles=['page','ink','ink-explore','ink-idle','ink-goal','ink-multi','ink-cost']
if(!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id||'')) throw Error('start <repo> <web-dir> [seconds] ['+profiles.join('|')+'] | status|summary|cancel <id>')
const job=path.join(root,id), state=path.join(job,'state.json'), stop=path.join(job,'cancel')
const read=()=>JSON.parse(fs.readFileSync(state,'utf8'))
function save(s){
  fs.writeFileSync(state+'.tmp',JSON.stringify({...s,heartbeat:Date.now()}))
  return publish(state+'.tmp',state)
}
const active=s=>['queued','running'].includes(s.status)
function current(){
  const s=read()
  if(active(s)&&Date.now()-s.heartbeat>45000)s.status='stale'
  return s
}
function summary(s){
  return {id:s.id,commit:s.commit,tree:s.tree,profile:s.profile,status:s.status,samples:s.samples,elapsed:s.elapsed,...(s.preflight?{version:s.version}:{})}
}
async function start(){
  const repo=fs.realpathSync(arg), seconds=Number(length)
  if(!Number.isInteger(seconds)||seconds<3||seconds>3600||!profiles.includes(profile)) throw Error('seconds 3..3600; '+profiles.join('|'))
  if(!['commit','workspace'].includes(version??'commit')||(revision&&version!=='commit'))throw Error('expected commit [hash] or workspace')
  const v=check(repo,folder,root,revision)
  if(!version&&v.included.length)throw Error(v.included.length+' changed static paths. Select commit or workspace explicitly, or run queue.mjs hold <repo> <dir> <seconds> versions <profile>')
  const commit=v.commit
  const data=version==='workspace'?freeze(repo,v,root):null
  const tree=data?digest(data):v.tree
  if(!data&&!/^100(644|755) blob /.test(git(repo,'ls-tree',tree,'--','index.html').toString()))throw Error('committed static index.html required')
  fs.mkdirSync(root,{recursive:true,mode:0o700})
  fs.mkdirSync(job,{mode:0o700})
  const preflight={head:v.head,committedAt:v.committedAt,dirty:v.dirty,changed:v.changed,staticChanges:v.included.length,excluded:v.excluded}
  const s={id,commit,tree,seconds,profile,version:version??'commit',preflight,status:'queued',samples:0,elapsed:0}
  fs.writeFileSync(path.join(job,'preflight.json'),JSON.stringify(v),{mode:0o600})
  if(data)fs.writeFileSync(path.join(job,'workspace.bin'),data,{mode:0o600,flag:'wx'})
  if(op==='prepare'){s.stage='waiting';s.expectedExecutor=fingerprint()}
  await save(s)
  if(op==='prepare'){console.log(JSON.stringify({...summary(s),preflight}));return}
  const log=fs.openSync(path.join(job,'worker.log'),'a')
  const child=spawn(process.execPath,[fileURLToPath(import.meta.url),'worker',id,repo],{
    detached:true,windowsHide:true,stdio:['ignore',log,log],cwd:job
  })
  fs.closeSync(log)
  if(op==='start') child.unref()
  else child.on('exit',()=>console.log(JSON.stringify(summary(current()))))
  console.log(JSON.stringify({...summary(s),preflight,pid:child.pid}))
}

const mime={html:'text/html',js:'text/javascript',mjs:'text/javascript',css:'text/css',json:'application/json',wasm:'application/wasm',png:'image/png',svg:'image/svg+xml',jpg:'image/jpeg',webp:'image/webp',mp3:'audio/mpeg',ogg:'audio/ogg'}
function snapshot(repo,s){
  const files=new Map()
  let bytes=0
  for(const line of git(repo,'ls-tree','-rz',s.tree).toString().split('\0').filter(Boolean)){
    const hit=/^100(?:644|755) blob ([a-f0-9]+)\t(.+)$/.exec(line)
    if(!hit || files.size>=2000) throw Error('unsupported entry or too many files')
    const [,hash,name]=hit
    if(!eligible(name)) continue
    const data=git(repo,'cat-file','blob',hash)
    if((bytes+=data.length)>128*1024*1024) throw Error('snapshot too large')
    files.set('/'+name,data)
  }
  return files
}
function fingerprint(){
  const hash=createHash('sha256')
  for(const name of ['runner.mjs','probe.mjs','state.mjs','endurance.mjs','segments.mjs','goal.mjs','multi.mjs','cost.mjs','profile.mjs','versions.mjs','package-lock.json'])
    hash.update(name+'\0').update(fs.readFileSync(path.join(import.meta.dirname,name)))
  return hash.digest('hex')
}
async function run(){
  const s=read()
  if(s.status!=='queued') throw Error('not queued')
  s.executor=fingerprint()
  let browser, ctx, page, clock, recorder,finishProfile
  s.profileCPU=process.env.TGK_CPU==='1'&&!s.expectedExecutor
  const ink=s.profile!=='page', measure=meter(), playMeter=meter()
  s.eastExperiment=s.profile==='ink-explore'&&process.env.TGK_EAST==='1'
  const multi=s.profile==='ink-multi',goal=multi||s.profile==='ink-goal'
  let route=!goal&&s.profile.startsWith('ink-')?navigatorFor(s.profile,{east:s.eastExperiment}):null
  if(route)s.navigation=route.stats
  const cost=s.profile==='ink-cost'
  if(cost)route.keys=patrol()
  s.periodicShots=!cost||process.env.TGK_SHOTS!=='0'
  const windows=windowsFor(row=>fs.appendFileSync(path.join(job,'windows.jsonl'),JSON.stringify(row)+'\n'))
  const incidents=incidentsFor(r=>fs.writeFileSync(path.join(job,'incident-'+r.number+'.json'),JSON.stringify(r)))
  const sinceStart=()=>clock===undefined?0:Math.round(performance.now()-clock)
  let lastInput=[]
  s.incidents=0
  const event=(type,data={})=>fs.appendFileSync(path.join(job,'timeline.jsonl'),JSON.stringify({time:Date.now(),type,...data})+'\n')
  s.video=process.env.TGK_VIDEO==='1'
  s.segmentSeconds=s.video&&process.env.TGK_SEGMENTS?Number(process.env.TGK_SEGMENTS):0
  if(ink)s.game={distance:0,movingSamples:0,playSamples:0,attackInputs:0,attackAnimations:0,deaths:0,respawns:0}
  s.status='running';s.pid=process.pid;s.errors=0;s.blocked=0
  const stage=name=>{s.stage=name;return save(s)}
  await stage('snapshot')
  try{
    if(s.expectedExecutor&&s.executor!==s.expectedExecutor)throw Error('executor changed since queue preparation')
    const files=s.version==='workspace'?unpack(job,s.tree):snapshot(folder,s)
    if(s.version==='workspace')cleanup(job)
    s.entrySha256=digest(files.get('/index.html'))
    s.files=files.size
    const manifest=[...files].map(([name,data])=>{
      const hash=digest(data)
      const normalized=/\.(?:html?|css|m?js|json|svg|xml|glsl|frag|vert|wgsl)$/i.test(name)
        ?digest(Buffer.from(data.toString('latin1').replaceAll('\r\n','\n'),'latin1')):hash
      return [name,hash,normalized]
    }).sort(([a],[b])=>a<b?-1:a>b?1:0)
    s.contentSha256=digest(JSON.stringify(manifest))
    fs.writeFileSync(path.join(job,'manifest.json'),JSON.stringify(manifest))
    if(goal){
      const config=compilePlan(files)
      fs.writeFileSync(path.join(job,'plan.json'),JSON.stringify({commit:s.commit,...config},null,2))
      route=multi?multiFor(config,event,s.seconds):goalFor(config,event)
      s.objective=multi?route.objective:route.stats
      if(multi)s.navigation=route.stats
    }
    await stage('launch')
    const opts={headless:true,chromiumSandbox:process.platform==='linux'&&process.env.TGK_ISOLATED_CI!=='1'}
    if(process.env.TGK_ISOLATED_CI==='1') opts.args=['--use-gl=angle','--use-angle=swiftshader','--in-process-gpu']
    if(process.env.TGK_BROWSER) opts.executablePath=process.env.TGK_BROWSER
    else opts.channel=process.env.TGK_CHANNEL||'chrome'
    browser=await chromium.launch(opts)
    s.browser=browser.version()
    ctx=await browser.newContext({serviceWorkers:'block',viewport:{width:960,height:540},
      recordVideo:s.video&&!s.segmentSeconds?{dir:job,size:{width:640,height:360}}:undefined})
    const origin='http://'+id+'.invalid'
    await ctx.routeWebSocket('**/*',ws=>ws.close())
    await ctx.route('**/*',async route=>{
      try{
        const u=new URL(route.request().url())
        const key=decodeURIComponent(u.pathname)
        if(u.origin!==origin||!files.has(key)){s.blocked++;event('blocked',{kind:route.request().resourceType()});return await route.abort()}
        await route.fulfill({body:files.get(key),contentType:mime[key.split('.').pop().toLowerCase()]||'application/octet-stream'})
      }catch{await route.abort().catch(()=>{})}
    })
    page=await ctx.newPage()
    await page.addInitScript(observeFrames)
    page.on('pageerror',e=>{s.errors++;event('pageerror',{message:e.message.slice(0,300)})})
    page.on('crash',()=>{s.errors++;event('crash')})
    page.setDefaultTimeout(6000)
    event('load',{commit:s.commit,tree:s.tree,version:s.version,contentSha256:s.contentSha256,profile:s.profile,video:s.video})
    await stage('load')
    const response=await page.goto(origin+'/index.html'+(ink?'?debug=1':''),{timeout:30000})
    if(!response?.ok())throw Error('entry failed')
    s.title=await deadline(page.title(),7000,'title')
    const capture=async(name='before.jpg')=>{
      const start=sinceStart()
      const bytes=await page.screenshot({type:'jpeg',quality:65,timeout:5000})
      fs.writeFileSync(path.join(job,name),bytes)
      if(clock!==undefined)event('capture',{name,start,end:sinceStart()})
    }
    await capture()
    if(s.segmentSeconds)recorder=await recordParts(page,job,s.segmentSeconds)
    await stage('sampling')
    clock=performance.now()
    const t0=sinceStart()
    const browserTime=await page.evaluate(()=>performance.now())
    const offset=(t0+sinceStart())/2-browserTime
    event('sync',{offset,rtt:sinceStart()-t0})
    if(s.profileCPU){
      if(s.seconds>300)throw Error('CPU diagnostics limited to 300s to bound profile size')
      finishProfile=await deadline(beginProfile(page,sinceStart),10000,'profile start')
    }
    let nextCapture=5000
    while(sinceStart()<s.seconds*1000 && !fs.existsSync(stop)){
      recorder?.check()
      const pulse=async()=>{
        const keys=(route?.keys??plan)(s.game?.last,s.game?.playSamples)
        lastInput=keys
        if(goal&&(!route.exploring?.()||route.returning?.())){
          if(keys.length)event('input',{keys,ms:sinceStart()})
          const held=[]
          try{
            for(const key of keys){
              if(['KeyD','KeyS','KeyW','KeyA','Shift','KeyF'].includes(key)){
                await page.keyboard.down(key);held.push(key)
              }else await page.keyboard.press(key)
            }
            await sleep(90)
            await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(resolve)))
            const frame=await page.evaluate(inspectPage,true)
            if(keys.includes('KeyJ'))frame.ink.attack=frame.ink.animation
            return {keys,frame}
          }finally{for(const key of held.reverse())await page.keyboard.up(key)}
        }
        if(keys.length){
          event('input',{keys,ms:sinceStart()})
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
      s.gameVersion=frame.version
      s.performance=measure(frame.deltas,frame.heap)
      const ms=sinceStart(),playing=ink&&s.game.last?.phase==='play'&&frame.ink.phase==='play'
      const wasStalled=route?.stats.stalled
      const wasFrozen=route?.stats.simulationStalled
      windows.add(ms,frame.deltas,frame.heap,playing||!ink,frame.ink??{})
      if(ink){
        if(frame.ink.phase==='defeat'&&s.game.last?.phase!=='defeat')await capture('defeat.jpg')
        if(playing)
          s.playPerformance=playMeter(frame.deltas,frame.heap)
        route?.observe(frame.ink,keys,ms)
        recordGame(s.game,frame.ink)
        if(keys.includes('KeyJ'))s.game.attackInputs++
      }
      s.samples++;s.elapsed=Math.floor(ms/1000)
      event('sample',{n:s.samples,ms,elapsed:s.elapsed,game:frame.ink,heap:frame.heap,
        frameEnd:frame.timing.last==null?null:frame.timing.last+offset,
        bridgeMs:frame.bridgeMs,readAt:frame.timing.now+offset,
        tasks:frame.timing.tasks.map(([t,d])=>[t+offset,d]),
        animations:frame.timing.animations?.map(e=>{
          const row=animationBreakdown(e)
          row[0]+=offset
          return row
        })??null,
        gapsMs:frame.deltas.map(d=>Math.round(d*10)/10)})
      const peak=Math.max(0,...frame.deltas)
      const reason=route?.stats.simulationStalled&&!wasFrozen?'simulation stopped':
        route?.stats.stalled&&!wasStalled?'no progress':
        playing&&peak>=250?'long frame':undefined
      const number=incidents.add({ms,keys,game:frame.ink,peak,heap:frame.heap},reason)
      if(number){
        s.incidents=number
        const prior=path.join(job,'before.jpg')
        fs.copyFileSync(prior,path.join(job,'incident-'+number+'-before.jpg'))
        await capture('incident-'+number+'-after.jpg')
      }
      await save(s)
      if(route?.done?.())break
      if(s.periodicShots&&ms>=nextCapture){await capture();nextCapture=ms+5000}
    }
    if(fs.existsSync(stop))s.status='cancelled'
    else{
      await page.screenshot({path:path.join(job,'last.png'),timeout:5000})
      if(!s.samples||!s.performance.frames)throw Error('no frame samples')
      if(s.errors||s.blocked)throw Error('page error or blocked request')
      if(ink&&s.profile!=='ink-idle'&&(s.game.movingSamples<2||s.game.distance<10))throw Error('insufficient gameplay movement')
      if(ink&&(s.game.awaitingRespawn||s.game.last.phase!=='play'||s.game.playSamples<s.samples/2))throw Error('gameplay interrupted')
      if(cost&&(s.game.deaths||s.navigation.simulationStalled||s.navigation.simulationTicks<2))throw Error('patrol interrupted')
      if(!cost&&route?.problem())throw Error(route.problem())
      if(s.profile==='ink-idle'&&s.game.deaths)throw Error('idle interrupted by defeat')
      s.status='passed'
    }
  }catch(e){
    console.error(e);s.status='failed';s.reason=e.message.split('\n')[0].slice(0,160)
    event('failure',{reason:s.reason})
    const number=incidents.add({ms:sinceStart(),keys:lastInput,terminal:true},s.reason)
    if(number)s.incidents=number
  }finally{
    if(s.version==='workspace')cleanup(job)
    if(finishProfile){
      try{await deadline(finishProfile(job),20000,'profile stop')}
      catch(e){s.status='failed';s.reason??='profile failed';console.error(e)}
    }
    if(recorder){
      try{s.recording=await recorder.finish(s.status==='cancelled')}
      catch(e){s.status='failed';s.reason??=e.message;console.error(e)}
    }else if(s.video&&ctx&&!s.segmentSeconds){
      try{
        await deadline(ctx.close(),12000,'video close')
        const file=await deadline(page.video().path(),5000,'video path')
        if(!fs.statSync(file).size)throw Error('empty recording')
        fs.renameSync(file,path.join(job,'recording.webm'))
      }catch(e){s.status='failed';s.reason??='video finalization failed';console.error(e)}
    }
    await browser?.close().catch(()=>{})
    windows.finish()
    incidents.finish()
    event('end',{status:s.status})
    if(s.status==='failed')fs.writeFileSync(path.join(job,'failure.json'),JSON.stringify(s,null,2))
    await stage('finished')
  }
}
if(op==='check')console.log(JSON.stringify(check(fs.realpathSync(arg),folder,root,process.argv[5])))
else if(launch)await start()
else if(op==='worker')await run()
else if(['cancel','status','summary'].includes(op)){
  const s=current()
  if(op==='cancel'&&active(s))fs.writeFileSync(stop,'')
  console.log(JSON.stringify(op==='summary'?summary(s):s))
}else throw Error('unknown operation')
