/** Synthetic offline fixture copied from the frozen terminal test. No existing test or protocol is mutated. */
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { digest,readTerminal,summarizeTerminal } from "./fresh-matrix-timeout-terminal-v07.mjs";
import { FOLLOWUP_FAILURE_LINEAGE_PROTOCOL,failureAncestry,ancestryDigest } from "./fresh-matrix-failure-lineage-v07.mjs";
import { FIXTURES,objectiveFor } from "./current-agent-acceptance-v07.mjs";
import { TIMEOUT_KIND,timeoutRetryProof } from "./fresh-matrix-timeout-policy-v07.mjs";
const at = "2026-10-04T10:00:00.000Z", finish = "2026-10-04T10:00:03.000Z";
const eventAt = "2026-10-04T10:00:01.000Z", eventEnd = "2026-10-04T10:00:02.000Z";
const H = "a".repeat(64), ownerId = "benchmark-v07-isolated-owner";
function events(number, service, url, { body, response = {}, status = 200, fail, unfinished = false } = {}) {
  const u = new URL(url), method = ["model", "tavily_search", "firecrawl_public_scrape"].includes(service) ? "POST" : "GET";
  const shared = { number, service, caseId: "specific", origin: u.origin, path: u.pathname, method, startedAt: eventAt };
  const start = { ...shared, type: "started", publicRequest: { url, method, body }, ...(service === "model" ? { modelRequest: { model: "gpt-6-luna" } } : {}) };
  if (unfinished) return [start];
  if (fail) return [start, { ...shared, type: "failed", endedAt: eventEnd, failure: fail, receivedResponse: false }];
  const raw = JSON.stringify(response);
  return [start, { ...shared, type: "finished", endedAt: eventEnd, httpStatus: status, rawResponse: raw, rawResponseEncoding: "utf8", responseSha256: digest(raw), responseBytes: Buffer.byteLength(raw), usageKnown: Boolean(service === "model" && response.usage), ...(service === "model" && response.usage ? { usage: response.usage } : {}) }];
}
async function fixture(t, { engine = 3, calls = [], tasks = [], statuses = [], caseId = "specific", batch = "fresh-comparison-20261004-r99" } = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), "n2c-terminal-summary-"));
  t.after(async () => { const target = path.resolve(root); assert(target.startsWith(path.resolve(os.tmpdir()) + path.sep) && path.basename(target).startsWith("n2c-terminal-summary-")); await rm(target, { recursive: true, force: true }); });
  const arm = path.join(root, "prisma/backups/verification/bench-v07", batch, caseId + "-engine" + engine), output = path.join(arm, "execution");
  await mkdir(path.join(output, "calls"), { recursive: true }); await mkdir(path.join(output, "released-executor-lock"));
  const put = async (file, value) => { const bytes = JSON.stringify(value, null, 2) + "\n"; await writeFile(file, bytes); return digest(bytes); };
  const profile = { publicMaterialsOnly: true, browserSidecar: false }, objective = objectiveFor(caseId);
  const plan = { kind: "offline_fresh_three_engine_comparison_plan_v1", batch, accessProfile: profile, arms: [{ caseId, engine, objective, objectiveSha256: digest(objective), audience: FIXTURES[caseId].audience, initialState: "fresh_empty_database", archivedEvidenceAllowed: false, resumedHistoryAllowed: false }] };
  const planSha256 = await put(path.join(path.dirname(arm), "comparison-plan.json"), plan);
  const manifest = { kind: engine === 3 ? "fresh_comparison_independent_v3_arm_v1" : "fresh_fixed_1008d3a_baseline_arm_v1", batch, caseId, engine, owner: ownerId, objective, audience: FIXTURES[caseId].audience, freshResearch: true, sourceSha256: H, accessProfileSha256: digest(JSON.stringify(profile)), planSha256 };
  const armSha256 = await put(path.join(arm, "arm-manifest.json"), manifest);
  await put(path.join(output, "execution.json"), { startedAt: at, mode: "fresh", owner: ownerId, armManifestSha256: armSha256, sourceSha256: H, accessProfile: profile, sourceCredentialPresence: { SYNTHETIC_KEY: true }, credentialPresenceNotEligibilityProof: true });
  const metrics = { startedAt: at, endedAt: finish, caseId, engine, execution: "execution", continuation: false, sourceSha256: H, freshResearch: true, qualityAcceptance: false, humanReview: "not_performed", sourceAndDependenciesUnchanged: true, terminalDiagnostics: [], databaseSha256: H, status: "completed_pending_independent_review", physicalRequests: calls.filter(e => e.type === "started").length, modelRequests: calls.filter(e => e.type === "started" && e.service === "model").length, unknownOutcomeRequests: calls.filter(e => e.type === "started" && !calls.some(f => f.number === e.number && f.type === "finished")).length };
  await put(path.join(output, "metrics.json"), metrics);
  const run = engine === 1 ? { engineVersion: 1, objective, status: "completed", currentStage: "complete", steps: [] } : { engine_version: engine, objective, status: "completed", current_stage: "complete", research: { tasks, sourceStatuses: statuses } };
  await put(path.join(output, "run.json"), { run });
  await put(path.join(output, "process-result.json"), { exitCode: 0, signal: null, closedAt: "2026-10-04T10:00:04.000Z" });
  await put(path.join(output, "released-executor-lock/owner.json"), { pid: 123456, caseId, engine, execution: "execution", armManifestSha256: armSha256 });
  await put(path.join(output, "released-executor-lock/child.json"), { pid: 123457 });
  for (const e of calls) await put(path.join(output, `calls/${String(e.number).padStart(6, "0")}.${e.type}.json`), e);
  // A directory with the business DB name proves the reader never tries to hash/open it.
  await mkdir(path.join(arm, "research.db"));
  const options = { batch, caseId, engine, execution: "execution", armSha256 };
  const load = override => readTerminal({ ...options, ...override }, { root, alive: () => false });
  return { root, arm, output, put, options, load, metrics };
}

async function failureFixture(t) {
  const sourceCalls = [...events(1,"github_metadata","https://api.github.com/repos/example/repo",{response:{full_name:"example/repo",html_url:"https://github.com/example/repo",private:false,visibility:"public"}}),...[2,3,4].flatMap(n=>events(n,"model","https://sytokens.cn/v1/chat/completions",{fail:"PUBLIC_TRANSPORT_FAILED"}))].map(c=>c.type==="started"?{...c,policy:"baseline_guarded_public_fetch_v1",checkedAddresses:[{family:4,address:"8.8.8.8"}],publicRequest:{...c.publicRequest,credentialFieldsRemoved:true}}:c);
  const f = await fixture(t,{caseId:"specific",batch:"fresh-comparison-20261004-r2",calls:sourceCalls});
  const manifest = JSON.parse(await readFile(path.join(f.arm,"arm-manifest.json"))), helperHashes={};
  await mkdir(path.join(f.arm,"harness"));
  for(const name of ["baseline-public-fetch-v07.mjs","baseline-public-transport-v07.mjs","baseline-arm-runner-v07.worker.test.ts"]){const content="// synthetic non-executable helper "+name;await writeFile(path.join(f.arm,"harness",name),content);helperHashes[name]=digest(content);}
  manifest.helperHashes=helperHashes;
  f.options.armSha256=await f.put(path.join(f.arm,"arm-manifest.json"),manifest);
  const launch=JSON.parse(await readFile(path.join(f.output,"execution.json")));
  launch.armManifestSha256=f.options.armSha256;await f.put(path.join(f.output,"execution.json"),launch);
  await f.put(path.join(f.output,"released-executor-lock/owner.json"),{pid:123456,caseId:"specific",engine:3,execution:"execution",armManifestSha256:f.options.armSha256});
  const oldRun={id:"r",project_id:"p",engine_version:3,objective:manifest.objective,status:"failed",error:"Connection error.",current_stage:"analyzing",updated_at:finish,research:{revision:1,round:1,tasks:[],sourceStatuses:[],evidence:[],evaluation:null,snapshotId:null,artifacts:{}}};
  await f.put(path.join(f.output,"run.json"),{run:oldRun});
  const failedMetrics={...f.metrics,status:"failed_not_accepted",failure:"BASELINE_TERMINAL_OR_OPERATOR_ATTENTION"};
  await f.put(path.join(f.output,"metrics.json"),failedMetrics);await f.put(path.join(f.output,"process-result.json"),{exitCode:1,signal:null,closedAt:"2026-10-04T10:00:04.000Z"});
  const original=await readTerminal(f.options,{root:f.root,alive:()=>false});
  const tree=async(folder,prefix="")=>{const rows=[];for(const entry of await readdir(folder,{withFileTypes:true})){if(entry.isDirectory())rows.push(...await tree(path.join(folder,entry.name),prefix+entry.name+"/"));else{const data=await readFile(path.join(folder,entry.name));rows.push({file:prefix+entry.name,bytes:data.length,sha256:digest(data)});}}return rows.sort((a,b)=>a.file.localeCompare(b.file));};
  const name="resume-failure-synthetic",output=path.join(f.arm,name),relative="failure-reviews/recovery-synthetic/review.json",directory=path.join(f.arm,path.posix.dirname(relative));
  await mkdir(path.join(directory,"harness"),{recursive:true});
  const recoveryHarnessHashes={...helperHashes};
  for(const helper of [...Object.keys(helperHashes),"failed-arm-v07.worker.test.ts","failed-arm-v07.config.mjs","fresh-matrix-failure-resume-v07.mjs","fresh-matrix-terminal-summary-v07.mjs","fresh-matrix-interruption-v07.mjs"]){const data=helperHashes[helper]?await readFile(path.join(f.arm,"harness",helper)):Buffer.from("// synthetic non-executable derived "+helper);await writeFile(path.join(directory,"harness",helper),data);recoveryHarnessHashes[helper]=digest(data);}
  const review={kind:"fresh_r2_v3_natural_transport_failure_continuation_v1",batch:f.options.batch,caseId:"specific",engine:3,owner:ownerId,armManifestSha256:f.options.armSha256,sourceSha256:H,sourceExecution:"execution",terminalSha256:original.terminalSha256,databaseSha256:H,checkpointSha256:H,runId:"r",projectId:"p",revision:1,stage:"analyzing",updatedAt:finish,registeredPids:[123456,123457],originalTerminalOutcome:"naturally_failed_model_transport",originalClosedAt:original.result.closedAt,originalFailure:"Connection error.",priorUsage:summarizeTerminal(original).usage,originals:await tree(f.output),ancestorOriginals:null,terminalInputs:original.inventory,resumeBody:{},retryFailedSources:false,preparedAt:"2026-10-04T10:01:00.000Z",databaseBackup:"database-before-resume.db",recoveryHarnessHashes,workerDelta:{originalSha256:helperHashes["baseline-arm-runner-v07.worker.test.ts"],derivedSha256:recoveryHarnessHashes["failed-arm-v07.worker.test.ts"],nativeSourceChanged:false,substitutions:Array.from({length:11},(_,i)=>({label:"synthetic-"+i}))},freshResearch:false,freshOriginRetained:true,qualityAcceptance:false,humanAcceptance:false};
  const reviewSha256=await f.put(path.join(f.arm,relative),review);
  await f.put(path.join(directory,"execution-claimed.json"),{execution:name,reviewSha256,originalFailurePreserved:true,at:"2026-10-04T10:02:01.000Z"});
  await mkdir(path.join(output,"calls"),{recursive:true});await mkdir(path.join(output,"released-executor-lock"));await mkdir(path.join(output,"released-recovery-lock"));
  const newAt="2026-10-04T10:02:02.000Z",newEnd="2026-10-04T10:02:05.000Z";
  await f.put(path.join(output,"execution.json"),{...launch,startedAt:newAt,mode:"same_fresh_arm_natural_failure_continuation",sourceExecution:"execution",failureProtocol:review.kind,failureReviewSha256:reviewSha256,failureReview:relative,originalTerminalOutcome:review.originalTerminalOutcome,originalTerminalSha256:review.terminalSha256,retryFailedSources:false});
  await f.put(path.join(output,"metrics.json"),{...f.metrics,startedAt:newAt,endedAt:newEnd,execution:name,continuation:true,sourceExecution:"execution",failureProtocol:review.kind,failureReviewSha256:reviewSha256,originalTerminalOutcome:review.originalTerminalOutcome,researchOrigin:"same_fresh_arm_natural_failure_continuation",resumedHistory:true,physicalRequests:1,modelRequests:1,unknownOutcomeRequests:0});
  await f.put(path.join(output,"run.json"),{run:{...oldRun,status:"completed",error:null,current_stage:"complete"}});
  await f.put(path.join(output,"process-result.json"),{exitCode:0,signal:null,closedAt:"2026-10-04T10:02:06.000Z"});
  await f.put(path.join(output,"released-executor-lock/owner.json"),{pid:223456,caseId:"specific",engine:3,execution:name,armManifestSha256:f.options.armSha256});await f.put(path.join(output,"released-executor-lock/child.json"),{pid:223457});
  await f.put(path.join(output,"released-recovery-lock/owner.json"),{pid:223456,reviewSha256,acquiredAt:"2026-10-04T10:02:00.000Z"});
  for(const event of events(1,"model","https://sytokens.cn/v1/chat/completions",{response:{usage:{total_tokens:5}}})){const row={...event,startedAt:"2026-10-04T10:02:03.000Z",...(event.endedAt?{endedAt:"2026-10-04T10:02:04.000Z"}:{}),...(event.type==="started"?{policy:"baseline_guarded_public_fetch_v1",checkedAddresses:[{family:4,address:"8.8.8.8"}],publicRequest:{...event.publicRequest,credentialFieldsRemoved:true}}:{})};await f.put(path.join(output,`calls/000001.${event.type}.json`),row);}
  const options={...f.options,execution:name};
  return {...f,original,sourceOutput:f.output,output,directory,relative,review,options,load:()=>readTerminal(options,{root:f.root,alive:()=>false})};
}
async function secondFailureFixture(t){
  const f=await failureFixture(t),first=f.output,firstName=f.options.execution,protocol="fresh_r2_v3_second_natural_transport_failure_continuation_v1";
  await rm(path.join(first,"calls/000001.finished.json"));
  for(const n of [1,2,3])for(const event of events(n,"model","https://sytokens.cn/v1/chat/completions",{fail:"PUBLIC_TRANSPORT_FAILED"})){const row={...event,startedAt:"2026-10-04T10:02:03.000Z",...(event.endedAt?{endedAt:"2026-10-04T10:02:04.000Z"}:{}),...(event.type==="started"?{policy:"baseline_guarded_public_fetch_v1",checkedAddresses:[{family:4,address:"8.8.8.8"}],publicRequest:{...event.publicRequest,credentialFieldsRemoved:true}}:{})};await f.put(path.join(first,`calls/${String(n).padStart(6,"0")}.${event.type}.json`),row);}
  const oldMetrics=JSON.parse(await readFile(path.join(first,"metrics.json"))),oldRun=JSON.parse(await readFile(path.join(first,"run.json")));
  await f.put(path.join(first,"metrics.json"),{...oldMetrics,status:"failed_not_accepted",failure:"BASELINE_TERMINAL_OR_OPERATOR_ATTENTION",physicalRequests:3,modelRequests:3,unknownOutcomeRequests:3});
  await f.put(path.join(first,"run.json"),{run:{...oldRun.run,status:"failed",error:"Connection error.",current_stage:"analyzing"}});await f.put(path.join(first,"process-result.json"),{exitCode:1,signal:null,closedAt:"2026-10-04T10:02:06.000Z"});
  const parent=await f.load();
  const tree=async(folder,prefix="")=>{const rows=[];for(const entry of await readdir(folder,{withFileTypes:true})){if(entry.isDirectory())rows.push(...await tree(path.join(folder,entry.name),prefix+entry.name+"/"));else{const bytes=await readFile(path.join(folder,entry.name));rows.push({file:prefix+entry.name,bytes:bytes.length,sha256:digest(bytes)});}}return rows.sort((a,b)=>a.file.localeCompare(b.file));};
  const name="resume-failure-synthetic-second",output=path.join(f.arm,name),relative="failure-reviews/recovery-synthetic-second/review.json",directory=path.join(f.arm,path.posix.dirname(relative));await mkdir(path.join(directory,"harness"),{recursive:true});
  const hashes={};for(const file of [...Object.keys(f.review.recoveryHarnessHashes),"fresh-matrix-failure-chain-v07.mjs","fresh-matrix-failure-lineage-v07.mjs","fresh-matrix-late-response-v07.mjs"]){const bytes=file==="fresh-matrix-failure-resume-v07.mjs"?await readFile("scripts/fresh-matrix-failure-resume-v07.mjs"):Object.hasOwn(f.review.recoveryHarnessHashes,file)?await readFile(path.join(f.directory,"harness",file)):Buffer.from("// synthetic second-link non-executable "+file);await writeFile(path.join(directory,"harness",file),bytes);hashes[file]=digest(bytes);}
  const review={...f.review,kind:protocol,continuationDepth:2,parentFailureReviewSha256:parent.failureHistory.reviewSha256,rootTerminalSha256:parent.failureHistory.originalTerminalSha256,sourceExecution:firstName,terminalSha256:parent.terminalSha256,registeredPids:[223456,223457],originalClosedAt:parent.result.closedAt,priorUsage:summarizeTerminal(parent).usage,originals:await tree(first),ancestorOriginals:null,ancestorTrees:[{execution:"execution",files:await tree(path.join(f.arm,"execution"))}],terminalInputs:parent.inventory,preparedAt:"2026-10-04T10:03:00.000Z",recoveryHarnessHashes:hashes,workerDelta:{...f.review.workerDelta,derivedSha256:hashes["failed-arm-v07.worker.test.ts"],substitutions:Array.from({length:13},(_,i)=>({label:"synthetic-"+i}))}};
  const reviewSha=await f.put(path.join(f.arm,relative),review);await f.put(path.join(directory,"execution-claimed.json"),{execution:name,reviewSha256:reviewSha,originalFailurePreserved:true,at:"2026-10-04T10:04:01.000Z"});
  await mkdir(path.join(output,"calls"),{recursive:true});await mkdir(path.join(output,"released-executor-lock"));await mkdir(path.join(output,"released-recovery-lock"));
  await f.put(path.join(output,"execution.json"),{...parent.execution,startedAt:"2026-10-04T10:04:02.000Z",sourceExecution:firstName,failureProtocol:protocol,continuationDepth:2,parentFailureReviewSha256:review.parentFailureReviewSha256,failureReviewSha256:reviewSha,failureReview:relative,originalTerminalSha256:parent.terminalSha256});
  await f.put(path.join(output,"metrics.json"),{...oldMetrics,startedAt:"2026-10-04T10:04:02.000Z",endedAt:"2026-10-04T10:04:05.000Z",execution:name,sourceExecution:firstName,failureProtocol:protocol,continuationDepth:2,parentFailureReviewSha256:review.parentFailureReviewSha256,failureReviewSha256:reviewSha});
  await f.put(path.join(output,"run.json"),oldRun);await f.put(path.join(output,"process-result.json"),{exitCode:0,signal:null,closedAt:"2026-10-04T10:04:06.000Z"});
  await f.put(path.join(output,"released-executor-lock/owner.json"),{pid:323456,caseId:"specific",engine:3,execution:name,armManifestSha256:f.options.armSha256});await f.put(path.join(output,"released-executor-lock/child.json"),{pid:323457});await f.put(path.join(output,"released-recovery-lock/owner.json"),{pid:323456,reviewSha256:reviewSha,acquiredAt:"2026-10-04T10:04:00.000Z"});
  for(const event of events(1,"model","https://sytokens.cn/v1/chat/completions",{response:{usage:{total_tokens:7}}})){const row={...event,startedAt:"2026-10-04T10:04:03.000Z",...(event.endedAt?{endedAt:"2026-10-04T10:04:04.000Z"}:{}),...(event.type==="started"?{policy:"baseline_guarded_public_fetch_v1",checkedAddresses:[{family:4,address:"8.8.8.8"}],publicRequest:{...event.publicRequest,credentialFieldsRemoved:true}}:{})};await f.put(path.join(output,`calls/000001.${event.type}.json`),row);}
  const options={...f.options,execution:name};return {...f,parent,first,output,directory,review,options,load:()=>readTerminal(options,{root:f.root,alive:()=>false})};
}
async function followupFailureFixture(t,depth=3){
  const f=depth===3?await secondFailureFixture(t):await followupFailureFixture(t,depth-1),priorOutput=f.output,priorName=f.options.execution;
  const time=(minute,second=0)=>new Date(Date.parse(at)+minute*60000+second*1000).toISOString(),previousMinute=(depth-1)*2;
  await rm(path.join(priorOutput,"calls/000001.finished.json"));
  const body=JSON.stringify({model:"gpt-6-luna",messages:[{role:"user",content:"Synthetic offline retry test."}]});
  for(const n of [1,2,3])for(const event of events(n,"model","https://sytokens.cn/v1/chat/completions",{body,fail:"PUBLIC_TRANSPORT_FAILED"})){
    const row={...event,startedAt:time(previousMinute,3),...(event.endedAt?{endedAt:time(previousMinute,4)}:{}),...(event.type==="started"?{policy:"baseline_guarded_public_fetch_v1",checkedAddresses:[{family:4,address:"8.8.8.8"}],requestBodySha256:digest(body),publicRequest:{...event.publicRequest,credentialFieldsRemoved:true}}:{})};
    await f.put(path.join(priorOutput,`calls/${String(n).padStart(6,"0")}.${event.type}.json`),row);
  }
  const oldMetrics=JSON.parse(await readFile(path.join(priorOutput,"metrics.json"))),oldRun=JSON.parse(await readFile(path.join(priorOutput,"run.json")));
  await f.put(path.join(priorOutput,"metrics.json"),{...oldMetrics,status:"failed_not_accepted",failure:"BASELINE_TERMINAL_OR_OPERATOR_ATTENTION",physicalRequests:3,modelRequests:3,unknownOutcomeRequests:3});
  await f.put(path.join(priorOutput,"run.json"),{run:{...oldRun.run,status:"failed",error:"Connection error.",current_stage:"analyzing"}});
  await f.put(path.join(priorOutput,"process-result.json"),{exitCode:1,signal:null,closedAt:time(previousMinute,6)});
  const parent=await f.load(),ancestry=failureAncestry(parent),ancestrySha256=ancestryDigest(ancestry);
  const tree=async(folder,prefix="")=>{const rows=[];for(const entry of await readdir(folder,{withFileTypes:true})){if(entry.isDirectory())rows.push(...await tree(path.join(folder,entry.name),prefix+entry.name+"/"));else{const bytes=await readFile(path.join(folder,entry.name));rows.push({file:prefix+entry.name,bytes:bytes.length,sha256:digest(bytes)});}}return rows.sort((a,b)=>a.file.localeCompare(b.file));};
  const name="resume-failure-synthetic-followup-"+depth,output=path.join(f.arm,name),relative="failure-reviews/recovery-synthetic-followup-"+depth+"/review.json",directory=path.join(f.arm,path.posix.dirname(relative));await mkdir(path.join(directory,"harness"),{recursive:true});
  const hashes={};
  for(const file of new Set([...Object.keys(f.review.recoveryHarnessHashes),"fresh-matrix-failure-followup-v07.mjs"])){
    const bytes=file==="fresh-matrix-failure-chain-v07.mjs"?await readFile("scripts/"+file):Object.hasOwn(f.review.recoveryHarnessHashes,file)?await readFile(path.join(f.directory,"harness",file)):Buffer.from("// synthetic followup non-executable "+file);
    await writeFile(path.join(directory,"harness",file),bytes);hashes[file]=digest(bytes);
  }
  const ancestorTrees=[];for(const row of ancestry.slice(1))ancestorTrees.push({execution:row.execution,files:await tree(path.join(f.arm,row.execution))});
  const review={...f.review,kind:FOLLOWUP_FAILURE_LINEAGE_PROTOCOL,continuationDepth:depth,ancestry,ancestrySha256,parentFailureReviewSha256:parent.failureHistory.reviewSha256,rootTerminalSha256:parent.failureHistory.rootTerminalSha256,sourceExecution:priorName,terminalSha256:parent.terminalSha256,registeredPids:[(depth+0)*100000+23456,(depth+0)*100000+23457],originalClosedAt:parent.result.closedAt,priorUsage:summarizeTerminal(parent).usage,originals:await tree(priorOutput),ancestorOriginals:null,ancestorTrees,terminalInputs:parent.inventory,preparedAt:time(depth*2-1),recoveryHarnessHashes:hashes,workerDelta:{...f.review.workerDelta,derivedSha256:hashes["failed-arm-v07.worker.test.ts"]}};
  const reviewSha=await f.put(path.join(f.arm,relative),review);await f.put(path.join(directory,"execution-claimed.json"),{execution:name,reviewSha256:reviewSha,originalFailurePreserved:true,at:time(depth*2,1)});
  await mkdir(path.join(output,"calls"),{recursive:true});await mkdir(path.join(output,"released-executor-lock"));await mkdir(path.join(output,"released-recovery-lock"));
  const accounting={sourceExecution:priorName,failureProtocol:review.kind,continuationDepth:depth,ancestrySha256,parentFailureReviewSha256:review.parentFailureReviewSha256,failureReviewSha256:reviewSha};
  await f.put(path.join(output,"execution.json"),{...parent.execution,...accounting,startedAt:time(depth*2,2),failureReview:relative,originalTerminalSha256:parent.terminalSha256});
  await f.put(path.join(output,"metrics.json"),{...oldMetrics,...accounting,startedAt:time(depth*2,2),endedAt:time(depth*2,5),execution:name});
  await f.put(path.join(output,"run.json"),oldRun);await f.put(path.join(output,"process-result.json"),{exitCode:0,signal:null,closedAt:time(depth*2,6)});
  const pid=(depth+1)*100000+23456;await f.put(path.join(output,"released-executor-lock/owner.json"),{pid,caseId:"specific",engine:3,execution:name,armManifestSha256:f.options.armSha256});await f.put(path.join(output,"released-executor-lock/child.json"),{pid:pid+1});await f.put(path.join(output,"released-recovery-lock/owner.json"),{pid,reviewSha256:reviewSha,acquiredAt:time(depth*2)});
  for(const event of events(1,"model","https://sytokens.cn/v1/chat/completions",{response:{usage:{total_tokens:11}}})){
    const row={...event,startedAt:time(depth*2,3),...(event.endedAt?{endedAt:time(depth*2,4)}:{}),...(event.type==="started"?{policy:"baseline_guarded_public_fetch_v1",checkedAddresses:[{family:4,address:"8.8.8.8"}],publicRequest:{...event.publicRequest,credentialFieldsRemoved:true}}:{})};await f.put(path.join(output,`calls/000001.${event.type}.json`),row);
  }
  const options={...f.options,execution:name};return {...f,parent,priorOutput,output,directory,review,options,load:()=>readTerminal(options,{root:f.root,alive:()=>false})};
}

export {followupFailureFixture,fixture,events};


const time=(minute,second=0)=>new Date(Date.parse("2026-10-04T10:00:00.000Z")+minute*60000+second*1000).toISOString();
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

export {timeoutFixture};
