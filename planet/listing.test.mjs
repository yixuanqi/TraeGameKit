import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {audit,profileIssues,verifyGallery} from './listing.mjs'

const candidate=JSON.parse(fs.readFileSync(new URL('./trae-app.release.json',import.meta.url)))
const categories=[{category_id:'development_workflow',enabled:true}]
const profile=candidate.profile
test('candidate has enabled category and useful queries, no invented assets',()=>{
  assert.deepEqual(profileIssues(profile,categories).missing.filter(x=>x!=='cover'),[])
  assert.equal(candidate.enable_one_click_login,true)
})
test('invalid material and disabled categories fail closed',()=>{
  const broken={...profile,name:'字'.repeat(86),tags:['a'.repeat(129)],summary:' ',preview_refs:['x','x'],display_config:{recommended_queries:[{}]}}
  const {missing}=profileIssues(broken,[{...categories[0],enabled:false}])
  for(const key of ['name','tags','summary','category','queries','previews'])assert.ok(missing.includes(key),key)
})
function pair(){
  const before={trae_app_id:'app_test',primary_deploy_target_id:'site',one_click_login_enabled:true,
    market_listing:{state:'never_published'},deployment_target:{deploy_target_id:'site',display_status:'online',access_policy:'private'},
    current_release:{trae_app_id:'app_test',release_id:'r',version_number:4,is_current:true,status:'published',
      deployment:{deployment_id:'d',deploy_target_id:'site',availability:'ready'},
      content:{profile,entry:{availability:'ready',has_global_ui:true},package:{availability:'ready'}}}}
  const after=structuredClone(before)
  after.deployment_target.access_policy='public'
  return [before,after]
}
test('public access cannot attest to installation',()=>{
  const result=audit(...pair(),'app_test',categories)
  assert.equal(result.ordinaryInstall,'unverified')
  assert.ok(!JSON.stringify(result).includes('app_test'))
})
test('reject swapped targets, login loss, review, private access or release drift',()=>{
  for(const change of [a=>a.primary_deploy_target_id='other',a=>a.one_click_login_enabled=false,
    a=>a.marketplace_review={},a=>a.deployment_target.access_policy='private',
    a=>a.current_release.release_id='new',a=>a.current_release.deployment.deployment_id='new',
    a=>a.current_release.content.package.availability='pending']){
    const [before,after]=pair()
    change(after)
    assert.throws(()=>audit(before,after,'app_test',categories))
  }
})

test('gallery requires the same app, correct roles, order and distinct uploads',()=>{
  const images=['cover','preview','preview','preview'].map((kind,i)=>({app_id:'app_test',kind,image_ref:'r'+i}))
  const saved={cover_ref:'r0',preview_refs:['r1','r2','r3']}
  const check=(list,p=saved)=>verifyGallery(p,list,'app_test')
  assert.equal(check(images),3)
  assert.throws(()=>check(images.slice(1)))
  assert.throws(()=>check([images[0],...images.slice(1).reverse()]))
  assert.throws(()=>check([{...images[0],kind:'preview'},...images.slice(1)]))
  assert.throws(()=>check([{...images[0],app_id:'app_other'},...images.slice(1)]))
  assert.throws(()=>check([images[0],images[1],images[1],images[3]],{...saved,preview_refs:['r1','r1','r3']}))
})
