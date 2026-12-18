import {readFile} from 'node:fs/promises'
import {dirname,join} from 'node:path'
import {createHash} from 'node:crypto'

export function activation(source,platform){
  // Recognize only the exact early-return shape observed in the installed extension.
  const guard=/async function activate\(context\)\s*{\s*if \(process\.platform !== "darwin" && process\.platform !== "linux" \|\| !await vscode\d*\.commands\.executeCommand\("icube\.isAgentWindow"\)\) return;/
  return platform==='win32'&&guard.test(source)?'WINDOWS_EXCLUDED':'UNKNOWN'
}
export function diagnosis(hosts,gate,pipes){
  const count=status=>hosts.filter(h=>h.status===status).length
  const reachable=count('reachable')
  const finding=reachable>1||hosts.some(h=>h.reason==='TOO_MANY_RECORDS')?'SPECIFY_DISCOVERY':
    reachable?'REACHABLE':hosts.length?'NO_REACHABLE_HOST':
    pipes>0?'PIPE_WITHOUT_RECORD':gate==='WINDOWS_EXCLUDED'?gate:'NO_RECORDS'
  return {finding,records:hosts.length,reachable,invalid:count('invalid'),unreachable:count('unreachable'),pipes,
    activation:gate,registration:'UNVERIFIED'}
}
export async function report(hosts,values){
  const exe=values.exe
  let bytes
  if(exe)bytes=await readFile(join(dirname(exe),'resources/app/extensions/cloudide.icube-app-dev/dist/extension.js')).catch(()=>null)
  const number=x=>/^\d{1,6}$/.test(x)?Number(x):null
  return {time:new Date().toISOString(),platform:process.platform,
    betaVersion:/^\d+(\.\d+){2,3}$/.test(values.version)?values.version:null,
    betaProcesses:number(values.processes),extensionSha256:bytes?createHash('sha256').update(bytes).digest('hex'):null,
    ...diagnosis(hosts,activation(bytes?.toString()||'',process.platform),number(values.pipes))}
}
