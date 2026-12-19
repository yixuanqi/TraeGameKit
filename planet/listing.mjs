// Read-only first-listing preflight. No credentials, network, or publish operation.
import fs from 'node:fs'
import path from 'node:path'
import {pathToFileURL} from 'node:url'
import assert from 'node:assert/strict'

const text=(s,max=Infinity)=>typeof s==='string'&&!!s.trim()&&Buffer.byteLength(s)<=max
export function profileIssues(p,categories){
  const missing=[], advice=[]
  if(!text(p.name,256)||[...p.name].length>128||/\p{Cc}/u.test(p.name))missing.push('name')
  if(!text(p.summary,2048))missing.push('summary')
  if(!text(p.description,32768))missing.push('description')
  const tags=p.tags??[]
  if(!Array.isArray(tags)||tags.length>3||tags.some(t=>!text(t,128)))missing.push('tags')
  if(!Array.isArray(p.category_ids)||p.category_ids.length!==1||
     !categories.some(c=>c.enabled===true&&text(c.category_id)&&c.category_id===p.category_ids[0]))missing.push('category')
  const qs=p.display_config?.recommended_queries
  if(!Array.isArray(qs)||!qs.length||qs.some(q=>!text(q?.description)||!text(q?.prompt)))missing.push('queries')
  if(!text(p.cover_ref))missing.push('cover')
  const previews=p.preview_refs??[]
  if(!Array.isArray(previews)||previews.length>8||previews.some(s=>!text(s))||
     new Set(previews).size!==previews.length)missing.push('previews')
  else if(previews.length<3)advice.push('three distinct real previews')
  return {missing,advice}
}

// Compare ordered upload data with a saved release. Readiness is checked separately.
export function verifyGallery(profile,images,id){
  assert.ok(text(id)&&Array.isArray(images)&&images.length>=4&&images.length<=9,'expected cover and 3-8 previews')
  const refs=images.map((img,i)=>{
    assert.ok(img?.app_id===id&&img.kind===(i?'preview':'cover')&&text(img.image_ref),'wrong app or image type')
    return img.image_ref
  })
  assert.ok(new Set(refs).size===refs.length,'repeated image')
  assert.ok(profile?.cover_ref===refs[0]&&Array.isArray(profile.preview_refs)&&
    profile.preview_refs.length===refs.length-1&&profile.preview_refs.every((v,i)=>v===refs[i+1]),'saved gallery differs')
  return refs.length-1
}

export function audit(before,after,id,categories){
  assert.ok(id?.startsWith('app_'),'expected app required')
  for(const [a,policy] of [[before,'private'],[after,'public']]){
    const r=a.current_release,d=r?.deployment,t=a.deployment_target,c=r?.content
    assert.ok(a.trae_app_id===id&&r?.trae_app_id===id&&c?.profile?.name==='TraeGameKit','identity')
    assert.ok(a.one_click_login_enabled===true&&t?.access_policy===policy&&t.display_status==='online','access')
    assert.ok(a.market_listing?.state==='never_published'&&!a.marketplace_review,'market')
    assert.ok(r.is_current===true&&r.status==='published'&&text(r.release_id)&&r.version_number>0,'release')
    assert.ok(text(d?.deployment_id)&&text(t.deploy_target_id)&&d.deploy_target_id===t.deploy_target_id&&
      a.primary_deploy_target_id===t.deploy_target_id&&d.availability==='ready','deployment')
    assert.ok(c.entry?.has_global_ui&&c.entry.availability==='ready'&&c.package?.availability==='ready','entry')
  }
  const a=before.current_release,b=after.current_release
  assert.ok(a.release_id===b.release_id&&a.version_number===b.version_number&&
    a.deployment.deployment_id===b.deployment.deployment_id&&before.primary_deploy_target_id===after.primary_deploy_target_id,'drift')
  return {version:b.version_number,access:'public',login:true,market:'never_published',
    ordinaryInstall:'unverified',live:profileIssues(b.content.profile,categories)}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [dir,id]=process.argv.slice(2)
  const read=file=>JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''))
  function receipt(name){
    const result=read(path.join(dir,name+'.json'))
    assert.ok(result.ok===true&&result.data,'bad receipt')
    return result.data
  }
  const {categories,next_page_token}=receipt('categories')
  assert.ok(Array.isArray(categories)&&!next_page_token,'incomplete categories')
  const report=audit(receipt('apps-get'),receipt('apps-get-public'),id,categories)
  const manifest=read(new URL('./trae-app.release.json',import.meta.url))
  assert.ok(manifest.enable_one_click_login===true&&manifest.has_global_ui===true,'candidate capabilities')
  report.candidate=profileIssues(manifest.profile,categories)
  console.log(JSON.stringify(report))
  if(report.live.missing.length||report.candidate.missing.length)process.exitCode=2
}
