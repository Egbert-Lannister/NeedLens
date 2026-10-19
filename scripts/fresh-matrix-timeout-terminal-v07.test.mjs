import test from "node:test";
import assert from "node:assert/strict";
import { mkdir,writeFile,readFile,readdir,rm } from "node:fs/promises";
import path from "node:path";
import { followupFailureFixture,fixture,events } from "./fresh-matrix-timeout-fixture-v07.mjs";
import { readTerminal,summarizeTerminal,digest } from "./fresh-matrix-timeout-terminal-v07.mjs";
import { readTerminal as readPreviousTerminal } from "./fresh-matrix-terminal-summary-v07.mjs";
import { failureAncestry,ancestryDigest } from "./fresh-matrix-failure-lineage-v07.mjs";
import { readRecoveryProvenance,verifyPublicProvenance } from "./fresh-matrix-semantic-review-v07.mjs";
import { TIMEOUT_KIND,timeoutRetryProof } from "./fresh-matrix-timeout-policy-v07.mjs";
const H="a".repeat(64),time=(minute,second=0)=>new Date(Date.parse("2026-10-04T10:00:00.000Z")+minute*60000+second*1000).toISOString();
async function tree(folder,prefix=""){
  const rows=[];for(const entry of await readdir(folder,{withFileTypes:true})){if(entry.isDirectory())rows.push(...await tree(path.join(folder,entry.name),prefix+entry.name+"/"));else{const bytes=await readFile(path.join(folder,entry.name));rows.push({file:prefix+entry.name,bytes:bytes.length,sha256:digest(bytes)});}}
  return rows.sort((a,b)=>a.file.localeCompare(b.file));
}
async function timeoutFixture(t,depth=4){
  const f=depth===4?await followupFailureFixture(t):await timeoutFixture(t,depth-1),priorOutput=f.output,priorName=f.options.execution,offset=depth*10;
  await rm(path.join(priorOutput,"calls/000001.finished.json"));
  const body=JSON.stringify({model:"gpt-6-luna",messages:[{role:"user",content:"Synthetic offline timeout fixture; not real research."}]}),rows=[];
  for(const n of [1,2,3])for(const event of events(n,"model","https://sytokens.cn/v1/chat/completions",{body,fail:"PUBLIC_TRANSPORT_FAILED"})){
    const startedAt=time(offset-7,(n-1)*122),endedAt=new Date(Date.parse(startedAt)+120400).toISOString();
    const row={...event,startedAt,...(event.endedAt?{endedAt,elapsedMs:120400,usageKnown:false,costUsd:null}:{}),...(event.type==="started"?{policy:"baseline_guarded_public_fetch_v1",checkedAddresses:[{family:4,address:"8.8.8.8"}],requestBodySha256:digest(body),publicRequest:{...event.publicRequest,credentialFieldsRemoved:true}}:{})};
    await f.put(path.join(priorOutput,`calls/${String(n).padStart(6,"0")}.${event.type}.json`),row);
    if(event.type==="failed")rows.push({purpose:"research_v3_semantic_review",status:"failed",durationMs:120405,inputTokens:0,outputTokens:0,totalTokens:0,createdAt:Date.parse(endedAt)+5});
  }
  const oldMetrics=JSON.parse(await readFile(path.join(priorOutput,"metrics.json"))),oldRun=JSON.parse(await readFile(path.join(priorOutput,"run.json")));
  await f.put(path.join(priorOutput,"metrics.json"),{...oldMetrics,status:"failed_not_accepted",failure:"BASELINE_TERMINAL_OR_OPERATOR_ATTENTION",endedAt:time(offset-1,7),physicalRequests:3,modelRequests:3,unknownOutcomeRequests:3});
  await f.put(path.join(priorOutput,"run.json"),{run:{...oldRun.run,status:"failed",error:"Request timed out.",current_stage:"analyzing"}});
  await f.put(path.join(priorOutput,"process-result.json"),{exitCode:1,signal:null,closedAt:time(offset-1,8)});
  const parent=await readTerminal(f.options,{root:f.root,alive:()=>false}),ancestry=failureAncestry(parent),ancestrySha256=ancestryDigest(ancestry),timeoutProof=timeoutRetryProof(parent,rows);
  const name="resume-failure-synthetic-timeout-"+depth,output=path.join(f.arm,name),relative="failure-reviews/recovery-synthetic-timeout-"+depth+"/review.json",directory=path.join(f.arm,path.posix.dirname(relative));await mkdir(path.join(directory,"harness"),{recursive:true});
  const hashes={};for(const file of new Set([...Object.keys(f.review.recoveryHarnessHashes),"fresh-matrix-timeout-resume-v07.mjs","fresh-matrix-timeout-terminal-v07.mjs","fresh-matrix-timeout-lineage-v07.mjs","fresh-matrix-timeout-policy-v07.mjs"])){
    const bytes=file==="fresh-matrix-failure-followup-v07.mjs"||file.startsWith("fresh-matrix-timeout-")?await readFile("scripts/"+file):await readFile(path.join(f.directory,"harness",file));await writeFile(path.join(directory,"harness",file),bytes);hashes[file]=digest(bytes);
  }
  const ancestorTrees=[];for(const item of ancestry.slice(1))ancestorTrees.push({execution:item.execution,files:await tree(path.join(f.arm,item.execution))});
  const previousOwner=JSON.parse(await readFile(path.join(priorOutput,"released-executor-lock/owner.json"))),previousChild=JSON.parse(await readFile(path.join(priorOutput,"released-executor-lock/child.json")));
  const review={...f.review,kind:TIMEOUT_KIND,continuationDepth:depth,ancestry,ancestrySha256,timeoutProof,parentFailureReviewSha256:parent.failureHistory.reviewSha256,rootTerminalSha256:parent.failureHistory.rootTerminalSha256,sourceExecution:priorName,terminalSha256:parent.terminalSha256,registeredPids:[previousOwner.pid,previousChild.pid],originalTerminalOutcome:"naturally_failed_model_timeout",originalFailure:"Request timed out.",originalClosedAt:parent.result.closedAt,priorUsage:summarizeTerminal(parent).usage,originals:await tree(priorOutput),ancestorOriginals:null,ancestorTrees,terminalInputs:parent.inventory,preparedAt:time(offset-1,9),recoveryHarnessHashes:hashes,workerDelta:{...f.review.workerDelta,derivedSha256:hashes["failed-arm-v07.worker.test.ts"]}};
  const reviewSha=await f.put(path.join(f.arm,relative),review);await f.put(path.join(directory,"execution-claimed.json"),{execution:name,reviewSha256:reviewSha,originalFailurePreserved:true,at:time(offset,1)});
  await mkdir(path.join(output,"calls"),{recursive:true});await mkdir(path.join(output,"released-executor-lock"));await mkdir(path.join(output,"released-recovery-lock"));
  const accounting={sourceExecution:priorName,failureProtocol:review.kind,continuationDepth:depth,ancestrySha256,parentFailureReviewSha256:review.parentFailureReviewSha256,failureReviewSha256:reviewSha,originalTerminalOutcome:review.originalTerminalOutcome};
  await f.put(path.join(output,"execution.json"),{...parent.execution,...accounting,startedAt:time(offset,2),failureReview:relative,originalTerminalSha256:parent.terminalSha256});
  await f.put(path.join(output,"metrics.json"),{...oldMetrics,...accounting,startedAt:time(offset,2),endedAt:time(offset,5),execution:name});
  await f.put(path.join(output,"run.json"),oldRun);await f.put(path.join(output,"process-result.json"),{exitCode:0,signal:null,closedAt:time(offset,6)});
  const pid=(depth+1)*100000+23456;await f.put(path.join(output,"released-executor-lock/owner.json"),{pid,caseId:"specific",engine:3,execution:name,armManifestSha256:f.options.armSha256});await f.put(path.join(output,"released-executor-lock/child.json"),{pid:pid+1});await f.put(path.join(output,"released-recovery-lock/owner.json"),{pid,reviewSha256:reviewSha,acquiredAt:time(offset)});
  for(const event of events(1,"model","https://sytokens.cn/v1/chat/completions",{response:{usage:{total_tokens:11}}}))await f.put(path.join(output,`calls/000001.${event.type}.json`),{...event,startedAt:time(offset,3),...(event.endedAt?{endedAt:time(offset,4)}:{}),...(event.type==="started"?{policy:"baseline_guarded_public_fetch_v1",checkedAddresses:[{family:4,address:"8.8.8.8"}],publicRequest:{...event.publicRequest,credentialFieldsRemoved:true}}:{})});
  const options={...f.options,execution:name};return {...f,parent,priorOutput,output,directory,relative,review,options,load:()=>readTerminal(options,{root:f.root,alive:()=>false})};
}
async function repinReview(f,review){
  const hash=await f.put(path.join(f.arm,f.relative),review);
  for(const file of [path.join(f.output,"execution.json"),path.join(f.output,"metrics.json"),path.join(f.output,"released-recovery-lock/owner.json"),path.join(f.directory,"execution-claimed.json")]){const value=JSON.parse(await readFile(file));value[file.endsWith("execution.json")||file.endsWith("metrics.json")?"failureReviewSha256":"reviewSha256"]=hash;await f.put(file,value);}
}
test("new terminal reader delegates all old contracts without changing their inventory or hash",async t=>{
  for(const f of [await fixture(t),await followupFailureFixture(t)]){const old=await f.load(),current=await readTerminal(f.options,{root:f.root,alive:()=>false});assert.deepEqual(current,old);}
});
test("depth 4/5 timeout chains retain every immutable failure and public provenance without opening any DB",async t=>{
  const f=await timeoutFixture(t,5),snapshot=await f.load(),summary=summarizeTerminal(snapshot);
  assert.equal(summary.failureHistory.protocol,TIMEOUT_KIND);assert.equal(summary.failureHistory.continuationDepth,5);assert.equal(summary.failureHistory.ancestry.length,5);assert.equal(summary.failureHistory.timeoutProof.requests.length,3);assert.equal(summary.failureHistory.timeoutProof.knownUsage,false);assert.equal(summary.failureHistory.timeoutProof.costUsd,null);assert.equal(summary.failureHistory.priorFailureHistory.protocol,TIMEOUT_KIND);assert.equal(summary.usage.recordedTokenSubtotals.total_tokens,11);assert.equal(summary.databaseRead,false);assert.equal(summary.qualityAcceptance,false);
  assert.equal((await readTerminal({...f.options,terminalSha256:snapshot.terminalSha256},{root:f.root,alive:()=>false})).terminalSha256,snapshot.terminalSha256);
  const inherited=await readRecoveryProvenance(snapshot,f.root),proof=verifyPublicProvenance(snapshot,{materials:[{id:"e",url:"https://github.com/example/repo/issues/1"}]},inherited.calls);assert.equal(proof.inheritedRequestStarts,16);assert.equal(proof.inheritedUnknownStarts,0);assert.equal(proof.github[0].execution,"execution");assert.equal(proof.receiptJoin,"execution_and_request_number");
  await assert.rejects(readPreviousTerminal(f.options,{root:f.root,alive:()=>false}),/BINDING_INVALID|DEPTH_INVALID/);
});
test("timeout lineage rejects invalid proof even with a newly pinned review, claim and terminal bindings",async t=>{
  const f=await timeoutFixture(t);await f.load();
  for(const mutate of [r=>r.timeoutProof.knownUsage=true,r=>r.timeoutProof.nativeUsageRows[0].durationMs=1000,r=>r.timeoutProof.nativeUsageRows[0].createdAt+=5000,r=>r.timeoutProof.requests[0].requestBodySha256=H,r=>r.originalFailure="Connection error.",r=>r.ancestrySha256=H]){const copy=structuredClone(f.review);mutate(copy);await repinReview(f,copy);await assert.rejects(f.load,/TIMEOUT|REVIEW_CHANGED|ANCESTRY_CHANGED/);await repinReview(f,f.review);}
});
test("timeout terminal rejects changed history/support, active executor, incorrect depth and cycles",async t=>{
  const f=await timeoutFixture(t),file=path.join(f.output,"execution.json"),bytes=await readFile(file),launch=JSON.parse(bytes);
  await assert.rejects(readTerminal(f.options,{root:f.root,alive:()=>true}),/EXECUTOR_ALIVE/);
  await assert.rejects(readTerminal(f.options,{root:f.root,alive:()=>false,ancestry:[f.options.execution]}),/ANCESTRY_CYCLE/);
  for(const delta of [{continuationDepth:3},{sourceExecution:f.options.execution},{ancestrySha256:H}]){await f.put(file,{...launch,...delta});await assert.rejects(f.load,/DEPTH_INVALID|OUTCOME_BINDING_CHANGED|ANCESTRY_CHANGED/);await writeFile(file,bytes);}
  const support=path.join(f.directory,"harness/fresh-matrix-timeout-policy-v07.mjs"),original=await readFile(support);await writeFile(support,"changed");await assert.rejects(f.load,/HELPER_CHANGED/);await writeFile(support,original);
  await f.put(path.join(f.priorOutput,"unexpected.json"),{});await assert.rejects(f.load,/HISTORY_FILES_CHANGED/);
});
