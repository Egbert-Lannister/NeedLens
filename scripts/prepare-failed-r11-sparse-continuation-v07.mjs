/** Fixed, offline R11 -> R12 continuation. Never pauses/mutates the parent,
 * reads credentials, launches research, repairs a response, or migrates a DB. */
import { constants } from "node:fs";
import { copyFile, cp, lstat, mkdir, readFile, readdir, realpath, stat } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { isDeepStrictEqual as same } from "node:util";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ROOT, KIND, TARGET, OWNER, FIXTURES, SOURCES, objectiveFor, assertPlanScope, ensure, sha, fileHash, treeDigest, verifyPrepared, writeNew, safeFailure } from "./current-agent-acceptance-v07.mjs";
import { HARNESS, SNAPSHOT_FILES, dependencyFingerprint, migrationContract } from "./prepare-current-agent-continuation-v07.mjs";
import { assertSnapshotConfigurationUnchanged } from "./prepare-failed-r7-sparse-continuation-v07.mjs";
import { PIN as R8, inspectPreservedTranscripts, PROTECTED_TABLES } from "./continue-failed-r8-sparse-v07.mjs";

export const PROTOCOL="explicit_failed_r11_sparse_byte_exact_continuation_v1";
export const BACKUP=Object.freeze({path:"prisma/backups/verification/current-pre-resume-20261015-0817/sparse.db",sha256:"a952da9863b874d42e69550b9f41e2635ec319c57669148dda2fd08bda4578c4",method:"node:sqlite backup; logical-copy proof, not a byte-identical SQLite header"});
export const ORPHAN=Object.freeze({stepId:"cmuu5szi6000zhvaos8sax7ca",sequence:283,rowsSha256:"0a36f3d38fd603d2415b9bc07c9541aa6147d1b0660dfa8e558b6cbd67a52c29",startedAt:"2026-10-04T18:33:35.933Z",execution:"2026-10-04T18-22-03-766Z-e7a538d9",call:8,requestSha256:"cfbea2a67f8df7626e3ac10f471e0bec07f4d0c782157b68ea04cfacdd34e20d",limitation:"Exactly one historical running AgentStep remains from the time-correlated interrupted execution. Its completion, model outcome and cost remain unknown; never relabeled as completed or retried by preparation."});
export const PIN=Object.freeze({batch:"current-production-20261004-r11",destination:"current-production-20261015-r12",caseId:"sparse",sourceSha256:"cd84a3daf4b4d6fe5b1529745c10cca7a8bbc3c2ddca2def3f6c4a989ec3bd18",manifestSha256:"1b09bd0522448d98737e511248ab84f101bbce93853307655f91708a017150be",identitySha256:"1cbfc72312daae28707715d4e9bbf1b953a21fe966ce48698e1c3e5364000001",databaseSha256:"3613775659ac7d277a821a692029beca7c5f434cd550903b2d0a4dc50465f06c",protectedTablesSha256:"d71bae27e82e4faed886b6a04bed4d19a31fad476aad13b3f5672595a4e11d2c",failedStepsSha256:"2a96975d5392ed94d8b2ecc858c6fae047f6a213a26c6f06af93dc54f47b884f",runId:"cmutnfvxv0003hv6w9vm1e9k4",projectId:"cmutnfug60001hv6wym87n2pr",execution:"2026-10-15T07-12-51-936Z-436c1176",closedAt:"2026-10-15T08:01:58.843Z"});
export const EXECUTIONS=Object.freeze([
  {execution:"2026-10-04T18-22-03-766Z-e7a538d9",treeSha256:"883a6059fc8cd9e9315dd45e6988843ff53d9cfbe2f5d7b63e24d42b88567edb",classification:"unknown_interrupted",ownerPid:34912,childPid:36652,registrationPath:"recovered-lock-02ca361b-497a-4a7c-a08f-429926ddb458"},
  {execution:"2026-10-05T01-30-01-406Z-0aaf40e9",treeSha256:"5bc14ddcffecb7bddbb1c12a3bbfa8e3febaea19ccaecd20b7c39b654d6a65e6",classification:"failed_not_accepted",ownerPid:6500,childPid:32640,stage:"analyzing",physicalRequests:121,unknownUsage:5,closedAt:"2026-10-05T04:26:54.356Z"},
  {execution:"2026-10-15T06-12-49-822Z-cebcd82c",treeSha256:"a61d15c1b6c97cd121bb5232336123086c11620fc33e828e86b00fa0b6ccec2f",classification:"failed_not_accepted",ownerPid:14952,childPid:4276,stage:"analyzing",physicalRequests:19,unknownUsage:3,closedAt:"2026-10-15T06:49:14.030Z"},
  {execution:PIN.execution,treeSha256:"f4d4645b25c12d5c9ccebfb268505be25bdb418266cbbe4222dc8ce114c4c131",classification:"failed_not_accepted",ownerPid:34856,childPid:35268,stage:"evaluating",physicalRequests:187,unknownUsage:0,closedAt:PIN.closedAt},
]);
const HOME=path.join(ROOT,"prisma/backups/verification/bench-v07");
const hash=v=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
const exists=async file=>stat(file).then(()=>true).catch(e=>{if(e.code==="ENOENT")return false;throw e;});
const json=async file=>JSON.parse(await readFile(file,"utf8"));
const exact=async file=>{const s=await lstat(file);ensure(!s.isSymbolicLink()&&(await realpath(file)).toLowerCase()===path.resolve(file).toLowerCase(),"R11_PATH_ALIAS");if(s.isFile())ensure(s.nlink===1,"R11_HARDLINK_FORBIDDEN");return file;};
const alive=pid=>{ensure(Number.isSafeInteger(pid)&&pid>0,"R11_PID_MISSING");try{process.kill(pid,0);return true;}catch(e){return e.code!=="ESRCH";}};
/** File primitive only. The fixed prepare path supplies its already-audited source.
 * This does not inspect a research scope, grant execution, or overwrite a target. */
export async function copyExactClosedDatabase(source,destination,expectedSha){
  ensure(hash(expectedSha),"R11_COPY_HASH_REQUIRED");await exact(source);await exact(path.dirname(destination));
  ensure(path.resolve(source).toLowerCase()!==path.resolve(destination).toLowerCase()&&!await exists(destination),"R11_COPY_DESTINATION_EXISTS");
  for(const suffix of ["-wal","-shm","-journal"])ensure(!await exists(source+suffix),"R11_COPY_SIDECAR");
  const bytes=await readFile(source);ensure(sha(bytes)===expectedSha&&bytes.subarray(0,16).toString("binary")==="SQLite format 3\0"&&bytes[18]===1&&bytes[19]===1,"R11_COPY_CLOSED_SOURCE_PIN");
  await copyFile(source,destination,constants.COPYFILE_EXCL);
  ensure(await fileHash(destination)===expectedSha&&await fileHash(source)===expectedSha,"R11_COPY_CHANGED");
  for(const suffix of ["-wal","-shm","-journal"])ensure(!await exists(source+suffix),"R11_COPY_SIDECAR");
}

export function argumentsFor(args){
  if(same(args,["--inspect"]))return {mode:"inspect"};
  const values={},flags=new Set();
  for(const arg of args){const m=/^--([a-z][a-z0-9-]*)(?:=(.*))?$/.exec(arg);ensure(m&&!flags.has(m[1]),"R11_ARGUMENT_INVALID");flags.add(m[1]);if(["prepare","prepare-authorized"].includes(m[1]))ensure(m[2]===undefined,"R11_FLAG_VALUE");else{ensure(["parent","batch","case","execution","expected-source-sha256","backup"].includes(m[1])&&m[2],"R11_ARGUMENT_UNKNOWN");values[m[1]]=m[2];}}
  ensure(args.length===8&&flags.has("prepare")&&flags.has("prepare-authorized"),"R11_EXPLICIT_OFFLINE_PREPARE_REQUIRED");
  ensure(values.parent===PIN.batch&&values.batch===PIN.destination&&values.case==="sparse"&&values.execution===PIN.execution,"R11_FIXED_SCOPE_REQUIRED");
  ensure(hash(values["expected-source-sha256"])&&values["expected-source-sha256"]!==PIN.sourceSha256,"R11_NEW_SOURCE_PIN_REQUIRED");
  ensure(values.backup===BACKUP.path,"R11_FIXED_BACKUP_REQUIRED");
  return {mode:"prepare",sourceSha256:values["expected-source-sha256"],backup:BACKUP.path};
}
export function assertManifest(m){
  ensure(m.kind===KIND&&m.batch===PIN.batch&&m.sourceSha256===PIN.sourceSha256&&same(m.target,TARGET)&&m.qualityAcceptance===false&&m.humanReview==="not_performed"&&m.arms?.length===1&&m.arms[0].caseId==="sparse"&&m.arms[0].directory==="sparse-engine3"&&m.arms[0].objectiveSha256===sha(objectiveFor("sparse")),"R11_MANIFEST_SCOPE");
  ensure(m.researchOrigin==="repaired_failure_continuation"&&m.freshResearch===false&&m.continuationProtocol==="explicit_failed_r8_sparse_arm_continuation_v1"&&m.continuationFrom?.batch===R8.batch&&m.continuationFrom.sourceSha256===R8.sourceSha256&&m.continuationFrom.manifestSha256===R8.manifestSha256&&m.continuationFrom.identitySha256===R8.identitySha256,"R11_ANCESTRY_MISMATCH");
  ensure(same(Object.keys(m.harness).sort(),[...HARNESS].sort())&&same(Object.keys(m.snapshotFiles).sort(),[...SNAPSHOT_FILES].sort()),"R11_INCOMPLETE_FROZEN_CONTRACT");
}
export function assertTerminal({pin,metrics,run,result,owner,child,ownerAlive,childAlive}){
  ensure(owner?.execution===pin.execution&&owner.pid===pin.ownerPid&&child?.pid===pin.childPid&&!ownerAlive&&!childAlive,"R11_REGISTERED_PROCESS_NOT_DEAD");
  if(pin.classification==="unknown_interrupted"){ensure(!metrics&&!run&&!result,"R11_INTERRUPTED_HISTORY_REWRITTEN");return;}
  ensure(result?.caseId==="sparse"&&result.execution===pin.execution&&result.exitCode===1&&result.signal===null&&!result.spawnFailure&&result.closedAt===pin.closedAt,"R11_NATURAL_FAILURE_REQUIRED");
  ensure(metrics?.kind===KIND&&metrics.caseId==="sparse"&&metrics.engine===3&&metrics.status==="failed_not_accepted"&&metrics.failure?.code==="RESEARCH_STAGE_FAILED"&&metrics.sourceSha256===PIN.sourceSha256&&metrics.sourceSnapshotUnchanged===true&&metrics.qualityAcceptance===false&&metrics.humanReview==="not_performed"&&metrics.reportsEditedByHarness===false&&same(metrics.gateway,TARGET)&&metrics.physicalRequestsThisExecution===pin.physicalRequests&&metrics.unknownUsageRequests===pin.unknownUsage&&metrics.stage===pin.stage,"R11_FAILED_METRICS_CHANGED");
  ensure(run?.id===PIN.runId&&run.project_id===PIN.projectId&&metrics.runId===PIN.runId&&metrics.projectId===PIN.projectId&&run.status==="failed"&&run.current_stage===pin.stage&&run.engine_version===3&&run.server_advance===false&&run.objective===objectiveFor("sparse")&&typeof run.error==="string"&&run.error.length>0,"R11_FAILED_RUN_CHANGED");
}
function publicMetadata(value,depth=0){if(depth>20)return false;if(!value||typeof value!=="object")return true;return Object.entries(value).every(([key,child])=>!(/private|memory|shared|import|survey|interview/i.test(key)&&![false,null,undefined,""].includes(child)&&!(Array.isArray(child)&&child.length===0))&&!(/scope|access|visibility/i.test(key)&&typeof child==="string"&&/private|restricted|owner.only|internal.only/i.test(child))&&publicMetadata(child,depth+1));}
const schemaRows=db=>db.prepare("SELECT type,name,tbl_name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' AND name <> '_prisma_migrations' ORDER BY type,name").all().map(r=>({...r}));
export function assertDatabaseState(row,latestError){
  const state=JSON.parse(row.researchState);
  ensure(row.id===PIN.runId&&row.projectId===PIN.projectId&&row.userId===OWNER&&row.status==="failed"&&row.currentStage==="evaluating"&&row.engineVersion===3&&row.serverAdvance===0&&row.leaseToken===null&&row.leaseUntil===null&&!row.completedAt&&row.objective===objectiveFor("sparse")&&state.revision===1&&state.round===2&&state.planVersion===1&&row.error===latestError,"R11_DATABASE_STATE_CHANGED");
  assertPlanScope({markets:state.markets,sourceIds:state.sourceIds});return state;
}
export function assertOrphanSummary(summary){
  ensure(summary.count===1&&summary.sha256===ORPHAN.rowsSha256&&same(summary.ids,[ORPHAN.stepId])&&same(summary.sequences,[ORPHAN.sequence]),"R11_UNREGISTERED_RUNNING_STEP");
}
async function checkpoint(database,snapshot,latestError,expectedSha=PIN.databaseSha256){
  await exact(database);const bytes=await readFile(database);ensure(sha(bytes)===expectedSha&&bytes.subarray(0,16).toString("binary")==="SQLite format 3\0"&&bytes[18]===1&&bytes[19]===1,"R11_CLOSED_DATABASE_PIN");
  for(const suffix of ["-wal","-shm","-journal"])ensure(!await exists(database+suffix),"R11_DATABASE_SIDECAR");
  const contract=await migrationContract(snapshot),db=new DatabaseSync(database,{readOnly:true});let proof;
  try{
    ensure(db.prepare("PRAGMA quick_check").all().every(r=>r.quick_check==="ok")&&db.prepare("PRAGMA foreign_key_check").all().length===0,"R11_DATABASE_INTEGRITY");
    const migrations=db.prepare("SELECT migration_name,checksum,finished_at,rolled_back_at FROM _prisma_migrations ORDER BY migration_name").all();
    ensure(migrations.length===contract.migrations.length&&migrations.every((m,i)=>m.migration_name===contract.migrations[i].name&&m.checksum===contract.migrations[i].checksum&&m.finished_at!==null&&m.rolled_back_at===null)&&sha(JSON.stringify(schemaRows(db)))===contract.schemaSha256,"R11_DATABASE_SCHEMA_MIGRATIONS");
    ensure(["User","Project","ValidationRun"].every(t=>db.prepare(`SELECT count(*) n FROM ${t}`).get().n===1),"R11_SINGLE_FIXTURE_REQUIRED");
    const user=db.prepare("SELECT * FROM User").get(),project=db.prepare("SELECT * FROM Project").get(),row=db.prepare("SELECT r.*,p.userId FROM ValidationRun r JOIN Project p ON p.id=r.projectId").get();
    const state=assertDatabaseState(row,latestError);
    ensure(user.id===OWNER&&!user.llmApiKey&&!user.tavilyApiKey&&!user.firecrawlApiKey&&!user.githubToken&&project.ideaDescription===objectiveFor("sparse")&&project.targetUsers===FIXTURES.sparse.audience,"R11_OWNER_CREDENTIAL_OR_SCOPE");
    const plan=db.prepare("SELECT * FROM ResearchPlan WHERE runId=? AND revision=1 AND version=1").get(PIN.runId);ensure(plan?.approvedAt,"R11_PLAN_APPROVAL_REQUIRED");assertPlanScope(JSON.parse(plan.data));
    for(const t of ["Survey","ImportedResponseFile","ResearchGroupMembership","ResearchMemoryGrant","ResearchMemoryUsage"])ensure(db.prepare(`SELECT count(*) n FROM ${t}`).get().n===0,"R11_PRIVATE_MATERIAL_FORBIDDEN");
    const evidence=db.prepare("SELECT runId,sourceId,kind,data FROM ResearchEvidence").all();
    ensure(evidence.length===78&&evidence.every(e=>e.runId===PIN.runId&&[...SOURCES,"web"].includes(e.sourceId)&&e.sourceId!=="github"&&!["manual","survey"].includes(e.kind)&&publicMetadata(JSON.parse(e.data).metadata)&&!JSON.parse(e.data).metadata?.userAttested),"R11_PUBLIC_EVIDENCE_REQUIRED");
    const protectedTables=Object.fromEntries(PROTECTED_TABLES.map(t=>{const rows=db.prepare(`SELECT * FROM ${t} ORDER BY id`).all();return [t,{rows:rows.length,sha256:sha(JSON.stringify(rows))}];}));
    const failed=db.prepare("SELECT * FROM AgentStep WHERE status='failed' ORDER BY sequence").all();
    ensure(sha(JSON.stringify(protectedTables))===PIN.protectedTablesSha256&&sha(JSON.stringify(failed))===PIN.failedStepsSha256&&same(failed.map(r=>r.sequence),[261,262,264,276,375,387,545])&&failed.at(-1).error===row.error,"R11_RESEARCH_HISTORY_CHANGED");
    const orphan=db.prepare("SELECT * FROM AgentStep WHERE status='running' ORDER BY sequence").all();
    const orphanSummary={count:orphan.length,sha256:sha(JSON.stringify(orphan)),ids:orphan.map(s=>s.id),sequences:orphan.map(s=>s.sequence)};assertOrphanSummary(orphanSummary);
    // Compare all application and FTS tables with the independently created
    // online backup; SQLite backup may legitimately produce different headers.
    // Only row hashes/counts leave this function, never private bodies/values.
    const allTables=db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map(({name})=>{
      const rows=db.prepare(`SELECT * FROM "${name.replaceAll('"','""')}"`).all().map(r=>JSON.stringify(r)).sort();return {name,rows:rows.length,sha256:sha(JSON.stringify(rows))};
    });
    proof={runId:PIN.runId,projectId:PIN.projectId,owner:OWNER,caseId:"sparse",status:"failed",stage:"evaluating",revision:1,round:state.round,planVersion:1,evidenceRecords:evidence.length,githubInventory:[],databaseSha256:expectedSha,schemaSha256:contract.schemaSha256,allTableContentsSha256:sha(JSON.stringify(allTables)),protectedTables,failedStepCount:failed.length,historicalUnresolvedStep:{...ORPHAN,...orphanSummary},errorSha256:sha(row.error),claimsValidity:"not_assumed_new_controller_revalidates_reuse",historicalUsage:"retained_not_new_execution_cost"};
  }finally{db.close();}
  ensure(await fileHash(database)===expectedSha,"R11_DATABASE_CHANGED_DURING_READ");return proof;
}
export async function inspectFailure(){
  const parent=await exact(path.join(HOME,PIN.batch)),arm=await exact(path.join(parent,"sparse-engine3")),manifestFile=await exact(path.join(parent,"manifest.json"));
  ensure(await fileHash(manifestFile)===PIN.manifestSha256,"R11_MANIFEST_HASH");const manifest=await json(manifestFile);assertManifest(manifest);const {snapshot}=await verifyPrepared(manifest);
  ensure(!await exists(path.join(arm,".active-execution"))&&await fileHash(await exact(path.join(arm,"identity.json")))===PIN.identitySha256,"R11_ACTIVE_OR_IDENTITY_CHANGED");
  const entries=await readdir(arm,{withFileTypes:true});ensure(entries.every(e=>!e.isSymbolicLink()),"R11_ARM_LINK");
  const names=[];for(const e of entries)if(e.isDirectory()&&await exists(path.join(arm,e.name,"execution.json")))names.push(e.name);
  ensure(same(names.sort(),EXECUTIONS.map(e=>e.execution).sort()),"R11_EXECUTION_SET_CHANGED");
  const histories=[];let latestError;
  for(const pin of EXECUTIONS){
    const out=await exact(path.join(arm,pin.execution));ensure(await treeDigest(arm,pin.execution)===pin.treeSha256,"R11_TRANSCRIPT_HASH");
    const launch=await json(path.join(out,"execution.json"));ensure(launch.sourceSha256===PIN.sourceSha256&&same(launch.sourceConfiguration,manifest.sourceConfiguration),"R11_EXECUTION_CONFIGURATION");
    const optional=async name=>await exists(path.join(out,name))?json(await exact(path.join(out,name))):undefined;
    const metrics=await optional("metrics.json"),run=await optional("run.json"),result=await optional("process-result.json"),registration=pin.registrationPath||`${pin.execution}/released-executor-lock`;
    const owner=await json(await exact(path.join(arm,registration,"owner.json"))),child=await json(await exact(path.join(arm,registration,"child.json")));
    assertTerminal({pin,metrics,run,result,owner,child,ownerAlive:alive(owner.pid),childAlive:alive(child.pid)});
    histories.push({...pin,registeredOwner:owner,registeredChild:child,registrationPath:registration,pidsDead:true});if(pin.execution===PIN.execution)latestError=run.error;
  }
  const orphanExecution=path.join(arm,ORPHAN.execution),orphanCall=path.join(orphanExecution,"calls/000008");
  const started=await json(await exact(`${orphanCall}.started.json`)),command=await json(await exact(path.join(orphanExecution,"checkpoints/command-000008.json")));
  ensure(started.number===8&&started.purpose==="research_v3_quote_fidelity"&&started.startedAt==="2026-10-04T18:33:36.319Z"&&started.requestSha256===ORPHAN.requestSha256&&await fileHash(await exact(`${orphanCall}.request.json`))===ORPHAN.requestSha256&&!await exists(`${orphanCall}.finished.json`)&&!await exists(`${orphanCall}.response.raw.json`)&&!await exists(path.join(orphanExecution,"checkpoints/000008.json"))&&command.action==="advance"&&command.body?.expectedRevision===1&&command.body.expectedUpdatedAt==="2026-10-04T18:33:35.862Z"&&command.body.idempotencyKey===`${ORPHAN.execution}:8:9c1e5db4-5796-43e2-84d8-f656500f02cd`,"R11_INTERRUPTED_STEP_PROVENANCE_CHANGED");
  // Existing R8 verifier checks its fixed R7->R3 sparse lineage and registrations.
  // No other arm/database is read. Keep unknown interrupted ancestor outcomes.
  const ancestorProof=await inspectPreservedTranscripts();
  const r8arm=path.join(HOME,R8.batch,"sparse-engine3");
  ensure(await treeDigest(path.join(HOME,R8.batch),"sparse-engine3")===manifest.continuationFrom.selectedArmSha256,"R11_R8_LINK_CHANGED");
  ensure(await fileHash(path.join(r8arm,"identity.json"))===manifest.continuationFrom.identitySha256,"R11_R8_IDENTITY_CHANGED");
  const proof=await checkpoint(path.join(arm,"research.db"),snapshot,latestError);
  const backup=await checkpoint(path.join(ROOT,BACKUP.path),snapshot,latestError,BACKUP.sha256);
  ensure(same({...proof,databaseSha256:null},{...backup,databaseSha256:null}),"R11_BACKUP_CONTENTS_MISMATCH");
  const selectedArmSha256=await treeDigest(parent,"sparse-engine3");
  ensure(!await exists(path.join(arm,".active-execution"))&&await fileHash(manifestFile)===PIN.manifestSha256,"R11_PARENT_CHANGED_DURING_INSPECTION");
  return {parent,arm,snapshot,manifest,histories,ancestorProof,checkpoint:proof,backup:{...BACKUP,allTableContentsSha256:backup.allTableContentsSha256},selectedArmSha256,networkCalls:0,databaseWrites:0};
}
export async function prepareFailedContinuation(options){
  ensure(options.mode==="prepare"&&hash(options.sourceSha256)&&options.sourceSha256!==PIN.sourceSha256&&options.backup===BACKUP.path,"R11_PREPARE_OPTIONS_REQUIRED");
  const destination=path.join(HOME,PIN.destination);ensure(!await exists(destination),"R11_DESTINATION_EXISTS");
  const inspected=await inspectFailure(),{manifest,parent,arm}=inspected;
  const backup=await exact(path.join(ROOT,BACKUP.path));ensure(await fileHash(backup)===BACKUP.sha256,"R11_INDEPENDENT_BACKUP_REQUIRED");
  for(const suffix of ["-wal","-shm","-journal"])ensure(!await exists(backup+suffix),"R11_BACKUP_SIDECAR");
  ensure(await treeDigest(ROOT)===options.sourceSha256,"R11_REVIEWED_SOURCE_CHANGED");
  const dependencies=await dependencyFingerprint(ROOT);ensure(same(dependencies,manifest.dependencies),"R11_DEPENDENCY_MIGRATION_NOT_AUTHORIZED");
  ensure(await treeDigest(ROOT,"prisma/migrations")===manifest.migrationsSha256&&await fileHash(path.join(ROOT,"prisma/schema.prisma"))===manifest.snapshotFiles["prisma/schema.prisma"],"R11_SCHEMA_MIGRATION_NOT_AUTHORIZED");
  const configuration=Object.fromEntries(await Promise.all(SNAPSHOT_FILES.map(async f=>[f,await fileHash(await exact(path.join(ROOT,f)))])));
  await mkdir(destination);const snapshot=path.join(destination,"current-source");await mkdir(path.join(snapshot,"prisma"),{recursive:true});
  await cp(path.join(ROOT,"src"),path.join(snapshot,"src"),{recursive:true,force:false,errorOnExist:true});await cp(path.join(ROOT,"prisma/migrations"),path.join(snapshot,"prisma/migrations"),{recursive:true,force:false,errorOnExist:true});
  for(const f of SNAPSHOT_FILES)await copyFile(path.join(ROOT,f),path.join(snapshot,f),constants.COPYFILE_EXCL);
  await assertSnapshotConfigurationUnchanged(ROOT,snapshot,configuration);
  ensure(await treeDigest(snapshot)===options.sourceSha256&&await treeDigest(snapshot,"prisma/migrations")===manifest.migrationsSha256,"R11_SNAPSHOT_CHANGED_DURING_COPY");
  const target=path.join(destination,"sparse-engine3");await mkdir(target);await copyExactClosedDatabase(path.join(arm,"research.db"),path.join(target,"research.db"),PIN.databaseSha256);
  ensure(await fileHash(path.join(target,"research.db"))===PIN.databaseSha256&&await fileHash(path.join(arm,"research.db"))===PIN.databaseSha256&&await fileHash(backup)===BACKUP.sha256,"R11_DATABASE_COPY_CHANGED");
  const lineage={batch:PIN.batch,directory:"sparse-engine3",sourceSha256:PIN.sourceSha256,manifestSha256:PIN.manifestSha256,identitySha256:PIN.identitySha256,databaseSha256:PIN.databaseSha256,selectedArmSha256:inspected.selectedArmSha256,failedExecution:PIN.execution,failureCode:"RESEARCH_STAGE_FAILED",histories:inspected.histories,ancestorProof:inspected.ancestorProof,checkpoint:inspected.checkpoint,backup:inspected.backup,parentTransition:"none: natural failed status and every original byte preserved",otherArms:"not read/copied/stopped"};
  const identity=await json(path.join(arm,"identity.json"));
  await writeNew(path.join(target,"identity.json"),{...identity,sourceSha256:options.sourceSha256,researchOrigin:"repaired_failure_continuation",continuationFrom:lineage});
  await writeNew(path.join(target,"continuation-checkpoint.json"),{protocol:PROTOCOL,originalIdentity:identity,continuationFrom:lineage,bytesCopiedWithoutRowEdits:true,initialStatus:"failed",automaticResume:false});
  // Re-run all parent/ancestor/PID/DB checks before publishing the commit marker.
  const final=await inspectFailure();ensure(final.selectedArmSha256===inspected.selectedArmSha256,"R11_PARENT_CHANGED_DURING_PREPARE");
  await assertSnapshotConfigurationUnchanged(ROOT,snapshot,configuration);ensure(await treeDigest(ROOT)===options.sourceSha256&&same(await dependencyFingerprint(ROOT),dependencies),"R11_SOURCE_CHANGED_BEFORE_COMMIT");
  const child={...manifest,batch:PIN.destination,preparedAt:new Date().toISOString(),sourceSha256:options.sourceSha256,snapshotFiles:configuration,dependencies,researchOrigin:"repaired_failure_continuation",freshResearch:false,continuationProtocol:PROTOCOL,continuationFrom:lineage,preparationHelper:{file:path.basename(fileURLToPath(import.meta.url)),sha256:await fileHash(fileURLToPath(import.meta.url))},scope:"Byte-exact naturally failed R11 sparse checkpoint under reviewed new source; original histories and unknowns retained. Not fresh research, fair comparison, or content acceptance.",externalScope:"Preparation makes zero network calls and reads no credentials; later stable --resume requires separate explicit authorization and performs formal owner/revision/idempotency controls only on the child DB.",prepareAuthorization:"Fixed R11 latest failure, independent backup and reviewed new source pin; no parent state mutation",automaticResume:false,preparationNetworkCalls:0,databaseMigrationsApplied:0,qualityAcceptance:false,humanReview:"not_performed",fairThreeEngineComparison:false};
  await writeNew(path.join(destination,"manifest.json"),child);
  return {status:"failed_r11_continuation_prepared_no_network_no_resume",batch:PIN.destination,sourceSha256:options.sourceSha256,parent:PIN.batch,manifest:child};
}
export async function main(args=process.argv.slice(2)){const options=argumentsFor(args);if(options.mode==="inspect"){const r=await inspectFailure();return {status:"verified_failed_checkpoint_no_writes",pins:PIN,histories:r.histories,checkpoint:r.checkpoint,selectedArmSha256:r.selectedArmSha256,networkCalls:0,databaseWrites:0};}return prepareFailedContinuation(options);}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))main().then(r=>console.log(JSON.stringify({...r,manifest:undefined},null,2))).catch(e=>{console.error(JSON.stringify(safeFailure(e)));process.exitCode=1;});
