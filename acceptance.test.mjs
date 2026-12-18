import test from 'node:test'
import assert from 'node:assert/strict'
import {inspect} from './acceptance.mjs'

const sample=(ms,phase='play',gap=10)=>({type:'sample',ms,frameEnd:ms,gapsMs:[gap],game:{phase,cachedChunks:10,pendingChunks:2,bakeMs:7}})
test('checks the exact historical offset and correlates overlapping capture only',()=>{
  const t=1284679
  const a=inspect([sample(t-65000),{type:'capture',start:t-50,end:t+10},sample(t,'play',716.6),sample(t+1e5)])
  assert.equal(a.focus.worst.gap,716.6)
  assert.equal(a.focus.worst.capture,true)
  assert.equal(a.focus.frames,1)
  assert.equal(a.focus.covered,false)
  assert.equal(a.respawns.length,0)
})
test('dead and defeat count once, include the transition frame and flag incomplete recovery',()=>{
  const a=inspect([sample(100),sample(200,'dead'),sample(250,'defeat'),sample(600,'play',300),sample(800),sample(900,'dead')])
  assert.equal(a.respawns.length,1)
  assert.equal(a.respawns[0].transition.worst.gap,300)
  assert.equal(a.respawns[0].after.maxBakeMs,7)
  assert.equal(a.respawns[0].complete,false)
  assert.equal(a.pendingDeathMs,900)
  assert.equal(a.focus.worst,null)
})
test('full historical window with no long frames',()=>{
  const a=inspect(Array.from({length:141},(_,i)=>sample(1214679+i*1000)))
  assert.equal(a.focus.covered,true)
  assert.equal(a.focus.over250,0)
})
