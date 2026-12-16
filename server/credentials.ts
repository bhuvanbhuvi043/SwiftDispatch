import path from 'node:path'
import {spawnSync} from 'node:child_process'

// Use Windows Data Protection under the interactive user's account. Data goes over
// the child's standard input/output, never through the command line or a temp file.
function windowsProtection(bytes:Buffer,mode:'Protect'|'Unprotect'){
  const shell=path.join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe')
  const code=[
    "$ErrorActionPreference='Stop'",
    "Add-Type -AssemblyName System.Security",
    "$data=[Convert]::FromBase64String([Console]::In.ReadToEnd())",
    "$result=[Security.Cryptography.ProtectedData]::"+mode+"($data,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)",
    "[Console]::Out.Write([Convert]::ToBase64String($result))"
  ].join(';')
  const result=spawnSync(shell,['-NoProfile','-NonInteractive','-Command',code],{windowsHide:true,timeout:15000,input:bytes.toString('base64'),encoding:'utf8'})
  if(result.status!==0||!result.stdout?.trim())throw new Error('Windows could not '+mode.toLowerCase()+' the WhatsApp settings. Use the original Windows account or restore your connection settings.')
  return Buffer.from(result.stdout.trim(),'base64')
}
export function encodeSettings(data:Record<string,string>){
  const raw=JSON.stringify(data)
  if(process.platform!=='win32')return raw
  return JSON.stringify({format:'dpapi-user-v1',protected:windowsProtection(Buffer.from(raw,'utf8'),'Protect').toString('base64')})
}
export function decodeSettings(value:string){
  const stored=JSON.parse(value)
  if(stored.format!=='dpapi-user-v1')return stored
  if(process.platform!=='win32')throw new Error('Restore this connection with the original Windows account, or reconnect using a new settings file.')
  return JSON.parse(windowsProtection(Buffer.from(stored.protected,'base64'),'Unprotect').toString('utf8'))
}
