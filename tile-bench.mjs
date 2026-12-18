import {chromium} from 'playwright-core'
import {execFileSync} from 'node:child_process'
const repo=process.argv[2]
if(!repo)throw Error('expected authorized Ink Lab repository')
const git=(...args)=>execFileSync('git',['--no-replace-objects','-C',repo,...args],{encoding:'utf8'})
const commit=git('rev-parse','HEAD^{commit}').trim()
const modules=new Set(git('ls-tree','-r','--name-only',commit,'src').split('\n').filter(n=>/^src\/[\w./-]+\.js$/.test(n)))
const browser=await chromium.launch({channel:'chrome'})
try{
  const page=await browser.newPage({serviceWorkers:'block'})
  await page.routeWebSocket('**/*',ws=>ws.close())
  await page.route('**/*',route=>{
    const u=new URL(route.request().url()),name=u.pathname.slice(1)
    if(u.origin!=='http://bench.invalid')return route.abort()
    if(!name)return route.fulfill({contentType:'text/html',body:'<!DOCTYPE html><title>Tile benchmark</title>'})
    if(!modules.has(name))return route.abort()
    return route.fulfill({contentType:'text/javascript',body:git('show',commit+':'+name)})
  })
  await page.goto('http://bench.invalid/')
  const results=await page.evaluate(async()=>{
    const {createHeightTileCache}=await import('/src/terrain/heightTileCache.js')
    const rows=[]
    for(const [x,y] of [[9810,9675],[9571.7,9414.8],[11098,9113],[11378,9153],[17419,10461]]){
      for(let i=0;i<4;i++){
        const cache=createHeightTileCache()
        const start=performance.now()
        const z=cache.sampleZ(x,y)
        const cold=performance.now()-start
        const hit=performance.now()
        for(let j=0;j<1000;j++)cache.sampleZ(x,y)
        const warm1000=performance.now()-hit
        const sliced=createHeightTileCache()
        let peak=0,total=0,count=0
        while(!sliced.hasTileAt(x,y)){
          const t=performance.now()
          sliced.stepTileBuild(Math.floor(x/1024),Math.floor(y/1024),1.8)
          const dt=performance.now()-t
          peak=Math.max(peak,dt);total+=dt
          if(++count>2000)throw Error('tile did not complete')
          await new Promise(resolve=>setTimeout(resolve,0))
        }
        if(!Number.isFinite(z)||sliced.sampleZ(x,y)!==z)throw Error('inconsistent height')
        rows.push({x,y,i,cold,warm1000,peak,total,count,bytes:cache.bytesPerTile})
      }
    }
    const {createInkSanctuariesSystem}=await import('/src/world/inkSanctuaries.js')
    const {createGrasslandBiomeEngine}=await import('/src/world/grasslandBiomeEngine.js')
    const canvas=document.createElement('canvas')
    canvas.width=960;canvas.height=540
    const ctx=canvas.getContext('2d')
    const viewRect={x1:8612,x2:10532,y1:8875,y2:9955}
    const layers=[]
    for(const [factory,method] of [[createGrasslandBiomeEngine,'drawGroundLayer'],[createInkSanctuariesSystem,'drawParticlesOverlay']]){
      const cache=createHeightTileCache({minCapacity:32})
      const requests=[]
      const heightCache=Object.create(cache)
      heightCache.sampleZ=(x,y)=>{
        requests.push([x,y])
        return cache.sampleZ(x,y)
      }
      const layer=factory({heightCache})
      // Separate fresh, resident and evicted cache conditions in this isolated instance only.
      cache.clear()
      for(const condition of ['cold','resident','evicted']){
        if(condition==='evicted'){
          for(let x=7;x<=14;x++)for(let y=7;y<=10;y++)cache.getTile(x,y)
        }
        ctx.clearRect(0,0,960,540)
        requests.length=0
        const initial=cache.telemetry.builds
        ctx.save()
        ctx.translate(-viewRect.x1/2,-viewRect.y1/2)
        ctx.scale(.5,.5)
        const begin=performance.now()
        layer[method](ctx,{viewRect})
        const ms=performance.now()-begin
        ctx.restore()
        const pixels=ctx.getImageData(0,0,960,540).data.some(v=>v!==0)
        const outside=requests.filter(([x])=>x<viewRect.x1-1250||x>viewRect.x2+1250).length
        layers.push({method,condition,ms,queries:requests.length,outside,pixels,builds:cache.telemetry.builds-initial})
      }
    }
    return {rows,layers}
  })
  console.log(JSON.stringify({commit,browser:browser.version(),results}))
}finally{await browser.close()}
