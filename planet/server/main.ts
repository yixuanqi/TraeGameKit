import { registerAppTool } from '@byted-trae/trae-app-runtime/mcp'
import { defineApp } from '@byted-trae/trae-app-kit'
import { z } from 'zod'
import { state, summary } from '../shared/schema.js'

const resourceUri='ui://game-probe/app-v1.html'
function receipt(input:unknown){
  const report=summary.parse(input)
  if(report.status==='passed' && (!report.samples||report.elapsed<3)) throw Error('Missing samples')
  return {report}
}

export default defineApp<z.infer<typeof state>>({
  name:'game-probe',version:'0.0.1',state,initial:{report:null},
  ui:{resourceUri,title:'TraeGameKit · 任务回执'},
  tools:{
    probe_contract:{
      description:'读取应用协议和权限边界，不启动任务。',
      input:z.strictObject({}),output:z.object({protocol:z.literal('tgk-m0'),localAccess:z.literal(false)}),
      run:()=>({protocol:'tgk-m0',localAccess:false})
    },
    present_probe:{
      description:'展示由用户授权回传的本地探针摘要。只回显，不持久化，不证明数据来源。',
      input:summary,ui:true,visibility:['app'],
      run(input){return receipt(input)}
    },
  },
  mcp(server){
    // Use the Kit show_app panel surface for this call only. Do not save the report.
    for(const name of ['receipt','present_probe_json'])registerAppTool(server,name,{
      description:'在工具面板展示已授权的 runner.mjs summary 单行 JSON。禁止传入日志、路径或原始状态。',
      inputSchema:z.strictObject({json:z.string().min(2).max(1024)}),
      outputSchema:state,
      _meta:{
        ui:{resourceUri,visibility:name==='receipt'?['model','app']:['app']},
        'trae/ui':{version:1,resultPresentation:{
          initial:{surface:'tool-panel'},expanded:{surface:'tool-panel'}
        }}
      }
    },async ({json})=>{
      if(typeof json!=='string')throw Error('Expected summary text')
      let value:unknown
      try{value=JSON.parse(json)}catch{throw Error('Invalid summary JSON')}
      const data=receipt(value)
      const r=data.report
      const text=name==='receipt'
        ? ['TraeGameKit',r.profile,r.status,r.elapsed+' 秒',r.samples+' 个样本',r.id].join(' · ')
        : JSON.stringify(data)
      return {structuredContent:data,content:[{type:'text',text}]}
    })
  }
})
