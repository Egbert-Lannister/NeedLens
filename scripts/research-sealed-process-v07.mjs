/** Read-only closed-record PID check. PID reuse is not evidence an old executor lives. */
import {execFile} from "node:child_process";
import {promisify} from "node:util";
const run=promisify(execFile),ensure=(ok,code)=>{if(!ok)throw Error(code);};
function alive(pid){try{process.kill(pid,0);return true;}catch(e){return e.code!=="ESRCH";}}
async function windowsBirth(pid){
  // Numeric PID only; no command lines, environment, credentials or mutable state.
  const command=`$p = Get-CimInstance Win32_Process -Filter 'ProcessId = ${pid}'; if ($null -eq $p) { 'null' } else { [pscustomobject]@{ pid = [int]$p.ProcessId; startedAt = $p.CreationDate.ToUniversalTime().ToString('o') } | ConvertTo-Json -Compress }`;
  const {stdout}=await run("powershell.exe",["-NoProfile","-NonInteractive","-Command",command],{windowsHide:true,timeout:10000,maxBuffer:4096});
  const value=JSON.parse(stdout.trim());if(value===null)return null;
  ensure(value.pid===pid&&typeof value.startedAt==="string"&&Number.isFinite(Date.parse(value.startedAt)),"SEALED_PROCESS_BIRTH_UNPROVEN");return value.startedAt;
}
export async function inspectClosedProcess(pid,closedAt,{isAlive=alive,birth=windowsBirth,platform=process.platform}={}){
  ensure(Number.isSafeInteger(pid)&&pid>0&&typeof closedAt==="string"&&Number.isFinite(Date.parse(closedAt)),"SEALED_PROCESS_IDENTITY_REQUIRED");
  if(!isAlive(pid))return {pid,closedAt,status:"not_running"};
  ensure(platform==="win32","SEALED_PROCESS_STILL_ALIVE_OR_UNKNOWN");
  const startedAt=await birth(pid);
  if(startedAt===null){ensure(!isAlive(pid),"SEALED_PROCESS_CHANGED_DURING_READ");return {pid,closedAt,status:"not_running"};}
  ensure(Date.parse(startedAt)>Date.parse(closedAt),"SEALED_PROCESS_STILL_ALIVE_OR_UNKNOWN");
  return {pid,closedAt,status:"reused_after_original_close",currentProcessStartedAt:startedAt,basis:"Windows process CreationDate is later than the pinned original natural-close receipt"};
}
