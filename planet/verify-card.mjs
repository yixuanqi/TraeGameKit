// Local MCP Apps integration test only. No TRAE session or installation.
import {chromium} from 'playwright-core'
import {build} from 'esbuild'
import assert from 'node:assert/strict'

export async function verifyCard(html,result,r,readState){
  const bundle=await build({absWorkingDir:import.meta.dirname,
    entryPoints:['@modelcontextprotocol/ext-apps/app-bridge'],bundle:true,
    write:false,format:'iife',globalName:'bridgeSDK',platform:'browser'})
  const browser=await chromium.launch({headless:true,
    chromiumSandbox:process.platform==='linux'&&process.env.TGK_ISOLATED_CI!=='1',
    ...process.env.TGK_BROWSER?{executablePath:process.env.TGK_BROWSER}:{channel:process.env.TGK_CHANNEL||'chrome'}})
  try{
    // Playwright's serviceWorkers:block injects a navigator access forbidden in opaque frames.
    const page=await browser.newPage()
    page.setDefaultTimeout(8000)
    await page.route('**/*',route=>route.abort())
    await page.routeWebSocket('**/*',ws=>ws.close())
    const errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    await page.exposeFunction('readProbeState',readState)
    const url='https://tgk-local.invalid/'
    await page.route(url,route=>route.fulfill({contentType:'text/html',headers:{'Content-Security-Policy':"worker-src 'none'"},
      body:'<iframe sandbox="allow-scripts" width="800" height="500"></iframe>'}))
    await page.goto(url)
    await page.addScriptTag({content:bundle.outputFiles[0].text})
    await page.evaluate(async html=>{
      const {AppBridge,PostMessageTransport}=window.bridgeSDK
      const frame=document.querySelector('iframe')
      const bridge=new AppBridge(null,{name:'tgk-local-test',version:'1'},{serverTools:{}})
      bridge.oncalltool=({name})=>{
        if(name!=='read_state')throw Error('Unexpected UI tool')
        return window.readProbeState()
      }
      await bridge.connect(new PostMessageTransport(frame.contentWindow,frame.contentWindow))
      window.deliver=reply=>bridge.sendToolResult(reply)
      frame.srcdoc=html
    },html)
    const card=page.frameLocator('iframe')
    await card.getByText('请在本地项目会话里运行 TraeGameKit',{exact:false}).waitFor()
    await page.evaluate(reply=>window.deliver(reply),result)
    const out=card.locator('#output[data-received="1"]')
    assert.equal(await out.innerText(),[
      r.status+' · '+r.profile,r.elapsed+' 秒 / '+r.samples+' 个样本',
      '任务 '+r.id,(r.version==='workspace'?'工作区基于 ':'提交 ')+r.commit,(r.version==='workspace'?'快照 SHA-256 ':'产物树 ')+r.tree].join('\n'))
    assert.deepEqual(errors,[])
  }finally{await browser.close()}
}
