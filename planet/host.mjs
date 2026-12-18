// Locked to @byted-trae/trae-app-tools 0.1.1. Recheck this internal import on SDK upgrades.
import {listDevHosts} from './node_modules/@byted-trae/trae-app-tools/lib/development/dev-host.js'
import {main} from '@byted-trae/trae-app-tools/cli'
import {readdir} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {homedir} from 'node:os'
import {parseArgs} from 'node:util'
import {pathToFileURL} from 'node:url'

export async function extraRoots(base){
  const entries=await readdir(base,{withFileTypes:true}).catch(e=>{
    if(e.code==='ENOENT')return []
    throw e
  })
  return entries.filter(e=>e.isDirectory() && /^trae(?:[ _-]|$)/i.test(e.name))
    .map(e=>join(base,e.name,'app-dev'))
}
export async function inspect(base,explicit){
  if(explicit)return (await listDevHosts({explicitPath:resolve(explicit)})).hosts
  const roots=await extraRoots(base)
  console.log('TRAE profile directories:',roots)
  const normal=await listDevHosts()
  const more=await listDevHosts({roots})
  const records=new Map()
  for(const host of [...normal.hosts,...more.hosts]){
    const key=process.platform==='win32'?host.discovery_path.toLowerCase():host.discovery_path
    records.set(key,host)
  }
  return [...records.values()]
}
export function select(hosts){
  if(!hosts.length)return 'NO_RECORDS'
  if(hosts.some(h=>h.reason==='TOO_MANY_RECORDS'))return 'SPECIFY_DISCOVERY'
  const live=hosts.filter(h=>h.status==='reachable')
  if(!live.length)return 'NO_REACHABLE_HOST'
  if(live.length>1)return 'SPECIFY_DISCOVERY'
  return live[0]
}
async function run(){
  const {values}=parseArgs({options:{discovery:{type:'string'},list:{type:'boolean'}}})
  const base=process.platform==='darwin'?join(homedir(),'Library','Application Support'):
    process.env.APPDATA||process.env.XDG_CONFIG_HOME||join(homedir(),'.config')
  const hosts=await inspect(base,values.discovery)
  for(const h of hosts)console.log(h.status,h.reason||'',h.discovery_path)
  const selected=select(hosts)
  if(typeof selected==='string'){
    console.error(selected, {
      NO_RECORDS:'No App Dev records. Open TRAE Beta with this user profile, check App Dev availability, or supply -HostDiscovery <discovery.json>.',
      NO_REACHABLE_HOST:'Records exist but are invalid or unreachable. Reopen the intended TRAE window and retry.',
      SPECIFY_DISCOVERY:'Choose the intended instance using -HostDiscovery <discovery.json>.'
    }[selected])
    return 2
  }
  if(values.list)return 0
  process.chdir(import.meta.dirname)
  console.log('Connecting App Dev:',selected.discovery_path)
  return await main(['dev','--events','--host-discovery',selected.discovery_path])??0
}
if(import.meta.url===pathToFileURL(process.argv[1]).href) process.exitCode=await run()
