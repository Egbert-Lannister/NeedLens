/** Synthetic in-memory parent contracts only; no real preparation, DB clone or provider calls. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { OWNER, objectiveFor } from "./current-agent-acceptance-v07.mjs";
import { experimentHelperPins } from "./experiment-result-timeout-acceptance-v07.mjs";
import { validateFreshExperimentParent as validateOld } from "./experiment-result-fresh-parent-v07.mjs";
import { validateFreshExperimentParent as validateRouted } from "./experiment-result-parent-router-v07.mjs";
import { TIMEOUT_KIND,timeoutRetryProof } from "./fresh-matrix-timeout-policy-v07.mjs";
import { TIMEOUT_EXPERIMENT_PARENT_KIND, validateTimeoutExperimentParent, assertTimeoutExperimentBinding } from "./experiment-result-timeout-parent-v07.mjs";
import { FAILURE_LINEAGE_PROTOCOL, SECOND_FAILURE_LINEAGE_PROTOCOL, FOLLOWUP_FAILURE_LINEAGE_PROTOCOL, failureAncestry, ancestryDigest } from "./fresh-matrix-failure-lineage-v07.mjs";

const sha=value=>createHash("sha256").update(value).digest("hex"),H="a".repeat(64);
const ARM="d8eff6b5522e5f7886f1ef7b1346583254f0708de1beee01578cd1efa8cc3709",SOURCE="cd84a3daf4b4d6fe5b1529745c10cca7a8bbc3c2ddca2def3f6c4a989ec3bd18",ROOT_TERMINAL="f0593b2e10de054eff5adbe1a4868fdf0ec28f71c5ff64e88631a4ce5e092dd2",BATCH="fresh-comparison-20261004-r2";
const recoveryKeys=["protocol","sourceExecution","originalTerminalSha256","reviewSha256","checkpointSha256","continuationDepth","parentFailureReviewSha256","rootTerminalSha256","ancestry","ancestrySha256","timeoutProofSha256"];
function timeoutCalls(){const body=JSON.stringify({model:"gpt-6-luna",messages:[{role:"user",content:"Synthetic timeout test only."}]}),calls=[];for(let number=1;number<=3;number++){const startedAt=new Date(Date.parse("2099-01-01T00:00:00.000Z")+(number-1)*122000).toISOString(),base={number,service:"model",origin:"https://sytokens.cn",path:"/v1/chat/completions",startedAt};calls.push({...base,type:"started",modelRequest:{model:"gpt-6-luna"},publicRequest:{body},requestBodySha256:sha(body)});calls.push({...base,type:"failed",failure:"PUBLIC_TRANSPORT_FAILED",receivedResponse:false,usageKnown:false,costUsd:null,elapsedMs:120400,endedAt:new Date(Date.parse(startedAt)+120400).toISOString()});}return calls;}
function fixture(depth=4){
  const plan={hypotheses:[{id:"h1"}],markets:[{language:"en"},{language:"zh"}]},evidence={id:"synthetic-evidence",sourceId:"github",url:"https://github.com/example/synthetic/issues/1",text:"Synthetic engineering fixture, not a real customer statement.",contentHash:H,hypothesisIds:["h1"]};
  const source={caseId:"sparse",runId:"synthetic-run",projectId:"synthetic-project",revision:1,snapshotId:"synthetic-snapshot",plan,evidence:[{...evidence,data:JSON.stringify({text:evidence.text})}],originalSnapshot:{id:"synthetic-snapshot",revision:1,rowSha256:H,reportSha256:H,artifactsSha256:H}};
  const manifest={owner:OWNER,caseId:"sparse",engine:3,sourceSha256:SOURCE,runtimeManifestSha256:H,verificationSealSha256:H,objective:objectiveFor("sparse")};
  const options={batch:BATCH,caseId:"sparse",engine:3,armSha256:ARM};
  const failed=()=>({id:source.runId,project_id:source.projectId,engine_version:3,objective:manifest.objective,status:"failed",current_stage:"analyzing",error:"Connection error.",research:{revision:1,evaluation:null,snapshotId:null,artifacts:{}}});
  let prior={options:{...options,execution:"execution"},manifest,terminalSha256:ROOT_TERMINAL,result:{exitCode:1,signal:null},metrics:{status:"failed_not_accepted",failure:"BASELINE_TERMINAL_OR_OPERATOR_ATTENTION"},saved:{run:failed()}};
  for(let i=1;i<=depth;i++){
    const protocol=i===1?FAILURE_LINEAGE_PROTOCOL:i===2?SECOND_FAILURE_LINEAGE_PROTOCOL:i===3?FOLLOWUP_FAILURE_LINEAGE_PROTOCOL:TIMEOUT_KIND,execution=`resume-failure-2099-01-01T00-00-${String(i).padStart(2,"0")}-000Z-${String(i).padStart(8,"0")}`;
    if(i>=4){prior.saved.run.error="Request timed out.";prior.calls=timeoutCalls();}
    const history={protocol,sourceExecution:prior.options.execution,originalTerminalSha256:prior.terminalSha256,reviewSha256:sha("synthetic-review-"+i),checkpointSha256:sha("synthetic-checkpoint-"+i),originalTerminalOutcome:i>=4?"naturally_failed_model_timeout":"naturally_failed_model_transport",resumedHistory:true,freshIndependentArm:false,usageNotAddedToThisExecution:true,originalInterruptionHistory:null};
    if(i>=4)history.timeoutProof=timeoutRetryProof(prior,prior.calls.filter(c=>c.type==="failed").map(c=>({purpose:"research_v3_semantic_review",status:"failed",durationMs:120405,inputTokens:0,outputTokens:0,totalTokens:0,createdAt:Date.parse(c.endedAt)+5})));
    if(i>1)Object.assign(history,{continuationDepth:i,parentFailureReviewSha256:prior.failureHistory.reviewSha256,rootTerminalSha256:ROOT_TERMINAL,priorFailureHistory:prior.failureHistory});
    if(i>=3){history.ancestry=failureAncestry(prior);history.ancestrySha256=ancestryDigest(history.ancestry);}
    prior={options:{...options,execution},manifest,execution:{mode:"same_fresh_arm_natural_failure_continuation",failureProtocol:protocol,...(i>1?{continuationDepth:i}:{}),...(i>=3?{ancestrySha256:history.ancestrySha256}:{})},failureHistory:history,failureOriginal:prior,terminalSha256:sha("synthetic-terminal-"+i),result:{exitCode:1,signal:null},metrics:{status:"failed_not_accepted",failure:"BASELINE_TERMINAL_OR_OPERATOR_ATTENTION"},saved:{run:failed()}};
  }
  const snapshot=prior;snapshot.result={exitCode:0,signal:null};snapshot.metrics={status:"completed_pending_independent_review",databaseSha256:H};snapshot.saved.run={...failed(),status:"completed",current_stage:"complete",error:null,research:{revision:1,snapshotId:source.snapshotId,plan,evidence:[evidence]}};
  const contract={schemaVersion:5,kind:TIMEOUT_EXPERIMENT_PARENT_KIND,batch:BATCH,caseId:"sparse",engine:3,execution:snapshot.options.execution,armSha256:ARM,terminalSha256:snapshot.terminalSha256,databaseSha256:H,sourceSha256:SOURCE,runtimeManifestSha256:H,verificationSealSha256:H,baseRevision:1,baseSnapshotId:source.snapshotId,failureRecovery:Object.fromEntries(recoveryKeys.map(k=>[k,k==="timeoutProofSha256"?sha(JSON.stringify(snapshot.failureHistory.timeoutProof)):snapshot.failureHistory[k]]))};
  return {contract,snapshot,source};
}
test("schema 5 explicitly admits completed sparse timeout depths 4/5/8 while old schemas reject it",()=>{
  for(const depth of [4,5,8]){
    const f=fixture(depth);assert.equal(validateTimeoutExperimentParent(f.contract),f.contract);assert.throws(()=>validateRouted(f.contract));assert.throws(()=>validateOld(f.contract));
    assert.doesNotThrow(()=>assertTimeoutExperimentBinding(f.contract,f.snapshot,f.source,H));
  }
  const f=fixture();for(const schemaVersion of [1,2,3,4,6])assert.throws(()=>validateRouted({...f.contract,schemaVersion}));
});
test("new parent cannot broaden case, arm, batch, source, revision, protocol or ancestry shape",()=>{
  const {contract:c}=fixture();
  for(const patch of [{caseId:"consumer"},{caseId:"developer"},{engine:2},{batch:"fresh-comparison-20990101-r1"},{baseRevision:2},{execution:"execution"},{execution:"resume-failure-latest"},{sourceSha256:H},{armSha256:H},{extra:true},{failureRecovery:{...c.failureRecovery,extra:true}},{failureRecovery:{...c.failureRecovery,continuationDepth:2}},{failureRecovery:{...c.failureRecovery,protocol:SECOND_FAILURE_LINEAGE_PROTOCOL}},{failureRecovery:{...c.failureRecovery,sourceExecution:c.execution}},{failureRecovery:{...c.failureRecovery,rootTerminalSha256:H}},{failureRecovery:{...c.failureRecovery,ancestrySha256:H}}])assert.throws(()=>validateTimeoutExperimentParent({...c,...patch}));
});
test("ledger validates exact depth/root/review pins and rejects cycles even when the ledger SHA is recomputed",()=>{
  for(const mutate of [rows=>rows.pop(),rows=>rows[1].execution=rows[0].execution,rows=>rows[0].continuationDepth=4,rows=>rows[1].protocol=FOLLOWUP_FAILURE_LINEAGE_PROTOCOL,rows=>rows.at(-1).reviewSha256=H,rows=>rows.at(-1).terminalSha256=H,rows=>rows[0].extra="unregistered"]){
    const {contract:c}=fixture();mutate(c.failureRecovery.ancestry);c.failureRecovery.ancestrySha256=ancestryDigest(c.failureRecovery.ancestry);assert.throws(()=>validateTimeoutExperimentParent(c));
  }
  const {contract:c}=fixture();c.failureRecovery.parentFailureReviewSha256=H;assert.throws(()=>validateTimeoutExperimentParent(c));
});
test("terminal binding retains every failed ancestor and refuses substituted status, lineage or developer late exception",()=>{
  for(const mutate of [s=>s.failureHistory.lateRetryProof={},s=>s.failureOriginal.failureHistory.lateRetryProof={},s=>s.failureOriginal.failureOriginal.failureHistory.lateRetryProof={},s=>s.failureOriginal.result.exitCode=0,s=>s.failureOriginal.result.signal="SIGTERM",s=>s.failureOriginal.metrics.failure="MODEL_SCHEMA_FAILURE",s=>s.failureOriginal.saved.run.current_stage="evaluating",s=>s.failureOriginal.saved.run.error="Invalid model JSON",s=>s.failureOriginal.saved.run.research.snapshotId="unexpected",s=>s.failureOriginal.saved.run.research.artifacts.prd="unexpected",s=>s.failureOriginal.options.execution="execution",s=>s.failureHistory.priorFailureHistory={...s.failureHistory.priorFailureHistory,reviewSha256:H},s=>s.failureOriginal.failureOriginal.failureOriginal.terminalSha256=H,s=>s.execution.ancestrySha256=H]){
    const f=fixture();mutate(f.snapshot);assert.throws(()=>assertTimeoutExperimentBinding(f.contract,f.snapshot,f.source,H));
  }
});
test("unconfirmed, failed, running, interrupted or identity-shifted current parents cannot enter experiments",()=>{
  for(const mutate of [s=>s.result.exitCode=1,s=>s.result.signal="SIGTERM",s=>s.result.spawnFailure="failed",s=>s.metrics.status="failed_not_accepted",s=>s.saved.run.status="awaiting_approval",s=>s.saved.run.status="running",s=>s.saved.run.status="paused",s=>s.saved.run.status="failed",s=>s.manifest.owner="other",s=>s.manifest.objective="other",s=>s.saved.run.objective="other",s=>s.options.execution="resume-failure-unregistered",s=>s.terminalSha256=H,s=>s.manifest.runtimeManifestSha256="b".repeat(64),s=>s.manifest.verificationSealSha256="b".repeat(64),s=>s.metrics.databaseSha256="b".repeat(64)]){
    const f=fixture();mutate(f.snapshot);assert.throws(()=>assertTimeoutExperimentBinding(f.contract,f.snapshot,f.source,H));
  }
});
test("confirmed snapshot and exact DB/source/evidence content remain mandatory, not inferred from process exit",()=>{
  for(const mutate of [s=>s.caseId="developer",s=>s.runId="other",s=>s.projectId="other",s=>s.snapshotId="other",s=>s.revision=2,s=>delete s.originalSnapshot,s=>s.originalSnapshot.id="other",s=>s.originalSnapshot.reportSha256="not-hash",s=>s.plan.markets.pop(),s=>s.evidence[0].data=JSON.stringify({text:"changed"}),s=>s.evidence[0].hypothesisIds=["another"],s=>s.evidence=[]]){
    const f=fixture();f.source=structuredClone(f.source);mutate(f.source);assert.throws(()=>assertTimeoutExperimentBinding(f.contract,f.snapshot,f.source,H));
  }
  const f=fixture();assert.throws(()=>assertTimeoutExperimentBinding(f.contract,f.snapshot,f.source,"b".repeat(64)));
});
test("schema 5 proves every timeout instead of inheriting a label or treating token zeros as usage",()=>{
  for(const mutate of [h=>delete h.timeoutProof,h=>h.timeoutProof.knownUsage=true,h=>h.timeoutProof.costUsd=0,h=>h.timeoutProof.nativeUsageRows[0].durationMs=1000,h=>h.timeoutProof.nativeUsageRows[0].createdAt+=9999,h=>h.timeoutProof.requests[0].elapsedMs=1]){
    const f=fixture(5);mutate(f.snapshot.failureHistory);f.contract.failureRecovery.timeoutProofSha256=f.snapshot.failureHistory.timeoutProof?sha(JSON.stringify(f.snapshot.failureHistory.timeoutProof)):H;assert.throws(()=>assertTimeoutExperimentBinding(f.contract,f.snapshot,f.source,H));
  }
  const f=fixture(5);f.snapshot.failureOriginal.calls[1].receivedResponse=true;assert.throws(()=>assertTimeoutExperimentBinding(f.contract,f.snapshot,f.source,H));
  const g=fixture(5);g.snapshot.failureOriginal.failureHistory.timeoutProof.costUsd=0;assert.throws(()=>assertTimeoutExperimentBinding(g.contract,g.snapshot,g.source,H));
});
test("router preserves legacy schemas and rejects followup under a legacy or unknown discriminator",()=>{
  const old={schemaVersion:1,kind:"fresh_v3_sparse_completed_experiment_parent_v1",batch:"fresh-comparison-20990101-r1",caseId:"sparse",engine:3,execution:"execution",armSha256:H,terminalSha256:H,databaseSha256:H,sourceSha256:H,runtimeManifestSha256:H,verificationSealSha256:H,baseRevision:1,baseSnapshotId:"synthetic"};
  assert.equal(validateRouted(old),validateOld(old));assert.throws(()=>validateTimeoutExperimentParent(old));
  for(const kind of [old.kind,"fresh_v3_sparse_failure_continued_experiment_parent_v1","fresh_v3_sparse_second_failure_continued_experiment_parent_v1","unknown"]){const {contract}=fixture();assert.throws(()=>validateRouted({...contract,kind}));}
});
test("existing parent bytes and running recovery helpers stay unchanged; experiment closure includes both explicit adapters",async()=>{
  const pins=await experimentHelperPins();
  for(const name of ["experiment-result-timeout-parent-v07.mjs","experiment-result-timeout-acceptance-v07.mjs","fresh-matrix-timeout-semantic-review-v07.mjs","fresh-matrix-failure-lineage-v07.mjs"])assert.match(pins["scripts/"+name],/^[a-f0-9]{64}$/);
  const expected={"experiment-result-fresh-parent-v07.mjs":"925660ade8ad7384bd5dfc0924a41a841c91b2ea9f0ebc39518da31951220dca","fresh-matrix-failure-followup-v07.mjs":"233a751118ce4846254f7be3a883b983deff65326518c34d6eaaa9396c205047","fresh-matrix-failure-lineage-v07.mjs":"65a0d784f49ab96ffd9be05c7a2e5163322ed0dc8dcd5d97e0234c9f19a42dd2","fresh-matrix-terminal-summary-v07.mjs":"2b74ee330aa963fc64d799c34ff55bc9fe67c6007777cd9ce06d36e4c5537d3b"};
  for(const [name,pin] of Object.entries(expected))assert.equal(sha(await readFile("scripts/"+name)),pin);
});
