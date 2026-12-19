// Read-only check against the original deployment and approved gallery receipts.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {pathToFileURL} from 'node:url'
import {verifyGallery,profileIssues} from './listing.mjs'

export function checkDraft(a,images,id,liveId,draftId){
  const l=a.current_release,d=a.active_release,t=a.deployment_target
  assert.ok(id&&a.trae_app_id===id&&a.one_click_login_enabled===true,'identity or login')
  assert.ok(a.ban_status==='normal'&&a.market_listing.state==='never_published'&&!a.marketplace_review&&a.actions.publish.allowed===true,'market state')
  assert.ok(t.access_policy==='public'&&t.display_status==='online'&&t.deploy_target_id&&t.deploy_target_id===a.primary_deploy_target_id,'target')
  assert.ok(liveId&&l.release_id===liveId&&l.is_current&&l.status==='published','live')
  assert.ok(draftId&&draftId!==liveId&&d.release_id===draftId&&d.replaces_release_id===liveId&&d.is_active&&!d.is_current&&d.status==='ready'&&d.auto_publish===false,'draft')
  for(const r of [l,d]){
    assert.ok(r.trae_app_id===id&&r.deployment.deployment_id&&r.deployment.deploy_target_id===t.deploy_target_id,'deployment')
    assert.ok(r.content.entry.has_global_ui&&[r.deployment,r.content.entry,r.content.package].every(v=>v.availability==='ready'),'availability')
  }
  assert.ok(l.deployment.deployment_id===d.deployment.deployment_id,'changed deployment')
  const clean=({cover_ref,preview_refs,...rest})=>rest
  const c=d.content
  assert.deepEqual(clean(c.profile),clean(l.content.profile),'metadata changed')
  assert.deepEqual(profileIssues(c.profile,c.categories),{missing:[],advice:[]})
  const previews=verifyGallery(c.profile,images,id)
  const resources=[c.cover,...c.previews]
  assert.ok(resources.length===images.length&&resources.every((v,i)=>v.availability==='ready'&&v.ref===images[i].image_ref),'image resource mismatch')
  return {live:l.version_number,draft:d.version_number,previews,ordinaryInstall:'unverified'}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [dir,filename]=process.argv.slice(2)
  function read(name){
    const r=JSON.parse(fs.readFileSync(path.join(dir,name+'.json'),'utf8').replace(/^\uFEFF/,''))
    assert.ok(r.ok===true&&r.data,'receipt')
    return r.data
  }
  const base=read('apps-get-after'), approved=read('apps-get-gallery')
  const images=['cover','help','test','query'].map(n=>read('image-'+n))
  const current=read(filename)
  assert.ok(base.primary_deploy_target_id===current.primary_deploy_target_id&&base.current_release.deployment.deployment_id===current.current_release.deployment.deployment_id,'baseline target')
  console.log(checkDraft(current,images,base.trae_app_id,base.current_release.release_id,approved.active_release.release_id))
}
