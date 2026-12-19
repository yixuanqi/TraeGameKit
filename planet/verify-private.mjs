// Read only. Checks consistency of saved platform receipts, not authentication or client access.
import fs from 'node:fs'
import path from 'node:path'
import {createHash} from 'node:crypto'
import {pathToFileURL} from 'node:url'

export function checkPrivate(app,release,upload,bytes,expectedId){
  return checkDeployment(app,release,upload,bytes,expectedId,'private')
}

export function checkPublicUpdate(before,app,release,upload,bytes,expectedId,version){
  const from=before?.current_release,to=app?.current_release
  if(!Number.isSafeInteger(version)||version<2||before?.trae_app_id!==expectedId||
    before.deployment_target?.access_policy!=='public'||!before.one_click_login_enabled||
    before.primary_deploy_target_id!==app?.primary_deploy_target_id||
    !from?.release_id||from.release_id!==to?.replaces_release_id||from.release_id===to.release_id||
    Number(from.version_number)!==version-1||Number(to.version_number)!==version||
    from.deployment?.deployment_id===to.deployment?.deployment_id)throw Error('Public update lineage mismatch')
  return checkDeployment(app,release,upload,bytes,expectedId,'public')
}

function checkDeployment(app,release,upload,bytes,expectedId,access){
  const check=(ok,label)=>{if(!ok)throw Error('Deployment verification failed: '+label)}
  const current=app?.current_release
  check(expectedId?.startsWith('app_')&&app?.trae_app_id===expectedId&&current?.trae_app_id===expectedId&&
    release?.trae_app_id===expectedId&&current.content?.profile?.name==='TraeGameKit','app identity')
  check(app.deployment_target?.access_policy===access&&app.deployment_target.deploy_target_id===app.primary_deploy_target_id&&
    app.deployment_target.display_status==='online','access')
  check(app.market_listing?.state==='never_published'&&!app.marketplace_review,'marketplace')
  check(current.release_id&&current.release_id===release.release_id&&current.is_current&&
    current.version_number&&current.version_number===release.version_number&&
    current.status==='published'&&(release.status==='published'||(access==='public'&&release.status==='ready')),'release')
  check(current.deployment?.deployment_id&&current.deployment.deployment_id===release.deployment?.deployment_id&&
    current.deployment.deploy_target_id===app.primary_deploy_target_id&&app.primary_deploy_target_id&&
    release.deployment.deploy_target_id===app.primary_deploy_target_id&&release.deployment.availability==='ready'&&
    current.deployment.availability==='ready','deployment')
  check(current.content.entry?.has_global_ui&&current.content.entry.availability==='ready'&&
    current.content.package?.availability==='ready'&&app.one_click_login_enabled,'capabilities')
  const digest=createHash('sha256').update(bytes).digest('hex')
  check(bytes.length>0&&upload?.deploy_type==='function_web'&&[bytes.length,String(bytes.length)].includes(upload.size_bytes)&&upload.digest===digest,'upload')
  return {name:'TraeGameKit',version:current.version_number,release:current.release_id,access,digest}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [dir,expectedId,version]=process.argv.slice(2)
  function receipt(name){
    const value=JSON.parse(fs.readFileSync(path.join(dir,'private',name+'.json'),'utf8').replace(/^\uFEFF/,''))
    if(!value.ok)throw Error('Unsuccessful receipt: '+name)
    return value.data
  }
  const args=[receipt('apps-get-after'),receipt('receipt-deploy-001').release,receipt('receipt-sources-upload'),
    fs.readFileSync(path.join(dir,'release','upload','package.zip')),expectedId]
  const result=version===undefined?checkPrivate(...args):
    checkPublicUpdate(receipt('apps-get-before'),...args,Number(version))
  console.log(JSON.stringify(result))
}
