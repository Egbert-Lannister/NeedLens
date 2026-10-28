/** Explicit same-public-material/current-code evaluation. Not a fresh Agent run. */
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { cp, mkdir, readFile, readdir, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { APIConnectionError, APIUserAbortError, APIError } from "openai";
import { ROOT, HOME, TARGET, OWNER, FIXTURES, ACCEPTANCE_EXECUTION_PROFILE, acceptanceExecutionProfile, treeDigest, dependencies, executionEnvironment, fileHash, sha, writeNew, ensure, safeFolder, claimArm, assertNoSecrets, safeFailure } from "./current-agent-acceptance-v07.mjs";
import { parseCredentials } from "./gateway-report-review-v07.mjs";
import { inspectSameMaterialInput, SAME_MATERIAL_LANE } from "./research-same-material-input-v07.mjs";
import { assertClientTarget } from "./continue-benchmark-v07.mjs";
import { inspectClosedProcess } from "./research-sealed-process-v07.mjs";
import { EFFICIENCY_RECOVERY_PROFILE, STATEMENT_SEMANTICS_PROFILE, REVIEW_COVERAGE_PROFILE, QUALIFICATION_CHOICES_PROFILE, sameMaterialPolicyTransition } from "./research-same-material-driver-v07.mjs";

export { ROOT, HOME, TARGET, OWNER, writeNew, ensure, sha, assertNoSecrets, safeFailure };
export const RUN_PROTOCOL="same-material-bound-execution-v1";
const PREFIX="same-material-bound-",ENTRY="research-same-material-run-v07",json=async file=>JSON.parse(await readFile(file,"utf8"));
const exact=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
export function runnerArguments(args){
 const out={};for(const value of args){const m=/^--(inspect|prepare|run|resume|batch|input-registration|execute-authorized|configuration-corrected|evaluation-policy|execution-profile)(?:=(.+))?$/.exec(value);ensure(m&&!Object.hasOwn(out,m[1]),"SAME_MATERIAL_ARGUMENT_INVALID");out[m[1]]=m[2]??true;}
 const modes=["inspect","prepare","run","resume"].filter(mode=>out[mode]===true);ensure(modes.length===1,"SAME_MATERIAL_ONE_MODE_REQUIRED");const mode=modes[0];
 ensure(typeof out.batch==="string"&&/^same-material-bound-[\w-]+$/.test(out.batch),"SAME_MATERIAL_NEW_BATCH_REQUIRED");
 ensure(Boolean(out["execute-authorized"])===["run","resume"].includes(mode),"SAME_MATERIAL_EXPLICIT_EXECUTION_AUTHORIZATION_REQUIRED");
 ensure(!out["execute-authorized"]||out["execute-authorized"]===true,"SAME_MATERIAL_AUTHORIZATION_FLAG_INVALID");
 ensure(mode==="prepare"?typeof out["input-registration"]==="string":mode==="inspect"?out["input-registration"]===undefined||typeof out["input-registration"]==="string":out["input-registration"]===undefined,"SAME_MATERIAL_REGISTRATION_MODE_INVALID");
 ensure(out["configuration-corrected"]===undefined||mode==="resume"&&out["configuration-corrected"]===true,"SAME_MATERIAL_CONFIGURATION_CORRECTION_MODE_INVALID");
 ensure(out["evaluation-policy"]===undefined||mode==="prepare"&&[EFFICIENCY_RECOVERY_PROFILE,STATEMENT_SEMANTICS_PROFILE,REVIEW_COVERAGE_PROFILE,QUALIFICATION_CHOICES_PROFILE].includes(out["evaluation-policy"]),"SAME_MATERIAL_POLICY_PREPARE_ONLY");
 ensure(out["execution-profile"]===undefined||mode==="prepare"&&out["execution-profile"]===ACCEPTANCE_EXECUTION_PROFILE,"SAME_MATERIAL_EXECUTION_PROFILE_PREPARE_ONLY");
 return {mode,batch:out.batch,registration:out["input-registration"],configurationCorrected:out["configuration-corrected"]===true,...(out["evaluation-policy"]?{evaluationPolicy:out["evaluation-policy"]}:{}),...(out["execution-profile"]?{executionProfile:out["execution-profile"]}:{})};
}
/** The prepared profile binds model selection and timing; history keeps its
 * original default when the marker is absent. Ambient overrides are not used. */
export function sameMaterialExecutionProfile(manifest){
 const resolved=acceptanceExecutionProfile(manifest.executionProfile);
 ensure(exact(manifest.target,resolved.target)&&(manifest.executionProfile===undefined?!Object.hasOwn(manifest,"transactionTiming"):manifest.transactionTiming===resolved.transactionTiming),"SAME_MATERIAL_EXECUTION_PROFILE_MISMATCH");
 return resolved;
}
export async function readRegistration(relative){
 ensure(typeof relative==="string"&&relative.endsWith(".json")&&!path.isAbsolute(relative)&&!relative.split(/[\\/]/).some(p=>p===".."||/^\.env/i.test(p)),"SAME_MATERIAL_REGISTRATION_PATH_INVALID");
 const file=path.resolve(ROOT,relative);ensure((await realpath(file)).toLowerCase()===file.toLowerCase()&&(await stat(file)).size<65536,"SAME_MATERIAL_REGISTRATION_FILE_INVALID");
 const bytes=await readFile(file);assertNoSecrets(bytes,[]);const registration=JSON.parse(bytes);
 ensure(registration&&Object.keys(registration).sort().join(",")==="source,statePins","SAME_MATERIAL_REGISTRATION_FIELDS_INVALID");return registration;
}
export async function scriptClosure(entries=[`${ENTRY}.mjs`,`${ENTRY}.worker.test.ts`,`${ENTRY}.lease.test.ts`,`${ENTRY}.config.ts`,`${ENTRY}.preload.cjs`,"xhs-offline-no-env-v07.cjs"]){
 const pending=[...entries],files={};
 while(pending.length){const name=pending.pop();if(files[name])continue;ensure(!name.startsWith("..")&&!path.isAbsolute(name),"SAME_MATERIAL_HARNESS_PATH_INVALID");const file=path.join(ROOT,"scripts",name),bytes=await readFile(file);files[name]=sha(bytes);
  const source=bytes.toString("utf8");for(const match of source.matchAll(/(?:from\s*|import\s*\(\s*|import\s*)["'](\.[^"']+)["']/g)){
   const target=path.resolve(path.dirname(file),match[1]);if(!target.startsWith(path.join(ROOT,"scripts")+path.sep))continue;
   if(/\.(?:mjs|cjs|ts)$/.test(target))pending.push(path.relative(path.join(ROOT,"scripts"),target).replaceAll("\\","/"));
  }
 }
 return Object.fromEntries(Object.entries(files).sort(([a],[b])=>a.localeCompare(b)));
}
export async function prepareSameMaterial({batch,registration,evaluationPolicy,executionProfile}){
 const {target,transactionTiming}=acceptanceExecutionProfile(executionProfile);
 const inspected=await inspectSameMaterialInput(registration);ensure(Object.hasOwn(FIXTURES,inspected.identity.caseId)&&inspected.identity.owner===OWNER,"SAME_MATERIAL_CASE_OWNER_INVALID");
 const evaluationPolicyTransition=sameMaterialPolicyTransition(inspected,evaluationPolicy);
 const folder=await safeFolder(batch);ensure(batch.startsWith(PREFIX),"SAME_MATERIAL_NEW_BATCH_REQUIRED");await mkdir(folder);
 const snapshot=path.join(folder,"current-source"),sourceSha256=await treeDigest(ROOT),deps=await dependencies(),harness=await scriptClosure();
 await mkdir(path.join(snapshot,"prisma"),{recursive:true});
 await cp(path.join(ROOT,"src"),path.join(snapshot,"src"),{recursive:true,errorOnExist:true,force:false});
 await cp(path.join(ROOT,"prisma/migrations"),path.join(snapshot,"prisma/migrations"),{recursive:true,errorOnExist:true,force:false});
 const snapshotFiles={};for(const file of ["package.json","package-lock.json","tsconfig.json","prisma/schema.prisma"]){await cp(path.join(ROOT,file),path.join(snapshot,file),{errorOnExist:true,force:false});snapshotFiles[file]=await fileHash(path.join(snapshot,file));}
 await mkdir(path.join(folder,"harness"));for(const file of Object.keys(harness)){const to=path.join(folder,"harness",file);await mkdir(path.dirname(to),{recursive:true});await cp(path.join(ROOT,"scripts",file),to,{errorOnExist:true,force:false});}
 await writeNew(path.join(folder,"input.json"),inspected);await writeNew(path.join(folder,"registration.json"),registration);
 await writeNew(path.join(folder,"public-evidence-manifest.json"),inspected.publicEvidenceManifest);
 ensure(sourceSha256===await treeDigest(ROOT)&&sourceSha256===await treeDigest(snapshot)&&exact(deps,await dependencies())&&exact(harness,await scriptClosure()),"SAME_MATERIAL_RUNTIME_CHANGED_DURING_FREEZE");
 const manifest={protocol:RUN_PROTOCOL,batch,caseId:inspected.identity.caseId,identity:inspected.identity,target,...(executionProfile?{executionProfile,transactionTiming}:{}),acceptanceLane:SAME_MATERIAL_LANE,preparedAt:new Date().toISOString(),sourceSha256,dependencies:deps,harness,snapshotFiles,...(evaluationPolicyTransition?{evaluationPolicyTransition}:{}),migrationsSha256:await treeDigest(snapshot,"prisma/migrations"),registrationSha256:await fileHash(path.join(folder,"registration.json")),inputFileSha256:await fileHash(path.join(folder,"input.json")),inputSha256:inspected.inputSha256,publicEvidenceManifestSha256:inspected.publicEvidenceManifestSha256,publicManifestFileSha256:await fileHash(path.join(folder,"public-evidence-manifest.json")),
  scope:"Read-only same sealed public materials, original owner/run/revision review identity, new frozen formal prepare/next/render. Independent usage-only SQLite does not migrate run authority or cached reviews. No discovery, source calls, source credentials, browser sessions, private imports, or old output substitution.",retryPolicy:"Unmodified model per-call transport retries (at most two); format handling remains production behavior. No hidden execution retries. Explicit resume requires closed attempt and no unknown request/task in flight. Content-blocked work requires a new explicit reviewed batch, not resume.",nativeFreshRun:false,fairThreeEngineComparison:false,qualityAcceptance:false,humanReview:"not_performed",credentialReadAtPrepare:false};
 await mkdir(path.join(folder,"executions"));await writeNew(path.join(folder,"manifest.json"),manifest);await verifySameMaterial(manifest);return manifest;
}
/** Read-only historical consumers may waive current helper equality, never the
 * immutable frozen helper hashes. Executing callers keep the strict default. */
export async function verifySameMaterialHarness(manifest,folder,{requireCurrentHarness=true,currentRoot=ROOT}={}){
 ensure(typeof requireCurrentHarness==="boolean","SAME_MATERIAL_HARNESS_MODE_INVALID");
 for(const [file,hash] of Object.entries(manifest.harness)){
  ensure(!path.isAbsolute(file)&&!file.split(/[\\/]/).includes(".."),"SAME_MATERIAL_HARNESS_PATH_INVALID");
  ensure(await fileHash(path.join(folder,"harness",file))===hash,"SAME_MATERIAL_FROZEN_HARNESS_CHANGED");
  if(requireCurrentHarness)ensure(await fileHash(path.join(currentRoot,"scripts",file))===hash,"SAME_MATERIAL_HARNESS_CHANGED");
 }
}
export async function verifySameMaterial(manifest,{requireCurrentHarness=true}={}){
 sameMaterialExecutionProfile(manifest);
 ensure(manifest.protocol===RUN_PROTOCOL&&manifest.batch.startsWith(PREFIX)&&manifest.identity.owner===OWNER&&Object.hasOwn(FIXTURES,manifest.caseId)&&manifest.identity.caseId===manifest.caseId,"SAME_MATERIAL_MANIFEST_INVALID");
 const folder=await safeFolder(manifest.batch),snapshot=path.join(folder,"current-source");
 ensure(await treeDigest(snapshot)===manifest.sourceSha256&&await treeDigest(snapshot,"prisma/migrations")===manifest.migrationsSha256,"SAME_MATERIAL_FROZEN_SOURCE_CHANGED");
 for(const [file,hash] of Object.entries(manifest.snapshotFiles))ensure(await fileHash(path.join(snapshot,file))===hash,"SAME_MATERIAL_FROZEN_CONFIG_CHANGED");
 ensure(exact(await dependencies(),manifest.dependencies),"SAME_MATERIAL_DEPENDENCIES_CHANGED");
 await verifySameMaterialHarness(manifest,folder,{requireCurrentHarness});
 for(const [file,hash] of [["input.json",manifest.inputFileSha256],["registration.json",manifest.registrationSha256],["public-evidence-manifest.json",manifest.publicManifestFileSha256]])ensure(await fileHash(path.join(folder,file))===hash,"SAME_MATERIAL_PREPARED_INPUT_CHANGED");
 const input=await json(path.join(folder,"input.json")),registration=await json(path.join(folder,"registration.json"));
 const current=await inspectSameMaterialInput(registration);ensure(current.inputSha256===manifest.inputSha256&&current.publicEvidenceManifestSha256===manifest.publicEvidenceManifestSha256&&exact(current.identity,manifest.identity)&&input.inputSha256===current.inputSha256,"SAME_MATERIAL_ORIGINAL_INPUT_CHANGED");
 ensure(exact(manifest.evaluationPolicyTransition,sameMaterialPolicyTransition(input,manifest.evaluationPolicyTransition?.profile)),"SAME_MATERIAL_POLICY_MANIFEST_CHANGED");
 return {folder,snapshot,input};
}
export function sameMaterialEnvironment(inherited,credentials,executionProfile){
 const env=executionEnvironment(inherited,{},credentials,undefined,executionProfile);delete env.NEED2CODE_CURRENT_ACCEPTANCE;
 return {...env,NODE_OPTIONS:`--require=${JSON.stringify(path.join(ROOT,"scripts",`${ENTRY}.preload.cjs`))}`,NODE_ENV:"test",CI:"1",NEED2CODE_SAME_MATERIAL:"1",NEXT_TELEMETRY_DISABLED:"1",CHECKPOINT_DISABLE:"1",PRISMA_HIDE_UPDATE_MESSAGE:"1"};
}
export function resumeFailureKind(error){
 if(error instanceof APIUserAbortError||[error?.code,error?.type,error?.error?.code,error?.error?.type].some(value=>typeof value==="string"&&/content.?filter|policy|safety|moderation|prohibited.content/i.test(value)))return "none";
 if(error instanceof APIError&&[401,402,403].includes(error.status))return "configuration";
 return error instanceof APIConnectionError||error instanceof APIError&&[408,409,429,500,502,503,504].includes(error.status)?"transport":"none";
}
export function resumeFailureAllowed(error,{configurationCorrected=false}={}){
 const kind=resumeFailureKind(error);return kind==="transport"||kind==="configuration"&&configurationCorrected===true;
}
/** Keep the SDK's actual HTTP response, including denial codes and Retry-After.
 * Observation must not rewrite the provider control plane. */
export function bindSameMaterialTransport(config,target,transport,secrets=[],onBoundaryViolation=()=>{}){
 assertClientTarget(config,target);ensure(typeof transport==="function","SAME_MATERIAL_TRANSPORT_REQUIRED");
 config.client.fetch=async(input,init)=>{
  try{
   assertClientTarget(config,target);
   const url=new URL(typeof input==="string"?input:input instanceof URL?input.href:input.url);
   ensure(url.href===`${target.endpoint}/chat/completions`,"SAME_MATERIAL_GATEWAY_ONLY");
   ensure(typeof init?.body==="string","SAME_MATERIAL_REQUEST_BODY_REQUIRED");
   assertNoSecrets(Buffer.from(init.body),secrets);
   ensure(JSON.parse(init.body).model===target.gatewayDeclaredModel,"SAME_MATERIAL_MODEL_CHANGED");
  }catch(error){onBoundaryViolation(safeFailure(error));throw error;}
  // The SDK/Undici pair otherwise supplies duplicate length headers. Bytes stay exact.
  const headers=new Headers(init.headers);headers.delete("content-length");
  return transport(input,{...init,headers,redirect:"error"});
 };
 return config;
}
export function usageMigrationEnvironment(inherited,databaseUrl){
 const env=Object.fromEntries(Object.entries(inherited).filter(([key])=>/^(PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|TEMP|TMP|USERPROFILE|APPDATA|LOCALAPPDATA|PROGRAMDATA|HOMEDRIVE|HOMEPATH|NUMBER_OF_PROCESSORS|PROCESSOR_ARCHITECTURE)$/i.test(key)));
 return {...env,DATABASE_URL:databaseUrl,NODE_OPTIONS:`--require=${JSON.stringify(path.join(ROOT,"scripts/xhs-offline-no-env-v07.cjs"))}`,NODE_ENV:"test",CI:"1",CHECKPOINT_DISABLE:"1",PRISMA_HIDE_UPDATE_MESSAGE:"1"};
}
export async function claimSameMaterialWorker({folder,execution,pid=process.pid,ppid=process.ppid}){
 const lock=path.join(folder,".active-execution"),owner=await json(path.join(lock,"owner.json")),child=await json(path.join(lock,"child.json"));
 ensure(owner.execution===path.join("executions",execution)&&Number.isSafeInteger(owner.pid)&&owner.pid>0&&child.pid===ppid&&Number.isSafeInteger(pid)&&pid>0,"SAME_MATERIAL_WORKER_PARENT_NOT_CLAIMED");
 const identity={execution,pid,ppid,ownerPid:owner.pid};await writeNew(path.join(lock,"worker.json"),identity);return identity;
}
export async function verifySameMaterialWorker(folder,identity){
 const lock=path.join(folder,".active-execution"),owner=await json(path.join(lock,"owner.json")),child=await json(path.join(lock,"child.json")),worker=await json(path.join(lock,"worker.json"));
 ensure(exact(worker,identity)&&owner.execution===path.join("executions",identity.execution)&&owner.pid===identity.ownerPid&&child.pid===identity.ppid,"SAME_MATERIAL_WORKER_LEASE_LOST");
}
export async function executionInventory(dir){
 const pins={};const roots=new Set(["execution.json","session.json","checkpoint.json","evaluation.json","gaps.json","report.md","usage.json","terminal.json"]);
 for(const item of await readdir(dir,{withFileTypes:true})){
  ensure(!item.isSymbolicLink(),"SAME_MATERIAL_EXECUTION_ALIAS");
  if(item.isFile()&&roots.has(item.name))pins[item.name]=await fileHash(path.join(dir,item.name));
  else if(item.isDirectory()&&["calls","steps"].includes(item.name))for(const child of await readdir(path.join(dir,item.name),{withFileTypes:true})){
   ensure(child.isFile()&&!child.isSymbolicLink()&&/^\d{6}\.(?:request\.json|response\.raw\.json|started\.json|finished\.json)$/.test(child.name),"SAME_MATERIAL_LEDGER_FILE_INVALID");
   pins[`${item.name}/${child.name}`]=await fileHash(path.join(dir,item.name,child.name));
  }else ensure(["process-result.json","released-executor-lock","vite-cache","usage-only.db","usage-only.db-journal","usage-only.db-wal","usage-only.db-shm"].includes(item.name),"SAME_MATERIAL_UNREGISTERED_EXECUTION_FILE");
 }
 return Object.fromEntries(Object.entries(pins).sort(([a],[b])=>a.localeCompare(b)));
}
/** Refuse incomplete histories; a dead process alone does not prove dispatch ended. */
export async function executionHistory(folder,{processProof=inspectClosedProcess}={}){
 const entries=(await readdir(path.join(folder,"executions"),{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name)),history=[];
 for(const item of entries){ensure(item.isDirectory()&&!item.isSymbolicLink()&&/^[\w-]+$/.test(item.name),"SAME_MATERIAL_EXECUTION_PATH_INVALID");const dir=path.join(folder,"executions",item.name),closed=await json(path.join(dir,"process-result.json")).catch(()=>null);ensure(closed?.closedAt&&closed.execution===item.name&&closed.signal===null&&Number.isInteger(closed.exitCode),"SAME_MATERIAL_UNKNOWN_INFLIGHT_ATTEMPT");
  ensure(closed.artifactPins&&exact(await executionInventory(dir),closed.artifactPins),"SAME_MATERIAL_EXECUTION_HISTORY_CHANGED");
  for(const kind of ["calls","steps"]){const files=await readdir(path.join(dir,kind)).catch(()=>[]);for(const started of files.filter(n=>n.endsWith(".started.json")))ensure(files.includes(started.replace(".started.json",".finished.json")),kind==="calls"?"SAME_MATERIAL_UNKNOWN_INFLIGHT_REQUEST":"SAME_MATERIAL_UNKNOWN_INFLIGHT_TASK");}
  const terminal=await json(path.join(dir,"terminal.json")).catch(()=>null),record=await json(path.join(dir,"execution.json")).catch(()=>null);
  ensure(terminal&&terminal.closed===true&&record?.execution===item.name,"SAME_MATERIAL_UNKNOWN_INFLIGHT_TASK");
  ensure((record.previousExecution||null)===(history.at(-1)?.execution||null),"SAME_MATERIAL_EXECUTION_ANCESTRY_CHANGED");
  ensure((record.previousResultSha256||null)===(history.length?await fileHash(path.join(history.at(-1).dir,"process-result.json")):null),"SAME_MATERIAL_EXECUTION_ANCESTRY_CHANGED");
  const released=path.join(dir,"released-executor-lock"),owner=await json(path.join(released,"owner.json")).catch(()=>null);
  ensure(owner?.pid===record.pid&&owner.execution===path.join("executions",item.name),"SAME_MATERIAL_RELEASED_CLAIM_INVALID");
  await processProof(owner.pid,closed.closedAt);
  if(closed.childStarted===false){
   ensure(terminal.status==="proven_not_started"&&terminal.physicalRequests===0&&terminal.steps===0&&terminal.recoveryKind==="configuration"&&closed.exitCode===1,"SAME_MATERIAL_NOT_STARTED_RECEIPT_INVALID");
   ensure(Object.keys(closed.artifactPins).every(name=>["execution.json","terminal.json"].includes(name)),"SAME_MATERIAL_NOT_STARTED_HAS_WORK");
   ensure((await readdir(path.join(dir,"calls"))).length===0&&(await readdir(path.join(dir,"steps"))).length===0,"SAME_MATERIAL_NOT_STARTED_HAS_WORK");
  }else{
   ensure(closed.childStarted===true&&!closed.spawnFailure&&terminal.status!=="proven_not_started","SAME_MATERIAL_UNKNOWN_INFLIGHT_ATTEMPT");
   const child=await json(path.join(released,"child.json")).catch(()=>null),worker=await json(path.join(released,"worker.json")).catch(()=>null);
   ensure(child?.pid===closed.childPid&&worker?.execution===item.name&&worker.ownerPid===owner.pid&&worker.ppid===child.pid,"SAME_MATERIAL_RELEASED_WORKER_INVALID");
   await processProof(child.pid,closed.closedAt);await processProof(worker.pid,closed.closedAt);
  }
  history.push({execution:item.name,dir,closed,terminal,record});
 }
 return history;
}
/** A corrected configuration authorizes one new explicit attempt, never a loop. */
export function selectResumeCheckpoint(history,{configurationCorrected=false}={}){
 const last=history.at(-1);if(!last)return null;
 ensure(last.terminal.resumable===true,"SAME_MATERIAL_TERMINAL_NOT_RESUMABLE");
 ensure(last.terminal.recoveryKind==="transport"||last.terminal.recoveryKind==="configuration"&&configurationCorrected===true,"SAME_MATERIAL_CONFIGURATION_CORRECTION_REQUIRED");
 const checkpoint=history.findLast(h=>h.terminal.status!=="proven_not_started")||null;
 if(checkpoint){ensure(checkpoint.terminal.resumable===true,"SAME_MATERIAL_CHECKPOINT_NOT_RESUMABLE");ensure(checkpoint.terminal.recoveryKind==="transport"||checkpoint.terminal.recoveryKind==="configuration"&&configurationCorrected===true,"SAME_MATERIAL_CONFIGURATION_CORRECTION_REQUIRED");}
 return checkpoint;
}
export const historyFingerprint=history=>sha(JSON.stringify(history.map(h=>({execution:h.execution,closed:h.closed}))));
export function assertSameMaterialHistory(expected,current){ensure(historyFingerprint(expected)===historyFingerprint(current),"SAME_MATERIAL_HISTORY_CHANGED_BEFORE_CLAIM");}
/** Setup and launch receipt. Injectable IO exists only for offline fault tests.
 * No child/HTTP result can be inferred merely from a dead PID or thrown error. */
export async function dispatchSameMaterialAttempt({dir,execution,options,manifest,verified,previous,checkpoint,lock},{readCredentials=async()=>parseCredentials(await readFile(path.join(ROOT,".env.research-resume.local"))),spawnImpl=spawn,checkIntegrity=()=>verifySameMaterial(manifest),inherited=process.env}={}){
 await writeNew(path.join(dir,"execution.json"),{execution,mode:options.mode,startedAt:new Date().toISOString(),pid:process.pid,previousExecution:previous?.execution||null,checkpointExecution:checkpoint?.execution||null,previousResultSha256:previous?await fileHash(path.join(previous.dir,"process-result.json")):null,sourceSha256:manifest.sourceSha256,inputSha256:manifest.inputSha256,configurationCorrected:options.configurationCorrected===true,executeAuthorized:true,authorization:"Explicit --execute-authorized; four fixed public cases only, no source sessions or credentials in context",nativeFreshRun:false});
 let childStarted=false,dispatchAttempted=false,provedNotStarted=true,result;
 try{
  const env=sameMaterialEnvironment(inherited,await readCredentials(),manifest.executionProfile);await checkIntegrity();
  result=await new Promise((resolve,reject)=>{
   dispatchAttempted=true;provedNotStarted=false;let child;
   try{child=spawnImpl(process.execPath,[path.join(ROOT,"node_modules/vitest/vitest.mjs"),"run","--config",path.join(ROOT,"scripts",`${ENTRY}.config.ts`)],{cwd:dir,env:{...env,N2C_SAME_BATCH:options.batch,N2C_SAME_SNAPSHOT:verified.snapshot,N2C_SAME_EXECUTION:execution,N2C_SAME_PREVIOUS:checkpoint?.execution||""},stdio:"inherit",windowsHide:true});}
   catch(error){provedNotStarted=true;reject(error);return;}
   childStarted=Number.isSafeInteger(child.pid)&&child.pid>0;
   let spawnFailure;const marker=childStarted?lock.child(child.pid).catch(error=>{spawnFailure=safeFailure(error);child.kill();}):Promise.resolve();
   child.on("spawn",()=>{childStarted=true;});
   child.on("error",error=>{spawnFailure=safeFailure(error);if(!childStarted)provedNotStarted=true;});
   child.on("close",(exitCode,signal)=>{marker.then(()=>resolve({execution,exitCode,signal,childStarted,childPid:child.pid||null,dispatchAttempted,...(spawnFailure?{spawnFailure}:{})}),reject);});
  });
  // Only explicit spawn failure without a PID can be closed as not started.
  if(!result.childStarted){ensure(Boolean(result.spawnFailure),"SAME_MATERIAL_UNKNOWN_LAUNCH_OUTCOME");throw Object.assign(Error("SAME_MATERIAL_SPAWN_NOT_STARTED"),{code:"SAME_MATERIAL_SPAWN_NOT_STARTED"});}
 }catch(error){
  if(childStarted||!provedNotStarted)throw error;
  const failure=safeFailure(error);
  await writeNew(path.join(dir,"terminal.json"),{closed:true,status:"proven_not_started",resumable:true,recoveryKind:"configuration",requiresConfigurationCorrection:true,failure,physicalRequests:0,steps:0,checkpointExecution:checkpoint?.execution||null,nativeFreshRun:false,qualityAcceptance:false});
  result={execution,exitCode:1,signal:null,childStarted:false,dispatchAttempted,failure};
 }
 await writeNew(path.join(dir,"process-result.json"),{...result,closedAt:new Date().toISOString(),artifactPins:await executionInventory(dir),qualityAcceptance:false});
 return result;
}
export async function main(args=process.argv.slice(2)){
 const options=runnerArguments(args);
 if(options.registration){const registration=await readRegistration(options.registration);if(options.mode==="prepare"){const m=await prepareSameMaterial({...options,registration});console.log(JSON.stringify({status:"prepared_no_credentials_no_network",batch:m.batch,caseId:m.caseId,sourceSha256:m.sourceSha256,inputSha256:m.inputSha256,acceptanceLane:m.acceptanceLane}));return;}
  const v=await inspectSameMaterialInput(registration);console.log(JSON.stringify({status:"inspected_read_only",identity:v.identity,inputSha256:v.inputSha256,evidence:v.input.evidence.length,claims:v.input.claims.length,acceptanceLane:v.acceptanceLane}));return;
 }
 const folder=await safeFolder(options.batch),manifest=await json(path.join(folder,"manifest.json")),verified=await verifySameMaterial(manifest);
 const history=await executionHistory(folder);if(options.mode==="inspect"){console.log(JSON.stringify({status:"verified_read_only",batch:options.batch,sourceSha256:manifest.sourceSha256,inputSha256:manifest.inputSha256,attempts:history.map(h=>({execution:h.execution,status:h.terminal.status})),acceptanceLane:manifest.acceptanceLane}));return;}
 ensure(options.mode==="run"?history.length===0:history.length>0,"SAME_MATERIAL_EXPLICIT_RUN_OR_RESUME_REQUIRED");
 const previous=history.at(-1),checkpoint=selectResumeCheckpoint(history,options);
 const execution=new Date().toISOString().replace(/[:.]/g,"-")+"-"+randomUUID().slice(0,8),dir=path.join(folder,"executions",execution);
 const lock=await claimArm(folder,path.join("executions",execution),options.mode==="resume");
 try{
  // A concurrent explicit run may finish between the initial read and lock.
  const lockedHistory=await executionHistory(folder);
  await mkdir(dir);await mkdir(path.join(dir,"calls"));await mkdir(path.join(dir,"steps"));
  try{assertSameMaterialHistory(history,lockedHistory);}catch(error){
   await dispatchSameMaterialAttempt({dir,execution,options,manifest,verified,previous:lockedHistory.at(-1),checkpoint:null,lock},{readCredentials:async()=>{throw error;}});
   throw error;
  }
  // Sole real credential read occurs inside dispatch, after the exclusive claim.
  const result=await dispatchSameMaterialAttempt({dir,execution,options,manifest,verified,previous,checkpoint,lock});await verifySameMaterial(manifest);
  console.log(JSON.stringify({status:"execution_closed_not_quality_acceptance",batch:options.batch,...result}));if(result.exitCode!==0)process.exitCode=1;
 }finally{await mkdir(dir,{recursive:true});await lock.release(path.join(dir,"released-executor-lock"));}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))main().catch(error=>{console.error(JSON.stringify(safeFailure(error)));process.exitCode=1;});
