/** Offline contracts only. No real prepare, model requests, credentials or DB writes. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync,existsSync } from "node:fs";
import path from "node:path";
import { PIN,BACKUP,CALLS,argumentsFor,assertManifest,assertTerminal,assertInheritedRows,prepareFailedContinuation } from "./prepare-failed-r12-sparse-continuation-v07.mjs";
import { PIN as R11,PROTOCOL as R11_PROTOCOL } from "./prepare-failed-r11-sparse-continuation-v07.mjs";
import { PROTECTED_TABLES } from "./continue-failed-r8-sparse-v07.mjs";
import { ROOT,KIND,TARGET,objectiveFor,sha } from "./current-agent-acceptance-v07.mjs";
import { HARNESS,SNAPSHOT_FILES } from "./prepare-current-agent-continuation-v07.mjs";
const args=["--prepare","--prepare-authorized",`--parent=${PIN.batch}`,`--batch=${PIN.destination}`,"--case=sparse",`--execution=${PIN.execution}`,`--expected-source-sha256=${"a".repeat(64)}`,`--backup=${BACKUP.path}`];
const manifest=()=>({kind:KIND,batch:PIN.batch,sourceSha256:PIN.sourceSha256,target:TARGET,qualityAcceptance:false,humanReview:"not_performed",fairThreeEngineComparison:false,arms:[{caseId:"sparse",directory:"sparse-engine3",objectiveSha256:sha(objectiveFor("sparse"))}],researchOrigin:"repaired_failure_continuation",freshResearch:false,continuationProtocol:R11_PROTOCOL,continuationFrom:{batch:R11.batch,sourceSha256:R11.sourceSha256,manifestSha256:R11.manifestSha256,identitySha256:R11.identitySha256,databaseSha256:R11.databaseSha256},harness:Object.fromEntries(HARNESS.map(f=>[f,"a".repeat(64)])),snapshotFiles:Object.fromEntries(SNAPSHOT_FILES.map(f=>[f,"b".repeat(64)]))});
const out=path.join(ROOT,"prisma/backups/verification/bench-v07",PIN.batch,"sparse-engine3",PIN.execution),available=existsSync(path.join(out,"run.json"));
const read=name=>JSON.parse(readFileSync(path.join(out,name),"utf8"));
const terminal=()=>({metrics:read("metrics.json"),run:read("run.json"),result:read("process-result.json"),owner:read("released-executor-lock/owner.json"),child:read("released-executor-lock/child.json"),ownerAlive:false,childAlive:false});
test("read-only inspection has no options and preparation needs exact independent authorization",()=>{
  assert.deepEqual(argumentsFor(["--inspect"]),{mode:"inspect"});assert.deepEqual(argumentsFor(args),{mode:"prepare",sourceSha256:"a".repeat(64),backup:BACKUP.path});
  for(const bad of [["--inspect","--prepare-authorized"],args.filter(a=>a!=="--prepare-authorized"),[...args,"--resume"],[...args,"--execute-authorized"],[...args,"--api-key=secret"],[...args,args[2]]])assert.throws(()=>argumentsFor(bad));
});
test("no alternate batch, case, failure, ancestor, backup, or unchanged source is allowed",()=>{
  for(const [field,value] of [["parent",R11.batch],["batch",PIN.batch],["batch","../business"],["case","consumer"],["execution",R11.execution],["expected-source-sha256",PIN.sourceSha256],["expected-source-sha256","short"],["backup","arbitrary.db"]])assert.throws(()=>argumentsFor(args.map(a=>a.startsWith(`--${field}=`)?`--${field}=${value}`:a)));
});
test("R12 inherited protocol remains explicit with complete frozen source contracts",()=>{
  assert.doesNotThrow(()=>assertManifest(manifest()));
  for(const mutate of [m=>m.freshResearch=true,m=>m.fairThreeEngineComparison=true,m=>m.qualityAcceptance=true,m=>m.continuationProtocol="generic",m=>m.continuationFrom.databaseSha256="0".repeat(64),m=>m.continuationFrom.batch=PIN.batch,m=>m.arms.push(m.arms[0]),m=>delete m.harness[HARNESS[0]],m=>delete m.snapshotFiles[SNAPSHOT_FILES[0]],m=>m.target={...TARGET,model:"other"}]){const m=manifest();mutate(m);assert.throws(()=>assertManifest(m));}
});
test("registered sealed R12 is a natural failure, not an accepted report",{skip:!available},()=>{
  assert.doesNotThrow(()=>assertTerminal(terminal()));assert.equal(read("process-result.json").exitCode,1);
  for(const call of CALLS){const prefix=`calls/${String(call.number).padStart(6,"0")}`;assert.equal(sha(readFileSync(path.join(out,prefix+".request.json"))),call.requestSha256);assert.equal(sha(readFileSync(path.join(out,prefix+".response.raw.json"))),call.responseSha256);}
  assert.deepEqual(JSON.parse(read("calls/000002.response.raw.json").choices[0].message.content),{action:"decline"});
});
test("no live PID, success relabel, interrupted signal, changed error or missing usage may pass",{skip:!available},()=>{
  for(const mutate of [t=>t.ownerAlive=true,t=>t.childAlive=true,t=>t.owner.pid++,t=>t.child.pid++,t=>t.owner.execution="other",t=>t.result.exitCode=0,t=>t.result.signal="SIGKILL",t=>t.metrics.physicalRequestsThisExecution=1,t=>t.metrics.unknownUsageRequests=1,t=>t.metrics.reportsEditedByHarness=true,t=>t.run.status="completed",t=>t.run.error+="changed",t=>t.run.server_advance=true,t=>t.run.objective="Other question"]){const t=terminal();mutate(t);assert.throws(()=>assertTerminal(t));}
});
test("every old protected row must remain exact while new records may be appended",()=>{
  const before=Object.fromEntries(PROTECTED_TABLES.map(t=>[t,[{id:"old",data:"Original status including failed/unknown"}]])),after=Object.fromEntries(PROTECTED_TABLES.map(t=>[t,[...before[t],{id:"new",data:"Actual new execution"}]]));assert.doesNotThrow(()=>assertInheritedRows(before,after));
  for(const table of PROTECTED_TABLES){const changed=structuredClone(after);changed[table][0].data="Rewritten history";assert.throws(()=>assertInheritedRows(before,changed),/INHERITED_ROW_CHANGED/);const removed=structuredClone(after);removed[table]=removed[table].slice(1);assert.throws(()=>assertInheritedRows(before,removed),/INHERITED_ROW_CHANGED/);}
});
test("exported prepare rejects invalid inputs before reading research artifacts",async()=>{
  for(const options of [undefined,{mode:"inspect"},{mode:"prepare",sourceSha256:PIN.sourceSha256,backup:BACKUP.path},{mode:"prepare",sourceSha256:"a".repeat(64),backup:"arbitrary.db"}])await assert.rejects(()=>prepareFailedContinuation(options),/PREPARE_OPTIONS_REQUIRED/);
});
