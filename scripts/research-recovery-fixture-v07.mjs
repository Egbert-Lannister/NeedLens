/** Non-executable synthetic receipts for the single recovery adapter; no network or research DB. */
import {mkdir,readFile,readdir,writeFile,rm} from "node:fs/promises";
import path from "node:path";
import {timeoutFixture,events} from "./fresh-matrix-timeout-semantic-fixture-v07.mjs";
import {digest} from "./research-recovery-dag-v07.mjs";
import {classifyRecoveryFailure,assertRecoveryEnvelope,RECOVERY_PROTOCOL} from "./research-recovery-contract-v07.mjs";
import {readSealedTerminal} from "./research-recovery-terminal-v07.mjs";
import {recoveryDependencyPins} from "./research-recovery-v07.mjs";
const time=(minute,second=0)=>new Date(Date.parse("2026-10-04T10:00:00.000Z")+minute*60000+second*1000).toISOString();
const json=async file=>JSON.parse(await readFile(file,"utf8"));
async function tree(folder,prefix=""){
  const rows=[];
  for(const name of (await readdir(folder)).sort()){
    const entries=await readdir(folder,{withFileTypes:true}),entry=entries.find(e=>e.name===name);
    if(entry.isDirectory())rows.push(...await tree(path.join(folder,name),prefix+name+"/"));
    else {const bytes=await readFile(path.join(folder,name));rows.push({file:prefix+name,bytes:bytes.length,sha256:digest(bytes)});}
  }
  return rows;
}
export async function appendSyntheticRecovery(f,kind="timeout"){
  const generation=(f.review.generation||f.review.continuationDepth)+1,offset=generation*20,old=await json(path.join(f.output,"run.json"));
  // The fixture changes only the latest unsealed synthetic result, never an ancestor.
  for(const name of await readdir(path.join(f.output,"calls")))await rm(path.join(f.output,"calls",name));
  const body=JSON.stringify({model:"gpt-6-luna",messages:[{role:"user",content:"Synthetic single recovery protocol test; no real research."}]}),duration=kind==="timeout"?120400:1400,usage=[];
  for(let number=1;number<=3;number++)for(const event of events(number,"model","https://sytokens.cn/v1/chat/completions",{body,fail:"PUBLIC_TRANSPORT_FAILED"})){
    const startedAt=time(offset-8,(number-1)*(duration/1000+2)),endedAt=new Date(Date.parse(startedAt)+duration).toISOString();
    const row={...event,startedAt,...(event.type==="started"?{policy:"baseline_guarded_public_fetch_v1",checkedAddresses:[{family:4,address:"8.8.8.8"}],requestBodySha256:digest(body),publicRequest:{...event.publicRequest,credentialFieldsRemoved:true}}:{endedAt,elapsedMs:duration,usageKnown:false,costUsd:null})};
    await f.put(path.join(f.output,`calls/${String(number).padStart(6,"0")}.${event.type}.json`),row);
    if(event.type==="failed")usage.push({purpose:"research_v3_semantic_review",status:"failed",durationMs:duration+5,inputTokens:0,outputTokens:0,totalTokens:0,createdAt:Date.parse(endedAt)+5});
  }
  const metrics=await json(path.join(f.output,"metrics.json"));
  await f.put(path.join(f.output,"metrics.json"),{...metrics,status:"failed_not_accepted",failure:"BASELINE_TERMINAL_OR_OPERATOR_ATTENTION",endedAt:time(offset-1,7),physicalRequests:3,modelRequests:3,unknownOutcomeRequests:3});
  await f.put(path.join(f.output,"run.json"),{run:{...old.run,status:"failed",error:kind==="timeout"?"Request timed out.":"Connection error.",current_stage:"analyzing",research:{...old.run.research,plan:{version:1,synthetic:true}}}});
  await f.put(path.join(f.output,"process-result.json"),{exitCode:1,signal:null,closedAt:time(offset-1,8)});
  const parent=await readSealedTerminal(f.options,{root:f.root,alive:()=>false}),s=parent.snapshot,failure=classifyRecoveryFailure(s,usage),scope={batch:f.options.batch,caseId:f.options.caseId,engine:3,owner:s.manifest.owner,runId:s.saved.run.id,projectId:s.saved.run.project_id,revision:1,stage:"analyzing",armSha256:f.options.armSha256,sourceSha256:s.manifest.sourceSha256,objectiveSha256:digest(s.saved.run.objective),planSha256:digest(JSON.stringify(s.saved.run.research.plan)),accessProfileSha256:digest(JSON.stringify(s.execution.accessProfile))};
  const envelope=assertRecoveryEnvelope({protocol:RECOVERY_PROTOCOL,schemaVersion:1,generation,parent:{execution:f.options.execution,terminalSha256:s.terminalSha256},ancestry:parent.ancestry,ancestrySha256:digest(JSON.stringify(parent.ancestry)),scope,failure,databaseSha256:s.metrics.databaseSha256,publicEvidenceManifestSha256:parent.publicEvidenceManifestSha256,continuation:{action:"resume",body:{},retryFailedSources:false}});
  const name="resume-failure-synthetic-unified-"+generation,output=path.join(f.arm,name),relative="failure-reviews/recovery-synthetic-unified-"+generation+"/review.json",directory=path.join(f.arm,path.posix.dirname(relative));await mkdir(path.join(directory,"harness"),{recursive:true});
  const hashes={...s.manifest.helperHashes};
  for(const key of Object.keys(hashes))await writeFile(path.join(directory,"harness",key),await readFile(path.join(f.arm,"harness",key)));
  for(const [key,sha256]of Object.entries(await recoveryDependencyPins()))if(!hashes[key]){await writeFile(path.join(directory,"harness",key),await readFile(path.join("scripts",key)));hashes[key]=sha256;}
  for(const key of ["recovery-arm-v07.worker.test.ts","recovery-arm-v07.config.mjs"]){const bytes="// Non-executable synthetic fixture "+key;await writeFile(path.join(directory,"harness",key),bytes);hashes[key]=digest(bytes);}
  const previousOwner=await json(path.join(f.output,"released-executor-lock/owner.json")),previousChild=await json(path.join(f.output,"released-executor-lock/child.json")),originalTrees=[];
  for(const row of parent.ancestry)originalTrees.push({execution:row.execution,files:await tree(path.join(f.arm,row.execution))});
  const review={kind:RECOVERY_PROTOCOL,envelope,scopeSha256:digest(JSON.stringify(scope)),databaseSha256:envelope.databaseSha256,generation,sourceExecution:f.options.execution,terminalSha256:s.terminalSha256,runId:scope.runId,projectId:scope.projectId,revision:1,originalTerminalOutcome:"naturally_failed_native_transport",originalFailure:s.saved.run.error,originalClosedAt:s.result.closedAt,priorUsage:parent.summary.usage,registeredPids:[previousOwner.pid,previousChild.pid],originalTrees,terminalInputs:s.inventory,resumeBody:{},retryFailedSources:false,checkpointSha256:"a".repeat(64),preparedAt:time(offset-1,9),recoveryHarnessHashes:hashes,workerDelta:{originalSha256:s.manifest.helperHashes["baseline-arm-runner-v07.worker.test.ts"],derivedSha256:hashes["recovery-arm-v07.worker.test.ts"],nativeSourceChanged:false,substitutions:Array.from({length:13},(_,i)=>({label:"synthetic-"+i}))}};
  const reviewSha=await f.put(path.join(f.arm,relative),review);await f.put(path.join(directory,"execution-claimed.json"),{execution:name,reviewSha256:reviewSha,originalFailurePreserved:true,at:time(offset,1)});
  for(const folder of ["calls","released-executor-lock","released-recovery-lock"])await mkdir(path.join(output,folder),{recursive:true});
  const accounting={sourceExecution:f.options.execution,failureProtocol:RECOVERY_PROTOCOL,continuationDepth:generation,ancestrySha256:envelope.ancestrySha256,failureReviewSha256:reviewSha,originalTerminalOutcome:review.originalTerminalOutcome};
  await f.put(path.join(output,"execution.json"),{...s.execution,...accounting,startedAt:time(offset,2),failureReview:relative,originalTerminalSha256:s.terminalSha256});
  await f.put(path.join(output,"metrics.json"),{...metrics,...accounting,status:"completed_pending_independent_review",failure:undefined,startedAt:time(offset,2),endedAt:time(offset,5),execution:name,physicalRequests:1,modelRequests:1,unknownOutcomeRequests:0});
  await f.put(path.join(output,"run.json"),{run:{...old.run,research:s.saved.run.research,status:"completed",current_stage:"complete",error:null}});
  await f.put(path.join(output,"process-result.json"),{exitCode:0,signal:null,closedAt:time(offset,6)});
  const pid=(generation+1)*100000+23456;await f.put(path.join(output,"released-executor-lock/owner.json"),{pid,caseId:f.options.caseId,engine:3,execution:name,armManifestSha256:f.options.armSha256});await f.put(path.join(output,"released-executor-lock/child.json"),{pid:pid+1});await f.put(path.join(output,"released-recovery-lock/owner.json"),{pid,reviewSha256:reviewSha,acquiredAt:time(offset)});
  for(const event of events(1,"model","https://sytokens.cn/v1/chat/completions",{response:{usage:{total_tokens:13}}}))await f.put(path.join(output,`calls/000001.${event.type}.json`),{...event,startedAt:time(offset,3),...(event.endedAt?{endedAt:time(offset,4)}:{}),...(event.type==="started"?{policy:"baseline_guarded_public_fetch_v1",checkedAddresses:[{family:4,address:"8.8.8.8"}],publicRequest:{...event.publicRequest,credentialFieldsRemoved:true}}:{})});
  const options={...f.options,execution:name};return {...f,parent,output,directory,relative,review,options,load:()=>readSealedTerminal(options,{root:f.root,alive:()=>false})};
}
export async function unifiedRecoveryFixture(t,kinds=["connection","timeout"]){let f=await timeoutFixture(t);for(const kind of kinds)f=await appendSyntheticRecovery(f,kind);return f;}
