import {rename} from 'node:fs/promises'
import {setTimeout as sleep} from 'node:timers/promises'

// Some Windows readers omit FILE_SHARE_DELETE. Keep the previous JSON intact.
export async function publish(temp,file){
  const delays=[10,20,40,80,160,320]
  for(let attempt=0;;attempt++){
    try{await rename(temp,file);return}
    catch(e){
      if(process.platform!=='win32'||!['EPERM','EBUSY','EACCES'].includes(e.code)||attempt>=delays.length)throw e
      await sleep(delays[attempt])
    }
  }
}
