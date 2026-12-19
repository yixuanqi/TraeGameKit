import test from 'node:test'
import assert from 'node:assert/strict'
import {checkDraft} from './preflight.mjs'

const fixture=()=>{
  const images=['cover','preview','preview','preview'].map((kind,i)=>({app_id:'app',kind,image_ref:'r'+i}))
  const profile={name:'Test',summary:'s',description:'d',category_ids:['dev'],display_config:{recommended_queries:[{description:'d',prompt:'p'}]},preview_refs:[]}
  const live={trae_app_id:'app',release_id:'a',version_number:'6',status:'published',is_current:true,
    deployment:{deployment_id:'one',deploy_target_id:'t',availability:'ready'},
    content:{profile,package:{availability:'ready'},entry:{availability:'ready',has_global_ui:true}}}
  const d={...structuredClone(live),release_id:'b',version_number:'7',status:'ready',is_active:true,is_current:false,auto_publish:false,replaces_release_id:'a'}
  Object.assign(d.content.profile,{cover_ref:'r0',preview_refs:['r1','r2','r3']})
  const [cover,...previews]=images.map(i=>({ref:i.image_ref,availability:'ready'}))
  Object.assign(d.content,{cover,previews,categories:[{category_id:'dev',enabled:true}]})
  return [{trae_app_id:'app',current_release:live,active_release:d,one_click_login_enabled:true,primary_deploy_target_id:'t',
    deployment_target:{access_policy:'public',display_status:'online',deploy_target_id:'t'},actions:{publish:{allowed:true}},
    market_listing:{state:'never_published'},ban_status:'normal'},images,'app','a','b']
}
test('metadata preflight never certifies ordinary installation',()=>{
  assert.equal(checkDraft(...fixture()).ordinaryInstall,'unverified')
})
test('reject drift, wrong image resources, login changes and pending review',()=>{
  for(const change of [a=>a.one_click_login_enabled=false,a=>a.marketplace_review={},a=>a.actions.publish.allowed=false,
    a=>a.active_release.release_id='other',a=>a.active_release.deployment.deployment_id='new',
    a=>a.active_release.content.previews.reverse(),a=>a.active_release.content.cover.availability='pending',
    a=>a.active_release.content.profile.description='edited',a=>a.current_release.release_id='other']){
    const args=fixture()
    change(args[0])
    assert.throws(()=>checkDraft(...args))
  }
})
