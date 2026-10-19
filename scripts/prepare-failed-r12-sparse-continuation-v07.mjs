/** Fixed R12 -> R13 offline continuation. Only exclusive child-file creation;
 * no parent mutation, credentials, network, model calls or automatic execution. */
import { constants } from "node:fs";
import { copyFile,cp,lstat,mkdir,readFile,readdir,realpath,stat } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { isDeepStrictEqual as same } from "node:util";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ROOT,KIND,TARGET,OWNER,FIXTURES,SOURCES,objectiveFor,assertPlanScope,ensure,sha,fileHash,treeDigest,verifyPrepared,writeNew,safeFailure } from "./current-agent-acceptance-v07.mjs";
import { HARNESS,SNAPSHOT_FILES,dependencyFingerprint,migrationContract } from "./prepare-current-agent-continuation-v07.mjs";
import { assertSnapshotConfigurationUnchanged } from "./prepare-failed-r7-sparse-continuation-v07.mjs";
import { PROTECTED_TABLES } from "./continue-failed-r8-sparse-v07.mjs";
import { PIN as R11,PROTOCOL as R11_PROTOCOL,ORPHAN,inspectFailure as inspectR11,copyExactClosedDatabase,assertDatabaseState as assertR11DatabaseState,assertOrphanSummary } from "./prepare-failed-r11-sparse-continuation-v07.mjs";

export const PROTOCOL="explicit_failed_r12_sparse_byte_exact_continuation_v1";
export const BACKUP=Object.freeze({path:"prisma/backups/verification/current-pre-resume-20261015-r12/sparse.db",sha256:"b1f895528940a18ddda8a7e8651e5a640012ad630e15396b78342ed6f3a6c0cc",method:"Independent exclusive byte copy of the naturally closed failed R12 database"});
export const PIN=Object.freeze({batch:"current-production-20261015-r12",destination:"current-production-20261015-r13",caseId:"sparse",sourceSha256:"db485730bd2d3e66edef468b6bd9c551f83533691137a9bedf337a344a4b0931",manifestSha256:"ca11033ee1eb3a81d375328eedd9616dfe1957ef3425552c01ca68b2ae9b022e",identitySha256:"d333bc87bb222c0fd723618b9ae7718e9c388342e799e46e8c1778c92390c61d",databaseSha256:BACKUP.sha256,protectedTablesSha256:"941621c5c561cdb12669515562d0377a6734c0ad40dafbaaf363cd4b9cbab723",failedStepsSha256:"0ff4fd5f0d6e61f122caffce78d672d86ec488998eeab95073f435f5a0192006",errorSha256:"a7d18ddd705b35d032c9131109c31f0f85a96bee4a6b0759f2ee802425b1a11e",runId:R11.runId,projectId:R11.projectId,execution:"2026-10-15T08-52-09-880Z-6ec7f0ef",closedAt:"2026-10-15T08:55:09.585Z",ownerPid:37816,childPid:42828,executionTreeSha256:"294175d177719aaf70b58c0ece95a210f13c97d40cf912df87bb5ea03c503038",armTreeSha256:"fc1c25524a5de338f9a3c74079ed7cec6d7a1f6b737a0634c085eaa4ab2dda4d"});
export const CALLS=Object.freeze([
  {number:1,requestSha256:"25109bea21ab25cf45a9fbcf447bbdd9e926f4bf3dbbdc891c2842af169ca92a",responseSha256:"31d886711187d611fd67db848a980ff4e32d2cd146eeee171aa71be432c3fb52"},
  {number:2,requestSha256:"fc93faaf5c80e13dd6fc5c5dde128db2d59532b49f041f634a1216a9ed202e72",responseSha256:"c6f8113f6e51a2d6ba16ba67c3d5f57703e1480fc4f18b696835f2d4be5db5ec"},
]);
const HOME=path.join(ROOT,"prisma/backups/verification/bench-v07");
const hash=v=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
const exists=async file=>stat(file).then(()=>true).catch(e=>{if(e.code==="ENOENT")return false;throw e;});
const json=async file=>JSON.parse(await readFile(file,"utf8"));
const exact=async file=>{const s=await lstat(file);ensure(!s.isSymbolicLink()&&(await realpath(file)).toLowerCase()===path.resolve(file).toLowerCase(),"R12_PATH_ALIAS");if(s.isFile())ensure(s.nlink===1,"R12_HARDLINK_FORBIDDEN");return file;};
const alive=pid=>{ensure(Number.isSafeInteger(pid)&&pid>0,"R12_PID_MISSING");try{process.kill(pid,0);return true;}catch(e){return e.code!=="ESRCH";}};
export function argumentsFor(args){
  if(same(args,["--inspect"]))return {mode:"inspect"};const values={},flags=new Set();
  for(const arg of args){const m=/^--([a-z][a-z0-9-]*)(?:=(.*))?$/.exec(arg);ensure(m&&!flags.has(m[1]),"R12_ARGUMENT_INVALID");flags.add(m[1]);if(["prepare","prepare-authorized"].includes(m[1]))ensure(m[2]===undefined,"R12_FLAG_VALUE");else{ensure(["parent","batch","case","execution","expected-source-sha256","backup"].includes(m[1])&&m[2],"R12_ARGUMENT_UNKNOWN");values[m[1]]=m[2];}}
  ensure(args.length===8&&flags.has("prepare")&&flags.has("prepare-authorized"),"R12_EXPLICIT_OFFLINE_PREPARE_REQUIRED");
  ensure(values.parent===PIN.batch&&values.batch===PIN.destination&&values.case==="sparse"&&values.execution===PIN.execution,"R12_FIXED_SCOPE_REQUIRED");
  ensure(hash(values["expected-source-sha256"])&&values["expected-source-sha256"]!==PIN.sourceSha256,"R12_NEW_SOURCE_PIN_REQUIRED");ensure(values.backup===BACKUP.path,"R12_FIXED_BACKUP_REQUIRED");
  return {mode:"prepare",sourceSha256:values["expected-source-sha256"],backup:BACKUP.path};
}
export function assertManifest(m){
  ensure(m.kind===KIND&&m.batch===PIN.batch&&m.sourceSha256===PIN.sourceSha256&&same(m.target,TARGET)&&m.qualityAcceptance===false&&m.humanReview==="not_performed"&&m.arms?.length===1&&m.arms[0].caseId==="sparse"&&m.arms[0].directory==="sparse-engine3"&&m.arms[0].objectiveSha256===sha(objectiveFor("sparse")),"R12_MANIFEST_SCOPE");
  ensure(m.researchOrigin==="repaired_failure_continuation"&&m.freshResearch===false&&m.fairThreeEngineComparison===false&&m.continuationProtocol===R11_PROTOCOL&&m.continuationFrom?.batch===R11.batch&&m.continuationFrom.sourceSha256===R11.sourceSha256&&m.continuationFrom.manifestSha256===R11.manifestSha256&&m.continuationFrom.identitySha256===R11.identitySha256&&m.continuationFrom.databaseSha256===R11.databaseSha256,"R12_ANCESTRY_MISMATCH");
  ensure(same(Object.keys(m.harness).sort(),[...HARNESS].sort())&&same(Object.keys(m.snapshotFiles).sort(),[...SNAPSHOT_FILES].sort()),"R12_INCOMPLETE_FROZEN_CONTRACT");
}
export function assertTerminal({metrics,run,result,owner,child,ownerAlive,childAlive}){
  ensure(owner?.execution===PIN.execution&&owner.pid===PIN.ownerPid&&child?.pid===PIN.childPid&&!ownerAlive&&!childAlive,"R12_REGISTERED_PROCESS_NOT_DEAD");
  ensure(result?.caseId==="sparse"&&result.execution===PIN.execution&&result.exitCode===1&&result.signal===null&&!result.spawnFailure&&result.closedAt===PIN.closedAt,"R12_NATURAL_FAILURE_REQUIRED");
  ensure(metrics?.kind===KIND&&metrics.caseId==="sparse"&&metrics.engine===3&&metrics.status==="failed_not_accepted"&&metrics.failure?.code==="RESEARCH_STAGE_FAILED"&&metrics.sourceSha256===PIN.sourceSha256&&metrics.sourceSnapshotUnchanged===true&&metrics.qualityAcceptance===false&&metrics.humanReview==="not_performed"&&metrics.reportsEditedByHarness===false&&same(metrics.gateway,TARGET)&&metrics.physicalRequestsThisExecution===2&&metrics.unknownUsageRequests===0&&metrics.stage==="evaluating","R12_FAILED_METRICS_CHANGED");
  ensure(run?.id===PIN.runId&&run.project_id===PIN.projectId&&metrics.runId===PIN.runId&&metrics.projectId===PIN.projectId&&run.status==="failed"&&run.current_stage==="evaluating"&&run.engine_version===3&&run.server_advance===false&&run.objective===objectiveFor("sparse")&&typeof run.error==="string"&&sha(run.error)===PIN.errorSha256,"R12_FAILED_RUN_CHANGED");
}
export function assertInheritedRows(before,after){
  for(const table of PROTECTED_TABLES){const current=new Map(after[table].map(r=>[r.id,JSON.stringify(r)]));ensure(before[table].every(row=>current.get(row.id)===JSON.stringify(row)),"R12_INHERITED_ROW_CHANGED");}
}
function publicMetadata(value,depth=0){if(depth>20)return false;if(!value||typeof value!=="object")return true;return Object.entries(value).every(([key,child])=>!(/private|memory|shared|import|survey|interview/i.test(key)&&![false,null,undefined,""].includes(child)&&!(Array.isArray(child)&&child.length===0))&&!(/scope|access|visibility/i.test(key)&&typeof child==="string"&&/private|restricted|owner.only|internal.only/i.test(child))&&publicMetadata(child,depth+1));}
async function checkpoint(database,snapshot,error,ancestorDatabase){
  await exact(database);ensure(await fileHash(database)===PIN.databaseSha256,"R12_DATABASE_PIN");for(const suffix of ["-wal","-shm","-journal"])ensure(!await exists(database+suffix),"R12_DATABASE_SIDECAR");
  const raw=await readFile(database);ensure(raw.subarray(0,16).toString("binary")==="SQLite format 3\0"&&raw[18]===1&&raw[19]===1,"R12_CLOSED_ROLLBACK_REQUIRED");
  const contract=await migrationContract(snapshot),db=new DatabaseSync(database,{readOnly:true});let proof;
  try{
    ensure(db.prepare("PRAGMA quick_check").all().every(r=>r.quick_check==="ok")&&db.prepare("PRAGMA foreign_key_check").all().length===0,"R12_DATABASE_INTEGRITY");
    const migrations=db.prepare("SELECT migration_name,checksum,finished_at,rolled_back_at FROM _prisma_migrations ORDER BY migration_name").all(),schema=db.prepare("SELECT type,name,tbl_name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' AND name <> '_prisma_migrations' ORDER BY type,name").all().map(r=>({...r}));
    ensure(migrations.length===contract.migrations.length&&migrations.every((m,i)=>m.migration_name===contract.migrations[i].name&&m.checksum===contract.migrations[i].checksum&&m.finished_at!==null&&m.rolled_back_at===null)&&sha(JSON.stringify(schema))===contract.schemaSha256,"R12_SCHEMA_MIGRATIONS");
    ensure(["User","Project","ValidationRun"].every(t=>db.prepare(`SELECT count(*) n FROM ${t}`).get().n===1),"R12_SINGLE_FIXTURE_REQUIRED");
    const user=db.prepare("SELECT * FROM User").get(),project=db.prepare("SELECT * FROM Project").get(),row=db.prepare("SELECT r.*,p.userId FROM ValidationRun r JOIN Project p ON p.id=r.projectId").get();
    const state=assertR11DatabaseState(row,error);ensure(sha(row.error)===PIN.errorSha256,"R12_ERROR_CHANGED");
    ensure(user.id===OWNER&&!user.llmApiKey&&!user.tavilyApiKey&&!user.firecrawlApiKey&&!user.githubToken&&project.ideaDescription===objectiveFor("sparse")&&project.targetUsers===FIXTURES.sparse.audience,"R12_OWNER_CREDENTIAL_OR_SCOPE");
    const plan=db.prepare("SELECT * FROM ResearchPlan WHERE runId=? AND revision=1 AND version=1").get(PIN.runId);ensure(plan?.approvedAt,"R12_PLAN_APPROVAL_REQUIRED");assertPlanScope(JSON.parse(plan.data));
    for(const t of ["Survey","ImportedResponseFile","ResearchGroupMembership","ResearchMemoryGrant","ResearchMemoryUsage"])ensure(db.prepare(`SELECT count(*) n FROM ${t}`).get().n===0,"R12_PRIVATE_MATERIAL_FORBIDDEN");
    const evidence=db.prepare("SELECT runId,sourceId,kind,data FROM ResearchEvidence").all();ensure(evidence.length===78&&evidence.every(e=>e.runId===PIN.runId&&[...SOURCES,"web"].includes(e.sourceId)&&e.sourceId!=="github"&&!["manual","survey"].includes(e.kind)&&publicMetadata(JSON.parse(e.data).metadata)&&!JSON.parse(e.data).metadata?.userAttested),"R12_PUBLIC_EVIDENCE_REQUIRED");
    const rows=Object.fromEntries(PROTECTED_TABLES.map(t=>[t,db.prepare(`SELECT * FROM ${t} ORDER BY id`).all()]));
    const protectedTables=Object.fromEntries(PROTECTED_TABLES.map(t=>[t,{rows:rows[t].length,sha256:sha(JSON.stringify(rows[t]))}]));ensure(sha(JSON.stringify(protectedTables))===PIN.protectedTablesSha256,"R12_PROTECTED_HISTORY_CHANGED");
    const failed=db.prepare("SELECT * FROM AgentStep WHERE status='failed' ORDER BY sequence").all();ensure(sha(JSON.stringify(failed))===PIN.failedStepsSha256&&same(failed.map(r=>r.sequence),[261,262,264,276,375,387,545,546])&&failed.at(-1).error===row.error,"R12_FAILED_HISTORY_CHANGED");
    const orphan=db.prepare("SELECT * FROM AgentStep WHERE status='running' ORDER BY sequence").all(),orphanSummary={count:orphan.length,sha256:sha(JSON.stringify(orphan)),ids:orphan.map(s=>s.id),sequences:orphan.map(s=>s.sequence)};assertOrphanSummary(orphanSummary);
    // Every inherited protected row is exact; only additional records may exist.
    const previous=new DatabaseSync(ancestorDatabase,{readOnly:true});try{assertInheritedRows(Object.fromEntries(PROTECTED_TABLES.map(t=>[t,previous.prepare(`SELECT * FROM ${t} ORDER BY id`).all()])),rows);}finally{previous.close();}
    proof={runId:PIN.runId,projectId:PIN.projectId,owner:OWNER,caseId:"sparse",status:"failed",stage:"evaluating",revision:1,round:state.round,planVersion:1,evidenceRecords:evidence.length,githubInventory:[],databaseSha256:PIN.databaseSha256,schemaSha256:contract.schemaSha256,protectedTables,failedStepCount:failed.length,historicalUnresolvedStep:{...ORPHAN,...orphanSummary},errorSha256:PIN.errorSha256,claimsValidity:"not_assumed_new_controller_revalidates_reuse",historicalUsage:"retained_not_new_execution_cost"};
  }finally{db.close();}
  ensure(await fileHash(database)===PIN.databaseSha256&&await fileHash(ancestorDatabase)===R11.databaseSha256,"R12_DATABASE_CHANGED_DURING_READ");return proof;
}
async function inspectCalls(out){
  const dir=path.join(out,"calls"),names=await readdir(dir);ensure(same(names.sort(),CALLS.flatMap(c=>["started.json","request.json","finished.json","response.raw.json"].map(s=>`${String(c.number).padStart(6,"0")}.${s}`)).sort()),"R12_CALL_SET_CHANGED");
  const proof=[];for(const pin of CALLS){const prefix=path.join(dir,String(pin.number).padStart(6,"0")),started=await json(await exact(prefix+".started.json")),finished=await json(await exact(prefix+".finished.json")),request=await readFile(await exact(prefix+".request.json")),response=await readFile(await exact(prefix+".response.raw.json"));
    ensure(sha(request)===pin.requestSha256&&sha(response)===pin.responseSha256&&started.number===pin.number&&started.purpose==="research_v3_evaluation"&&started.outcome==="started"&&finished.number===pin.number&&finished.purpose===started.purpose&&finished.startedAt===started.startedAt&&finished.outcome==="http_response_not_semantic_acceptance"&&finished.httpStatus===200&&finished.usageKnown===true&&finished.reportedModel===TARGET.model&&started.requestSha256===pin.requestSha256&&finished.requestSha256===pin.requestSha256&&started.requestBytes===request.length&&finished.requestBytes===request.length&&finished.responseSha256===pin.responseSha256&&finished.responseBytes===response.length,"R12_CALL_RECEIPT_CHANGED");
    ensure(JSON.parse(request).model===TARGET.model&&Date.parse(finished.endedAt)>=Date.parse(started.startedAt)&&Date.parse(finished.endedAt)<=Date.parse(PIN.closedAt),"R12_CALL_SCOPE_CHANGED");
    if(pin.number===2)ensure(same(JSON.parse(JSON.parse(response).choices[0].message.content),{action:"decline"}),"R12_DECLINE_CHANGED");
    proof.push({...pin,purpose:started.purpose,outcome:finished.outcome,semanticOutcome:pin.number===1?"MARKET_SELECTED_q41_rejected":"registered_patch_declined",usageKnown:true,costUsd:null});
  }return proof;
}
export async function inspectFailure(){
  const parent=await exact(path.join(HOME,PIN.batch)),arm=await exact(path.join(parent,"sparse-engine3")),manifestFile=await exact(path.join(parent,"manifest.json"));ensure(await fileHash(manifestFile)===PIN.manifestSha256,"R12_MANIFEST_HASH");
  const manifest=await json(manifestFile);assertManifest(manifest);const {snapshot}=await verifyPrepared(manifest);
  ensure(!await exists(path.join(arm,".active-execution"))&&await fileHash(await exact(path.join(arm,"identity.json")))===PIN.identitySha256&&await treeDigest(parent,"sparse-engine3")===PIN.armTreeSha256,"R12_ACTIVE_OR_ARM_CHANGED");
  const entries=await readdir(arm,{withFileTypes:true});ensure(entries.every(e=>!e.isSymbolicLink()),"R12_ARM_LINK");const executions=[];for(const e of entries)if(e.isDirectory()&&await exists(path.join(arm,e.name,"execution.json")))executions.push(e.name);ensure(same(executions,[PIN.execution]),"R12_EXECUTION_SET_CHANGED");
  const out=await exact(path.join(arm,PIN.execution));ensure(await treeDigest(arm,PIN.execution)===PIN.executionTreeSha256,"R12_EXECUTION_TREE_CHANGED");
  const metrics=await json(path.join(out,"metrics.json")),run=await json(path.join(out,"run.json")),result=await json(path.join(out,"process-result.json")),owner=await json(await exact(path.join(out,"released-executor-lock/owner.json"))),child=await json(await exact(path.join(out,"released-executor-lock/child.json"))),launch=await json(path.join(out,"execution.json"));
  assertTerminal({metrics,run,result,owner,child,ownerAlive:alive(owner.pid),childAlive:alive(child.pid)});ensure(launch.sourceSha256===PIN.sourceSha256&&same(launch.sourceConfiguration,manifest.sourceConfiguration),"R12_EXECUTION_CONFIGURATION");
  const calls=await inspectCalls(out),ancestor=await inspectR11();ensure(ancestor.selectedArmSha256===manifest.continuationFrom.selectedArmSha256&&same(ancestor.checkpoint,manifest.continuationFrom.checkpoint)&&same(ancestor.histories,manifest.continuationFrom.histories)&&same(ancestor.ancestorProof,manifest.continuationFrom.ancestorProof),"R12_R11_ANCESTRY_CHANGED");
  const proof=await checkpoint(path.join(arm,"research.db"),snapshot,run.error,path.join(ancestor.arm,"research.db"));
  const backup=await exact(path.join(ROOT,BACKUP.path));ensure(await fileHash(backup)===BACKUP.sha256,"R12_INDEPENDENT_BACKUP_CHANGED");for(const suffix of ["-wal","-shm","-journal"])ensure(!await exists(backup+suffix),"R12_BACKUP_SIDECAR");
  ensure(!await exists(path.join(arm,".active-execution"))&&await treeDigest(parent,"sparse-engine3")===PIN.armTreeSha256&&await fileHash(manifestFile)===PIN.manifestSha256,"R12_PARENT_CHANGED_DURING_INSPECTION");
  return {parent,arm,snapshot,manifest,checkpoint:proof,calls,backup:BACKUP,selectedArmSha256:PIN.armTreeSha256,ancestorProof:{batch:R11.batch,selectedArmSha256:ancestor.selectedArmSha256,histories:ancestor.histories,ancestorProof:ancestor.ancestorProof,historicalUnresolvedStep:ancestor.checkpoint.historicalUnresolvedStep},networkCalls:0,databaseWrites:0};
}
export async function prepareFailedContinuation(options){
  ensure(options?.mode==="prepare"&&hash(options.sourceSha256)&&options.sourceSha256!==PIN.sourceSha256&&options.backup===BACKUP.path,"R12_PREPARE_OPTIONS_REQUIRED");const destination=path.join(HOME,PIN.destination);ensure(!await exists(destination),"R12_DESTINATION_EXISTS");
  const inspected=await inspectFailure(),{manifest,arm}=inspected;ensure(await treeDigest(ROOT)===options.sourceSha256,"R12_REVIEWED_SOURCE_CHANGED");
  const dependencies=await dependencyFingerprint(ROOT);ensure(same(dependencies,manifest.dependencies),"R12_DEPENDENCY_MIGRATION_NOT_AUTHORIZED");ensure(await treeDigest(ROOT,"prisma/migrations")===manifest.migrationsSha256,"R12_SCHEMA_MIGRATION_NOT_AUTHORIZED");
  const configuration=Object.fromEntries(await Promise.all(SNAPSHOT_FILES.map(async f=>[f,await fileHash(await exact(path.join(ROOT,f)))])));ensure(same(configuration,manifest.snapshotFiles),"R12_CONFIGURATION_UPGRADE_NOT_AUTHORIZED");
  await mkdir(destination);const snapshot=path.join(destination,"current-source");await mkdir(path.join(snapshot,"prisma"),{recursive:true});await cp(path.join(ROOT,"src"),path.join(snapshot,"src"),{recursive:true,force:false,errorOnExist:true});await cp(path.join(ROOT,"prisma/migrations"),path.join(snapshot,"prisma/migrations"),{recursive:true,force:false,errorOnExist:true});for(const f of SNAPSHOT_FILES)await copyFile(path.join(ROOT,f),path.join(snapshot,f),constants.COPYFILE_EXCL);
  await assertSnapshotConfigurationUnchanged(ROOT,snapshot,configuration);ensure(await treeDigest(snapshot)===options.sourceSha256&&await treeDigest(snapshot,"prisma/migrations")===manifest.migrationsSha256,"R12_SNAPSHOT_CHANGED_DURING_COPY");
  const target=path.join(destination,"sparse-engine3");await mkdir(target);await copyExactClosedDatabase(path.join(arm,"research.db"),path.join(target,"research.db"),PIN.databaseSha256);
  const lineage={batch:PIN.batch,directory:"sparse-engine3",sourceSha256:PIN.sourceSha256,manifestSha256:PIN.manifestSha256,identitySha256:PIN.identitySha256,databaseSha256:PIN.databaseSha256,selectedArmSha256:PIN.armTreeSha256,failedExecution:PIN.execution,executionTreeSha256:PIN.executionTreeSha256,failureCode:"RESEARCH_STAGE_FAILED",closedAt:PIN.closedAt,checkpoint:inspected.checkpoint,calls:inspected.calls,backup:inspected.backup,ancestorProof:inspected.ancestorProof,parentTransition:"none: natural failure and every original byte retained",otherArms:"not read/copied/stopped"};
  const identity=await json(path.join(arm,"identity.json"));await writeNew(path.join(target,"identity.json"),{...identity,sourceSha256:options.sourceSha256,researchOrigin:"repaired_failure_continuation",continuationFrom:lineage});await writeNew(path.join(target,"continuation-checkpoint.json"),{protocol:PROTOCOL,originalIdentity:identity,continuationFrom:lineage,bytesCopiedWithoutRowEdits:true,initialStatus:"failed",automaticResume:false});
  await inspectFailure();await assertSnapshotConfigurationUnchanged(ROOT,snapshot,configuration);ensure(await treeDigest(ROOT)===options.sourceSha256&&same(await dependencyFingerprint(ROOT),dependencies)&&await fileHash(path.join(target,"research.db"))===PIN.databaseSha256,"R12_INPUT_CHANGED_BEFORE_COMMIT");
  const child={...manifest,batch:PIN.destination,preparedAt:new Date().toISOString(),sourceSha256:options.sourceSha256,snapshotFiles:configuration,dependencies,researchOrigin:"repaired_failure_continuation",freshResearch:false,continuationProtocol:PROTOCOL,continuationFrom:lineage,preparationHelper:{file:path.basename(fileURLToPath(import.meta.url)),sha256:await fileHash(fileURLToPath(import.meta.url))},scope:"Byte-exact naturally failed R12 sparse checkpoint with q41/decline retained as pre-fix evidence, under newly reviewed source. Not fresh research, fair comparison, or content acceptance.",externalScope:"Offline preparation only; later stable --resume requires explicit execution authority and uses owner/revision/idempotency controls only on the child database.",prepareAuthorization:"Fixed failed R12, independent byte backup, explicit new reviewed source; no parent row edits",automaticResume:false,preparationNetworkCalls:0,databaseMigrationsApplied:0,qualityAcceptance:false,humanReview:"not_performed",fairThreeEngineComparison:false};
  await writeNew(path.join(destination,"manifest.json"),child);return {status:"failed_r12_continuation_prepared_no_network_no_resume",batch:PIN.destination,sourceSha256:options.sourceSha256,parent:PIN.batch,manifest:child};
}
export async function main(args=process.argv.slice(2)){const options=argumentsFor(args);if(options.mode==="inspect"){const r=await inspectFailure();return {status:"verified_failed_r12_checkpoint_no_writes",pins:PIN,checkpoint:r.checkpoint,calls:r.calls,backup:r.backup,selectedArmSha256:r.selectedArmSha256,networkCalls:0,databaseWrites:0};}return prepareFailedContinuation(options);}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))main().then(r=>console.log(JSON.stringify({...r,manifest:undefined},null,2))).catch(e=>{console.error(JSON.stringify(safeFailure(e)));process.exitCode=1;});
