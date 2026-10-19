import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,writeFile,rm} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {KIND,SOURCE_BATCH,sha} from "./continue-probe-v07.mjs";
import {usageSummary} from "./summarize-provider-continuation-v07.mjs";
import {validateChildResults,snapshotArm,probeAccounting,assertProbeTerminal,validateMetrics,validateBridge,verifyFileHashes,assertWritableProbeSummary,renderProbeSummary} from "./summarize-probe-continuation-v07.mjs";

const row=(id,tokens,model="openai/gpt-5.5",status="success")=>({id,model,status,inputTokens:tokens?tokens-2:0,outputTokens:tokens?2:0,totalTokens:tokens,durationMs:3,estimatedCostUsd:null});
const historical=row("historical",10,"deepseek/deepseek-chat","failed"),probe=row("probe",20),fresh=row("new",30);
const accountingFixture=()=>({parent:{usage:[historical]},passed:{usage:[historical,probe]},final:{usage:[historical,probe,fresh]},probeUsage:[probe],metrics:{kind:KIND,newUsage:usageSummary([fresh]),historicalUsage:usageSummary([historical,probe]),inheritedProbeUsage:usageSummary([probe])}});
const manifestFixture=()=>({batch:"fixture",kind:KIND,sourceBatch:SOURCE_BATCH,sourceSha256:"source-fixed",target:{adapterModelLabel:"openai/gpt-5.5",gatewayDeclaredModel:"gpt-5.5"},arms:[{caseId:"consumer",directory:"consumer-engine3",runId:"run1",sourceHashes:{database:"parent"},ledgerOrigin:{batch:"old-failed",caseId:"consumer"}}]});
const completed=()=>({run:{id:"run1",status:"completed",stage:"completed",leaseToken:null,leaseUntil:null,serverAdvance:0}});

test("probe call is a historical usage layer; its import does not bill it again",()=>{
  const result=probeAccounting(accountingFixture());
  assert.equal(result.preProbeHistorical.calls,1);assert.equal(result.preProbeHistorical.failedCalls,1);
  assert.equal(result.passedProbeAdditional.totalTokens,20);assert.equal(result.historicalCopiedTotal.totalTokens,30);
  assert.equal(result.continuationAdditional.totalTokens,30);assert.equal(result.probeImportCalls,0);
});
test("new use is unknown without a final checkpoint, not zero",()=>{
  const input=accountingFixture();input.final=null;input.metrics=null;
  assert.equal(probeAccounting(input).continuationAdditional,null);
  const arm=snapshotArm(manifestFixture().arms[0],null,null,null);
  assert.equal(arm.reportedNewUsage,null);assert.equal(arm.terminal,false);assert.equal(arm.integrityVerified,false);
});
test("zero observable tokens do not make a failed model call free",()=>{
  const input=accountingFixture(),failed=row("unknown-call",0,"openai/gpt-5.5","failed");
  input.final.usage=[historical,probe,failed];input.metrics.newUsage=usageSummary([failed]);
  const result=probeAccounting(input).continuationAdditional;
  assert.equal(result.totalTokens,0);assert.equal(result.failedCalls,1);assert.equal(result.estimatedCostUsd,null);assert.equal(result.unknownCostCalls,1);
});
test("historical mutation, duplicate IDs, relabelled probe, and invented metrics fail closed",()=>{
  for(const mutate of [v=>v.final.usage[0]={...historical,status:"success"},v=>v.final.usage.push(fresh),v=>v.passed.usage[1]={...probe,model:"openai/other"},v=>v.metrics.newUsage.calls=5,v=>v.metrics.inheritedProbeUsage.totalTokens=99,v=>v.probeUsage=[{...probe,id:"forged"}]]){const input=accountingFixture();mutate(input);assert.throws(()=>probeAccounting(input));}
});
test("reported terminal snapshot is never a verified final summary",()=>{
  const manifest=manifestFixture(),metric={kind:KIND,caseId:"consumer",status:"completed_pending_semantic_review",newUsage:usageSummary([fresh]),stage:"completed"};
  const arm=snapshotArm(manifest.arms[0],{caseId:"consumer",exitCode:0},metric,null);
  assert.equal(arm.status,"reported_terminal_unverified");assert.equal(arm.reportedNewUsage.totalTokens,30);assert.equal(arm.terminal,false);assert.equal(arm.accepted,false);
  assert.equal(snapshotArm(manifest.arms[0],{caseId:"consumer",exitCode:1},null,null).status,"closed_incomplete_artifacts");
});
test("children must have unique registered cases and correct kind; absent child result is allowed only as progress",()=>{
  const manifest=manifestFixture();assert.doesNotThrow(()=>validateChildResults(manifest,null));
  for(const children of [{kind:"other",results:[]},{kind:KIND,results:[{caseId:"foreign",exitCode:0}]},{kind:KIND,results:[{caseId:"consumer",exitCode:0},{caseId:"consumer",exitCode:0}]}])assert.throws(()=>validateChildResults(manifest,children));
  manifest.arms[0].directory="../elsewhere";assert.throws(()=>validateChildResults(manifest,null));
});
test("claimed completion requires zero child exit, completed DB, no failure and no lease",()=>{
  const metric={status:"completed_pending_semantic_review",failure:null,integrityFailure:null};assert.doesNotThrow(()=>assertProbeTerminal(metric,0,completed()));
  for(const [exit,status] of [[1,"completed"],[0,"running"],[null,"completed"]])assert.throws(()=>assertProbeTerminal(metric,exit,{...completed(),run:{...completed().run,status}}));
  for(const mutate of [f=>f.run.leaseToken="held",f=>f.run.leaseUntil=100,f=>f.run.serverAdvance=1]){const final=completed();mutate(final);assert.throws(()=>assertProbeTerminal(metric,0,final));}
  assert.throws(()=>assertProbeTerminal({...metric,failure:{code:"error"}},0,completed()));
});
test("failed and operator-input outcomes remain distinct and cannot be child success",()=>{
  assert.doesNotThrow(()=>assertProbeTerminal({status:"failed_not_accepted"},1,{...completed(),run:{...completed().run,status:"failed"}}));
  assert.throws(()=>assertProbeTerminal({status:"failed_not_accepted"},0,completed()));
  const paused={...completed(),run:{...completed().run,status:"paused"}};assert.doesNotThrow(()=>assertProbeTerminal({status:"requires_operator_input"},1,paused));
  assert.throws(()=>assertProbeTerminal({status:"requires_operator_input"},1,completed()));
});
function metricFixture(){const manifest=manifestFixture(),arm=manifest.arms[0],final=completed(),source={checkpoint:{run:{id:"run1"}}};return {manifest,arm,final,source,metrics:{kind:KIND,caseId:arm.caseId,sourceSha256:manifest.sourceSha256,sourceHashes:arm.sourceHashes,ledgerOrigin:arm.ledgerOrigin,model:"openai/gpt-5.5",gatewayDeclaredModel:"gpt-5.5",stage:final.run.stage,runStatus:final.run.status,semanticAcceptance:false,sharedDependenciesNotIndependent:true,finalDatabaseSha256:"a".repeat(64),probeImportSha256:"b".repeat(64)}};}
test("terminal metrics cannot misstate source, ledger origin, model label or acceptance",()=>{
  assert.doesNotThrow(()=>validateMetrics(metricFixture()));
  for(const mutate of [v=>v.metrics.sourceHashes={database:"changed"},v=>v.metrics.ledgerOrigin={batch:"changed"},v=>v.metrics.model="deepseek/other",v=>v.metrics.gatewayDeclaredModel="other",v=>v.metrics.sourceSha256="changed",v=>v.metrics.runStatus="running",v=>v.metrics.semanticAcceptance=true,v=>v.metrics.probeImportSha256=null]){const input=metricFixture();mutate(input);assert.throws(()=>validateMetrics(input));}
});
function bridgeFixture(){const manifest=manifestFixture(),arm=manifest.arms[0],source={hashes:{database:"probe-db"},inputProof:{selection:{purpose:"research_claims",selected:[{key:"chunk1"}]}},outputProof:{afterValidReviews:[]},newUsage:[probe]};return {manifest,arm,source,bridge:{kind:"historical_probe_import_not_new_execution",probeBatch:SOURCE_BATCH,caseId:arm.caseId,apiCallsByThisImport:0,liveExecution:{kind:"live_continuation",batch:manifest.batch,caseId:arm.caseId,model:manifest.target.adapterModelLabel,sourceProbeBatch:SOURCE_BATCH},ledgerOrigin:arm.ledgerOrigin,probeHashes:source.hashes,importedPurpose:"research_claims",successfulProbeUnits:1,afterValidReviewCount:0,probeUsageIds:[probe.id]}};}
test("bridge cannot silently relabel import as live execution or change its target/batch",()=>{
  assert.doesNotThrow(()=>validateBridge(bridgeFixture()));
  for(const mutate of [v=>v.bridge.apiCallsByThisImport=1,v=>v.bridge.liveExecution.batch="other",v=>v.bridge.liveExecution.model="other",v=>v.bridge.probeHashes={database:"other"},v=>v.bridge.probeUsageIds=["made-up"],v=>v.bridge.successfulProbeUnits=5,v=>v.bridge.ledgerOrigin={batch:"other"}]){const input=bridgeFixture();mutate(input);assert.throws(()=>validateBridge(input));}
});
test("bridge and final artifact hash checks detect byte changes without rewriting files",async t=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),"n2c-probe-accounting-"));t.after(async()=>{const resolved=path.resolve(dir);if(!resolved.startsWith(path.resolve(os.tmpdir())+path.sep))throw Error("Unsafe cleanup");await rm(resolved,{recursive:true,force:true});});
  const file=path.join(dir,"probe-import.json"),bytes='{"importedCalls":0}\n';await writeFile(file,bytes,{flag:"wx"});await verifyFileHashes({[file]:sha(bytes)});
  await writeFile(file,'{"importedCalls":1}\n');await assert.rejects(verifyFileHashes({[file]:sha(bytes)}),/Artifact hash mismatch/);
  await assert.rejects(verifyFileHashes({[file]:"not-a-hash"}),/Artifact hash mismatch/);
});
const writable=()=>({status:"terminal_verified_accounting",terminal:true,integrity:{manifestVerified:true,runtimeAndAncestorsVerified:true},arms:[{terminal:true,childClosed:true,sourceVerified:true,finalDatabaseVerified:true,audit:{allArchiveHashesVerified:true,lineageVerified:true,activeReviewsVerified:true},provenance:{ancestorPrefixVerified:true,probeImportVerified:true,importedCalls:0},bridgeVerified:true}]});
test("write gate requires all integrity layers and cannot accept active/missing arms",()=>{
  assert.doesNotThrow(()=>assertWritableProbeSummary(writable()));
  for(const mutate of [v=>v.status="snapshot_unverified",v=>v.terminal=false,v=>v.integrity.runtimeAndAncestorsVerified=false,v=>v.arms=[],v=>v.arms[0].childClosed=false,v=>v.arms[0].finalDatabaseVerified=false,v=>v.arms[0].bridgeVerified=false,v=>v.arms[0].audit.allArchiveHashesVerified=false,v=>v.arms[0].provenance.ancestorPrefixVerified=false,v=>v.arms[0].provenance.importedCalls=1]){const input=writable();mutate(input);assert.throws(()=>assertWritableProbeSummary(input));}
});
test("markdown discloses mixed models, zero-call import, unknown cost, prior failure retention and nonacceptance",()=>{
  const accounting=probeAccounting(accountingFixture());delete accounting.probeImportCalls;
  const text=renderProbeSummary({batch:"fixture",runtime:{sourceSha256:"frozen",timeoutMs:300000},gateway:{adapterModelLabel:"openai/gpt-5.5"},arms:[],accounting});
  for(const phrase of [/mixed model\/provider/,/Completion is not semantic acceptance/,/0 new API calls/,/unknown, not zero/,/prior failed attempts/,/not another spend layer/,/immutable usage row IDs/,/not by the user/])assert.match(text,phrase);
});
