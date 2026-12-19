// Local MCP Apps integration test only. No TRAE session or installation.
import {readFileSync} from 'node:fs'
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
    // Direct visit without host or login. Never follow a real OAuth redirect.
    const entry=readFileSync(new URL('./dist/index.html',import.meta.url),'utf8')
    await page.route(url,route=>route.fulfill({contentType:'text/html',body:entry}),{times:1})
    await page.goto(url)
    await page.getByText('准备本地游戏测试',{exact:true}).waitFor()
    await page.getByText(/未连接回执服务/).waitFor()
    await page.setViewportSize({width:768,height:412})
    assert.ok(await page.locator('#copy').evaluate(b=>b.getBoundingClientRect().bottom<=innerHeight),'copy action below short viewport')
    await page.setViewportSize({width:960,height:720})
    const help=page.getByRole('button',{name:'操作方法'})
    await help.click()
    await page.getByText(/保留执行终端/).waitFor()
    await page.keyboard.press('Escape')
    assert.ok(await page.locator('dialog').isHidden())
    await page.emulateMedia({reducedMotion:'no-preference'})
    assert.ok(await page.locator('.ship').evaluate(el=>el.getAnimations().some(a=>a.playState==='running')))
    await page.emulateMedia({reducedMotion:'reduce'})
    assert.equal(await page.evaluate(()=>document.getAnimations().filter(a=>a.playState==='running').length),0)
    await page.getByRole('button',{name:'测试页面'}).click()
    assert.match(await page.locator('#request').innerText(),/60 秒/)
    await page.getByLabel('检查时长').selectOption('600')
    assert.match(await page.locator('#request').innerText(),/600 秒/)
    await page.getByLabel('检查时长').selectOption('300')
    assert.match(await page.locator('#request').innerText(),/300 秒/)
    await page.getByRole('button',{name:'复制提示词'}).click()
    await page.getByText(/已复制|请手动复制/).waitFor()
    assert.ok(await page.locator('#output').isHidden())
    await page.locator('#reconnect summary').click()
    assert.match(await page.locator('#reconnect').innerText(),/执行器/)
    await page.setViewportSize({width:320,height:640})
    await page.getByRole('button',{name:'查询已有任务'}).click()
    assert.match(await page.locator('#request').innerText(),/任务编号/)
    await page.getByRole('button',{name:'首次检查'}).click()
    assert.match(await page.locator('#request').innerText(),/不安装/)
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    assert.ok(await page.locator('#output').isHidden())
    await page.setViewportSize({width:1280,height:720})
    await page.route(url,route=>route.fulfill({contentType:'text/html',headers:{'Content-Security-Policy':"worker-src 'none'"},
      body:'<iframe sandbox="allow-scripts" width="800" height="0"></iframe>'}))
    await page.goto(url)
    await page.addScriptTag({content:bundle.outputFiles[0].text})
    await page.evaluate(async html=>{
      const {AppBridge,PostMessageTransport}=window.bridgeSDK
      const frame=document.querySelector('iframe')
      const bridge=new AppBridge(null,{name:'tgk-local-test',version:'1'},{serverTools:{}})
      bridge.onsizechange=({height})=>{
        if(Number.isFinite(height)&&height>0)frame.height=String(Math.ceil(height))
      }
      bridge.oncalltool=({name})=>{
        if(name!=='read_state')throw Error('Unexpected UI tool')
        return window.readProbeState()
      }
      await bridge.connect(new PostMessageTransport(frame.contentWindow,frame.contentWindow))
      window.deliver=reply=>bridge.sendToolResult(reply)
      frame.srcdoc=html
    },html)
    const card=page.frameLocator('iframe')
    await card.getByText('等待任务摘要',{exact:true}).waitFor()
    await page.evaluate(reply=>window.deliver(reply),result)
    const out=card.locator('#output[data-received="1"]')
    await out.waitFor()
    assert.ok(await card.locator('#guide').isHidden())
    // A host with no initial card height must receive a usable size, including after reflow.
    const checkHeight=()=>out.evaluate(async node=>{
      const doc=node.ownerDocument, win=doc.defaultView
      for(let n=0;n<60;n++){
        if(win.innerHeight>0&&doc.documentElement.scrollHeight<=win.innerHeight+1)return
        await new Promise(resolve=>win.requestAnimationFrame(resolve))
      }
      throw Error('No usable card height from AppBridge')
    })
    await checkHeight()
    await card.getByRole('button',{name:'复制查询提示词'}).click()
    await card.getByText(/请手动复制/).waitFor()
    assert.equal(await out.evaluate(node=>node.ownerDocument.getSelection()?.toString()),await card.locator('#prompt').innerText())
    for(const key of ['id','commit','tree','samples','elapsed','profile']){
      assert.equal(await card.locator('#'+key).textContent(),String(r[key]),key)
    }
    assert.equal(await card.locator('#jobStatus').getAttribute('data-status'),r.status)
    assert.equal(await card.locator('#source').textContent(),r.version==='workspace'?'工作区快照':r.version==='commit'?'Git 提交':'版本类型未知')
    const details=out.locator('details')
    await details.locator('summary').click()
    await page.locator('iframe').evaluate(frame=>frame.width='320')
    await checkHeight()
    assert.ok(await out.evaluate(node=>node.ownerDocument.documentElement.scrollWidth<=node.ownerDocument.documentElement.clientWidth),'card overflow')
    assert.ok((await card.locator('#prompt').textContent()).includes(r.id))
    // Exercise status transitions locally, never submit synthetic cases to the hosted app.
    for(const [status,label] of Object.entries({running:'采样中',stale:'任务失联',failed:'检查失败',cancelled:'已取消',queued:'等待执行'})){
      const update={...result,structuredContent:{report:{...r,status}}}
      await page.evaluate(reply=>window.deliver(reply),update)
      await card.getByText(label,{exact:true}).waitFor()
      assert.equal(await card.locator('#jobStatus').getAttribute('data-status'),status)
      assert.ok(!(await out.innerText()).includes('本次检查通过'))
    }
    assert.deepEqual(errors,[])
  }finally{await browser.close()}
}
