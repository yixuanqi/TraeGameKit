import { defineApp } from '@byted-trae/trae-app-kit'
import { z } from 'zod'
import { state, summary } from '../shared/schema.js'

export default defineApp<z.infer<typeof state>>({
  name:'game-probe',version:'0.0.1',state,initial:{report:null},
  ui:{title:'TraeGameKit · 任务回执'},
  tools:{
    probe_contract:{
      description:'读取应用协议和权限边界，不启动任务。',
      input:z.strictObject({}),output:z.object({protocol:z.literal('tgk-m0'),localAccess:z.literal(false)}),
      run:()=>({protocol:'tgk-m0',localAccess:false})
    },
    present_probe:{
      description:'展示由用户授权回传的本地探针摘要。只回显，不持久化，不证明数据来源。',
      input:summary,ui:true,
      run(input){
        const report=summary.parse(input)
        if(report.status==='passed' && (!report.samples||report.elapsed<3)) throw Error('Missing samples')
        return {report}
      }
    }
  }
})
