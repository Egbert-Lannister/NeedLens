import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,mkdir,writeFile,readFile,rm,readdir} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {createRecoveryDAG,digest} from "./research-recovery-dag-v07.mjs";
import {classifyRecoveryFailure,RECOVERY_PROTOCOL,assertRecoveryEnvelope} from "./research-recovery-contract-v07.mjs";
import {readSealedTerminal,adapterRegistry} from "./research-recovery-terminal-v07.mjs";
import {followupFailureFixture} from "./fresh-matrix-timeout-fixture-v07.mjs";
import {timeoutFixture} from "./fresh-matrix-timeout-semantic-fixture-v07.mjs";
import {unifiedRecoveryFixture} from "./research-recovery-fixture-v07.mjs";
import {recoveryArguments,recoveryDependencyPins,recoveryWorker,resumeRecovery,prepareRecovery} from "./research-recovery-v07.mjs";
import {REVIEWED} from "./fresh-matrix-failure-resume-v07.mjs";
import {assertResumedCheckpoint} from "./research-recovery-contract-v07.mjs";
import {DatabaseSync} from "node:sqlite";
import {inspectRecovery,loadPinnedHarness,withRecoveryLaunchClaim} from "./research-recovery-v07.mjs";
function failure(kind="timeout"){
 const calls=[],body=JSON.stringify({model:"gpt-6-luna",messages:[{role:"user",content:"Offline synthetic recovery test"}]}),duration=kind==="timeout"?120400:1400;
 for(let number=1;number<=3;number++){const startedAt=new Date(1792051200000+(number-1)*(duration+2000)).toISOString(),base={number,service:"model",origin:"https://sytokens.cn",path:"/v1/chat/completions",startedAt};calls.push({...base,type:"started",requestBodySha256:digest(body),publicRequest:{body},modelRequest:{model:"gpt-6-luna"}});calls.push({...base,type:"failed",failure:"PUBLIC_TRANSPORT_FAILED",receivedResponse:false,elapsedMs:duration,endedAt:new Date(Date.parse(startedAt)+duration).toISOString(),usageKnown:false,costUsd:null});}
 const snapshot={calls,result:{exitCode:1,signal:null},metrics:{status:"failed_not_accepted",failure:"BASELINE_TERMINAL_OR_OPERATOR_ATTENTION"},saved:{run:{status:"failed",current_stage:"analyzing",error:kind==="timeout"?"Request timed out.":"Connection error.",research:{revision:1}}}};
 const usage=calls.filter(c=>c.type==="failed").map(c=>({purpose:"research_v3_semantic_review",status:"failed",durationMs:duration+5,inputTokens:0,outputTokens:0,totalTokens:0,createdAt:Date.parse(c.endedAt)+5}));return {snapshot,usage};
}
test("one classifier distinguishes transport, timeout, no-response, schema, cancel and unknown without authorizing ambiguous work",()=>{
 for(const kind of ["connection","timeout"]){const {snapshot,usage}=failure(kind),proof=classifyRecoveryFailure(snapshot,usage);assert.equal(proof.kind,kind);assert.equal(proof.recoverable,true);assert.equal(proof.costUsd,null);assert.equal(proof.knownUsage,false);}
 for(const [error,kind]of [["Invalid model JSON","schema"],["Unexpected failure","no_response"]]){const f=failure();f.snapshot.saved.run.error=error;const result=classifyRecoveryFailure(f.snapshot,f.usage);assert.equal(result.kind,kind);assert.equal(result.recoverable,false);}
 const c=failure();c.snapshot.saved.run.status="cancelled";assert.equal(classifyRecoveryFailure(c.snapshot,c.usage).kind,"cancelled");const u=failure();u.snapshot.calls=[];u.snapshot.saved.run.error="unknown";assert.equal(classifyRecoveryFailure(u.snapshot,u.usage).kind,"unknown");
 for(const mutate of [f=>f.snapshot.calls.pop(),f=>f.snapshot.calls[1].receivedResponse=true,f=>f.snapshot.calls[1].type="finished",f=>f.snapshot.calls[0].publicRequest.body="changed",f=>f.usage[0].status="success",f=>f.usage[0].durationMs=10,f=>f.snapshot.saved.run.current_stage="evaluating",f=>f.snapshot.saved.run.research.snapshotId="confirmed"]){const f=failure();mutate(f);assert.equal(classifyRecoveryFailure(f.snapshot,f.usage).recoverable,false);}
});
test("DAG loads each blob once per inspection, rechecks once and rejects cycles or TOCTOU drift",async t=>{
 const folder=await mkdtemp(path.join(os.tmpdir(),"n2c-recovery-dag-"));t.after(async()=>{assert(path.basename(folder).startsWith("n2c-recovery-dag-")&&path.resolve(folder).startsWith(path.resolve(os.tmpdir())+path.sep));await rm(folder,{recursive:true,force:true});});const file=path.join(folder,"a.json");await writeFile(file,"{}");const counts=new Map(),dag=createRecoveryDAG({boundary:folder,readBytes:async f=>{counts.set(f,(counts.get(f)||0)+1);return readFile(f);}});
 await dag.node("a",()=>dag.blob(file));await dag.node("a",()=>{throw Error("must reuse");});await dag.blob(file);await dag.exact(folder);const stats=await dag.seal();assert.equal(counts.get(file),2);assert.equal(stats.blobLoads,1);assert.equal(stats.blobRechecks,1);assert.equal(stats.nodeCacheHits,1);
 await assert.rejects(dag.node("cycle",()=>dag.node("cycle",()=>null)),/ANCESTRY_CYCLE/);
 const changed=createRecoveryDAG({boundary:folder});await changed.blob(file);await writeFile(file,"changed");await assert.rejects(changed.seal(),/BLOB_CHANGED/);
 const dirs=createRecoveryDAG({boundary:folder});await dirs.exact(folder);await writeFile(path.join(folder,"added"),"");await assert.rejects(dirs.seal(),/DIRECTORY_CHANGED/);
});
test("all frozen lineage protocols share one blob DAG without changing old terminal hashes",async t=>{
 assert.equal(adapterRegistry.length,5);assert(adapterRegistry.some(a=>a.protocol===RECOVERY_PROTOCOL));
 for(const f of [await followupFailureFixture(t),await timeoutFixture(t)]){
   const old=await f.load(),sealed=await readSealedTerminal({...f.options,terminalSha256:old.terminalSha256},{root:f.root,alive:()=>false});
   assert.equal(sealed.snapshot.terminalSha256,old.terminalSha256);assert.deepEqual(sealed.snapshot.inventory,old.inventory);assert.equal(sealed.diagnostics.blobLoads,sealed.diagnostics.uniqueBlobs);assert.equal(sealed.diagnostics.blobRechecks,sealed.diagnostics.uniqueBlobs);assert.equal(sealed.ancestry.length,old.failureHistory.continuationDepth+1);assert.equal(sealed.publicEvidenceManifest.provenance.receiptJoin,"execution_and_request_number");assert.equal(sealed.networkCalls,0);assert.equal(sealed.databaseRead,false);
 }
});
test("one envelope handles alternating connection/timeout failures across generations without changing reader",async t=>{
 const f=await unifiedRecoveryFixture(t),sealed=await f.load();
 assert.equal(sealed.snapshot.failureHistory.protocol,RECOVERY_PROTOCOL);assert.equal(sealed.snapshot.failureHistory.continuationDepth,6);
 assert.deepEqual(sealed.ancestry.map(a=>a.generation),[6,5,4,3,2,1,0]);assert.equal(sealed.snapshot.failureHistory.classification.kind,"timeout");assert.equal(sealed.snapshot.failureOriginal.failureHistory.classification.kind,"connection");
 assert.equal(sealed.diagnostics.blobLoads,sealed.diagnostics.uniqueBlobs);assert.equal(sealed.diagnostics.blobRechecks,sealed.diagnostics.uniqueBlobs);assert.equal(sealed.diagnostics.nodeLoads,7);
 assert.equal(sealed.publicEvidenceManifest.qualityAcceptance,false);assert.equal(sealed.publicEvidenceManifest.costUsd,null);
 const original=await readFile(path.join(f.directory,"review.json")),r=JSON.parse(original);r.envelope.failure.nativeUsageRows[0].status="success";const changed=await f.put(path.join(f.directory,"review.json"),r);
 const launch=JSON.parse(await readFile(path.join(f.output,"execution.json")));await f.put(path.join(f.output,"execution.json"),{...launch,failureReviewSha256:changed});
 await assert.rejects(f.load(),/RECOVERY_(EXECUTION|REVIEW|CLAIM)_BINDING/);
});
test("CLI pins explicit one-shot authority and native resume cannot change revision, plan or evidence",async()=>{
 const args=["--inspect","--batch=fresh-comparison-20261004-r2","--case=sparse","--engine=3","--execution=resume-failure-synthetic","--expected-arm-sha256="+REVIEWED.sparse.arm,"--expected-terminal-sha256="+"a".repeat(64)];
 assert.equal(recoveryArguments(args).executeAuthorized,false);assert.throws(()=>recoveryArguments([...args,"--execute-authorized"]),/AUTHORIZATION/);assert.throws(()=>recoveryArguments(args.map(s=>s==="--inspect"?"--prepare":s)),/CHECKPOINT/);
 await assert.rejects(resumeRecovery({mode:"resume"}),/AUTHORIZATION/);await assert.rejects(prepareRecovery({mode:"prepare"}),/PREPARE_MODE/);
 const before={id:"r",project_id:"p",engine_version:3,objective:"unchanged",status:"failed",error:"Request timed out.",current_stage:"analyzing",research:{revision:1,plan:{id:"p"},evidence:["e"],round:1}},after={...structuredClone(before),status:"running",error:null};assert.doesNotThrow(()=>assertResumedCheckpoint(before,after));
 for(const key of ["revision","plan","evidence"]){const next=structuredClone(after);next.research[key]="changed";assert.throws(()=>assertResumedCheckpoint(before,next),/CHANGED_SCOPE/);}
});
test("single worker is mechanical native resume and complete import closure has no error-specific executor branch",async()=>{
 const source=await readFile("scripts/baseline-arm-runner-v07.worker.test.ts"),worker=recoveryWorker(source),pins=await recoveryDependencyPins();
 assert.equal(worker.substitutions.length,13);assert.match(worker.source,/controlResearch\(run.id, "resume", \{\}\)/);assert.match(worker.source,/failureProtocol: continuation.kind, continuationDepth: continuation.generation/);assert.doesNotMatch(worker.source,/timeout-resume|failure-chain|failure-followup/);
 assert(pins["research-recovery-v07.mjs"]);assert(pins["research-recovery-terminal-v07.mjs"]);assert(pins["fresh-matrix-timeout-lineage-v07.mjs"]);assert(!pins["fresh-matrix-timeout-resume-v07.mjs"]);
 assert.throws(()=>recoveryWorker(Buffer.from(source.toString()+"\n")),/WORKER_BASE_CHANGED/);
});
async function databaseFixture(t){
 const root=await mkdtemp(path.join(os.tmpdir(),"n2c-recovery-db-"));t.after(async()=>{assert(path.basename(root).startsWith("n2c-recovery-db-")&&path.resolve(root).startsWith(path.resolve(os.tmpdir())+path.sep));await rm(root,{recursive:true,force:true});});
 const pin=REVIEWED.sparse,arm=path.join(root,"prisma/backups/verification/bench-v07/fresh-comparison-20261004-r2/sparse-engine3"),output=path.join(arm,pin.execution);await mkdir(path.join(output,"released-executor-lock"),{recursive:true});
 await writeFile(path.join(output,"released-executor-lock/owner.json"),JSON.stringify({pid:432101}));await writeFile(path.join(output,"released-executor-lock/child.json"),JSON.stringify({pid:432102}));
 const f=failure(),s=f.snapshot,owner="benchmark-v07-isolated-owner",objective="Synthetic offline database checkpoint",audience="Synthetic audience",updatedAt=1792051600000;
 const options={mode:"inspect",batch:"fresh-comparison-20261004-r2",caseId:"sparse",engine:3,execution:pin.execution,armSha256:pin.arm,terminalSha256:pin.terminal};
 s.options=options;s.terminalSha256=pin.terminal;s.inventory=[];s.execution={accessProfile:{publicMaterialsOnly:true}};s.manifest={workspaceRoot:root,sourceSha256:"cd84a3daf4b4d6fe5b1529745c10cca7a8bbc3c2ddca2def3f6c4a989ec3bd18",objective,audience};s.saved.run={...s.saved.run,id:"run",project_id:"project",engine_version:3,objective,updated_at:new Date(updatedAt).toISOString(),research:{revision:1,round:1,plan:{id:"plan"}}};s.result.closedAt=new Date(updatedAt+1000).toISOString();
 const database=path.join(arm,"research.db"),db=new DatabaseSync(database);
 db.exec("CREATE TABLE User(id TEXT);CREATE TABLE Project(id TEXT,userId TEXT,ideaDescription TEXT,targetUsers TEXT);CREATE TABLE ValidationRun(id TEXT,projectId TEXT,engineVersion INTEGER,status TEXT,currentStage TEXT,error TEXT,leaseUntil INTEGER,leaseToken TEXT,updatedAt INTEGER,researchState TEXT,objective TEXT,serverAdvance INTEGER,completedAt INTEGER);CREATE TABLE ResearchPlan(id TEXT,runId TEXT,revision INTEGER,version INTEGER,approvedAt INTEGER);CREATE TABLE ResearchSnapshot(id TEXT);CREATE TABLE ResearchEvaluation(id TEXT);CREATE TABLE AiOutput(id TEXT);CREATE TABLE ResearchTask(id TEXT);CREATE TABLE ResearchEvidence(id TEXT);CREATE TABLE ResearchClaimV3(id TEXT);CREATE TABLE ResearchUsage(runId TEXT,revision INTEGER,purpose TEXT,status TEXT,durationMs INTEGER,inputTokens INTEGER,outputTokens INTEGER,totalTokens INTEGER,createdAt INTEGER);");
 db.prepare("INSERT INTO User VALUES(?)").run(owner);db.prepare("INSERT INTO Project VALUES(?,?,?,?)").run("project",owner,objective,audience);db.prepare("INSERT INTO ValidationRun VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)").run("run","project",3,"failed","analyzing","Request timed out.",null,null,updatedAt,JSON.stringify(s.saved.run.research),objective,0,null);db.exec("INSERT INTO ResearchPlan VALUES('plan','run',1,1,1)");
 for(const row of f.usage)db.prepare("INSERT INTO ResearchUsage VALUES(?,?,?,?,?,?,?,?,?)").run("run",1,...["purpose","status","durationMs","inputTokens","outputTokens","totalTokens","createdAt"].map(k=>row[k]));db.close();
 s.metrics.databaseSha256=digest(await readFile(database));const sealed={snapshot:s,summary:{usage:{costUsd:null}},publicEvidenceManifestSha256:"b".repeat(64)};
 return {root,arm,database,s,options,deps:{root,alive:()=>false,verify:false,now:updatedAt+2000,readTerminalImpl:async()=>sealed},rehash:async()=>s.metrics.databaseSha256=digest(await readFile(database))};
}
test("inspect reads isolated checkpoint without DB writes and rejects stale pin, active lease, owner change and sidecars",async t=>{
 const f=await databaseFixture(t),before=digest(await readFile(f.database)),first=await inspectRecovery(f.options,f.deps);assert.equal(first.eligible,true);assert.equal(first.checkpoint.envelope.failure.kind,"timeout");assert.equal(first.checkpoint.envelope.generation,1);assert.equal(digest(await readFile(f.database)),before);
 assert.equal((await inspectRecovery({...f.options,checkpointSha256:first.checkpointSha256},f.deps)).checkpointSha256,first.checkpointSha256);
 await assert.rejects(inspectRecovery({...f.options,checkpointSha256:"b".repeat(64)},f.deps),/CHECKPOINT_CHANGED/);await assert.rejects(inspectRecovery(f.options,{...f.deps,alive:()=>true}),/EXECUTOR_ALIVE/);
 await writeFile(f.database+"-wal","synthetic");await assert.rejects(inspectRecovery(f.options,f.deps),/DATABASE_SIDECAR/);await rm(f.database+"-wal");
 let db=new DatabaseSync(f.database);db.exec("UPDATE ValidationRun SET leaseToken='active',leaseUntil=9999999999999");db.close();await assert.rejects(inspectRecovery(f.options,f.deps),/CLOSED_DATABASE_CHANGED/);await f.rehash();await assert.rejects(inspectRecovery(f.options,f.deps),/EXPIRED_LEASE/);
 db=new DatabaseSync(f.database);db.exec("UPDATE ValidationRun SET leaseToken=NULL,leaseUntil=NULL;UPDATE Project SET userId='other'");db.close();await f.rehash();await assert.rejects(inspectRecovery(f.options,f.deps),/DATABASE_SCOPE_CHANGED/);
});
test("schema and no-response-only failures cannot reach prepare even if the checkpoint is otherwise valid",async t=>{
 const f=await databaseFixture(t);for(const [error,kind]of [["Invalid model JSON","schema"],["Unknown no-response error","no_response"]]){
   const db=new DatabaseSync(f.database);db.prepare("UPDATE ValidationRun SET error=?").run(error);db.close();f.s.saved.run.error=error;await f.rehash();const r=await inspectRecovery(f.options,f.deps);assert.equal(r.eligible,false);assert.equal(r.failure.kind,kind);assert.equal(r.databaseWrites,0);
 }
});
test("historical executable imports are refused before evaluation unless every trusted byte and dependency is pinned",async t=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),"n2c-recovery-import-"));t.after(async()=>{assert(path.dirname(dir)===path.resolve(os.tmpdir())&&path.basename(dir).startsWith("n2c-recovery-import-"));await rm(dir,{recursive:true,force:true});delete globalThis.__n2cImportProbe;});
 const entry='import { value } from "./child.mjs"; globalThis.__n2cImportProbe = value; export { value };',child='export const value = "synthetic";';await writeFile(path.join(dir,"entry.mjs"),entry);await writeFile(path.join(dir,"child.mjs"),child);
 await assert.rejects(loadPinnedHarness(dir,{"entry.mjs":digest(entry)},["entry.mjs"]),/CLOSURE_MISSING/);assert.equal(globalThis.__n2cImportProbe,undefined);
 await assert.rejects(loadPinnedHarness(dir,{"entry.mjs":digest(entry),"child.mjs":"0".repeat(64)},["entry.mjs"]),/BYTES_CHANGED/);assert.equal(globalThis.__n2cImportProbe,undefined);
 const dynamic='export const child = () => import("./child.mjs");';await writeFile(path.join(dir,"dynamic.mjs"),dynamic);await assert.rejects(loadPinnedHarness(dir,{"dynamic.mjs":digest(dynamic)},["dynamic.mjs"]),/CLOSURE_MISSING/);assert.equal(globalThis.__n2cImportProbe,undefined);
 const result=await loadPinnedHarness(dir,{"entry.mjs":digest(entry),"child.mjs":digest(child)},["entry.mjs"]);assert.equal(result["entry.mjs"].value,"synthetic");
});
test("simultaneous launch claims exclude a second executor and pre-spawn failure archives only our lock",async t=>{
 const arm=await mkdtemp(path.join(os.tmpdir(),"n2c-recovery-claim-"));t.after(async()=>{assert(path.dirname(arm)===path.resolve(os.tmpdir())&&path.basename(arm).startsWith("n2c-recovery-claim-"));await rm(arm,{recursive:true,force:true});});
 let arrived,release;const ready=new Promise(r=>arrived=r),hold=new Promise(r=>release=r);let entered=0;
 const first=withRecoveryLaunchClaim({arm,reviewSha256:"a".repeat(64)},async()=>{entered++;arrived();await hold;throw Error("SYNTHETIC_CONFIGURATION_FAILED");});await ready;
 await assert.rejects(withRecoveryLaunchClaim({arm,reviewSha256:"a".repeat(64)},async()=>{entered++;}),{code:"EEXIST"});assert.equal(entered,1);release();await assert.rejects(first,/CONFIGURATION_FAILED/);
 assert(!(await readdir(arm)).includes(".failure-resume-lock"));const archive=(await readdir(arm)).find(n=>n.startsWith("prelaunch-recovery-")),record=JSON.parse(await readFile(path.join(arm,archive,"prelaunch-failure.json")));assert.equal(record.spawnEntered,false);assert.equal(record.noProviderRequestInitiatedByThisLaunch,true);
 await assert.rejects(withRecoveryLaunchClaim({arm,reviewSha256:"b".repeat(64)},async claim=>{await claim.markSpawnStarted();throw Error("SYNTHETIC_UNKNOWN_AFTER_LAUNCH");}),/UNKNOWN_AFTER_LAUNCH/);
 assert((await readdir(arm)).includes(".failure-resume-lock"));await assert.rejects(withRecoveryLaunchClaim({arm,reviewSha256:"b".repeat(64)},async()=>{}),{code:"EEXIST"});
});
