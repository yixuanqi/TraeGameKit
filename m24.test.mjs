import test from 'node:test'
import assert from 'node:assert/strict'
import {patrol,classify} from './cost.mjs'
import {multiFor} from './multi.mjs'
import fs from 'node:fs'
import path from 'node:path'
import {animationBreakdown} from './cost.mjs'
test('animation attribution excludes URLs, records script vs render and clamps missing render times',()=>{
  const row=animationBreakdown({startTime:25,duration:400,renderStart:380,
    scripts:[{duration:320,sourceURL:'private',invokerType:'user-callback'},{duration:5}]})
  assert.deepEqual(row,[25,400,45,320,'user-callback'])
  assert.deepEqual(animationBreakdown({startTime:25,duration:400,renderStart:0,scripts:[]}),[25,400,null,0,null])
})
const dir=process.env.TGK_M24_TRACE
test('actual hour trace restores the east target on respawn without awarding coverage',{skip:!dir},()=>{
  const read=file=>fs.readFileSync(path.join(dir,file),'utf8')
  const nav=multiFor(JSON.parse(read('plan.json')),undefined,3600)
  const rows=read('timeline.jsonl').trim().split('\n').map(JSON.parse)
  const report=classify(rows)
  assert.equal(report.peaks.filter(p=>p.kind==='respawn').length,9)
  assert.equal(report.peaks.filter(p=>p.kind==='play').length,3)
  let checked=false
  for(const r of rows){
    if(r.type!=='sample')continue
    nav.observe(r.game,[],r.ms)
    if(r.ms===84554){
      checked=true
      assert.equal(nav.stats.eastCells,11)
      assert.ok(nav.keys(r.game,r.n).includes('Shift'))
    }
  }
  assert.ok(checked)
  assert.equal(nav.stats.eastCells,11)
  assert.equal(nav.stats.reentries,0)
  assert.match(nav.problem(),/no exploration progress/)
})
test('patrol remains near the incident and respects menus',()=>{
  const keys=patrol()
  const p={phase:'play',x:9800,y:9675}
  assert.deepEqual(keys(p),['KeyW'])
  assert.deepEqual(keys({...p,y:9415}),['KeyA'])
  assert.deepEqual(keys({...p,x:9270,y:9415}),['KeyD'])
  assert.deepEqual(keys({...p,phase:'modal'}),[])
})
test('separate transition gaps from play and correlate only intersecting captures',()=>{
  const rows=[{type:'capture',start:10,end:54},{type:'sample',ms:70,game:{phase:'play'},gapsMs:[]},
    {type:'sample',ms:850,game:{phase:'play'},gapsMs:[30,717],frameEnd:817},
    {type:'sample',ms:900,game:{phase:'defeat'},gapsMs:[]},
    {type:'sample',ms:1900,game:{phase:'play'},gapsMs:[916],frameEnd:1880}]
  assert.deepEqual(classify(rows).peaks.map(x=>[x.kind,x.gap,x.capture]),[['play',717,false],['respawn',916,false]])
  rows[0].end=150
  assert.equal(classify(rows).peaks[0].capture,true)
  delete rows[1].frameEnd
  delete rows[2].frameEnd
  assert.equal(classify(rows).peaks[0].capture,null)
})
