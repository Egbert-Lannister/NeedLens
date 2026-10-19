import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp,mkdir,writeFile,readFile,rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { BATCH,REVIEWED,FAILURE_KIND } from "./fresh-matrix-failure-resume-v07.mjs";
import { CHAIN_KIND,chainArguments,assertFirstFailureParent,inspectFailureChain,chainWorker,verifyChainHistory } from "./fresh-matrix-failure-chain-v07.mjs";

const hash=x=>createHash("sha256").update(x).digest("hex"),H="a".repeat(64),owner="benchmark-v07-isolated-owner",execution="resume-failure-synthetic-first";
const argv=id=>[`--batch=${BATCH}`,`--case=${id}`,"--engine=3",`--execution=${execution}`,`--expected-arm-sha256=${REVIEWED[id].arm}`,`--expected-terminal-sha256=${H}`];
test("second-link CLI is explicit and cannot select initial, plan, deeper implicit scope or credentials",()=>{
  for(const id of Object.keys(REVIEWED))assert.equal(chainArguments(["--inspect-failure",...argv(id)]).caseId,id);
  assert.equal(chainArguments(["--prepare-failure",...argv("specific"),`--expected-checkpoint-sha256=${H}`]).mode,"prepare");
  const run=["--resume-failure",...argv("specific"),"--review=failure-reviews/recovery-synthetic/review.json",`--expected-review-sha256=${H}`];
  assert.throws(()=>chainArguments(run),/AUTHORIZATION/);assert.equal(chainArguments([...run,"--execute-authorized"]).mode,"resume");
  for(const arg of ["--retry-failed","--key=secret","--execute-authorized","--loop","--batch=other"])assert.throws(()=>chainArguments(["--inspect-failure",...argv("specific"),arg]));
  for(const replacement of ["execution","resume-plan-synthetic","../escape"])assert.throws(()=>chainArguments(["--inspect-failure",...argv("specific").map(a=>a.startsWith("--execution=")?"--execution="+replacement:a)]));
});
function snapshot(){
  const calls=[];for(let number=1;number<=3;number++){const base={number,service:"model",caseId:"specific",method:"POST",origin:"https://sytokens.cn",path:"/v1/chat/completions",startedAt:"2026-10-15T06:00:00.000Z"};calls.push({...base,type:"started",modelRequest:{model:"gpt-6-luna"},publicRequest:{url:"https://sytokens.cn/v1/chat/completions",method:"POST"}});calls.push({...base,type:"failed",failure:"PUBLIC_TRANSPORT_FAILED",receivedResponse:false,endedAt:"2026-10-15T06:00:01.000Z"});}
  return {options:{caseId:"specific",engine:3,execution},manifest:{objective:"fixed",audience:"audience",sourceSha256:"cd84a3daf4b4d6fe5b1529745c10cca7a8bbc3c2ddca2def3f6c4a989ec3bd18"},execution:{failureProtocol:FAILURE_KIND},failureHistory:{protocol:FAILURE_KIND,sourceExecution:"execution",originalTerminalSha256:REVIEWED.specific.terminal,reviewSha256:H},result:{exitCode:1,signal:null,closedAt:"2026-10-15T06:00:02.000Z"},metrics:{status:"failed_not_accepted",failure:"BASELINE_TERMINAL_OR_OPERATOR_ATTENTION",startedAt:"2026-10-15T05:00:00.000Z",endedAt:"2026-10-15T06:00:01.000Z",physicalRequests:3,modelRequests:3,unknownOutcomeRequests:3},saved:{run:{id:"r",project_id:"p",status:"failed",current_stage:"analyzing",error:"Connection error.",updated_at:"1970-01-01T00:00:01.000Z",research:{tasks:[],sourceStatuses:[],evaluation:null,snapshotId:null,artifacts:{}}}},calls,inventory:[],terminalSha256:H};
}
test("second link binds first protocol and reviewed root; unknown/deeper/relabelled parents are refused",()=>{
  const options=chainArguments(["--inspect-failure",...argv("specific")]);assert.doesNotThrow(()=>assertFirstFailureParent(snapshot(),options));
  for(const change of [s=>s.failureHistory.protocol=CHAIN_KIND,s=>s.execution.failureProtocol=CHAIN_KIND,s=>s.execution.continuationDepth=2,s=>s.failureHistory.originalTerminalSha256="b".repeat(64),s=>s.failureHistory.sourceExecution="other",s=>s.options.execution="resume-failure-another",s=>s.saved.run.error="Citation mismatch",s=>s.calls.pop(),s=>s.calls[1].type="finished"]){const s=snapshot();change(s);assert.throws(()=>assertFirstFailureParent(s,options));}
});
test("second derived worker preserves native loop and adds only explicit protocol/guard delta",async()=>{
  const original=await readFile("prisma/backups/verification/bench-v07/fresh-comparison-20261004-r2/specific-engine3/harness/baseline-arm-runner-v07.worker.test.ts"),derived=chainWorker(original),native=original.toString();
  assert.equal(derived.substitutions.length,13);assert(derived.source.includes('from "./fresh-matrix-failure-chain-v07.mjs"'));
  const loop=s=>s.slice(s.indexOf('    while (run.status !== "completed"'),s.indexOf('    status = "completed_pending_independent_review";'));
  assert.equal(loop(derived.source).replace('      await verifyFailureHarness(continuation.reviewFile, process.env.N2C_FAILURE_REVIEW_SHA256);\n',""),loop(native));
  assert(derived.source.includes('controlResearch(run.id, "resume", {})'));assert(!derived.source.includes("retry_failed"));assert(derived.source.includes("continuationDepth: 2"));assert.throws(()=>chainWorker(Buffer.concat([original,Buffer.from("\n")])),/WORKER_BASE_CHANGED/);
});
async function fixture(t){
  const root=await mkdtemp(path.join(tmpdir(),"n2c-second-failure-"));t.after(async()=>{assert(path.resolve(root).startsWith(path.resolve(tmpdir())+path.sep)&&path.basename(root).startsWith("n2c-second-failure-"));await rm(root,{recursive:true,force:true});});
  const arm=path.join(root,"prisma/backups/verification/bench-v07",BATCH,"specific-engine3");await mkdir(path.join(arm,execution,"released-executor-lock"),{recursive:true});await mkdir(path.join(arm,"execution"));
  await writeFile(path.join(arm,execution,"released-executor-lock/owner.json"),JSON.stringify({pid:10}));await writeFile(path.join(arm,execution,"released-executor-lock/child.json"),JSON.stringify({pid:11}));await writeFile(path.join(arm,"execution/old-failure.json"),"{}");
  const database=path.join(arm,"research.db"),db=new DatabaseSync(database);
  db.exec("CREATE TABLE User(id TEXT);CREATE TABLE Project(id TEXT,userId TEXT,ideaDescription TEXT,targetUsers TEXT);CREATE TABLE ValidationRun(id TEXT,projectId TEXT,engineVersion INTEGER,status TEXT,currentStage TEXT,error TEXT,leaseUntil INTEGER,leaseToken TEXT,updatedAt INTEGER,researchState TEXT,objective TEXT,serverAdvance INTEGER,completedAt INTEGER);CREATE TABLE ResearchPlan(id TEXT,runId TEXT,revision INTEGER,version INTEGER,approvedAt INTEGER);CREATE TABLE ResearchSnapshot(id TEXT);CREATE TABLE ResearchEvaluation(id TEXT);CREATE TABLE AiOutput(id TEXT);CREATE TABLE ResearchTask(id TEXT);CREATE TABLE ResearchEvidence(id TEXT);CREATE TABLE ResearchClaimV3(id TEXT);");
  db.prepare("INSERT INTO User VALUES (?)").run(owner);db.prepare("INSERT INTO Project VALUES (?,?,?,?)").run("p",owner,"fixed","audience");db.prepare("INSERT INTO ValidationRun VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)").run("r","p",3,"failed","analyzing","Connection error.",null,null,1000,'{"revision":1,"round":1,"questions":[]}',"fixed",0,null);db.prepare("INSERT INTO ResearchPlan VALUES (?,?,?,?,?)").run("plan","r",1,1,500);db.close();
  const s=snapshot();s.manifest.workspaceRoot=root;s.metrics.databaseSha256=hash(await readFile(database));const options=chainArguments(["--inspect-failure",...argv("specific")]);
  return {root,arm,database,s,options,deps:{root,alive:()=>false,verify:false,now:2000,readTerminalImpl:async()=>s}};
}
test("second-link SQLite audit stays read-only and binds current closed DB plus all ancestor trees",async t=>{
  const f=await fixture(t),before=hash(await readFile(f.database)),inspected=await inspectFailureChain(f.options,f.deps);
  assert.equal(inspected.checkpoint.kind,CHAIN_KIND);assert.equal(inspected.checkpoint.continuationDepth,2);assert.equal(inspected.checkpoint.parentFailureReviewSha256,H);assert.equal(inspected.checkpoint.databaseSha256,before);assert.equal(hash(await readFile(f.database)),before);assert.equal(inspected.databaseWrites,0);assert.equal(inspected.networkCalls,0);assert.deepEqual(inspected.checkpoint.resumeBody,{});
  await inspectFailureChain({...f.options,checkpointSha256:inspected.checkpointSha256},f.deps);
  await assert.rejects(inspectFailureChain({...f.options,checkpointSha256:"b".repeat(64)},f.deps),/CHECKPOINT_CHANGED/);
  await writeFile(path.join(f.arm,"execution/extra-old-call.json"),"{}");await assert.rejects(verifyChainHistory(f.arm,inspected.checkpoint),/ANCESTOR_FILES_CHANGED/);
});
test("second-link audit rejects active process, altered DB, foreign owner and active lease",async t=>{
  const f=await fixture(t);await assert.rejects(inspectFailureChain(f.options,{...f.deps,alive:()=>true}),/CHANGED_DURING_INSPECTION/);
  await writeFile(f.database+"-wal","synthetic");await assert.rejects(inspectFailureChain(f.options,f.deps),/DATABASE_SIDECAR/);await rm(f.database+"-wal");
  const db=new DatabaseSync(f.database);db.exec("UPDATE Project SET userId='other'");db.close();await assert.rejects(inspectFailureChain(f.options,f.deps),/DATABASE_NOT_CLOSED_CHECKPOINT/);
  f.s.metrics.databaseSha256=hash(await readFile(f.database));await assert.rejects(inspectFailureChain(f.options,f.deps),/NATIVE_CHECKPOINT_CHANGED/);
  const db2=new DatabaseSync(f.database);db2.prepare("UPDATE Project SET userId=?").run(owner);db2.exec("UPDATE ValidationRun SET leaseToken='active',leaseUntil=3000");db2.close();f.s.metrics.databaseSha256=hash(await readFile(f.database));await assert.rejects(inspectFailureChain(f.options,f.deps),/EXPIRED_LEASE/);
});
