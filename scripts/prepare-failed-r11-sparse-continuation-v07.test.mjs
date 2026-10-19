/** Offline guard tests. Never prepares or modifies an actual benchmark. */
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import path from "node:path";
import { PIN,BACKUP,ORPHAN,EXECUTIONS,argumentsFor,assertManifest,assertTerminal,assertDatabaseState,assertOrphanSummary,prepareFailedContinuation,copyExactClosedDatabase } from "./prepare-failed-r11-sparse-continuation-v07.mjs";
import { KIND,TARGET,OWNER,SOURCES,objectiveFor,sha,fileHash } from "./current-agent-acceptance-v07.mjs";
import { HARNESS,SNAPSHOT_FILES } from "./prepare-current-agent-continuation-v07.mjs";
import { PIN as R8 } from "./continue-failed-r8-sparse-v07.mjs";

const args=["--prepare","--prepare-authorized",`--parent=${PIN.batch}`,`--batch=${PIN.destination}`,"--case=sparse",`--execution=${PIN.execution}`,`--expected-source-sha256=${"a".repeat(64)}`,`--backup=${BACKUP.path}`];
const manifest=()=>({kind:KIND,batch:PIN.batch,sourceSha256:PIN.sourceSha256,target:TARGET,qualityAcceptance:false,humanReview:"not_performed",arms:[{caseId:"sparse",directory:"sparse-engine3",objectiveSha256:sha(objectiveFor("sparse"))}],researchOrigin:"repaired_failure_continuation",freshResearch:false,continuationProtocol:"explicit_failed_r8_sparse_arm_continuation_v1",continuationFrom:{batch:R8.batch,sourceSha256:R8.sourceSha256,manifestSha256:R8.manifestSha256,identitySha256:R8.identitySha256},harness:Object.fromEntries(HARNESS.map(f=>[f,"a".repeat(64)])),snapshotFiles:Object.fromEntries(SNAPSHOT_FILES.map(f=>[f,"b".repeat(64)]))});
const terminal=(pin=EXECUTIONS.at(-1))=>({pin,owner:{pid:pin.ownerPid,execution:pin.execution},child:{pid:pin.childPid},ownerAlive:false,childAlive:false,...(pin.classification==="unknown_interrupted"?{}:{metrics:{kind:KIND,caseId:"sparse",engine:3,status:"failed_not_accepted",failure:{code:"RESEARCH_STAGE_FAILED"},sourceSha256:PIN.sourceSha256,sourceSnapshotUnchanged:true,qualityAcceptance:false,humanReview:"not_performed",reportsEditedByHarness:false,gateway:TARGET,physicalRequestsThisExecution:pin.physicalRequests,unknownUsageRequests:pin.unknownUsage,stage:pin.stage,runId:PIN.runId,projectId:PIN.projectId},run:{id:PIN.runId,project_id:PIN.projectId,status:"failed",current_stage:pin.stage,engine_version:3,server_advance:false,objective:objectiveFor("sparse"),error:"Synthetic recorded model shape failure"},result:{caseId:"sparse",execution:pin.execution,exitCode:1,signal:null,closedAt:pin.closedAt}})});
const database=()=>({id:PIN.runId,projectId:PIN.projectId,userId:OWNER,status:"failed",currentStage:"evaluating",engineVersion:3,serverAdvance:0,leaseToken:null,leaseUntil:null,completedAt:null,objective:objectiveFor("sparse"),error:"Synthetic fixed error",researchState:JSON.stringify({revision:1,round:2,planVersion:1,markets:[{language:"zh",priority:1},{language:"en",priority:1}],sourceIds:SOURCES})});

test("inspect is read-only/no-override and prepare requires exact separate authorization",()=>{
  assert.deepEqual(argumentsFor(["--inspect"]),{mode:"inspect"});assert.deepEqual(argumentsFor(args),{mode:"prepare",sourceSha256:"a".repeat(64),backup:BACKUP.path});
  for(const bad of [["--inspect","--prepare-authorized"],args.filter(a=>a!=="--prepare-authorized"),[...args,"--resume"],[...args,"--execute-authorized"],[...args,"--api-key=secret"],[...args,args[2]]])assert.throws(()=>argumentsFor(bad));
});
test("case, parent, child, execution, source and independent backup cannot be widened",()=>{
  for(const [field,value] of [["parent",PIN.destination],["batch",PIN.batch],["batch","../business"],["case","developer"],["execution","other-execution"],["expected-source-sha256",PIN.sourceSha256],["expected-source-sha256","short"],["backup","prisma/backups/../../business.db"],["backup",`prisma/backups/verification/bench-v07/${PIN.batch}/sparse-engine3/research.db`]])
    assert.throws(()=>argumentsFor(args.map(a=>a.startsWith(`--${field}=`)?`--${field}=${value}`:a)));
});
test("fixed parent manifest accepts only original limited R8 lineage and full frozen contracts",()=>{
  assert.doesNotThrow(()=>assertManifest(manifest()));
  for(const mutate of [m=>m.freshResearch=true,m=>m.qualityAcceptance=true,m=>m.continuationFrom.batch="other",m=>m.continuationFrom.identitySha256="a".repeat(64),m=>m.arms.push(m.arms[0]),m=>delete m.harness[HARNESS[0]],m=>delete m.snapshotFiles[SNAPSHOT_FILES[0]],m=>m.target={...TARGET,model:"other"}]){const m=manifest();mutate(m);assert.throws(()=>assertManifest(m));}
});
test("all four actual history shapes retain unknown interruption or exact natural failures",()=>{
  for(const pin of EXECUTIONS)assert.doesNotThrow(()=>assertTerminal(terminal(pin)));
  const interrupted=terminal(EXECUTIONS[0]);interrupted.result={exitCode:1};assert.throws(()=>assertTerminal(interrupted),/INTERRUPTED_HISTORY_REWRITTEN/);
});
test("live/reused PIDs, wrong owner registration, signals, successful exit and stale metrics fail closed",()=>{
  for(const mutate of [t=>t.ownerAlive=true,t=>t.childAlive=true,t=>t.owner.pid++,t=>t.owner.execution="other",t=>t.child.pid++,t=>t.result.exitCode=0,t=>t.result.signal="SIGKILL",t=>t.result.closedAt="2026-10-15T08:01:58.844Z",t=>t.metrics.physicalRequestsThisExecution--,t=>t.metrics.unknownUsageRequests=1,t=>t.metrics.sourceSnapshotUnchanged=false,t=>t.metrics.status="completed",t=>t.metrics.stage="analyzing",t=>t.run.server_advance=true,t=>t.run.objective="Different objective"]){const t=terminal();mutate(t);assert.throws(()=>assertTerminal(t));}
});
test("DB state requires the actual natural failure, unchanged scope, no lease and no completed result",()=>{
  const d=database();assert.equal(assertDatabaseState(d,d.error).round,2);
  for(const mutate of [d=>d.status="paused",d=>d.status="running",d=>d.currentStage="analyzing",d=>d.leaseToken="other-owner",d=>d.leaseUntil=1,d=>d.userId="other",d=>d.completedAt=1,d=>d.serverAdvance=1,d=>d.researchState=JSON.stringify({...JSON.parse(d.researchState),revision:2}),d=>d.researchState=JSON.stringify({...JSON.parse(d.researchState),markets:[{language:"en",priority:1}]}),d=>d.researchState=JSON.stringify({...JSON.parse(d.researchState),sourceIds:["private-source"]})]){const d=database();mutate(d);assert.throws(()=>assertDatabaseState(d,"Synthetic fixed error"));}
  assert.throws(()=>assertDatabaseState(database(),"A rewritten failure"));
});
test("exported prepare rejects invalid direct-call arguments before reading real artifacts",async()=>{
  for(const options of [{mode:"inspect"},{mode:"prepare",sourceSha256:PIN.sourceSha256,backup:BACKUP.path},{mode:"prepare",sourceSha256:"a".repeat(64),backup:"arbitrary.db"}])await assert.rejects(()=>prepareFailedContinuation(options),/PREPARE_OPTIONS_REQUIRED/);
});
test("only the exact registered unresolved historical step may remain; never zero it or admit another",()=>{
  const summary={count:1,sha256:ORPHAN.rowsSha256,ids:[ORPHAN.stepId],sequences:[ORPHAN.sequence]};assert.doesNotThrow(()=>assertOrphanSummary(summary));
  for(const mutate of [s=>s.count=0,s=>s.count=2,s=>s.sha256="0".repeat(64),s=>s.ids=["new-running-step"],s=>s.sequences=[545],s=>s.sequences.push(546)]){const s=structuredClone(summary);mutate(s);assert.throws(()=>assertOrphanSummary(s),/UNREGISTERED_RUNNING_STEP/);}
});
async function isolated(fn){const root=await mkdtemp(path.join(tmpdir(),"n2c-r11-copy-"));try{await fn(root);}finally{assert.ok(path.resolve(root).startsWith(path.resolve(tmpdir(),"n2c-r11-copy-")));await rm(root,{recursive:true});}}
async function dbFixture(root){const source=path.join(root,"source.db"),db=new DatabaseSync(source);db.exec("CREATE TABLE fixture(id TEXT PRIMARY KEY,value TEXT); INSERT INTO fixture VALUES('synthetic','not research evidence')");db.close();const target=path.join(root,"child");await mkdir(target);return {source,destination:path.join(target,"research.db"),sha256:await fileHash(source)};}
test("exclusive copy preserves every byte and failed history without opening a write connection",async()=>isolated(async root=>{
  const f=await dbFixture(root),before=await readFile(f.source),fetch=globalThis.fetch;globalThis.fetch=()=>{throw Error("No network");};
  try{await copyExactClosedDatabase(f.source,f.destination,f.sha256);assert.deepEqual(await readFile(f.destination),before);assert.deepEqual(await readFile(f.source),before);await assert.rejects(()=>copyExactClosedDatabase(f.source,f.destination,f.sha256),/DESTINATION_EXISTS/);}finally{globalThis.fetch=fetch;}
}));
test("copy rejects stale hash, source aliases to destination, malformed/WAL DB and sidecars",async()=>isolated(async root=>{
  const f=await dbFixture(root);await assert.rejects(()=>copyExactClosedDatabase(f.source,f.destination,"0".repeat(64)),/CLOSED_SOURCE_PIN/);await assert.rejects(()=>copyExactClosedDatabase(f.source,f.source,f.sha256),/DESTINATION_EXISTS/);
  for(const suffix of ["-wal","-shm","-journal"]){await writeFile(f.source+suffix,"synthetic");await assert.rejects(()=>copyExactClosedDatabase(f.source,f.destination,f.sha256),/SIDECAR/);await rm(f.source+suffix);}
  const db=new DatabaseSync(f.source);db.exec("PRAGMA journal_mode=WAL");db.close();const walHash=await fileHash(f.source);await assert.rejects(()=>copyExactClosedDatabase(f.source,f.destination,walHash),/CLOSED_SOURCE_PIN|SIDECAR/);
}));
