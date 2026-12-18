import { mountApp } from '@byted-trae/trae-app-kit/web'
import { state } from '../shared/schema.js'
const out=document.getElementById('output')!
mountApp({name:'game-probe',version:'0.0.1',state,
  render({report:r}){
    if(!r){if(!out.dataset.received)out.textContent='请在本地项目会话里运行 TraeGameKit，按任务编号回传摘要。';return}
    out.dataset.received='1'
    const work=r.version==='workspace'
    out.textContent=[r.status+' · '+r.profile,r.elapsed+' 秒 / '+r.samples+' 个样本','任务 '+r.id,(work?'工作区基于 ':'提交 ')+r.commit,(work?'快照 SHA-256 ':'产物树 ')+r.tree].join('\n')
  },onError(){out.textContent='连接失败，请核对宿主和登录状态。'}
})
