// Read only. Checks consistency of saved platform receipts, not authentication or client access.
import fs from 'node:fs'
import path from 'node:path'
import {createHash} from 'node:crypto'
import {pathToFileURL} from 'node:url'

export function checkPrivate(app,release,upload,bytes,expectedId){
  const check=(ok,label)=>{if(!ok)throw Error('Private verification failed: '+label)}
  const current=app?.current_release
  check(expectedId?.startsWith('app_')&&app?.trae_app_id===expectedId&&current?.trae_app_id===expectedId&&
    release?.trae_app_id===expectedId&&current.content?.profile?.name==='TraeGameKit','app identity')
  check(app.deployment_target?.access_policy==='private'&&app.deployment_target.deploy_target_id===app.primary_deploy_target_id&&
    app.deployment_target.display_status==='online','access')
  check(app.market_listing?.state==='never_published'&&!app.marketplace_review,'marketplace')
  check(current.release_id&&current.release_id===release.release_id&&current.is_current&&
    current.version_number&&current.version_number===release.version_number&&
    current.status==='published'&&release.status==='published','release')
  check(current.deployment?.deployment_id&&current.deployment.deployment_id===release.deployment?.deployment_id&&
    current.deployment.deploy_target_id===app.primary_deploy_target_id&&app.primary_deploy_target_id&&
    release.deployment.deploy_target_id===app.primary_deploy_target_id&&release.deployment.availability==='ready'&&
    current.deployment.availability==='ready','deployment')
  check(current.content.entry?.has_global_ui&&current.content.entry.availability==='ready'&&
    current.content.package?.availability==='ready'&&app.one_click_login_enabled,'capabilities')
  const digest=createHash('sha256').update(bytes).digest('hex')
  check(bytes.length>0&&upload?.deploy_type==='function_web'&&[bytes.length,String(bytes.length)].includes(upload.size_bytes)&&upload.digest===digest,'upload')
  return {name:'TraeGameKit',version:current.version_number,release:current.release_id,access:'private',digest}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [dir,expectedId]=process.argv.slice(2)
  function receipt(name){
    const value=JSON.parse(fs.readFileSync(path.join(dir,'private',name+'.json'),'utf8').replace(/^\uFEFF/,''))
    if(!value.ok)throw Error('Unsuccessful receipt: '+name)
    return value.data
  }
  const args=[receipt('apps-get-after'),receipt('receipt-deploy-001').release,receipt('receipt-sources-upload'),
    fs.readFileSync(path.join(dir,'release','upload','package.zip')),expectedId]
  console.log(JSON.stringify(checkPrivate(...args)))
}
