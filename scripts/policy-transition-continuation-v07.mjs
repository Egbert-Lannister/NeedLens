/** Consumer-only, explicit new-policy continuation. Import/prepare never reads keys or calls APIs. */
import {mkdir,readFile,copyFile,cp,stat} from "node:fs/promises";
import {constants} from "node:fs";
import {DatabaseSync} from "node:sqlite";
import {spawn} from "node:child_process";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {randomUUID} from "node:crypto";
import {root,home,owner,sha,fileHash,sourceDigest,inspectDatabase,targetConfig,childEnvironment,safeFailure} from "./continue-benchmark-v07.mjs";
import {readFieldSource,fieldControllerInput,assertFieldControllerSelection,diskPreflight,sameExecutionTarget,SOURCE_BATCH} from "./field-repair-continuation-v07.mjs";
import {captureStored} from "./continue-probe-v07.mjs";
import {dependencyFingerprint,verifyRepairRuntime,SEMANTIC_MODULE} from "./repair-provider-continuation-v07.mjs";
import {batchPath,writeNew} from "./replay-evaluation-v07.mjs";
import {ensure,same,OLD_POLICY,OLD_SHA,POLICY,currentProjection,keyOf} from "./policy-transition-review-audit-v07.mjs";
export {root,home,owner,sha,fileHash,sourceDigest,inspectDatabase,readFieldSource,fieldControllerInput,assertFieldControllerSelection,diskPreflight,writeNew,SOURCE_BATCH,SEMANTIC_MODULE};
export const KIND="policy_transition_consumer_continuation",TIMEOUT_MS=300000;
const parse=async file=>JSON.parse(await readFile(file,"utf8"));
const ROOT_FILES=["prisma/schema.prisma","package.json","package-lock.json","tsconfig.json"];
export function assertTransitionPurpose(run,purpose){
  const allowed={analyzing:["research_claims","research_v3_semantic_review"],evaluating:["research_v3_evaluation"],replanning:["research_v3_replanning"]};
  ensure(run.status==="running"&&allowed[run.stage]?.includes(purpose),"TRANSITION_MODEL_PURPOSE_OR_STAGE_REJECTED");
}
/** Safe terminal metadata only. Even a lookalike Diagnostics suffix cannot
 * cause arbitrary model prose, private record keys or provider bodies to persist. */
export function safeModelDiagnostics(errorText){
  const marker=" Diagnostics: ";if(typeof errorText!=="string"||!errorText.includes(marker))return null;
  let value;try{value=JSON.parse(errorText.slice(errorText.indexOf(marker)+marker.length));}catch{return null;}
  const fields=new Set(["findings","rationale","gaps","markets","summary","conflicts","unknowns","nextActions","oppositionDismissals","reason","gapUpdates","limitation","paymentRefs","selectionRefs","status","refs","claimRef","gapRef","marketRef","action","replacements"]);
  const alias=s=>typeof s==="string"&&/^[qhmgf](?:0|[1-9][0-9]{0,7})$/.test(s),hash=s=>typeof s==="string"&&/^[a-f0-9]{64}$/.test(s),number=n=>Number.isSafeInteger(n)&&n>=0;
  const safePath=p=>Array.isArray(p)?p.slice(0,12).map(x=>number(x)?x:fields.has(x)||alias(x)?x:"[key]"):[];
  const issue=i=>({code:typeof i?.code==="string"&&/^[a-z_]{1,40}$/.test(i.code)?i.code:"unknown",path:safePath(i?.path),...(i?.narrative&&["direct_evidence_id","unknown_reference","citation_hypothesis","citation_scope","hypothesis_scope","market_scope","gap_scope"].includes(i.narrative.reason)?{narrative:{reason:i.narrative.reason,path:safePath(i.narrative.path),...(alias(i.narrative.reference)?{reference:i.narrative.reference}:{}),allowedRefs:Array.isArray(i.narrative.allowedRefs)?i.narrative.allowedRefs.filter(alias).slice(0,128):[]}}:{})});
  const attempts=Array.isArray(value.attempts)?value.attempts.slice(0,2).map(a=>({failureKind:["truncated","json_parse","schema","empty","provider_finish"].includes(a?.failureKind)?a.failureKind:"unknown",finishReason:["stop","length","content_filter","tool_calls","function_call","unknown"].includes(a?.finishReason)?a.finishReason:null,...Object.fromEntries(["outputTokens","outputCharacters","issueCount"].filter(k=>number(a?.[k])).map(k=>[k,a[k]])),...(hash(a?.responseSha256)?{responseSha256:a.responseSha256}:{}),issues:Array.isArray(a?.issues)?a.issues.slice(0,12).map(issue):[]})):[];
  const audit=value.repairAudit,repairAudit=audit?.mode==="registered_fields"&&hash(audit.draftSha256)?{mode:audit.mode,draftSha256:audit.draftSha256,...Object.fromEntries(["patchSha256","mergedSha256"].filter(k=>hash(audit[k])).map(k=>[k,audit[k]])),...(["passed","failed"].includes(audit.mergedValidation)?{mergedValidation:audit.mergedValidation}:{}),registeredFields:Array.isArray(audit.registeredFields)?audit.registeredFields.slice(0,256).filter(f=>alias(f?.ref)&&fields.has(f?.field)).map(f=>({ref:f.ref,field:f.field,...(Array.isArray(f.path)?{path:safePath(f.path)}:{})})):[]}:undefined;
  const trace=value.validationTrace,validationTrace=trace?.protocol==="candidate-before-accounting-v1"&&trace.repairPolicy==="registered-string-leaves-v1"?{protocol:trace.protocol,repairPolicy:trace.repairPolicy,calls:Array.isArray(trace.calls)?trace.calls.slice(0,2).filter(c=>["failed","success"].includes(c?.status)&&hash(c?.responseSha256)).map(c=>({status:c.status,responseSha256:c.responseSha256})):[],...(["transport_or_guard","post_validation"].includes(trace.finalFailure)?{finalFailure:trace.finalFailure}:{})}:undefined;
  return {attempts,...(repairAudit?{repairAudit}:{}),...(validationTrace?{validationTrace}:{}),scope:"Safe diagnostic subset; trace response entries are not total HTTP or usage attempts"};
}
/** Follow every local static harness import, not just the entry's direct imports. */
export async function harnessHashes(){
  const pending=["policy-transition-continuation-v07.mjs","policy-transition-review-audit-v07.mjs","policy-transition-continuation-v07.config.ts","policy-transition-continuation-v07.worker.test.ts"],files=new Map();
  while(pending.length){const name=pending.shift();if(files.has(name))continue;ensure(path.basename(name)===name&&/\.(mjs|ts)$/.test(name),"TRANSITION_HARNESS_PATH");const source=await readFile(path.join(root,"scripts",name),"utf8");files.set(name,sha(source));for(const m of source.matchAll(/from\s+["']\.\/([^"']+)["']/g))pending.push(m[1]);}
  return Object.fromEntries([...files].sort(([a],[b])=>a.localeCompare(b)));
}
export function captureTransition(database,modules){const stored=captureStored(database,modules);return {...stored,selection:{purpose:stored.selection.purpose,selected:modules.semantic.selectSemanticReviewBatch(stored.input).map(u=>({key:keyOf(u),fingerprint:u.fingerprint,projectionHash:sha(JSON.stringify(currentProjection(stored.input,u))),reviewed:Boolean(u.review)}))}};}
export function inspectTransition(database){
  const base=inspectDatabase(database),db=new DatabaseSync(database,{readOnly:true});
  try{db.exec("BEGIN");const extra={};for(const table of ["AgentStep","AgentDecision","ResearchRevisionV3","ResearchCorrectionV3","ResearchExperimentV3","ResearchExperimentResultV3"]){const rows=db.prepare(`SELECT * FROM ${table} WHERE runId=? ORDER BY id`).all(base.run.id);extra[table]=rows.map(row=>({id:row.id,hash:sha(JSON.stringify(row))}));}
    const claimRows=db.prepare("SELECT * FROM ResearchClaimV3 WHERE runId=? ORDER BY id").all(base.run.id).map(({data,statement,...row})=>{void data;return {id:row.id,fixedHash:sha(JSON.stringify({...row,statement}))};});
    return {...base,extraHistory:extra,claimRows};
  }finally{db.close();}
}
/** Old review byte equality is intentionally NOT required here: the stronger
 * policy ledger proves that each replacement was archived and dispatched. */
export function assertTransitionHistory(before,after){
  ensure(before.run.id===after.run.id&&before.run.projectId===after.run.projectId&&before.run.objectiveHash===after.run.objectiveHash&&after.run.engineVersion===3&&after.run.revision===1&&!after.run.serverAdvance&&!after.run.purged,"TRANSITION_HISTORY_SCOPE_CHANGED");
  for(const table of ["ResearchUsage","ResearchPlan","ResearchTask","ResearchEvidence","ResearchProcessedEvidenceV3","ResearchSnapshot","ResearchEvaluation"]){const rows=new Map(after.hashes[table].map(r=>[r.id,r.hash]));ensure(before.hashes[table].every(r=>rows.get(r.id)===r.hash),`TRANSITION_HISTORY_CHANGED_${table}`);}
  for(const [table,old]of Object.entries(before.extraHistory)){const rows=new Map((after.extraHistory[table]||[]).map(r=>[r.id,r.hash]));ensure(old.every(r=>rows.get(r.id)===r.hash),`TRANSITION_HISTORY_CHANGED_${table}`);}
  const rows=new Map(after.claimRows.map(r=>[r.id,r.fixedHash]));ensure(before.claimRows.every(r=>rows.get(r.id)===r.fixedHash),"TRANSITION_CLAIM_ROW_IDENTITY_CHANGED");
}
export async function readParentArchives(source){
  const dir=path.join(source.directory,"review-audits"),index=await parse(path.join(dir,"audit-index.json")),expected=new Map(source.checkpoint.retainedReviews.map(r=>[`${r.claimId}:${r.citationIndex}`,r.hash])),latest=new Map();
  ensure(source.checkpoint.retainedReviews.length===127&&source.checkpoint.counts.ResearchEvaluation===4,"TRANSITION_PARENT_REGISTERED_COUNTS_CHANGED");
  for(const [file,hash]of Object.entries(index.files)){ensure(path.basename(file)===file&&await fileHash(path.join(dir,file))===hash,"TRANSITION_PARENT_ARCHIVE_CHANGED");const event=await parse(path.join(dir,file));if(event.type==="review-version"&&expected.get(event.key)===event.reviewHash){ensure(event.semanticModuleSha256===OLD_SHA&&event.projection.semanticPolicyRevision===OLD_POLICY,"TRANSITION_PARENT_POLICY_CHANGED");latest.set(event.key,{archive:{file,sha256:hash,parentDatabaseSha256:source.hashes.database},event});}}
  ensure(latest.size===expected.size,"TRANSITION_PARENT_PROOF_MISSING");return latest;
}
export function transitionLineage(manifest){return {batch:manifest.batch,caseId:"consumer",sourceBatch:SOURCE_BATCH,parentDatabaseSha256:manifest.sourceHashes.database,parentManifestSha256:manifest.sourceHashes.manifest,parentSourceHashesSha256:sha(JSON.stringify(manifest.sourceHashes))};}
export function parseArguments(args){
  const booleanFlags=new Set(["prepare","run","freeze-approved","execute-approved"]),valueFlags=new Set(["batch","case","source","timeout-ms","policy","endpoint","model","expected-source-sha256","expected-semantic-sha256"]),seen=new Set();
  for(const arg of args){const match=typeof arg==="string"?arg.match(/^--([a-z][a-z0-9-]*)(?:=(.*))?$/):null;ensure(match&&!seen.has(match[1]),"TRANSITION_UNKNOWN_OR_DUPLICATE_ARGUMENT");const [,key,value]=match;ensure(booleanFlags.has(key)?value===undefined:valueFlags.has(key)&&value!==undefined&&value.length>0,"TRANSITION_UNKNOWN_OR_DUPLICATE_ARGUMENT");seen.add(key);}
  const value=name=>args.find(a=>a.startsWith(`--${name}=`))?.slice(name.length+3),prepare=args.includes("--prepare"),run=args.includes("--run");
  ensure(prepare!==run&&value("case")==="consumer"&&value("source")===SOURCE_BATCH&&value("timeout-ms")==="300000"&&value("policy")===POLICY,"TRANSITION_EXPLICIT_SCOPE_REQUIRED");
  const target=targetConfig(value("endpoint"),value("model"));ensure(target.gatewayDeclaredModel==="gpt-5.5","TRANSITION_MODEL_CHANGED");const batch=value("batch");batchPath(batch);
  const sourceSha256=value("expected-source-sha256"),semanticModuleSha256=value("expected-semantic-sha256");
  if(prepare)ensure(!seen.has("execute-approved")&&args.includes("--freeze-approved")&&/^[a-f0-9]{64}$/.test(sourceSha256||"")&&/^[a-f0-9]{64}$/.test(semanticModuleSha256||"")&&semanticModuleSha256!==OLD_SHA,"TRANSITION_REVIEWED_FREEZE_HASH_REQUIRED");
  else ensure(!seen.has("freeze-approved")&&!seen.has("expected-source-sha256")&&!seen.has("expected-semantic-sha256")&&args.includes("--execute-approved"),"TRANSITION_EXECUTION_APPROVAL_REQUIRED");
  return {prepare,run,batch,target,sourceSha256,semanticModuleSha256};
}
export async function verifyTransitionRuntime(manifest){
  ensure(manifest.kind===KIND&&manifest.caseId==="consumer"&&manifest.sourceBatch===SOURCE_BATCH&&manifest.directory==="consumer-engine3"&&manifest.timeoutMs===TIMEOUT_MS&&manifest.semanticPolicy===POLICY&&manifest.oldSemanticPolicy===OLD_POLICY&&manifest.oldSemanticModuleSha256===OLD_SHA&&manifest.semanticModuleSha256!==OLD_SHA&&/^[a-f0-9]{64}$/.test(manifest.semanticModuleSha256)&&same(manifest.resumeBody,{})&&manifest.retryFailedTasks===false&&manifest.preparationApiCalls===0&&manifest.historicalArchivedUnits===127&&manifest.historicalEvaluations===4&&same(manifest.harnessFiles,await harnessHashes()),"TRANSITION_RUNTIME_CONTRACT_CHANGED");
  ensure(same(Object.keys(manifest.snapshotFiles).sort(),ROOT_FILES.slice().sort()),"TRANSITION_SNAPSHOT_FILES_CHANGED");
  const snapshot=await verifyRepairRuntime(manifest),source=await readFieldSource("consumer",manifest.sourceHashes);
  ensure(manifest.runId===source.checkpoint.run.id&&sameExecutionTarget(manifest.target,source.target)&&manifest.target.gatewayDeclaredModel==="gpt-5.5"&&manifest.parentSourceRoot===source.parentSourceRoot,"TRANSITION_RUNTIME_SCOPE_CHANGED");
  ensure(await fileHash(path.join(source.parentSourceRoot,SEMANTIC_MODULE))===OLD_SHA,"TRANSITION_OLD_VALIDATOR_CHANGED");
  ensure((await readFile(path.join(snapshot,SEMANTIC_MODULE),"utf8")).includes(`export const SEMANTIC_POLICY_REVISION = "${POLICY}"`),"TRANSITION_POLICY_NOT_REGISTERED");
  await readParentArchives(source);return {snapshot,source};
}
export async function recordTransitionLaunch(folder,manifest,launch,verify=()=>verifyTransitionRuntime(manifest)){
  let exitCode=null,launchFailure=null,verificationFailure=null;
  try{exitCode=await launch();}catch(error){launchFailure=safeFailure(error);}
  finally{try{await verify();}catch(error){verificationFailure=safeFailure(error);}await writeNew(path.join(folder,"child-results.json"),{kind:KIND,results:[{caseId:manifest.caseId,exitCode,...(launchFailure?{launchFailure}:{}),...(verificationFailure?{verificationFailure}:{})}],completedIsNotAccepted:true});}
  ensure(!launchFailure&&!verificationFailure,"TRANSITION_CHILD_LAUNCH_OR_VERIFICATION_FAILED");return exitCode;
}
export async function acquireWorkerAuthority(folder,manifest,launchId){
  ensure(path.resolve(folder)===batchPath(manifest.batch)&&manifest.snapshotRoot===path.join(path.resolve(folder),"snapshot"),"TRANSITION_WORKER_FOLDER_NOT_REGISTERED");
  const marker=await parse(path.join(folder,"execution-exclusive.json"));
  ensure(typeof launchId==="string"&&/^[a-f0-9-]{36}$/.test(launchId)&&marker.launchId===launchId&&marker.authority==="explicit --execute-approved"&&marker.sourceSha256===manifest.sourceSha256&&marker.semanticPolicy===POLICY&&marker.runId===manifest.runId&&marker.manifestSha256===await fileHash(path.join(folder,"manifest.json")),"TRANSITION_WORKER_NOT_AUTHORIZED_BY_LAUNCHER");
  const authoritySha256=await fileHash(path.join(folder,"execution-exclusive.json"));
  await writeNew(path.join(folder,"worker-exclusive.json"),{launchId,runId:manifest.runId,sourceSha256:manifest.sourceSha256,authoritySha256,startedAt:new Date().toISOString(),pid:process.pid});
  return {authoritySha256,workerSha256:await fileHash(path.join(folder,"worker-exclusive.json"))};
}
export async function main(args=process.argv.slice(2)){
  const options=parseArguments(args),folder=batchPath(options.batch);
  if(options.prepare){
    const disk=await diskPreflight(),source=await readFieldSource("consumer");await readParentArchives(source);
    ensure(await sourceDigest(root)===options.sourceSha256&&await fileHash(path.join(root,SEMANTIC_MODULE))===options.semanticModuleSha256&&sameExecutionTarget(options.target,source.target),"TRANSITION_REVIEWED_SOURCE_OR_TARGET_CHANGED");
    ensure((await readFile(path.join(root,SEMANTIC_MODULE),"utf8")).includes(`export const SEMANTIC_POLICY_REVISION = "${POLICY}"`),"TRANSITION_POLICY_NOT_REGISTERED");
    const dependencies=await dependencyFingerprint(),harnessFiles=await harnessHashes();await mkdir(folder);const snapshotRoot=path.join(folder,"snapshot");await mkdir(snapshotRoot);await mkdir(path.join(snapshotRoot,"prisma"));
    await cp(path.join(root,"src"),path.join(snapshotRoot,"src"),{recursive:true,errorOnExist:true,force:false});const snapshotFiles={};for(const file of ROOT_FILES){snapshotFiles[file]=await fileHash(path.join(root,file));await copyFile(path.join(root,file),path.join(snapshotRoot,file),constants.COPYFILE_EXCL);}
    ensure(await sourceDigest(root)===options.sourceSha256&&await sourceDigest(snapshotRoot)===options.sourceSha256,"TRANSITION_SOURCE_CHANGED_DURING_FREEZE");
    const directory="consumer-engine3",output=path.join(folder,directory);await mkdir(output);await copyFile(source.database,path.join(output,"research.db"),constants.COPYFILE_EXCL);ensure(await fileHash(path.join(output,"research.db"))===source.hashes.database,"TRANSITION_CLONE_CHANGED");
    const initial=inspectTransition(source.database);await writeNew(path.join(output,"original-checkpoint.json"),initial);
    const manifest={batch:options.batch,kind:KIND,sourceBatch:SOURCE_BATCH,caseId:"consumer",directory,runId:source.checkpoint.run.id,sourceHashes:source.hashes,parentSourceRoot:source.parentSourceRoot,previousFailure:source.metrics.failure,preparedAt:new Date().toISOString(),snapshotRoot,sourceSha256:options.sourceSha256,semanticModuleSha256:options.semanticModuleSha256,semanticPolicy:POLICY,oldSemanticModuleSha256:OLD_SHA,oldSemanticPolicy:OLD_POLICY,snapshotFiles,dependencies,harnessFiles,target:source.target,timeoutMs:TIMEOUT_MS,resumeBody:{},retryFailedTasks:false,disk,preparationApiCalls:0,historicalArchivedUnits:127,historicalEvaluations:4,
      scope:"Full repaired runtime; policy-transition continuation with mixed inherited history, NOT a fair same-configuration benchmark or semantic acceptance",history:"All historical old-policy reviews and canonical proofs archived at zero API calls; no old-policy cache reuse; subsequent replacements require matching dispatch and usage",costs:"Gateway cost unknown; historical usage retained by ID, never charged as new"};
    await writeNew(path.join(folder,"manifest.json"),manifest);await verifyTransitionRuntime(manifest);console.log(JSON.stringify({status:"prepared_no_api_calls",batch:options.batch,sourceSha256:options.sourceSha256,policy:POLICY}));return;
  }
  const manifest=await parse(path.join(folder,"manifest.json"));ensure(sameExecutionTarget(options.target,manifest.target),"TRANSITION_EXECUTION_TARGET_CHANGED");await diskPreflight();const {snapshot,source}=await verifyTransitionRuntime(manifest),output=path.join(folder,manifest.directory);
  ensure(await fileHash(path.join(output,"research.db"))===source.hashes.database,"TRANSITION_PREPARED_DATABASE_CHANGED");
  // Credentials are accessed ONLY after explicit run approval, never on import,
  // preparation, source verification, or any offline test.
  const env={...childEnvironment(process.env,manifest.target),RESEARCH_MODEL_TIMEOUT_MS:String(TIMEOUT_MS)};
  const launchId=randomUUID();await writeNew(path.join(folder,"execution-exclusive.json"),{startedAt:new Date().toISOString(),pid:process.pid,authority:"explicit --execute-approved",sourceSha256:manifest.sourceSha256,semanticPolicy:POLICY,launchId,runId:manifest.runId,manifestSha256:await fileHash(path.join(folder,"manifest.json"))});
  const exitCode=await recordTransitionLaunch(folder,manifest,()=>new Promise((resolve,reject)=>{const child=spawn(process.execPath,[path.join(root,"node_modules/vitest/vitest.mjs"),"run","--config",path.join(root,"scripts/policy-transition-continuation-v07.config.ts")],{cwd:root,env:{...env,NEED2CODE_POLICY_TRANSITION:"1",N2C_POLICY_TRANSITION_ROOT:snapshot,N2C_POLICY_TRANSITION_OUTPUT:output,N2C_POLICY_TRANSITION_LAUNCH_ID:launchId},windowsHide:true,stdio:"inherit"});child.on("error",reject);child.on("close",resolve);}));
  ensure(await stat(path.join(output,"metrics.json")).then(s=>s.isFile()).catch(()=>false),"TRANSITION_CHILD_MISSING_TERMINAL_METRICS");console.log(JSON.stringify({status:"transition_child_closed_not_quality_acceptance",exitCode,caseId:"consumer"}));if(exitCode!==0)process.exitCode=1;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))main().catch(error=>{console.error(JSON.stringify(safeFailure(error)));process.exitCode=1;});
