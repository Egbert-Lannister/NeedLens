import test from "node:test";
import assert from "node:assert/strict";
import {readFile,readdir} from "node:fs/promises";
import path from "node:path";
import {LATE_PARENT,LATE_RETRY_KIND,auditLateResponseCalls,lateResponseRetryProof} from "./fresh-matrix-late-response-v07.mjs";
import {readFailureLineage,SECOND_FAILURE_LINEAGE_PROTOCOL} from "./fresh-matrix-failure-lineage-v07.mjs";
// Offline replay of immutable public-case receipt metadata. No network or database access.
async function recorded(){
  const arm="prisma/backups/verification/bench-v07/fresh-comparison-20261004-r2/developer-engine3",out=path.join(arm,LATE_PARENT.execution),json=async file=>JSON.parse(await readFile(file,"utf8"));
  const calls=await Promise.all((await readdir(path.join(out,"calls"))).sort().map(file=>json(path.join(out,"calls",file))));
  return {options:{batch:"fresh-comparison-20261004-r2",caseId:"developer",engine:3,execution:LATE_PARENT.execution},terminalSha256:LATE_PARENT.terminalSha256,manifest:await json(path.join(arm,"arm-manifest.json")),result:await json(path.join(out,"process-result.json")),metrics:await json(path.join(out,"metrics.json")),saved:await json(path.join(out,"run.json")),calls};
}
const rows=()=>[{purpose:"research_claims",status:"failed",inputTokens:6263,outputTokens:782,totalTokens:7045,durationMs:163188,createdAt:1792046918346},{purpose:"research_claims",status:"failed",inputTokens:0,outputTokens:0,totalTokens:0,durationMs:5023,createdAt:1792046924476},{purpose:"research_claims",status:"failed",inputTokens:0,outputTokens:0,totalTokens:0,durationMs:5022,createdAt:1792046931609}];
test("audited late HTTP200 is classified only with exact original receipts and failed native usage",async()=>{
  const snapshot=await recorded(),before=JSON.stringify(snapshot),proof=lateResponseRetryProof(snapshot,rows());
  assert.equal(proof.kind,LATE_RETRY_KIND);assert.equal(proof.knownReceivedTokens,7045);assert.equal(proof.retryUsageUnknown,true);assert.deepEqual(proof.requestNumbers,[18,19,20]);assert.equal(JSON.stringify(snapshot),before);
});
test("late exception rejects timely HTTP200, success usage, changed body, repair, schema failure and missing or double outcomes",async()=>{
  const original=await recorded();
  for(const mutate of [s=>s.options.caseId="specific",s=>s.terminalSha256="a".repeat(64),s=>s.saved.run.error="Invalid model schema",s=>s.calls.find(c=>c.number===18&&c.type==="finished").elapsedMs=119000,s=>s.calls.find(c=>c.number===18&&c.type==="finished").httpStatus=429,s=>s.calls.find(c=>c.number===19&&c.type==="started").publicRequest.body+="repair",s=>s.calls.find(c=>c.number===20&&c.type==="failed").failure="APIUserAbortError",s=>s.calls.find(c=>c.number===19&&c.type==="failed").receivedResponse=true,s=>s.calls.find(c=>c.number===18&&c.type==="started").modelRequest.model="other",s=>s.calls.push({...s.calls.find(c=>c.number===18&&c.type==="finished"),type:"failed"}),s=>s.calls.splice(s.calls.findIndex(c=>c.number===18&&c.type==="finished"),1)]){const changed=structuredClone(original);mutate(changed);assert.throws(()=>auditLateResponseCalls(changed));}
  for(const mutate of [r=>r[0].status="success",r=>r[0].purpose="schema_repair",r=>r[0].totalTokens=0,r=>r[0].createdAt+=60000,r=>r.pop(),r=>r[1].inputTokens=50]){const changed=rows();mutate(changed);assert.throws(()=>lateResponseRetryProof(original,changed));}
});
test("second-lineage branch rejects missing or altered pinned native failed-usage proof before any tree or DB access",async()=>{
  const original=await recorded(),H="a".repeat(64),rootPin="45e52c96bfc3eb3688d310c44d7e108f4dbcc85834ce3df9ebe429e76aa35b58",name="resume-failure-unit-second",relative="failure-reviews/recovery-unit/review.json";
  original.failureHistory={protocol:"fresh_r2_v3_natural_transport_failure_continuation_v1",sourceExecution:"execution",originalTerminalSha256:rootPin,reviewSha256:H};original.inventory=[];
  const after=Date.parse(original.result.closedAt),at=delta=>new Date(after+delta).toISOString(),options={...original.options,execution:name,armSha256:H},manifest=original.manifest;
  const execution={failureProtocol:SECOND_FAILURE_LINEAGE_PROTOCOL,sourceExecution:LATE_PARENT.execution,continuationDepth:2,parentFailureReviewSha256:H,failureReviewSha256:H,failureReview:relative,retryFailedSources:false,originalTerminalSha256:LATE_PARENT.terminalSha256,originalTerminalOutcome:"naturally_failed_model_transport",startedAt:at(3000)};
  const metrics={...execution,researchOrigin:"same_fresh_arm_natural_failure_continuation",resumedHistory:true};
  const review={kind:SECOND_FAILURE_LINEAGE_PROTOCOL,batch:options.batch,caseId:"developer",engine:3,owner:manifest.owner,armManifestSha256:H,sourceSha256:manifest.sourceSha256,sourceExecution:LATE_PARENT.execution,terminalSha256:LATE_PARENT.terminalSha256,databaseSha256:original.metrics.databaseSha256,checkpointSha256:H,revision:1,stage:"analyzing",originalFailure:"Connection error.",originalTerminalOutcome:execution.originalTerminalOutcome,resumeBody:{},retryFailedSources:false,databaseBackup:"database-before-resume.db",freshResearch:false,freshOriginRetained:true,qualityAcceptance:false,humanAcceptance:false,preparedAt:at(1000),continuationDepth:2,parentFailureReviewSha256:H,rootTerminalSha256:rootPin,originalClosedAt:original.result.closedAt,runId:original.saved.run.id,projectId:original.saved.run.project_id,updatedAt:original.saved.run.updated_at,priorUsage:{}};
  const proof=lateResponseRetryProof(original,rows()),changed=structuredClone(proof);changed.nativeUsageRows[0].status="success";
  for(const lateRetryProof of [undefined,changed]){
    const inventory=[],read=async file=>{if(file===relative){inventory.push({file,sha256:H,bytes:1});return {...review,...(lateRetryProof?{lateRetryProof}:{})};}if(file.endsWith("execution-claimed.json"))return {execution:name,reviewSha256:H,originalFailurePreserved:true,at:at(2500)};if(file.endsWith("released-recovery-lock/owner.json"))return {pid:99,reviewSha256:H,acquiredAt:at(2000)};throw Error("UNEXPECTED_IO_AFTER_INVALID_PROOF");};
    await assert.rejects(readFailureLineage({options,manifest,execution,metrics,saved:original.saved,owner:{pid:99},arm:"unused",read,exact:()=>{throw Error("UNEXPECTED_FILE_ACCESS");},inventory,readOriginal:async()=>original,summarizeOriginal:()=>({usage:{}})}),/LATE_RETRY_PROOF_CHANGED|LATE_RETRY_NATIVE_USAGE_CHANGED/);
  }
});
