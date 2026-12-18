import assert from 'node:assert/strict'
import test from 'node:test'
import {summarize} from './profile.mjs'
import {checkPair} from './compare.mjs'
import fs from 'node:fs'
test('real CPU profile retains sync builds in gameplay and warmup in respawn',{skip:!process.env.TGK_CPU_REPORT},()=>{
  const r=JSON.parse(fs.readFileSync(process.env.TGK_CPU_REPORT,'utf8'))
  const contains=(w,fn)=>w.calls.some(([name,n])=>name.endsWith(' '+fn)&&n>0)
  const spikes=r.windows.filter(w=>w.gap>=250)
  assert.ok(spikes.some(w=>w.kind==='play'&&contains(w,'drawParticlesOverlay')&&contains(w,'buildTile')))
  assert.ok(spikes.some(w=>w.kind==='respawn'&&contains(w,'warmUpViewport')&&contains(w,'bakeNow')))
  assert.ok(spikes.every(w=>w.samples>0&&w.gc<w.samples/10))
})
test('profiled work cannot become an acceptance baseline',()=>{
  assert.throws(()=>checkPair({profileCPU:true},{}),/diagnostic/)
  assert.throws(()=>checkPair({},{profileCPU:true}),/diagnostic/)
})
test('reject absent samples rather than reporting a clean run',()=>{
  assert.throws(()=>summarize({startTime:0,nodes:[],timeDeltas:[],samples:[]},
    {head:{callFrame:{url:''},children:[]}},0,[]),/invalid CPU/)
})
test('align microsecond samples to runner clock, separate GC and omit external URLs',()=>{
  const frame=(id,functionName,url='',children=[])=>({id,callFrame:{functionName,url,lineNumber:6},children})
  const root=frame(1,'(root)','',[2,3])
  const game=frame(2,'draw','http://id.invalid/src/frame.js?secret')
  const gc=frame(3,'(garbage collector)')
  const cpu={startTime:1000000,nodes:[root,game,gc],samples:[2,3,2],timeDeltas:[2000,2000,2000]}
  const heap={head:{...root,selfSize:0,children:[{...game,selfSize:1234}]}}
  const out=summarize(cpu,heap,1000,[{startMs:2,gap:4}])
  assert.equal(out.windows[0].samples,2)
  assert.equal(out.windows[0].gc,1)
  assert.equal(out.allocations[0][1],1234)
  assert.ok(!JSON.stringify(out).includes('secret'))
})
