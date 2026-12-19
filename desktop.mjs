// Single-use desktop owner. Only a duration crosses the local mailbox.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {randomUUID,createHash} from 'node:crypto'
import {spawn,execFileSync} from 'node:child_process'
import {createInterface} from 'node:readline/promises'
import {setTimeout as sleep} from 'node:timers/promises'
import {once} from 'node:events'

const [action,input,option,mode='ink',choice]=process.argv.slice(2)
const root=path.resolve(process.env.TGK_HOME||path.join(os.homedir(),'.traegamekit','jobs'))
const say=value=>console.log(JSON.stringify(value))
const read=f=>JSON.parse(fs.readFileSync(f,'utf8'))
function put(file,data){
  const tmp=file+'.'+randomUUID()
  fs.writeFileSync(tmp,JSON.stringify(data))
  try{fs.linkSync(tmp,file)}finally{fs.unlinkSync(tmp)}
}
async function prompt(){
  const rl=createInterface({input:process.stdin,output:process.stdout})
  try{return (await rl.question('已授权的赤沙 Git 根目录 > ')).trim().replace(/^"|"$/g,'')}
  finally{rl.close()}
}
if(!['listen','submit'].includes(action))throw Error('expected listen or submit')
const repo=fs.realpathSync(input||(action==='listen'&&await prompt()))
const commit=execFileSync('git',['-C',repo,'rev-parse','--verify','HEAD^{commit}'],{encoding:'utf8'}).trim()
if(process.env.TGK_EXPECT_COMMIT&&process.env.TGK_EXPECT_COMMIT!==commit)throw Error('unexpected desktop revision')
const after=process.env.TGK_AFTER_PAIR
const key=createHash('sha256').update(repo+'\0'+commit).digest('hex')
if(action==='listen'){
  const dir=path.join(root,'desktop-'+randomUUID())
  fs.mkdirSync(dir,{recursive:true})
  const ready=path.join(dir,'ready.json'),request=path.join(dir,'request.json')
  const expires=Date.now()+600000
  put(ready,{key,expires,pid:process.pid,mode,choice,after})
  say({status:'ready',commit,expires,mode,choice,after})
  try{
    while(!fs.existsSync(request)&&Date.now()<expires)await sleep(250)
    if(!fs.existsSync(request))throw Error('no request within ten minutes')
    const {seconds}=read(request)
    if(!Number.isInteger(seconds)||seconds<3||seconds>3600)throw Error('invalid seconds')
    const child=spawn(process.execPath,[path.join(import.meta.dirname,'queue.mjs'),'guard',repo,option||'.',String(seconds),mode,...(choice?[choice]:[])],
      {stdio:['ignore','pipe','inherit'],windowsHide:true,env:{...process.env,TGK_EXPECT_COMMIT:commit}})
    const exit=once(child,'exit')
    const lines=createInterface({input:child.stdout})
    let result
    for await(const line of lines){
      result=JSON.parse(line)
      if(result.status==='queued')put(path.join(dir,'receipt.json'),result)
      say(result)
    }
    if((await exit)[0]!==0||result?.status!=='passed')process.exitCode=1
  }finally{fs.unlinkSync(ready)}
}else{
  const requestedMode=process.argv[5]
  const seconds=Number(option||3600)
  if(!Number.isInteger(seconds)||seconds<3||seconds>3600)throw Error('invalid seconds')
  const matches=[]
  for(const name of fs.readdirSync(root)){
    if(!/^desktop-[a-f0-9-]{36}$/.test(name))continue
    const dir=path.join(root,name)
    try{
      const r=read(path.join(dir,'ready.json'))
      if(r.key!==key||r.expires<Date.now()||fs.existsSync(path.join(dir,'request.json')))continue
      if((requestedMode&&r.mode!==mode)||(choice&&r.choice!==choice)||r.after!==after)continue
      if(!Number.isSafeInteger(r.pid)||r.pid<=0)continue
      // A Windows client may query a separate terminal but lack signal rights.
      // The owner must still acknowledge the request with a matching receipt.
      try{process.kill(r.pid,0)}catch(e){
        if(e.code!=='EPERM'||process.platform!=='win32')throw e
        const shell=path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe')
        const name=execFileSync(shell,['-NoProfile','-NonInteractive','-Command',
          '(Get-Process -Id '+r.pid+' -ErrorAction Stop).ProcessName'],{windowsHide:true,encoding:'utf8',timeout:5000}).trim()
        if(name!=='node')continue
      }
      matches.push(dir)
    }catch(e){if(!['ENOENT','ESRCH'].includes(e.code))throw e}
  }
  if(matches.length!==1)throw Error('expected one idle desktop owner for this commit')
  const receipt=path.join(matches[0],'receipt.json')
  put(path.join(matches[0],'request.json'),{seconds})
  for(let i=0;i<100&&!fs.existsSync(receipt);i++)await sleep(150)
  if(!fs.existsSync(receipt))throw Error('missing receipt, inspect desktop before resubmitting')
  const result=read(receipt)
  const expected=mode==='multi'?['ink-multi','ink-idle']:mode==='page'?['page','page']:['ink-explore','ink-idle']
  if(result.status!=='queued'||result.after!==after||result.jobs?.length!==2||
    result.jobs.some((j,i)=>j.commit!==commit||(requestedMode&&j.profile!==expected[i])||(choice&&j.version!==choice)))
    throw Error('unexpected desktop receipt, inspect before resubmitting')
  say(result)
}
