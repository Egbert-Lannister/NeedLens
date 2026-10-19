/** Explicit field-repair snapshot continuation. Preparation and verification never call APIs. */
import {mkdir,readFile,copyFile,cp,stat,statfs} from "node:fs/promises";
import {constants} from "node:fs";
import {spawn} from "node:child_process";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {isDeepStrictEqual} from "node:util";
import {root,home,owner,sha,fileHash,sourceDigest,inspectDatabase,targetConfig,childEnvironment,safeFailure} from "./continue-benchmark-v07.mjs";
import {readPassedProbe,verifyContinuationManifest,verifyImportedProvenance,captureStored} from "./continue-probe-v07.mjs";
import {validateMetrics,validateBridge,probeAccounting,verifyFileHashes} from "./summarize-probe-continuation-v07.mjs";
import {verifyAuditLedger} from "./summarize-versioned-repair-v07.mjs";
import {assertVersionedHistory} from "./versioned-repair-continuation-v07.mjs";
import {dependencyFingerprint,verifyRepairRuntime,SEMANTIC_MODULE,assertSavedReviewCache} from "./repair-provider-continuation-v07.mjs";
import {VersionedReviewAudit,SEMANTIC_SHA,POLICY} from "./versioned-review-audit-v07.mjs";
import {batchPath,writeNew} from "./replay-evaluation-v07.mjs";
export {root,home,owner,sha,fileHash,sourceDigest,captureStored,assertVersionedHistory,assertSavedReviewCache};
export const KIND="field_repair_snapshot_continuation",SOURCE_BATCH="probe-full-continuation-20261003-r1",TIMEOUT_MS=300000;
const parse=async file=>JSON.parse(await readFile(file,"utf8")),same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const ensure=(value,code)=>{if(!value)throw Object.assign(Error(code),{code});};
const HARNESS=["field-repair-continuation-v07.mjs","field-repair-continuation-v07.config.ts","field-repair-continuation-v07.worker.test.ts","continue-probe-v07.mjs","continue-benchmark-v07.mjs","summarize-probe-continuation-v07.mjs","summarize-versioned-repair-v07.mjs","summarize-provider-continuation-v07.mjs","versioned-review-audit-v07.mjs","repair-provider-continuation-v07.mjs","versioned-repair-continuation-v07.mjs","replay-evaluation-v07.mjs"];
const harnessHashes=async()=>Object.fromEntries(await Promise.all(HARNESS.map(async name=>[name,await fileHash(path.join(root,"scripts",name))])));
/** Only the active parent's writer may briefly truncate this one mutable file. */
export async function readActiveParentChildren({readText=()=>readFile(path.join(home,SOURCE_BATCH,"child-results.json"),"utf8"),wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))}={}) {
  for(let attempt=0;attempt<3;attempt++)try{return JSON.parse(await readText());}catch(error){if(!(error instanceof SyntaxError) || attempt===2)throw error;await wait(100);}
}
/** Use precisely the controller's Prisma query shape, including unspecified tie order. */
export async function fieldControllerInput(db,runId,modules) {
  const row=await db.validationRun.findUniqueOrThrow({where:{id:runId}}),state=JSON.parse(row.researchState),scope={runId:row.id,revision:state.revision};
  const [plan,originals,claims]=await Promise.all([
    db.researchPlan.findFirstOrThrow({where:scope,orderBy:{version:"desc"}}),
    db.researchEvidence.findMany({where:scope}),
    db.researchClaimV3.findMany({where:scope,orderBy:{createdAt:"asc"}}),
  ]);
  return {plan:JSON.parse(plan.data),evidence:modules.evidence.readEvidence(originals).filter(e=>!modules.types.isExcluded(e)),claims:claims.map(c=>({...JSON.parse(c.data),id:c.id})),corrections:state.corrections};
}
export function assertFieldControllerSelection(stored,controller,semantic) {
  ensure(isDeepStrictEqual(stored,controller),"FIELD_CONTROLLER_INPUT_ORDER_MISMATCH");
  const selected=input=>semantic.selectSemanticReviewBatch(input).map(u=>({key:`${u.claim.id}:${u.citationIndex}`,fingerprint:u.fingerprint,reviewed:Boolean(u.review)}));
  ensure(isDeepStrictEqual(selected(stored),selected(controller)),"FIELD_CONTROLLER_SELECTION_MISMATCH");
}
export function assertDiskCapacity(freeBytes){ensure(BigInt(freeBytes)>=1024n**3n,"FIELD_REPAIR_REQUIRES_ONE_GIB_FREE");}
export async function diskPreflight(){const info=await statfs(root,{bigint:true});assertDiskCapacity(info.bavail*info.bsize);return {minimumBytes:1073741824,observedFreeBytes:Number(info.bavail*info.bsize)};}
export function sameExecutionTarget(a,b){return ["endpoint","adapter","gatewayDeclaredModel","adapterModelLabel"].every(key=>a?.[key]===b?.[key]);}
export function closedSourceChild(children,caseId) {
  ensure(children.kind==="passed_probe_full_continuation" && Array.isArray(children.results),"FIELD_PARENT_CHILD_KIND_MISMATCH");
  const entries=children.results.filter(c=>c.caseId===caseId);ensure(entries.length===1 && entries[0].exitCode===1,"FIELD_PARENT_NOT_CLOSED_FAILURE");
  return entries[0]; // Other entries may still be appended; never hash the whole file.
}
export function assertFieldSource({caseId,metrics,expectedFinal,current,child}) {
  ensure(caseId==="consumer" && metrics.caseId===caseId && metrics.kind==="passed_probe_full_continuation" && metrics.status==="failed_not_accepted" && !metrics.integrityFailure && child.caseId===caseId && child.exitCode===1,"FIELD_SOURCE_NOT_REGISTERED_CLOSED_FAILURE");
  const run=current.run;
  ensure(same(current,expectedFinal) && run.status==="failed" && run.stage==="evaluating" && run.engineVersion===3 && run.revision===1 && !run.serverAdvance && run.leaseToken===null && run.leaseUntil===null && !run.purged && current.approvedPlans>0 && !current.taskStatuses.pending && !current.taskStatuses.running,"FIELD_SOURCE_NOT_QUIESCENT_EVALUATION");
  ensure(metrics.stage===run.stage && metrics.runStatus===run.status && metrics.model==="openai/gpt-5.5" && metrics.gatewayDeclaredModel==="gpt-5.5","FIELD_SOURCE_MODEL_OR_STAGE_MISMATCH");
}

/** Verify one closed arm, even while sibling children keep running. */
export async function readFieldSource(caseId,expectedHashes) {
  ensure(caseId==="consumer","UNREGISTERED_FIELD_REPAIR_CASE");
  const folder=path.join(home,SOURCE_BATCH),directory=path.join(folder,`${caseId}-engine3`),manifest=await parse(path.join(folder,"manifest.json"));
  ensure(manifest.batch===SOURCE_BATCH,"FIELD_SOURCE_BATCH_CHANGED");await verifyContinuationManifest(manifest);
  const arm=manifest.arms.find(a=>a.caseId===caseId),parent=await readPassedProbe(caseId,arm?.sourceHashes),child=closedSourceChild(await readActiveParentChildren(),caseId);
  const artifacts={};for(const name of ["research.db","original-checkpoint.json","metrics.json","final-checkpoint.json","new-usage.json","probe-import.json","parent-audit-index.json"]){const file=path.join(directory,name);artifacts[file]=await fileHash(file);}
  const database=path.join(directory,"research.db");for(const suffix of ["-wal","-journal"])ensure(!await stat(database+suffix).then(s=>s.size>0).catch(error=>{if(error.code==="ENOENT")return false;throw error;}),"FIELD_SOURCE_JOURNAL_ACTIVE");
  const metrics=await parse(path.join(directory,"metrics.json")),checkpoint=inspectDatabase(database),final=await parse(path.join(directory,"final-checkpoint.json")),initial=await parse(path.join(directory,"original-checkpoint.json")),bridge=await parse(path.join(directory,"probe-import.json"));
  assertFieldSource({caseId,metrics,expectedFinal:final,current:checkpoint,child});validateMetrics({manifest,arm,metrics,final,source:parent});validateBridge({manifest,arm,source:parent,bridge});
  ensure(same(initial,parent.checkpoint) && artifacts[database]===metrics.finalDatabaseSha256 && artifacts[path.join(directory,"probe-import.json")]===metrics.probeImportSha256,"FIELD_SOURCE_CHECKPOINT_OR_BRIDGE_CHANGED");assertVersionedHistory(initial,final);
  const oldIds=new Set(initial.usage.map(u=>u.id)),newRows=final.usage.filter(u=>!oldIds.has(u.id));ensure(same(newRows,await parse(path.join(directory,"new-usage.json"))),"FIELD_SOURCE_USAGE_CHANGED");
  const accounting=probeAccounting({parent:parent.parent.checkpoint,passed:initial,final,metrics,probeUsage:parent.newUsage});
  const audit=await verifyAuditLedger(path.join(directory,"review-audits"),{...parent.parent.auditOptions,closure:metrics.auditClosure,finalReviews:final.retainedReviews,expectedSummary:metrics.audit});ensure(same(audit,metrics.ledgerChecks),"FIELD_SOURCE_LEDGER_CHANGED");
  await verifyImportedProvenance(directory,parent,bridge,metrics.auditClosure);
  const indexFile=path.join(directory,"review-audits","audit-index.json"),index=await parse(indexFile);artifacts[indexFile]=metrics.auditClosure.sha256;
  for(const [name,hash] of Object.entries(index.files))artifacts[path.join(directory,"review-audits",name)]=hash;
  const hashes={database:artifacts[database],manifest:await fileHash(path.join(folder,"manifest.json")),closedChildEntry:sha(JSON.stringify(child)),artifacts:Object.fromEntries(Object.entries(artifacts).map(([file,hash])=>[path.relative(directory,file).replaceAll("\\","/"),hash])),parent:parent.hashes};
  ensure(!expectedHashes || same(expectedHashes,hashes),"FIELD_SOURCE_HASHES_CHANGED");
  await verifyFileHashes(artifacts);ensure(same(child,closedSourceChild(await readActiveParentChildren(),caseId)),"FIELD_SOURCE_CLOSED_CHILD_CHANGED");
  ensure(await fileHash(path.join(folder,"manifest.json"))===hashes.manifest,"FIELD_SOURCE_MANIFEST_CHANGED");
  return {caseId,directory,database,checkpoint,hashes,target:manifest.target,parentSourceRoot:parent.sourceRoot,metrics,accounting,audit};
}

export class FieldRepairAudit extends VersionedReviewAudit {
  constructor(directory,semantic,lineage,execution){super(directory,semantic,lineage);this.execution=execution;}
  append(type,payload){return super.append(type,{...payload,execution:structuredClone(this.execution)});}
}
export function fieldLineage(manifest){return {batch:manifest.batch,caseId:manifest.caseId,sourceHashes:{database:manifest.sourceHashes.database,manifest:manifest.sourceHashes.manifest,closedChildEntry:manifest.sourceHashes.closedChildEntry,sourceDigest:sha(JSON.stringify(manifest.sourceHashes))}};}
export function seedExecution(manifest){return {kind:"historical_valid_review_seed",apiCallsBySeed:0,parentBatch:SOURCE_BATCH,parentSourceDigest:sha(JSON.stringify(manifest.sourceHashes))};}
export function liveExecution(manifest){return {kind:"live_field_repair_continuation",batch:manifest.batch,caseId:manifest.caseId,model:manifest.target.adapterModelLabel};}
export async function verifyFieldLedger(directory,manifest,initial,final,closure,summary,seedProof) {
  const lineage=fieldLineage(manifest);
  const result=await verifyAuditLedger(directory,{lineage,closure,initialReviews:initial.retainedReviews,finalReviews:final.retainedReviews,expectedSummary:summary});
  ensure(seedProof.apiCallsBySeed===0 && seedProof.seedFiles===initial.retainedReviews.length && seedProof.retainedValidUnits===initial.retainedReviews.length && seedProof.pendingUnits===0 && seedProof.selectedUnits===0 && seedProof.semanticModuleSha256===SEMANTIC_SHA && seedProof.semanticPolicy===POLICY && same(seedProof.parentSourceHashes,manifest.sourceHashes),"FIELD_SEED_PROOF_CHANGED");
  const index=await parse(path.join(directory,"audit-index.json")),seedReviews=new Map(initial.retainedReviews.map(r=>[`${r.claimId}:${r.citationIndex}`,r.hash]));
  for(const [name,hash] of Object.entries(index.files)) {
    const event=await parse(path.join(directory,name)),number=Number(name.split("-")[0]);
    if(number<=seedProof.seedFiles){ensure(event.type==="review-version" && event.origin==="source-current-valid" && same(event.execution,seedExecution(manifest)) && seedReviews.get(event.key)===event.reviewHash && seedProof.files[name]===hash,"FIELD_SEED_EVENT_CHANGED");seedReviews.delete(event.key);}
    else ensure(same(event.execution,liveExecution(manifest)),"FIELD_LIVE_EVENT_PROVENANCE_CHANGED");
  }
  ensure(seedReviews.size===0 && Object.keys(seedProof.files).length===seedProof.seedFiles,"FIELD_SEED_HISTORY_MISSING");
  return {...result,historicalSeedApiCalls:0,newLedgerDoesNotReplaceParent:true};
}
export async function verifyFieldRuntime(manifest) {
  ensure(manifest.kind===KIND && manifest.sourceBatch===SOURCE_BATCH && manifest.caseId==="consumer" && manifest.directory===`${manifest.caseId}-engine3` && manifest.timeoutMs===TIMEOUT_MS && manifest.semanticModuleSha256===SEMANTIC_SHA && manifest.semanticPolicy===POLICY && same(manifest.resumeBody,{}) && manifest.retryFailedTasks===false && same(manifest.harnessFiles,await harnessHashes()),"FIELD_RUNTIME_CONTRACT_CHANGED");
  const snapshot=await verifyRepairRuntime(manifest),source=await readFieldSource(manifest.caseId,manifest.sourceHashes);
  ensure(manifest.runId===source.checkpoint.run.id && sameExecutionTarget(manifest.target,source.target) && manifest.target.gatewayDeclaredModel==="gpt-5.5","FIELD_RUNTIME_SCOPE_CHANGED");
  return {snapshot,source};
}
/** Persist safe launch failure before final verification, even when spawn itself throws. */
export async function recordFieldChildLaunch(folder,manifest,launch,verify=()=>verifyFieldRuntime(manifest)) {
  let exitCode=null,launchFailure=null;
  try{exitCode=await launch();}catch(error){launchFailure=safeFailure(error);}
  finally{await writeNew(path.join(folder,"child-results.json"),{kind:KIND,results:[{caseId:manifest.caseId,exitCode,...(launchFailure?{launchFailure}:{})}],completedIsNotAccepted:true});await verify();}
  ensure(!launchFailure,"FIELD_CHILD_LAUNCH_FAILED");return exitCode;
}

export async function main(args=process.argv.slice(2)) {
  const value=name=>args.find(a=>a.startsWith(`--${name}=`))?.slice(name.length+3),batch=value("batch"),folder=batchPath(batch),target=targetConfig(value("endpoint"),value("model"));
  ensure(args.includes("--prepare")!==args.includes("--run") && value("case")==="consumer" && value("source")===SOURCE_BATCH && value("timeout-ms")==="300000","EXPLICIT_FIELD_CONTINUATION_SCOPE_REQUIRED");
  if(args.includes("--prepare")) {
    ensure(args.includes("--freeze-approved") && /^[a-f0-9]{64}$/.test(value("expected-source-sha256") || ""),"EXPLICIT_STOP_EDITING_AND_REVIEWED_SOURCE_HASH_REQUIRED");
    const disk=await diskPreflight(),source=await readFieldSource("consumer"),sourceSha256=await sourceDigest(root);
    ensure(sourceSha256===value("expected-source-sha256") && sameExecutionTarget(target,source.target),"FIELD_PREPARE_REVIEWED_SOURCE_OR_TARGET_CHANGED");
    ensure(await fileHash(path.join(root,SEMANTIC_MODULE))===SEMANTIC_SHA,"FIELD_SEMANTIC_MODULE_CHANGED");
    const dependencies=await dependencyFingerprint(),harnessFiles=await harnessHashes();await mkdir(folder);const snapshotRoot=path.join(folder,"snapshot");await mkdir(snapshotRoot);await mkdir(path.join(snapshotRoot,"prisma"));
    await cp(path.join(root,"src"),path.join(snapshotRoot,"src"),{recursive:true,errorOnExist:true,force:false});const snapshotFiles={};
    for(const file of ["prisma/schema.prisma","package.json","package-lock.json","tsconfig.json"]){snapshotFiles[file]=await fileHash(path.join(root,file));await copyFile(path.join(root,file),path.join(snapshotRoot,file),constants.COPYFILE_EXCL);}
    ensure(await sourceDigest(root)===sourceSha256 && await sourceDigest(snapshotRoot)===sourceSha256,"FIELD_SOURCE_CHANGED_DURING_FREEZE");
    const directory="consumer-engine3",output=path.join(folder,directory);await mkdir(output);await copyFile(source.database,path.join(output,"research.db"),constants.COPYFILE_EXCL);ensure(await fileHash(path.join(output,"research.db"))===source.hashes.database,"FIELD_CLONE_CHANGED");await writeNew(path.join(output,"original-checkpoint.json"),source.checkpoint);
    const manifest={batch,kind:KIND,sourceBatch:SOURCE_BATCH,caseId:"consumer",directory,runId:source.checkpoint.run.id,sourceHashes:source.hashes,parentSourceRoot:source.parentSourceRoot,previousFailure:source.metrics.failure,retainedReviewUnits:source.checkpoint.retainedReviews.length,preparedAt:new Date().toISOString(),snapshotRoot,sourceSha256,semanticModuleSha256:SEMANTIC_SHA,semanticPolicy:POLICY,snapshotFiles,dependencies,harnessFiles,target:source.target,timeoutMs:TIMEOUT_MS,resumeBody:{},retryFailedTasks:false,disk,history:"Original parent ledger remains intact and hash-linked; current valid reviews seeded without API calls, new events have explicit live provenance",scope:"Same gateway/model, repaired source, mixed inherited history; no fair same-configuration or semantic acceptance claim",costs:"Unknown gateway prices; old usage IDs retained, seed makes zero calls"};
    await writeNew(path.join(folder,"manifest.json"),manifest);await verifyFieldRuntime(manifest);console.log(JSON.stringify({status:"prepared_no_api_calls",batch,sourceSha256,retainedReviewUnits:manifest.retainedReviewUnits}));return;
  }
  const manifest=await parse(path.join(folder,"manifest.json"));ensure(sameExecutionTarget(target,manifest.target),"FIELD_EXECUTION_TARGET_CHANGED");await diskPreflight();const {snapshot,source}=await verifyFieldRuntime(manifest),output=path.join(folder,manifest.directory);
  ensure(await fileHash(path.join(output,"research.db"))===source.hashes.database,"FIELD_PREPARED_DATABASE_CHANGED");const env={...childEnvironment(process.env,manifest.target),RESEARCH_MODEL_TIMEOUT_MS:String(TIMEOUT_MS)};
  await writeNew(path.join(folder,"execution-exclusive.json"),{startedAt:new Date().toISOString(),pid:process.pid});
  const exitCode=await recordFieldChildLaunch(folder,manifest,()=>new Promise((resolve,reject)=>{const child=spawn(process.execPath,[path.join(root,"node_modules/vitest/vitest.mjs"),"run","--config",path.join(root,"scripts/field-repair-continuation-v07.config.ts")],{cwd:root,env:{...env,NEED2CODE_FIELD_REPAIR:"1",N2C_FIELD_REPAIR_ROOT:snapshot,N2C_FIELD_REPAIR_OUTPUT:output},windowsHide:true,stdio:"inherit"});child.on("error",reject);child.on("close",resolve);}));
  ensure(await stat(path.join(output,"metrics.json")).then(s=>s.isFile()).catch(()=>false),"FIELD_CHILD_MISSING_TERMINAL_METRICS");
  console.log(JSON.stringify({status:"field_child_closed_not_quality_acceptance",caseId:manifest.caseId,exitCode}));
}
if(process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url))main().catch(error=>{console.error(JSON.stringify(safeFailure(error)));process.exitCode=1;});
