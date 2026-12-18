import {spawn} from 'node:child_process'
import path from 'node:path'
import fs from 'node:fs'
import {deadline} from './probe.mjs'

// Only the isolated page is captured. Never sample the desktop.
export async function recordParts(page,dir,seconds){
  if(!Number.isInteger(seconds)||seconds<2||seconds>300)throw Error('segment seconds must be 2..300')
  const cdp=await page.context().newCDPSession(page)
  const child=spawn('ffmpeg',['-hide_banner','-loglevel','error','-nostdin',
    '-f','image2pipe','-probesize','32768','-analyzeduration','1','-framerate','5','-vcodec','mjpeg','-i','pipe:0',
    '-an','-c:v','libvpx','-threads','2','-deadline','realtime','-cpu-used','6',
    '-b:v','650k','-g','5','-pix_fmt','yuv420p','-f','segment','-segment_time',String(seconds),
    '-reset_timestamps','1',path.join(dir,'part-%05d.webm')],
    {windowsHide:true,stdio:['pipe','ignore','inherit']})
  let latest,error,timer,frames=0,repeats=0,previous
  const closed=new Promise(resolve=>{
    child.once('error',e=>{error=e})
    child.once('close',code=>{if(code!==0)error??=Error('encoder exit '+code);resolve()})
  })
  child.stdin.on('error',e=>{error??=e})
  cdp.on('Page.screencastFrame',({data,sessionId})=>{
    latest=data
    cdp.send('Page.screencastFrameAck',{sessionId}).catch(()=>{})
  })
  try{
    await cdp.send('Page.startScreencast',{format:'jpeg',quality:65,maxWidth:640,maxHeight:360,everyNthFrame:3})
  }catch(e){child.stdin.end();throw e}
  timer=setInterval(()=>{
    if(error||!latest||child.stdin.writableNeedDrain)return
    if(previous===latest)repeats++
    previous=latest
    child.stdin.write(Buffer.from(latest,'base64'));frames++
  },200)
  return {
    check(){if(error)throw error},
    async finish(cancelled=false){
      clearInterval(timer)
      child.stdin.end()
      try{await deadline(closed,12000,'segment close')}catch(e){child.kill();throw e}
      if(cancelled&&!frames)return {frames:0,parts:0,fps:5}
      if(error)throw error
      const parts=fs.readdirSync(dir).filter(f=>/^part-\d+\.webm$/.test(f)).sort()
      if(!frames||!parts.length||parts.some(f=>!fs.statSync(path.join(dir,f)).size))throw Error('empty video segment')
      return {frames,repeats,parts:parts.length,fps:5}
    }
  }
}
