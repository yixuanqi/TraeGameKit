import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {execFileSync} from 'node:child_process'
import {verdict} from './version-report.mjs'

test('no approval for missing baseline, unchanged content, short runs or worse long frames',()=>{
  const a={version:'commit',status:'passed',content:'a',browser:'b',executor:'e',profile:'page',seconds:4,elapsed:4,frames:8,samples:2,start:1,end:4001,video:false,segmentSeconds:0,periodicShots:true,p99:20,max:22,over100:0}
  const b={...a,version:'workspace',content:'b',start:5000,end:9000}
  assert.equal(verdict(a,b),'PASS')
  for(const delta of [{max:30},{elapsed:3},{elapsed:undefined},{frames:-1},{content:'a'},{start:2500},{version:null},{browser:'c'}])
    assert.equal(verdict(a,{...b,...delta}),'REVIEW')
  assert.equal(verdict({...a,status:'failed'},b),'REVIEW')
  assert.equal(verdict({...a,executor:''},{...b,executor:''}),'REVIEW')
  assert.equal(verdict(a,{...b,status:'failed'}),'FAIL')
})

function fixture(t){
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'tgk-version-'))
  t.after(()=>fs.rmSync(tmp,{force:true,recursive:true}))
  const repo=path.join(tmp,'repo'),home=path.join(tmp,'jobs')
  fs.mkdirSync(repo)
  const git=(...args)=>execFileSync('git',['-C',repo,...args],{encoding:'utf8',stdio:'pipe'}).trim()
  const write=(name,data)=>{const p=path.join(repo,name);fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,data)}
  git('init','-q')
  write('web/index.html','<title>A</title>')
  write('web/old.js','old')
  write('.gitignore','ignored.js\n')
  git('add','.')
  git('-c','user.name=TGK','-c','user.email=t@example.invalid','commit','-qm','A')
  write('web/index.html','<title>staged</title>');git('add','web/index.html')
  write('web/index.html','<title>B</title><script src="src/new.js"></script>')
  write('web/src/new.js','window.ok=1')
  fs.unlinkSync(path.join(repo,'web/old.js'))
  for(const file of ['web/.env','web/.autotest-artifacts/dump.js','web/ignored.js','web/node_modules/x.js','other/index.html'])write(file,'secret')
  const run=(file,...args)=>JSON.parse(execFileSync(process.execPath,[file,...args],{env:{...process.env,TGK_HOME:home,TGK_VIDEO:'0'},encoding:'utf8',stdio:'pipe'}))
  return {repo,home,git,write,run}
}
test('preflight reports overlapping index/worktree edits and blocks silent HEAD',t=>{
  const {repo,run}=fixture(t)
  const v=run('runner.mjs','check',repo,'web')
  assert.equal(v.staged,1)
  assert.equal(v.unstaged,2)
  assert.deepEqual(v.included.sort(),['index.html','old.js','src/new.js'])
  assert.throws(()=>run('runner.mjs','prepare',repo,'web','3','page'))
  assert.equal(run('runner.mjs','prepare',repo,'web','3','page','commit').version,'commit')
  assert.throws(()=>run('runner.mjs','prepare',repo,'web','3','page','oops'))
})
test('versions freezes both sides at preparation and leaves source and index intact',t=>{
  const {repo,home,git,write,run}=fixture(t)
  const status=git('status','--porcelain')
  const q=run('queue.mjs','prepare',repo,'web','3','versions','page')
  assert.deepEqual(q.jobs.map(j=>j.version),['commit','workspace'])
  assert.equal(status,git('status','--porcelain'))
  write('web/index.html','<title>C</title>')
  fs.unlinkSync(path.join(repo,'web/src/new.js'))
  const result=run('queue.mjs','resume',q.id)
  const [a,b]=q.jobs.map(j=>run('runner.mjs','status',j.id))
  assert.equal(result.status,'passed',JSON.stringify([a.reason,b.reason,result.reason]))
  assert.equal(a.title,'A');assert.equal(b.title,'B')
  assert.notEqual(a.tree,b.tree)
  assert.equal(a.commit,b.commit)
  assert.equal(b.version,'workspace')
  assert.equal(b.files,2)
  assert.ok(fs.existsSync(path.join(home,'pair-'+q.id,'TEST_REPORT.html')))
  assert.equal(fs.existsSync(path.join(home,b.id,'workspace.bin')),false)
})
test('two explicit revisions resolve independently of the live worktree',t=>{
  const {repo,git,run}=fixture(t)
  const old=git('rev-parse','HEAD')
  git('-c','user.name=TGK','-c','user.email=t@example.invalid','commit','-qm','B')
  const head=git('rev-parse','HEAD')
  const q=run('queue.mjs','prepare',repo,'web','3','versions','page',old.slice(0,9),head)
  assert.deepEqual(q.jobs.map(j=>j.commit),[old,head])
  assert.ok(q.jobs.every(j=>j.version==='commit'))
  assert.notEqual(q.jobs[0].tree,q.jobs[1].tree)
})
test('workspace refuses linked content',t=>{
  const {repo,run}=fixture(t)
  fs.linkSync(path.join(repo,'other/index.html'),path.join(repo,'web','copy.html'))
  assert.throws(()=>run('runner.mjs','prepare',repo,'web','3','page','workspace'),/unsafe workspace entry/)
})
test('tampered workspace cannot run',t=>{
  const {repo,home,run}=fixture(t)
  const b=run('runner.mjs','prepare',repo,'web','3','page','workspace')
  fs.appendFileSync(path.join(home,b.id,'workspace.bin'),'corrupt')
  execFileSync(process.execPath,['runner.mjs','worker',b.id,repo],{env:{...process.env,TGK_HOME:home},stdio:'pipe'})
  assert.match(run('runner.mjs','status',b.id).reason,/digest/)
})
