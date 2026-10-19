import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp,mkdir,writeFile,readFile,rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { BATCH,REVIEWED,FAILURE_KIND } from "./fresh-matrix-failure-resume-v07.mjs";
import { CHAIN_KIND } from "./fresh-matrix-failure-chain-v07.mjs";
import { failureAncestry, ancestryDigest } from "./fresh-matrix-failure-lineage-v07.mjs";
import { TIMEOUT_KIND,timeoutArguments,assertAncestryLedger,assertTimeoutParent,inspectTimeoutFailure,timeoutWorker,verifyTimeoutHistory } from "./fresh-matrix-timeout-resume-v07.mjs";

import { FOLLOWUP_FAILURE_LINEAGE_PROTOCOL } from "./fresh-matrix-failure-lineage-v07.mjs";
import { assertTimeoutFailure,timeoutRetryProof,assertResumedCheckpoint } from "./fresh-matrix-timeout-policy-v07.mjs";
const sha=x=>createHash("sha256").update(x).digest("hex"),H="a".repeat(64),owner="benchmark-v07-isolated-owner";
const argv=(id,depth=3)=>[`--batch=${BATCH}`,`--case=${id}`,"--engine=3",`--execution=resume-failure-synthetic-${depth}`,`--expected-arm-sha256=${REVIEWED[id].arm}`,`--expected-terminal-sha256=${H}`];
function snapshot(depth=3){
  const body=JSON.stringify({model:"gpt-6-luna",messages:[{role:"user",content:"Synthetic offline test, not real research."}]}),calls=[];
  for(let number=1;number<=3;number++){const base={number,service:"model",caseId:"specific",method:"POST",origin:"https://sytokens.cn",path:"/v1/chat/completions",startedAt:new Date(Date.parse("2026-10-15T06:00:00.000Z")+(number-1)*122000).toISOString()};calls.push({...base,type:"started",modelRequest:{model:"gpt-6-luna"},requestBodySha256:sha(body),publicRequest:{url:"https://sytokens.cn/v1/chat/completions",method:"POST",body}});calls.push({...base,type:"failed",failure:"PUBLIC_TRANSPORT_FAILED",receivedResponse:false,endedAt:new Date(Date.parse(base.startedAt)+120400).toISOString(),elapsedMs:120400,usageKnown:false,costUsd:null});}
  const common={manifest:{objective:"fixed",audience:"audience",sourceSha256:"cd84a3daf4b4d6fe5b1529745c10cca7a8bbc3c2ddca2def3f6c4a989ec3bd18"},result:{exitCode:1,signal:null,closedAt:"2026-10-15T06:06:06.000Z"},metrics:{status:"failed_not_accepted",failure:"BASELINE_TERMINAL_OR_OPERATOR_ATTENTION",startedAt:"2026-10-15T05:00:00.000Z",endedAt:"2026-10-15T06:06:05.000Z",physicalRequests:3,modelRequests:3,unknownOutcomeRequests:3},saved:{run:{id:"r",project_id:"p",status:"failed",current_stage:"analyzing",error:"Request timed out.",updated_at:"1970-01-01T00:00:01.000Z",research:{revision:1,tasks:[],sourceStatuses:[],evaluation:null,snapshotId:null,artifacts:{}}}},calls,inventory:[]};
  let prior={...common,options:{caseId:"specific",engine:3,execution:"execution"},terminalSha256:REVIEWED.specific.terminal};
  for(let i=1;i<=depth;i++){
    const protocol=i===1?FAILURE_KIND:i===2?CHAIN_KIND:i===3?FOLLOWUP_FAILURE_LINEAGE_PROTOCOL:TIMEOUT_KIND;
    prior={...common,options:{caseId:"specific",engine:3,execution:"resume-failure-synthetic-"+i},execution:{failureProtocol:protocol,...(i>1?{continuationDepth:i}:{})},failureHistory:{protocol,sourceExecution:prior.options.execution,originalTerminalSha256:prior.terminalSha256,reviewSha256:H,...(i>1?{continuationDepth:i,rootTerminalSha256:REVIEWED.specific.terminal,parentFailureReviewSha256:H}:{})},failureOriginal:prior,terminalSha256:H};
  }
  return prior;
}
test("timeout phases require exact case/arm, explicit terminal/checkpoint/review and single execution authorization",()=>{
  for(const id of Object.keys(REVIEWED))assert.equal(timeoutArguments(["--inspect-failure",...argv(id)]).caseId,id);
  assert.equal(timeoutArguments(["--prepare-failure",...argv("specific"),`--expected-checkpoint-sha256=${H}`]).mode,"prepare");
  const run=["--resume-failure",...argv("specific"),"--review=failure-reviews/recovery-synthetic/review.json",`--expected-review-sha256=${H}`];
  assert.throws(()=>timeoutArguments(run),/AUTHORIZATION/);assert.equal(timeoutArguments([...run,"--execute-authorized"]).mode,"resume");
  for(const arg of ["--retry-failed","--key=secret","--execute-authorized","--loop","--batch=other","--allow-partial"])assert.throws(()=>timeoutArguments(["--inspect-failure",...argv("specific"),arg]));
  for(const execution of ["execution","resume-plan-synthetic","../escape"])assert.throws(()=>timeoutArguments(["--inspect-failure",...argv("specific").map(a=>a.startsWith("--execution=")?"--execution="+execution:a)]));
});
test("fourth and subsequent continuations retain exact acyclic depth and root rather than relabeling history",()=>{
  for(const depth of [3,4,5,8]){
    const s=snapshot(depth),options=timeoutArguments(["--inspect-failure",...argv("specific",depth)]),rows=assertTimeoutParent(s,options);
    assert.equal(rows.length,depth+1);assert.equal(rows.at(-1).terminalSha256,REVIEWED.specific.terminal);
    assert.equal(rows[0].continuationDepth,depth);assert.equal(rows[depth-1].protocol,FAILURE_KIND);
  }
  const options=timeoutArguments(["--inspect-failure",...argv("specific")]);
  for(const change of [s=>s.execution.failureProtocol=FAILURE_KIND,s=>s.execution.continuationDepth=9,s=>s.failureHistory.rootTerminalSha256=H,s=>s.failureOriginal.options.execution=s.options.execution,s=>s.failureOriginal=s,s=>s.failureOriginal.failureHistory.protocol=TIMEOUT_KIND,s=>s.failureOriginal.failureOriginal.failureOriginal.terminalSha256=H,s=>s.saved.run.current_stage="evaluating",s=>s.saved.run.error="Invalid model JSON",s=>s.result.signal="SIGTERM",s=>s.calls.pop(),s=>s.calls.at(-1).type="finished"]){const s=snapshot();change(s);assert.throws(()=>assertTimeoutParent(s,options));}
  assert.throws(()=>assertTimeoutParent(snapshot(1),{...options,execution:"resume-failure-synthetic-1"}),/AUDITED_PARENT/);
});
test("timeout only accepts three failed native attempts of the same byte-exact model request",()=>{
  const options=timeoutArguments(["--inspect-failure",...argv("specific")]);
  for(const change of [s=>s.calls[0].requestBodySha256=H,s=>s.calls[0].modelRequest.model="other",s=>s.calls[0].origin="https://other.example",s=>{s.calls[0].publicRequest.body="different";s.calls[0].requestBodySha256=sha("different");},s=>delete s.calls[0].requestBodySha256]){const s=snapshot();change(s);assert.throws(()=>assertTimeoutParent(s,options),/RETRY_REQUEST/);}
});
const nativeRows=s=>s.calls.filter(c=>c.type==="failed").map(c=>({purpose:"research_v3_quote_fidelity",status:"failed",durationMs:c.elapsedMs+5,inputTokens:0,outputTokens:0,totalTokens:0,createdAt:Date.parse(c.endedAt)+5}));
test("three 120-second timeout receipts must be sequential, response-free and consistent with native usage",()=>{
  const s=snapshot(),proof=timeoutRetryProof(s,nativeRows(s));
  assert.equal(proof.configuredTimeoutMs,120000);assert.equal(proof.requests.length,3);assert.equal(proof.knownUsage,false);assert.equal(proof.costUsd,null);assert.equal(proof.failedTokenZerosAreNotUsageProof,true);
  for(const mutate of [s=>s.saved.run.error="Connection error.",s=>s.saved.run.research.evaluation={},s=>s.saved.run.research.revision=2,s=>s.calls[1].elapsedMs=119999,s=>s.calls[1].endedAt=s.calls[0].startedAt,s=>s.calls[1].receivedResponse=true,s=>s.calls[1].usageKnown=true,s=>s.calls[1].costUsd=0,s=>s.calls[1].failure="HTTP_500",s=>s.calls[2].startedAt=s.calls[0].startedAt,s=>s.calls.push({...s.calls[0],number:4}),s=>s.calls.push({...s.calls[1]})]){const copy=structuredClone(s);mutate(copy);assert.throws(()=>assertTimeoutFailure(copy));}
  for(const mutate of [r=>r.pop(),r=>r[0].purpose="another_purpose",r=>r[0].status="completed",r=>r[0].durationMs=119999,r=>r[0].createdAt-=100,r=>r[0].createdAt+=10001,r=>r[0].durationMs+=10000,r=>r[0].totalTokens=42]){const rows=nativeRows(s);mutate(rows);assert.throws(()=>timeoutRetryProof(s,rows));}
});
test("formal resume clears only failure status and never retries sources or resets research",()=>{
  const before={...snapshot().saved.run,engine_version:3,objective:"fixed"},after=structuredClone(before);after.status="running";after.error=null;
  assert.doesNotThrow(()=>assertResumedCheckpoint(before,after));
  for(const mutate of [r=>r.current_stage="evaluating",r=>r.id="different",r=>r.objective="expanded",r=>r.research.round=2,r=>r.research.evidence=[{}],r=>r.research.planApproved=false,r=>r.research.sourceStatuses=[] .concat({})]){const changed=structuredClone(after);mutate(changed);assert.throws(()=>assertResumedCheckpoint(before,changed));}
});
test("ancestry ledger rejects holes, repeated names, unknown protocols and a different reviewed root",()=>{
  const rows=failureAncestry(snapshot());assert.doesNotThrow(()=>assertAncestryLedger(rows,"specific",4));
  for(const change of [r=>r.pop(),r=>r[0].continuationDepth=9,r=>r[1].execution=r[0].execution,r=>r[1].protocol="invented",r=>r.at(-1).terminalSha256=H]){const r=structuredClone(rows);change(r);assert.throws(()=>assertAncestryLedger(r,"specific",4));}
});
test("timeout worker has only mechanical guard/accounting delta; no restart loop or source retry",async()=>{
  const original=await readFile("prisma/backups/verification/bench-v07/fresh-comparison-20261004-r2/specific-engine3/harness/baseline-arm-runner-v07.worker.test.ts"),derived=timeoutWorker(original),native=original.toString();
  assert.equal(derived.substitutions.length,13);assert(derived.source.includes('from "./fresh-matrix-timeout-resume-v07.mjs"'));
  const loop=s=>s.slice(s.indexOf('    while (run.status !== "completed"'),s.indexOf('    status = "completed_pending_independent_review";'));
  assert.equal(loop(derived.source).replace('      await verifyFailureHarness(continuation.reviewFile, process.env.N2C_FAILURE_REVIEW_SHA256);\n',""),loop(native));
  assert(derived.source.includes('controlResearch(run.id, "resume", {})'));assert(!derived.source.includes("retry_failed"));assert(derived.source.includes("continuationDepth: continuation.continuationDepth"));assert(derived.source.includes("ancestrySha256: continuation.ancestrySha256"));assert.throws(()=>timeoutWorker(Buffer.concat([original,Buffer.from("\n")])),/WORKER_BASE_CHANGED/);
  assert.equal(sha(await readFile("scripts/fresh-matrix-failure-resume-v07.mjs")),"ad138cc8ab104493ff531a3b8bf9ed87eb6a282bbf3ca8aae2db7d64e9b51fd8");
  assert.equal(sha(await readFile("scripts/fresh-matrix-failure-chain-v07.mjs")),"a15050a48aec66cf8e0c5c8a84e258f0ff126d660570d98516924151764d6374");
});
async function fixture(t){
  const root=await mkdtemp(path.join(tmpdir(),"n2c-timeout-failure-"));t.after(async()=>{assert(path.resolve(root).startsWith(path.resolve(tmpdir())+path.sep)&&path.basename(root).startsWith("n2c-timeout-failure-"));await rm(root,{recursive:true,force:true});});
  const s=snapshot(),execution=s.options.execution,arm=path.join(root,"prisma/backups/verification/bench-v07",BATCH,"specific-engine3");
  for(const row of failureAncestry(s)){await mkdir(path.join(arm,row.execution),{recursive:true});await writeFile(path.join(arm,row.execution,"immutable.json"),"{}");}
  await mkdir(path.join(arm,execution,"released-executor-lock"));await writeFile(path.join(arm,execution,"released-executor-lock/owner.json"),JSON.stringify({pid:10}));await writeFile(path.join(arm,execution,"released-executor-lock/child.json"),JSON.stringify({pid:11}));
  const database=path.join(arm,"research.db"),db=new DatabaseSync(database);
  db.exec("CREATE TABLE User(id TEXT);CREATE TABLE Project(id TEXT,userId TEXT,ideaDescription TEXT,targetUsers TEXT);CREATE TABLE ValidationRun(id TEXT,projectId TEXT,engineVersion INTEGER,status TEXT,currentStage TEXT,error TEXT,leaseUntil INTEGER,leaseToken TEXT,updatedAt INTEGER,researchState TEXT,objective TEXT,serverAdvance INTEGER,completedAt INTEGER);CREATE TABLE ResearchPlan(id TEXT,runId TEXT,revision INTEGER,version INTEGER,approvedAt INTEGER);CREATE TABLE ResearchSnapshot(id TEXT);CREATE TABLE ResearchEvaluation(id TEXT);CREATE TABLE AiOutput(id TEXT);CREATE TABLE ResearchTask(id TEXT);CREATE TABLE ResearchEvidence(id TEXT);CREATE TABLE ResearchClaimV3(id TEXT);CREATE TABLE ResearchUsage(runId TEXT,revision INTEGER,purpose TEXT,status TEXT,durationMs INTEGER,inputTokens INTEGER,outputTokens INTEGER,totalTokens INTEGER,createdAt INTEGER);");
  db.prepare("INSERT INTO User VALUES (?)").run(owner);db.prepare("INSERT INTO Project VALUES (?,?,?,?)").run("p",owner,"fixed","audience");db.prepare("INSERT INTO ValidationRun VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)").run("r","p",3,"failed","analyzing","Request timed out.",null,null,1000,'{"revision":1,"round":1,"questions":[]}',"fixed",0,null);db.prepare("INSERT INTO ResearchPlan VALUES (?,?,?,?,?)").run("plan","r",1,1,500);for(const end of s.calls.filter(c=>c.type==="failed"))db.prepare("INSERT INTO ResearchUsage VALUES (?,?,?,?,?,?,?,?,?)").run("r",1,"research_v3_semantic_review","failed",120405,0,0,0,Date.parse(end.endedAt)+5);db.close();
  s.manifest.workspaceRoot=root;s.metrics.databaseSha256=sha(await readFile(database));const options=timeoutArguments(["--inspect-failure",...argv("specific")]);
  return {root,arm,database,s,options,deps:{root,alive:()=>false,verify:false,now:2000,readTerminalImpl:async()=>s}};
}
test("timeout SQLite inspection stays read-only and binds all ancestor bytes plus closed checkpoint",async t=>{
  const f=await fixture(t),before=sha(await readFile(f.database)),r=await inspectTimeoutFailure(f.options,f.deps);
  assert.equal(r.checkpoint.kind,TIMEOUT_KIND);assert.equal(r.checkpoint.continuationDepth,4);assert.equal(r.checkpoint.ancestrySha256,ancestryDigest(r.checkpoint.ancestry));assert.equal(sha(await readFile(f.database)),before);assert.equal(r.databaseWrites,0);assert.equal(r.networkCalls,0);assert.deepEqual(r.checkpoint.resumeBody,{});assert.equal(r.checkpoint.retryFailedSources,false);
  await inspectTimeoutFailure({...f.options,checkpointSha256:r.checkpointSha256},f.deps);
  await assert.rejects(inspectTimeoutFailure({...f.options,checkpointSha256:"b".repeat(64)},f.deps),/CHECKPOINT_CHANGED/);
  await writeFile(path.join(f.arm,"execution/extra.json"),"{}");await assert.rejects(verifyTimeoutHistory(f.arm,r.checkpoint),/ANCESTOR_FILES_CHANGED/);
});
test("timeout rejects running PID, WAL, database drift, wrong owner and live lease",async t=>{
  const f=await fixture(t);await assert.rejects(inspectTimeoutFailure(f.options,{...f.deps,alive:()=>true}),/CHANGED_DURING_INSPECTION/);
  await writeFile(f.database+"-wal","synthetic");await assert.rejects(inspectTimeoutFailure(f.options,f.deps),/DATABASE_SIDECAR/);await rm(f.database+"-wal");
  let db=new DatabaseSync(f.database);db.exec("UPDATE Project SET userId='other'");db.close();await assert.rejects(inspectTimeoutFailure(f.options,f.deps),/DATABASE_NOT_CLOSED_CHECKPOINT/);
  f.s.metrics.databaseSha256=sha(await readFile(f.database));await assert.rejects(inspectTimeoutFailure(f.options,f.deps),/NATIVE_CHECKPOINT_CHANGED/);
  db=new DatabaseSync(f.database);db.prepare("UPDATE Project SET userId=?").run(owner);db.exec("UPDATE ValidationRun SET leaseToken='active',leaseUntil=3000");db.close();f.s.metrics.databaseSha256=sha(await readFile(f.database));await assert.rejects(inspectTimeoutFailure(f.options,f.deps),/EXPIRED_LEASE/);
});
