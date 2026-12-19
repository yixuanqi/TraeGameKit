import { mountApp } from '@byted-trae/trae-app-kit/web'
import { state } from '../shared/schema.js'

const get=(id:string)=>document.getElementById(id)!
const status=get('jobStatus'), out=get('output')
const manual=get('manual') as HTMLDialogElement
get('help').addEventListener('click',()=>manual.showModal())
function reveal(el:HTMLElement){
  el.classList.remove('enter')
  void el.offsetWidth
  el.classList.add('enter')
}
const requests=[
  '请先问我可信的本地执行器目录，再检查 TraeGameKit、Node.js 22 或更高版本、Git 和 Chrome。列出缺项，不安装、不运行游戏、不回传。',
  '请向我确认可信的本地执行器、游戏仓库、静态目录和 Git 提交。核对版本后，在独立浏览器检查页面 60 秒，返回任务编号。只在本机保存结果。',
  '请先问我任务编号和本机执行环境，再查询对应任务的版本、状态、时长和采样数。不要重新启动任务，未经同意不要回传。'
]
const tips=[
  'Windows 首次使用需单独准备本地执行器。先检查环境，再决定是否安装。',
  '在独立浏览器中运行已提交的静态页面，记录任务编号。页面检查不包含自动战斗或地图探索。',
  '请使用启动任务的电脑、账号和任务目录。只在项目会话中提供编号，不需要上传原始日志。'
]
const choices=get('guide').querySelectorAll('button[aria-pressed]')
const seconds=get('seconds') as HTMLSelectElement
const feedback=get('feedback'), request=get('request')
const hint=feedback.textContent
function choose(index:number){
  get('guide').dataset.choice=String(index)
  reveal(request)
  get('timing').hidden=index!==1
  get('tip').textContent=tips[index]
  request.textContent=requests[index].replace('60 秒',seconds.value+' 秒')
  choices.forEach((choice,i)=>choice.setAttribute('aria-pressed',String(i===index)))
  feedback.textContent=hint
}
choices.forEach((button,index)=>button.addEventListener('click',()=>choose(index)))
seconds.addEventListener('change',()=>choose(1))
choose(0)
function copyAction(button:string,request:HTMLElement,feedback:HTMLElement){
  get(button).addEventListener('click',async()=>{
  const value=request.textContent!
  try{
    await navigator.clipboard.writeText(value)
    if(request.textContent===value)feedback.textContent='已复制，请在 TRAE 项目会话中发送。'
  }catch{
    if(request.textContent!==value)return
    window.getSelection()?.selectAllChildren(request)
    feedback.textContent='请手动复制上方提示词。'
  }
})
}
copyAction('copy',request,feedback)
copyAction('copyQuery',get('prompt'),get('follow'))
const labels={
  queued:['等待执行','尚未开始采样。请核对队列和前置任务。'],
  running:['采样中','这是上次回传的进度。请用任务编号确认心跳和采样数仍在增长。'],
  passed:['本次检查通过','仅覆盖本次模式与时长。完整耐久验收还需核对场景覆盖和对照组。'],
  failed:['检查失败','请保留现场，先区分执行器异常、探索停滞和游戏性能问题。'],
  cancelled:['已取消','任务未完成。已有采样不能代替完整验收。'],
  stale:['任务失联','请核对管理器和工作进程。确认原任务退出前不要重复启动。']
}
function clear(message:string){
  get('intro').hidden=false
  get('guide').hidden=false
  out.hidden=true
  delete out.dataset.received
  delete status.dataset.status
  get('profile').textContent=get('source').textContent=''
  status.textContent=message
}
mountApp({name:'game-probe',version:'0.0.1',state,
  render({report:r}){
    get('reconnect').hidden=true
    if(!r){
      if(!out.dataset.received){clear('等待任务摘要')}
      return
    }
    get('guide').hidden=true
    get('intro').hidden=true
    get('follow').textContent='在原项目会话中继续核对。'
    const work=r.version==='workspace'
    const [title,advice]=labels[r.status]
    status.dataset.status=r.status
    status.textContent=title
    get('advice').textContent=advice
    get('source').textContent=work?'工作区快照':r.version==='commit'?'Git 提交':'版本类型未知'
    get('base').textContent=work?'基线提交':'提交'
    get('kind').textContent=work?'快照 SHA-256':r.version?'产物树':'产物标识'
    for(const k of ['profile','id','samples','elapsed','commit','tree'] as const)get(k).textContent=String(r[k])
    const next=r.status==='failed'?'只读分析失败前后的时间线与取证，列出复现条件、可证实原因和修复建议。':
      r.status==='stale'?'只读检查进程、心跳与已保存的证据，不重启任务。':
      r.status==='passed'?'核对验收覆盖范围与未验证项。':'核对当前进度和终态。'
    get('prompt').textContent='在本机查询任务 '+r.id+'，确认产物标识为 '+r.tree+'。'+next+'不要上传原始数据。'
    out.hidden=false
    out.dataset.received='1'
    reveal(out)
  },
  onError(){
    clear(window.top===window.self?'准备本地游戏测试':'连接失败，请核对宿主和登录状态')
    get('reconnect').hidden=false
  }
})
