/** Isolated synthetic files and injected transport only; never a real API request. */
import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,mkdir,readFile,writeFile,copyFile,rm,rmdir,readdir} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {prepareReview,verifyReview,inspectReview,runReview,argumentsFor,SOURCE_BATCH,HOME,gatewayRetryDirective,independentGatewayRequest,semanticSummary,reviewExitCode} from "./current-agent-semantic-review-v07.mjs";
import {KIND,TARGET,FIXTURES,objectiveFor,treeDigest,sha} from "./current-agent-acceptance-v07.mjs";
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
const writeJson=(file,value)=>writeFile(file,JSON.stringify(value,null,2)+"\n");
const credentialReader=async()=>Buffer.from('N2C_RESUME_BASE_URL="https://sytokens.cn/v1"\nN2C_RESUME_API_KEY="synthetic-independent-review-key"\n');
async function fixture(t,{sourceBatch=SOURCE_BATCH}={}){
  const workspaceRoot=await mkdtemp(path.join(os.tmpdir(),"n2c-review-runner-"));t.after(()=>{assert.equal(path.dirname(path.resolve(workspaceRoot)),path.resolve(os.tmpdir()));assert.ok(path.basename(workspaceRoot).startsWith("n2c-review-runner-"));return rm(workspaceRoot,{recursive:true,force:true});});
  const scripts=path.join(workspaceRoot,"scripts");await mkdir(scripts);
  for(const name of ["current-agent-semantic-review-v07.mjs","current-agent-semantic-review-contract-v07.mjs","gateway-chunked-review-v07.mjs","gateway-chunked-contract-v07.mjs","gateway-report-review-v07.mjs","gateway-retry-transport-v07.mjs","current-agent-acceptance-v07.mjs","current-agent-acceptance-v07.worker.test.ts"])await copyFile(path.join(root,"scripts",name),path.join(scripts,name));
  const folder=path.join(workspaceRoot,HOME,sourceBatch),arm=path.join(folder,"consumer-engine3"),execution="2026-10-04T09-00-00-000Z-fixture",output=path.join(arm,execution),snapshot=path.join(folder,"current-source");
  await mkdir(output,{recursive:true});await mkdir(path.join(snapshot,"src"),{recursive:true});await mkdir(path.join(snapshot,"prisma/migrations"),{recursive:true});
  await writeFile(path.join(snapshot,"src/fixture.ts"),"export const synthetic = true;\n");await writeFile(path.join(snapshot,"prisma/migrations/fixture.sql"),"SELECT 1;\n");
  const snapshotFiles={};for(const name of ["package.json","package-lock.json","tsconfig.json","prisma/schema.prisma"]){await writeFile(path.join(snapshot,name),"fixture\n");snapshotFiles[name]=sha("fixture\n");}
  const sourceSha256=await treeDigest(snapshot),migrationsSha256=await treeDigest(snapshot,"prisma/migrations");
  const runId="fixture-run",projectId="fixture-project",caseId="consumer",blindId=sha(`${sourceBatch}:${caseId}:${runId}`).slice(0,12);
  const plan={objective:objectiveFor(caseId),targetUsers:"People who collect articles and struggle to act on them",markets:[{language:"zh",priority:1},{language:"en",priority:1}],sourceIds:["github"],hypotheses:[{id:"h-fixture",question:"Does repeated friction exist?",importance:"core"}],assumptions:[]};
  const evidence=[{id:"e-fixture",sourceId:"github",url:"https://github.com/fixture/project/issues/1",text:"A person reports repeated friction.",kind:"discussion",language:"en",method:"official_api",completeness:"full",hypothesisIds:["h-fixture"]}];
  const evaluation={hypotheses:[{hypothesisId:"h-fixture",status:"insufficient",rationale:"One public observation, payment unknown",gaps:[],supportingEvidenceIds:["e-fixture"],opposingEvidenceIds:[],citations:[{evidenceId:"e-fixture",quote:evidence[0].text}]}],sufficiency:"insufficient",opportunity:"uncertain",summary:"No population inference",marketFindings:[],conflicts:[],unknowns:[],nextActions:[]};
  const report="# Synthetic report\n\nOne observation [evidence:e-fixture]; Chinese market and payment remain unknown.";
  const packet={blindId,caseId,objective:objectiveFor(caseId),audience:FIXTURES[caseId].audience,plan,evidence,evaluation,report};
  const run={id:runId,project_id:projectId,engine_version:3,server_advance:false,status:"completed",objective:objectiveFor(caseId),research:{plan,evaluation,evidence,artifacts:{report}}};
  const metrics={kind:KIND,caseId,engine:3,status:"completed_pending_independent_semantic_review",sourceSnapshotUnchanged:true,reportsEditedByHarness:false,qualityAcceptance:false,humanReview:"not_performed",gateway:TARGET,runId,projectId,sourceSha256,evidenceRecords:1,citationIntegrity:{missingIds:0,nonExactQuotes:0,missingReportReferences:0}};
  const manifest={kind:KIND,batch:sourceBatch,target:TARGET,qualityAcceptance:false,sourceSha256,migrationsSha256,snapshotFiles,harness:{"current-agent-acceptance-v07.worker.test.ts":sha(await readFile(path.join(scripts,"current-agent-acceptance-v07.worker.test.ts")))},arms:[{caseId,directory:"consumer-engine3",objectiveSha256:sha(objectiveFor(caseId))}]};
  await writeJson(path.join(folder,"manifest.json"),manifest);await writeJson(path.join(arm,"identity.json"),{runId,projectId,caseId,objectiveSha256:sha(objectiveFor(caseId)),sourceSha256});
  await writeJson(path.join(output,"metrics.json"),metrics);await writeJson(path.join(output,"run.json"),run);await writeFile(path.join(output,"report.md"),report);await writeJson(path.join(output,"execution.json"),{sourceSha256});await writeJson(path.join(output,"process-result.json"),{exitCode:0,caseId,execution});
  const source=path.join(output,`blind-${blindId}.json`);await writeJson(source,packet);
  return {workspaceRoot,source,batch:"current-semantic-fixture",output,arm,snapshot,packet,run,metrics,folder,manifest,allowedSourceBatch:sourceBatch};
}
const happyRequest=async({requestBytes,onHeaders})=>{
  const request=JSON.parse(requestBytes),input=JSON.parse(request.messages[1].content);assert.equal(request.model,"gpt-6-luna");
  await onHeaders?.({httpStatus:200});const output={status:"uncertain",summary:"Synthetic partial review only.",findings:[],coverage:{passageRefs:input.passages.map(p=>p.ref),limitations:["Partial context; fixture is not real research"]}};
  const bytes=Buffer.from(JSON.stringify({model:"gpt-6-luna",choices:[{finish_reason:"stop",message:{content:JSON.stringify(output)}}],usage:{prompt_tokens:10,completion_tokens:10,total_tokens:20}}));
  return {ok:true,httpStatus:200,bytes,durationMs:1};
};

test("CLI requires exact prepare source and explicit execution authorization",()=>{
  assert.equal(argumentsFor(["--prepare","--source=blind.json","--batch=current-semantic-x"]).mode,"prepare");
  assert.throws(()=>argumentsFor(["--run","--batch=current-semantic-x"]),/AUTHORIZATION/);
  assert.throws(()=>argumentsFor(["--check","--batch=current-semantic-x","--execute-authorized"]),/AUTHORIZATION/);
  assert.throws(()=>argumentsFor(["--prepare","--source=a","--source=b","--batch=current-semantic-x"]),/ARGUMENT/);
  assert.deepEqual(argumentsFor(["--inspect","--source=blind.json","--allow-source-batch=current-production-20261004-r3"]),{mode:"inspect",source:"blind.json",allowedSourceBatch:"current-production-20261004-r3"});
  assert.throws(()=>argumentsFor(["--run","--batch=current-semantic-x","--allow-source-batch=current-production-20261004-r3","--execute-authorized"]),/ARGUMENT/);
  assert.throws(()=>argumentsFor(["--inspect","--source=blind.json","--execute-authorized"]),/AUTHORIZATION/);
});
test("new production batches require an explicit exact allowlist and pin the validated manifest",async t=>{
  const f=await fixture(t,{sourceBatch:"current-production-20261004-r3"});
  await assert.rejects(prepareReview({...f,allowedSourceBatch:undefined}),/SOURCE_BATCH_NOT_EXPLICITLY_ALLOWED/);
  const prepared=await prepareReview(f),verified=await verifyReview(f);
  assert.equal(prepared.manifest.sourceAuthorization.batch,"current-production-20261004-r3");
  assert.equal(prepared.manifest.sourceAuthorization.manifestSha256,sha(await readFile(path.join(f.folder,"manifest.json"))));
  assert.equal(verified.units.length,2);assert.equal(verified.manifest.selection.mode,"all");assert.deepEqual(verified.manifest.selection.omittedUnitIds,[]);
});
test("allowlisted r3 still rejects incomplete process, failed source, changed scope and private metadata",async t=>{
  for(const kind of ["process","failed","market","private","gateway","model","lineage","snapshot"]){
    const f=await fixture(t,{sourceBatch:"current-production-20261004-r3"});
    if(kind==="process"){const file=path.join(f.output,"process-result.json"),v=JSON.parse(await readFile(file));v.exitCode=1;await writeJson(file,v);}
    if(kind==="failed"){f.metrics.status="failed_not_accepted";await writeJson(path.join(f.output,"metrics.json"),f.metrics);}
    if(kind==="market"){f.packet.plan.markets[0].region="CN";await writeJson(f.source,f.packet);await writeJson(path.join(f.output,"run.json"),f.run);}
    if(kind==="private"){f.packet.evidence[0].metadata={provenance:{accessScope:"private"}};await writeJson(f.source,f.packet);await writeJson(path.join(f.output,"run.json"),f.run);}
    if(kind==="gateway"||kind==="model"){f.manifest.target={...TARGET,...(kind==="gateway"?{endpoint:"https://example.invalid/v1"}:{model:"other-model"})};await writeJson(path.join(f.folder,"manifest.json"),f.manifest);}
    if(kind==="lineage"){f.metrics.sourceSha256="0".repeat(64);await writeJson(path.join(f.output,"metrics.json"),f.metrics);}
    if(kind==="snapshot")await writeFile(path.join(f.snapshot,"src/fixture.ts"),"changed");
    await assert.rejects(prepareReview(f),/SOURCE_PROCESS_NOT_COMPLETE|SOURCE_RESEARCH_NOT_COMPLETE|PLAN_MARKET_SCOPE|PUBLIC_ONLY|SOURCE_MANIFEST_INVALID|SOURCE_HASH_LINEAGE_MISMATCH|SOURCE_SNAPSHOT_CHANGED/,kind);
  }
});
test("inspect produces a no-write unit index; default preparation still includes every unit",async t=>{
  const f=await fixture(t),before=await readdir(path.join(f.workspaceRoot,HOME)),indexed=await inspectReview(f);
  assert.equal(indexed.status,"inspected_no_writes_or_network_calls");assert.equal(indexed.unitCount,2);assert.equal(indexed.requestBytes,indexed.units.reduce((n,u)=>n+u.bytes,0));
  assert.equal(indexed.qualityAcceptance,false);assert.deepEqual(await readdir(path.join(f.workspaceRoot,HOME)),before);
  const prepared=await prepareReview(f);assert.equal(prepared.manifest.selection.mode,"all");assert.equal(prepared.manifest.units.length,indexed.unitCount);
});
async function historicalFixture(t){
  const f=await fixture(t),name="current-agent-acceptance-v07.worker.test.ts",batch="same-material-bound-frozen-fixture",directory=`${HOME}/${batch}/harness`,absolute=path.join(f.workspaceRoot,directory);
  await mkdir(absolute,{recursive:true});await copyFile(path.join(f.workspaceRoot,"scripts",name),path.join(absolute,name));
  const manifestFile=path.join(path.dirname(absolute),"manifest.json"),manifest={protocol:"same-material-bound-execution-v1",batch,harness:{[name]:f.manifest.harness[name]}};
  await writeJson(manifestFile,manifest);
  const historicalHarness={directory,manifestSha256:sha(await readFile(manifestFile))};
  await writeFile(path.join(f.workspaceRoot,"scripts",name),"current helper evolved");
  return {...f,name,absolute,manifestFile,historicalManifest:manifest,historicalHarness};
}
test("explicit frozen helper bytes preserve original source hashes without changing the strict default",async t=>{
  const f=await historicalFixture(t),before=await readFile(f.source);
  await assert.rejects(inspectReview({...f,historicalHarness:undefined}),/SOURCE_HARNESS_CHANGED/);
  const result=await inspectReview(f),proof=result.historicalHarnessProof;
  assert.equal(result.unitCount,2);assert.equal(proof.manifest.sha256,f.historicalHarness.manifestSha256);
  assert.deepEqual(proof.files,[{path:`${f.historicalHarness.directory}/${f.name}`,sha256:f.manifest.harness[f.name],bytes:(await readFile(path.join(f.absolute,f.name))).length}]);
  assert.ok(before.equals(await readFile(f.source)));
  // Semantic-review execution/preparation has no historical override.
  await assert.rejects(prepareReview(f),/SOURCE_HARNESS_CHANGED/);
  await writeFile(path.join(f.snapshot,"src/fixture.ts"),"changed source");
  await assert.rejects(inspectReview(f),/SOURCE_SNAPSHOT_CHANGED/);
});
test("historical helper registration rejects missing bytes, changed bytes, manifest and original-pin mismatches",async t=>{
  for(const kind of ["missing","tampered","manifest","parent-pin","bad-directory","absolute-directory","other-helper"]){
    const f=await historicalFixture(t);
    if(kind==="missing")await rm(path.join(f.absolute,f.name));
    if(kind==="tampered")await writeFile(path.join(f.absolute,f.name),"tampered frozen bytes");
    if(kind==="manifest")f.historicalHarness.manifestSha256="0".repeat(64);
    if(kind==="parent-pin"){f.historicalManifest.harness[f.name]="0".repeat(64);await writeJson(f.manifestFile,f.historicalManifest);f.historicalHarness.manifestSha256=sha(await readFile(f.manifestFile));}
    if(kind==="bad-directory")f.historicalHarness.directory+="/../harness";
    if(kind==="absolute-directory")f.historicalHarness.directory=f.absolute;
    if(kind==="other-helper"){
      const other="current-agent-acceptance-v07.mjs",file=path.join(f.workspaceRoot,"scripts",other);
      f.manifest.harness[other]=sha(await readFile(file));await writeJson(path.join(f.folder,"manifest.json"),f.manifest);await writeFile(file,"different current helper");
    }
    await assert.rejects(inspectReview(f),error=>/ENOENT|SOURCE_HISTORICAL_HARNESS_/.test(error.code||error.message),kind);
  }
});
test("explicit unit targeting is frozen, executes only that unit and discloses omitted coverage",async t=>{
  const f=await fixture(t),prepared=await prepareReview({...f,unitIds:["review-0002"]});
  assert.equal(prepared.manifest.selection.mode,"explicit");assert.deepEqual(prepared.manifest.selection.omittedUnitIds,["review-0001"]);let calls=0;
  const result=await runReview({...f,executeAuthorized:true,credentialReader,emit:()=>{},request:async args=>{calls++;return happyRequest(args);}});
  assert.equal(calls,1);assert.equal(result.expectedUnits,1);assert.equal(result.selection.totalUnits,2);assert.deepEqual(result.selection.omittedUnitIds,["review-0001"]);assert.equal(result.qualityAcceptance,false);
  const manifest=JSON.parse(await readFile(path.join(prepared.destination,"manifest.json")));manifest.selection.omittedUnitIds=[];await writeJson(path.join(prepared.destination,"manifest.json"),manifest);
  await assert.rejects(verifyReview(f),/FROZEN_UNIT_MANIFEST_CHANGED/);
});
test("unknown or duplicate targeted units are never silently dropped",async t=>{
  const f=await fixture(t);await assert.rejects(prepareReview({...f,unitIds:["review-9999"]}),/UNKNOWN_OR_DUPLICATE/);await assert.rejects(prepareReview({...f,unitIds:["review-0001","review-0001"]}),/UNKNOWN_OR_DUPLICATE/);
});
test("alternate reported model cannot be accepted or trigger remaining units",async t=>{
  const f=await fixture(t);await prepareReview(f);let calls=0;
  const result=await runReview({...f,executeAuthorized:true,credentialReader,emit:()=>{},request:async args=>{calls++;const response=await happyRequest(args),envelope=JSON.parse(response.bytes);envelope.model="other-model";return {...response,bytes:Buffer.from(JSON.stringify(envelope))};}});
  assert.equal(calls,1);assert.equal(result.units[0].code,"RESPONSE_MODEL_MISMATCH");assert.equal(result.status,"incomplete_not_accepted");
});
test("prepare/check are immutable and network-free; source report stays byte-identical",async t=>{
  const f=await fixture(t),before=await readFile(f.source),prepared=await prepareReview(f);
  assert.equal(prepared.status,"prepared_no_network_calls");assert.equal(prepared.manifest.units.length,2);
  const verified=await verifyReview(f);assert.equal(verified.units.length,2);assert.ok((await readFile(f.source)).equals(before));
  await assert.rejects(prepareReview(f),{code:"EEXIST"});
});
test("active or failed production research cannot prepare a review",async t=>{
  const f=await fixture(t);await mkdir(path.join(f.arm,".active-execution"));await assert.rejects(prepareReview(f),/SOURCE_EXECUTOR_NOT_RELEASED/);await rmdir(path.join(f.arm,".active-execution"));
  f.metrics.status="failed_not_accepted";await writeJson(path.join(f.output,"metrics.json"),f.metrics);await assert.rejects(prepareReview(f),/SOURCE_RESEARCH_NOT_COMPLETE/);
});
test("packet tampering and private records fail before request generation",async t=>{
  const f=await fixture(t);f.packet.report+=" unapproved change";await writeJson(f.source,f.packet);await assert.rejects(prepareReview(f),/DIFFERS_FROM_RUN/);
  f.packet.report=f.run.research.artifacts.report;f.packet.evidence[0].metadata={requiresPrivateAuthorization:true};await writeJson(f.source,f.packet);await writeJson(path.join(f.output,"run.json"),f.run);
  await assert.rejects(prepareReview(f),/PUBLIC_ONLY/);
});
test("source snapshot and prepared request tampering are detected",async t=>{
  const f=await fixture(t),prepared=await prepareReview(f);await writeFile(path.join(prepared.destination,"review-0001/request.json"),"tampered");await assert.rejects(verifyReview(f),/FROZEN_UNIT_REQUEST_CHANGED/);
  const other=await fixture(t);await writeFile(path.join(other.snapshot,"src/fixture.ts"),"changed");await assert.rejects(prepareReview(other),/SOURCE_SNAPSHOT_CHANGED/);
});
test("execution requires authorization before credentials or transport access",async t=>{
  const f=await fixture(t);let credentialReads=0;await assert.rejects(runReview({...f,credentialReader:async()=>{credentialReads++;return credentialReader();}}),/AUTHORIZATION/);assert.equal(credentialReads,0);
});
test("explicit synthetic run is resumable without more physical requests or source writeback",async t=>{
  const f=await fixture(t),before=await readFile(f.source);await prepareReview(f);let calls=0;
  const options={...f,executeAuthorized:true,credentialReader,request:async args=>{calls++;return happyRequest(args);},emit:()=>{}};
  const result=await runReview(options);assert.equal(result.status,"partial_reviews_completed_not_quality_acceptance");assert.equal(calls,2);assert.equal(result.qualityAcceptance,false);assert.equal(result.reportWriteback,false);
  const resumed=await runReview({...options,resume:true});assert.equal(calls,2);assert.equal(resumed.usage.physicalCalls,2);assert.ok((await readFile(f.source)).equals(before));
});
test("transient retry uses append-only attempt records and retains unknown usage",async t=>{
  const f=await fixture(t),prepared=await prepareReview(f);let calls=0,sleeps=0;
  const result=await runReview({...f,executeAuthorized:true,credentialReader,emit:()=>{},random:()=>0,sleep:async()=>{sleeps++;},request:async args=>{calls++;if(calls===1){await args.onHeaders?.({httpStatus:429});return {ok:false,httpStatus:429,code:"HTTP_NON_SUCCESS",durationMs:1};}return happyRequest(args);}});
  assert.equal(calls,3);assert.equal(sleeps,1);assert.equal(result.usage.unknownUsageCalls,1);assert.equal(result.usage.cost,null);
  const files=await readdir(path.join(prepared.destination,"review-0001"));assert.ok(files.includes("attempt-1.result.json")&&files.includes("attempt-2.result.json"));
});
test("auth failure stops remaining units and never retries",async t=>{
  const f=await fixture(t);await prepareReview(f);let calls=0;
  const result=await runReview({...f,executeAuthorized:true,credentialReader,emit:()=>{},request:async()=>{calls++;return {ok:false,httpStatus:403,code:"HTTP_NON_SUCCESS",durationMs:1};}});
  assert.equal(calls,1);assert.equal(result.status,"incomplete_not_accepted");
});
test("an interrupted attempt is not silently charged again",async t=>{
  const f=await fixture(t),prepared=await prepareReview(f);await writeJson(path.join(prepared.destination,"review-0001/attempt-1.start.json"),{startedAt:new Date().toISOString()});let calls=0;
  await assert.rejects(runReview({...f,executeAuthorized:true,credentialReader,emit:()=>{},request:async()=>{calls++;}}),/INTERRUPTED_ATTEMPT_REQUIRES_RECONCILIATION/);assert.equal(calls,0);
});

test("retry directives preserve numeric, millisecond and HTTP-date delays without a 60s truncation",()=>{
  const now=Date.parse("2026-10-04T12:00:00.000Z");
  assert.equal(gatewayRetryDirective(new Headers({"retry-after":"12.5"}),now).retryAfterMs,12500);
  assert.equal(gatewayRetryDirective(new Headers({"retry-after":"Sun, 04 Oct 2026 12:00:45 GMT"}),now).retryAfterMs,45000);
  assert.equal(gatewayRetryDirective(new Headers({"retry-after":"2","retry-after-ms":"42000"}),now).retryAfterMs,42000);
  const long=gatewayRetryDirective(new Headers({"retry-after":"180"}),now);
  assert.equal(long.retryAfterMs,180000);assert.equal(long.disposition,"deferred_long_wait");assert.equal(long.retryNotBefore,"2026-10-04T12:03:00.000Z");
  assert.equal(gatewayRetryDirective(new Headers({"retry-after":"Sun, 04 Oct 2026 12:05:00 GMT"}),now).disposition,"deferred_long_wait");
  assert.equal(gatewayRetryDirective(new Headers({"retry-after":"not-a-date"}),now).disposition,"invalid_header");
  assert.equal(gatewayRetryDirective(new Headers({"retry-after":"-1"}),now).disposition,"invalid_header");
  assert.equal(gatewayRetryDirective(new Headers({"retry-after":"1e99"}),now).disposition,"invalid_header");
  assert.equal(gatewayRetryDirective(new Headers({"x-should-retry":" false ","retry-after":"3"}),now).disposition,"provider_declined");
  assert.equal(gatewayRetryDirective(new Headers({"x-should-retry":"true, false"}),now).disposition,"provider_declined");
});

test("the independent transport gates deferred and declined retries before shared execution can truncate them",async()=>{
  const now=()=>Date.parse("2026-10-04T12:00:00.000Z"),credentials={baseUrl:"https://sytokens.cn/v1",apiKey:"synthetic-independent-review-key"};
  const requestBytes=Buffer.from(JSON.stringify({model:"gpt-6-luna",response_format:{type:"json_object"},messages:[]}));
  for(const [headers,code,delay] of [[{"retry-after":"180"},"GATEWAY_RETRY_DEFERRED",180000],[{"retry-after":"Sun, 04 Oct 2026 12:05:00 GMT"},"GATEWAY_RETRY_DEFERRED",300000],[{"x-should-retry":"false"},"GATEWAY_RETRY_DECLINED",null],[{"retry-after":"malformed"},"GATEWAY_RETRY_AFTER_INVALID",null]]){
    let calls=0,saved;
    const result=await independentGatewayRequest({requestBytes,credentials,now,onHeaders:metadata=>{saved=metadata;},fetchImpl:async()=>{calls++;return new Response("{}",{status:429,headers});}});
    assert.equal(calls,1);assert.equal(result.code,code);assert.equal(result.retryDirective.retryAfterMs,delay);assert.deepEqual(saved.retryDirective,result.retryDirective);
  }
  const result=await independentGatewayRequest({requestBytes,credentials,now,fetchImpl:async()=>new Response("{}",{status:429,headers:{"retry-after":"Sun, 04 Oct 2026 12:00:45 GMT"}})});
  assert.equal(result.code,"HTTP_NON_SUCCESS");assert.equal(result.retryAfterMs,45000);
  const auth=await independentGatewayRequest({requestBytes,credentials,now,fetchImpl:async()=>new Response("{}",{status:403,headers:{"x-should-retry":"true"}})});
  assert.equal(auth.code,"HTTP_NON_SUCCESS");assert.equal(auth.httpStatus,403);
});

test("long gateway embargo stops remaining units and records the full deadline, without sleeping or new calls on resume",async t=>{
  const f=await fixture(t),prepared=await prepareReview(f);let calls=0,sleeps=0;
  const options={...f,executeAuthorized:true,credentialReader,emit:()=>{},sleep:async()=>{sleeps++;},request:args=>independentGatewayRequest({...args,now:()=>Date.parse("2026-10-04T12:00:00.000Z"),fetchImpl:async()=>{calls++;return new Response("{}",{status:429,headers:{"retry-after":"180"}});}})};
  const result=await runReview(options);assert.equal(calls,1);assert.equal(sleeps,0);assert.equal(result.semanticOutcome,"failed");assert.equal(reviewExitCode(result),1);
  assert.deepEqual(result.semanticCounts,{pass:0,needs_revision:0,uncertain:0,failed:1,not_run:1});
  const headers=JSON.parse(await readFile(path.join(prepared.destination,"review-0001/attempt-1.headers.json")));
  assert.equal(headers.retryAfterMs,180000);assert.equal(headers.retryDirective.retryNotBefore,"2026-10-04T12:03:00.000Z");
  await runReview({...options,resume:true});assert.equal(calls,1);assert.equal(sleeps,0);
});

test("semantic counts and exit codes never equate valid JSON with a passing model review",()=>{
  const wrap=units=>({...semanticSummary(units,units.length),selection:{omittedUnitIds:[]}}),valid=status=>({status:"validated",output:{status}});
  assert.equal(reviewExitCode(wrap([valid("pass")])),0);
  assert.equal(reviewExitCode(wrap([valid("needs_revision")])),2);
  assert.equal(reviewExitCode(wrap([valid("uncertain")])),3);
  assert.equal(reviewExitCode(wrap([{status:"failed"}])) ,1);
  assert.equal(reviewExitCode({...wrap([valid("pass")]),selection:{omittedUnitIds:["review-0002"]}}),4);
  assert.deepEqual(semanticSummary([valid("pass"),valid("needs_revision"),valid("uncertain"),{status:"failed"}],5),{semanticOutcome:"failed",semanticCounts:{pass:1,needs_revision:1,uncertain:1,failed:1,not_run:1}});
});
