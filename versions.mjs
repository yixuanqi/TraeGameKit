import fs from 'node:fs'
import path from 'node:path'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {serialize,deserialize} from 'node:v8'

export const digest=data=>createHash('sha256').update(data).digest('hex')
export function git(dir,...args){
  return execFileSync('git',['--no-optional-locks','--no-replace-objects','-C',dir,...args],{maxBuffer:64*1024*1024})
}
const text=(repo,...args)=>git(repo,...args).toString().trim()
const split=buf=>new TextDecoder('utf-8',{fatal:true}).decode(buf).split('\0').filter(Boolean)
const limit=128*1024*1024
export function eligible(name){
  if(/^(tools|docs|tests?)\//i.test(name))return false
  if(/[\\:\x00-\x1f]/.test(name)||name.split('/').some(p=>!p||p.startsWith('.')||/^(node_modules|coverage|test-results|playwright-report|__pycache__|logs|artifacts)$/i.test(p)))return false
  if(/(^|\/)(credentials?|secrets?|service-account|private-key|package-lock|package|tsconfig)([.-]|$)/i.test(name))return false
  return /\.(html?|css|m?js|cjs|json|wasm|webmanifest|png|jpe?g|gif|svg|webp|avif|ico|mp3|wav|ogg|m4a|mp4|webm|woff2?|ttf|otf|glb|gltf|bin|ktx2|atlas|xml|csv|glsl|frag|vert|wgsl|data)$/i.test(name)
}
function safePath(root,name){
  let file=root
  for(const part of name.split('/')){
    file=path.join(file,part)
    const stat=fs.lstatSync(file,{throwIfNoEntry:false})
    if(!stat)return null
    if(stat.isSymbolicLink())throw Error('links are not supported in workspace snapshots')
  }
  if(fs.realpathSync(file)!==file)throw Error('non-canonical workspace path')
  return file
}
const inside=(base,file)=>{const rel=path.relative(base,file);return !rel||(!rel.startsWith('..'+path.sep)&&rel!=='..'&&!path.isAbsolute(rel))}
export function check(repo,folder,home,revision='HEAD'){
  if(folder!=='.'&&!folder.split('/').every(x=>/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(x)))throw Error('invalid relative directory')
  if(revision!=='HEAD'&&!/^[0-9a-f]{7,64}$/.test(revision))throw Error('expected commit hash')
  if(text(repo,'rev-parse','--show-prefix'))throw Error('use Git root and relative web directory')
  const base=folder==='.'?repo:safePath(repo,folder)
  if(!base||!fs.statSync(base).isDirectory())throw Error('missing web directory')
  const head=text(repo,'rev-parse','--verify','HEAD^{commit}')
  const commit=revision==='HEAD'?head:text(repo,'rev-parse','--verify',revision+'^{commit}')
  const tree=text(repo,'rev-parse','--verify',commit+':'+(folder==='.'?'':folder))
  const committedAt=text(repo,'show','-s','--format=%cI',commit)
  const prefix=folder==='.'?'':folder+'/'
  const lines=split(git(repo,'status','--porcelain=v1','--no-renames','-z','--untracked-files=all','--',folder))
  const changes=[]
  for(const line of lines){
    const file=line.slice(3)
    if(!file.startsWith(prefix))throw Error('unexpected Git path')
    const name=file.slice(prefix.length)
    if(inside(home,path.resolve(base,name)))continue
    changes.push({name,code:line.slice(0,2),included:eligible(name)})
  }
  const included=changes.filter(c=>c.included).map(c=>c.name)
  const count=fn=>changes.filter(({code})=>fn(code)).length
  return {head,commit,tree,committedAt,folder,dirty:changes.length>0,changed:changes.length,
    staged:count(c=>c[0]!==' '&&c!=='??'),unstaged:count(c=>c[1]!==' '&&c!=='??'),
    untracked:count(c=>c==='??'),included,excluded:changes.length-included.length,changes}
}

function collect(repo,folder,home){
  const base=folder==='.'?repo:safePath(repo,folder)
  if(!base)throw Error('workspace changed')
  const names=split(git(base,'ls-files','--cached','--others','--exclude-standard','-z'))
  const files=new Map()
  let bytes=0
  for(const name of [...new Set(names)].sort()){
    if(!eligible(name)||inside(home,path.resolve(base,name)))continue
    const file=safePath(base,name)
    if(!file)continue // unstaged deletion
    const stat=fs.statSync(file)
    if(!stat.isFile()||stat.nlink!==1)throw Error('unsafe workspace entry')
    if(files.size>=2000||stat.size>64*1024*1024||(bytes+=stat.size)>limit)throw Error('workspace snapshot too large')
    const data=fs.readFileSync(file)
    if(data.length!==stat.size)throw Error('workspace changed during snapshot')
    files.set('/'+name,data)
  }
  if(!files.has('/index.html'))throw Error('workspace index.html missing')
  return serialize(files)
}

export function freeze(repo,v,home){
  if(v.changes.some(c=>c.code.includes('U')||['AA','DD'].includes(c.code)))throw Error('resolve merge conflicts before workspace test')
  const data=collect(repo,v.folder,home)
  if(!data.equals(collect(repo,v.folder,home))||JSON.stringify(check(repo,v.folder,home))!==JSON.stringify(v))
    throw Error('workspace changed during snapshot, retry')
  return data
}
export function unpack(job,tree){
  const data=fs.readFileSync(path.join(job,'workspace.bin'))
  if(digest(data)!==tree)throw Error('workspace digest mismatch')
  return deserialize(data)
}
export function cleanup(job){
  try{fs.unlinkSync(path.join(job,'workspace.bin'))}catch(e){if(e.code!=='ENOENT')throw e}
}

