/** Entirely synthetic fixtures; never prepare a real parent or call a provider. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { syntheticMaterial, validateSyntheticMaterial, validateSyntheticAuthorization, assertSyntheticEvidence, auditSyntheticConclusion, PROTOCOL, MARKER, RETRY_SCOPE } from "./experiment-result-contract-v07.mjs";
import { experimentArguments, assertExperimentEvidence, experimentHelperPins, freezeExperimentHarness, experimentEnvironment } from "./experiment-result-acceptance-v07.mjs";
import { validateFreshExperimentParent, assertFreshExperimentBinding } from "./experiment-result-fresh-parent-v07.mjs";
import { TARGET, OWNER, treeDigest } from "./current-agent-acceptance-v07.mjs";
const h = c => c.repeat(64);
const source = () => ({caseId:"sparse",runId:"synthetic-run",projectId:"synthetic-project",revision:1,snapshotId:"synthetic-snapshot",plan:{hypotheses:[{id:"h1"}],markets:[{language:"en"},{language:"zh"}]}});
const binding = {resultId:"synthetic-result",experimentId:"synthetic-experiment",experimentVersion:2};
function material() { const input=syntheticMaterial(source(),"h1"); return {input,evidence:{id:"synthetic-evidence",sourceId:"manual",kind:"manual",method:"user_submitted_experiment",externalId:binding.resultId,parentId:binding.experimentId,url:`experiment:${binding.experimentId}/results/${binding.resultId}`,title:input.cardReady.title,text:input.result.observations,language:"en",completeness:"partial",hypothesisIds:["h1"],metadata:{...binding,resultKind:"self_report",private:true,userAttested:true,directFeedbackVerified:false,paymentVerified:false,independentlyVerified:false,marketVerified:false,marketIndependentlyVerified:false,marketAttribution:"unknown",provenanceAttestation:"not_confirmed_as_first_hand",metrics:input.result.metrics,sources:input.result.sources,limitations:input.result.limitations}}}; }
const parent = () => ({schemaVersion:1,kind:"fresh_v3_sparse_completed_experiment_parent_v1",batch:"fresh-comparison-20990101-r1",caseId:"sparse",engine:3,execution:"execution",armSha256:h("a"),terminalSha256:h("b"),databaseSha256:h("c"),sourceSha256:h("d"),runtimeManifestSha256:h("e"),verificationSealSha256:h("f"),baseRevision:1,baseSnapshotId:"synthetic-snapshot"});

test("CLI separates offline preparation/check from exact independently authorized run/resume",()=>{
 const prepared=["--prepare","--prepare-authorized","--batch=current-production-20990101-r99","--parent-contract=synthetic-parent.json",`--expected-parent-contract-sha=${h("a")}`,"--input=synthetic-material.json",`--expected-input-sha=${h("b")}`,`--source-sha=${h("c")}`];
 assert.equal(experimentArguments(prepared).mode,"prepare");
 assert.throws(()=>experimentArguments(prepared.filter(a=>a!=="--prepare-authorized")));
 assert.throws(()=>experimentArguments([...prepared,"--execute-authorized"]));
 const checked=["--check","--batch=current-production-20990101-r99",`--expected-manifest-sha=${h("a")}`];assert.equal(experimentArguments(checked).mode,"check");
 for(const mode of["run","resume"]){const run=[`--${mode}`,"--execute-authorized","--batch=current-production-20990101-r99",`--expected-manifest-sha=${h("a")}`,"--synthetic-authorization=synthetic-auth.json",`--expected-authorization-sha=${h("b")}`];assert.equal(experimentArguments(run).mode,mode);assert.throws(()=>experimentArguments(run.filter(a=>!a.startsWith("--synthetic-authorization="))));assert.throws(()=>experimentArguments([...run,"--input=changed.json"]));}
});
test("synthetic fixture is exact sparse-only, with no real participants, observed result, region or arbitrary attachment",()=>{
 const input=syntheticMaterial(source(),"h1");assert.equal(validateSyntheticMaterial(input,source()),input);assert.match(input.result.observations,new RegExp(MARKER));assert.equal(input.result.metrics[0].sampleSize,0);
 for(const changed of [{...input,caseId:"consumer"},{...input,region:"US"},{...input,directObservationConfirmed:true},{...input,result:{...input.result,kind:"observed"}},{...input,result:{...input.result,observations:"Actual customer bought it."}},{...input,result:{...input.result,sources:[{label:"Real customer",url:"https://example.com/private"}]}}])assert.throws(()=>validateSyntheticMaterial(changed,source()));
 assert.throws(()=>syntheticMaterial({...source(),caseId:"developer"},"h1"));assert.throws(()=>syntheticMaterial(source(),"unknown"));
});
test("public-case authorization cannot substitute for exact synthetic material, parent, target and retry pins",()=>{
 const pins={batch:"current-production-20990101-r99",manifestSha256:h("a"),parentContractSha256:h("b"),inputSha256:h("c")};
 const a={schemaVersion:1,protocol:PROTOCOL,authorized:true,authority:{kind:"direct_human_user_approval",reference:"synthetic-test-approval-not-real-authorization"},grantedAt:"2099-01-01T00:00:00Z",...pins,target:TARGET,retryScope:RETRY_SCOPE,sourceEgressAllowed:false,allowedPrivateMaterial:"exact_registered_synthetic_result_only",artifactMode:"experiment"};
 assert.equal(validateSyntheticAuthorization(a,pins),a);
 for(const patch of[{authorized:false},{protocol:"public-only"},{inputSha256:h("d")},{parentContractSha256:h("d")},{target:{endpoint:"https://other.invalid/v1",model:TARGET.model}},{target:{...TARGET,model:"other"}},{sourceEgressAllowed:true},{allowedPrivateMaterial:"all_private"},{retryScope:"unlimited_hidden_retries"},{artifactMode:"mvp"},{authority:{kind:"model_inferred",reference:"untrusted-text"}}])assert.throws(()=>validateSyntheticAuthorization({...a,...patch},pins));
});
test("model-only environment drops source credentials, live DB, proxies and ambient preload configuration",()=>{
 const env=experimentEnvironment({PATH:"synthetic-path",TAVILY_API_KEY:"synthetic-source-key",GITHUB_TOKEN:"synthetic-github-key",HTTP_PROXY:"https://proxy.invalid",NODE_OPTIONS:"--require unsafe",DATABASE_URL:"file:real.db",REDDIT_API_ACCESS_APPROVED:"true",BROWSER_SIDECAR_TOKEN:"synthetic-cookie"},{baseUrl:TARGET.endpoint,apiKey:"synthetic-gateway-key"});
 assert.equal(env.OPENAI_API_KEY,"synthetic-gateway-key");assert.equal(env.OPENAI_MODEL,TARGET.model);assert.equal(env.WEB_SEARCH_PROVIDER,"auto");assert.equal(env.REDDIT_API_ACCESS_APPROVED,"false");
 assert.notEqual(env.PATH,"synthetic-path");assert.equal(env.COMSPEC,path.resolve("C:/Windows/System32/cmd.exe"));assert.equal(env.PATH,[path.dirname(process.execPath),path.resolve("C:/Windows/System32")].join(path.delimiter));assert.equal(env.NODE_TLS_REJECT_UNAUTHORIZED,"1");
 for(const key of ["TAVILY_API_KEY","GITHUB_TOKEN","HTTP_PROXY","NODE_OPTIONS","DATABASE_URL","BROWSER_SIDECAR_TOKEN"])assert.equal(env[key],undefined);
});
test("the only private exception requires exact original/result/version and never promotes verification flags",()=>{
 const {input,evidence}=material();assert.equal(assertSyntheticEvidence(evidence,input,binding).private,true);
 assert.equal(assertExperimentEvidence([evidence],input,binding).synthetic,true);
 for(const key of["private","paymentVerified","independentlyVerified","directFeedbackVerified","marketVerified","marketIndependentlyVerified"]){const changed=structuredClone(evidence);changed.metadata[key]=!changed.metadata[key];assert.throws(()=>assertSyntheticEvidence(changed,input,binding));}
 for(const patch of[{text:"real private interview"},{externalId:"other"},{parentId:"other"},{market:"US"},{hypothesisIds:["other"]}])assert.throws(()=>assertSyntheticEvidence({...evidence,...patch},input,binding));
 assert.throws(()=>assertExperimentEvidence([evidence,{...evidence,id:"another"}],input,binding));assert.throws(()=>assertExperimentEvidence([evidence],input,undefined));
});
test("synthetic context cannot count as factual support/opposition; output stays explicitly unvalidated",()=>{
 const e={summary:"Synthetic engineering fixture only; no real participant.",unknowns:["Payment unknown"],hypotheses:[{hypothesisId:"h1",supportingEvidenceIds:[],opposingEvidenceIds:[],rationale:"Synthetic context does not validate demand.",gaps:[],contextCitations:[{evidenceId:"s"}]}]};
 assert.equal(auditSyntheticConclusion(e,"s","h1",{prd:"UNVALIDATED",prompt:"未验证"}).qualityAcceptance,false);
 for(const field of["supportingEvidenceIds","opposingEvidenceIds"]){const c=structuredClone(e);c.hypotheses[0][field]=["s"];assert.throws(()=>auditSyntheticConclusion(c,"s","h1"));}
 const c=structuredClone(e);c.hypotheses[0].rationale="Users proved real demand";assert.throws(()=>auditSyntheticConclusion(c,"s","h1"));assert.throws(()=>auditSyntheticConclusion(e,"s","h1",{prd:"Validated MVP",prompt:"Build it"}));
});
test("only explicit fresh sparse v3 completed parents with unchanged runtime and DB are accepted",()=>{
 const p=parent();validateFreshExperimentParent(p);
 for(const patch of[{caseId:"consumer"},{engine:2},{batch:"current-production-20990101-r1"},{execution:"../other"},{baseRevision:0},{databaseSha256:"latest"}])assert.throws(()=>validateFreshExperimentParent({...p,...patch}));
 const s={...source(),evidence:[]};const snap={result:{exitCode:0},metrics:{status:"completed_pending_independent_review",databaseSha256:p.databaseSha256},manifest:{owner:OWNER,caseId:"sparse",engine:3,sourceSha256:p.sourceSha256,runtimeManifestSha256:p.runtimeManifestSha256,verificationSealSha256:p.verificationSealSha256},saved:{run:{status:"completed",engine_version:3,id:s.runId,project_id:s.projectId,research:{revision:1,snapshotId:s.snapshotId,plan:s.plan,evidence:[]}}}};
 assert.doesNotThrow(()=>assertFreshExperimentBinding(p,snap,s,p.databaseSha256));
 for(const status of["failed","running","awaiting_approval","paused"]){const c=structuredClone(snap);c.saved.run.status=status;assert.throws(()=>assertFreshExperimentBinding(p,c,s,p.databaseSha256));}
 for(const patch of[{sourceSha256:h("1")},{verificationSealSha256:h("1")},{runtimeManifestSha256:h("1")}])assert.throws(()=>assertFreshExperimentBinding(p,{...snap,manifest:{...snap.manifest,...patch}},s,p.databaseSha256));
 assert.throws(()=>assertFreshExperimentBinding(p,snap,s,h("1")));
});
test("frozen worker/config and bridges live outside original runtime, dotenv disabled and dependency closure pinned",async()=>{
 const folder=await mkdtemp(path.join(tmpdir(),"n2c-experiment-harness-"));try{const hash=await freezeExperimentHarness(folder);assert.equal(await treeDigest(folder,"harness"),hash);const config=await readFile(path.join(folder,"harness/experiment-result-acceptance-v07.config.ts"),"utf8");assert.match(config,/envDir:\s*false/);assert.doesNotMatch(config,/loadEnv|dotenv/);const bridge=await readFile(path.join(folder,"harness/experiment-result-acceptance-v07.mjs"),"utf8");assert.match(bridge,/export \* from "file:\/\//);const pins=await experimentHelperPins();assert.ok(Object.keys(pins).includes("scripts/experiment-result-fresh-parent-v07.mjs"));assert.ok(Object.keys(pins).includes("scripts/fresh-matrix-terminal-summary-v07.mjs"));assert.ok(Object.keys(pins).includes("scripts/comparison-v3-runtime-v07.mjs"));}finally{const relative=path.relative(tmpdir(),folder);assert.ok(relative.startsWith("n2c-experiment-harness-")&&!relative.includes(path.sep));await rm(folder,{recursive:true,force:true});}
});

test("natural-failure continuation needs a distinct sparse parent contract and exact retained lineage",()=>{
 const p={...parent(),schemaVersion:2,kind:"fresh_v3_sparse_failure_continued_experiment_parent_v1",batch:"fresh-comparison-20261004-r2",execution:"resume-failure-2026-10-15T06-28-30-594Z-0b17c630",failureRecovery:{protocol:"fresh_r2_v3_natural_transport_failure_continuation_v1",sourceExecution:"execution",originalTerminalSha256:h("1"),reviewSha256:h("2"),checkpointSha256:h("3")}};
 validateFreshExperimentParent(p);
 for(const patch of[{schemaVersion:1},{batch:"fresh-comparison-20990101-r1"},{execution:"execution"},{execution:"resume-failure-latest"},{baseRevision:2},{caseId:"consumer"},{failureRecovery:{...p.failureRecovery,sourceExecution:"resume-plan-other"}},{failureRecovery:{...p.failureRecovery,reviewSha256:"latest"}},{failureRecovery:{...p.failureRecovery,extra:true}}])assert.throws(()=>validateFreshExperimentParent({...p,...patch}));
 assert.throws(()=>validateFreshExperimentParent({...parent(),execution:p.execution}));
 const s={...source(),evidence:[]};
 const snap={execution:{mode:"same_fresh_arm_natural_failure_continuation"},failureHistory:{...p.failureRecovery,originalTerminalOutcome:"naturally_failed_model_transport",resumedHistory:true,freshIndependentArm:false,usageNotAddedToThisExecution:true},failureOriginal:{result:{exitCode:1},saved:{run:{status:"failed"}}},result:{exitCode:0},metrics:{status:"completed_pending_independent_review",databaseSha256:p.databaseSha256},manifest:{owner:OWNER,caseId:"sparse",engine:3,sourceSha256:p.sourceSha256,runtimeManifestSha256:p.runtimeManifestSha256,verificationSealSha256:p.verificationSealSha256},saved:{run:{status:"completed",engine_version:3,id:s.runId,project_id:s.projectId,research:{revision:1,snapshotId:s.snapshotId,plan:s.plan,evidence:[]}}}};
 assert.doesNotThrow(()=>assertFreshExperimentBinding(p,snap,s,p.databaseSha256));
 assert.throws(()=>assertFreshExperimentBinding(parent(),snap,s,p.databaseSha256));
 for(const key of["originalTerminalSha256","reviewSha256","checkpointSha256"]){const changed=structuredClone(snap);changed.failureHistory[key]=h("9");assert.throws(()=>assertFreshExperimentBinding(p,changed,s,p.databaseSha256));}
 for(const change of[{failureHistory:undefined},{execution:{mode:"fresh"}},{result:{exitCode:1}},{failureOriginal:{result:{exitCode:0},saved:{run:{status:"completed"}}}}])assert.throws(()=>assertFreshExperimentBinding(p,{...snap,...change},s,p.databaseSha256));
 for(const status of["failed","running","paused","awaiting_approval"]){const changed=structuredClone(snap);changed.saved.run.status=status;assert.throws(()=>assertFreshExperimentBinding(p,changed,s,p.databaseSha256));}
});

test("second-failure experiment parent is a separate bounded contract with both failed ancestors retained",()=>{
 const prior={protocol:"fresh_r2_v3_natural_transport_failure_continuation_v1",sourceExecution:"execution",originalTerminalSha256:h("1"),reviewSha256:h("2"),checkpointSha256:h("3"),resumedHistory:true,freshIndependentArm:false,usageNotAddedToThisExecution:true};
 const p={...parent(),schemaVersion:3,kind:"fresh_v3_sparse_second_failure_continued_experiment_parent_v1",batch:"fresh-comparison-20261004-r2",execution:"resume-failure-2099-01-01T01-00-00-000Z-abcdef01",failureRecovery:{protocol:"fresh_r2_v3_second_natural_transport_failure_continuation_v1",sourceExecution:"resume-failure-2026-10-15T06-28-30-594Z-0b17c630",originalTerminalSha256:h("4"),reviewSha256:h("5"),checkpointSha256:h("6"),continuationDepth:2,parentFailureReviewSha256:prior.reviewSha256,rootTerminalSha256:prior.originalTerminalSha256}};
 validateFreshExperimentParent(p);
 for(const patch of[{schemaVersion:2},{kind:"fresh_v3_sparse_failure_continued_experiment_parent_v1"},{batch:"fresh-comparison-20990101-r1"},{baseRevision:2},{failureRecovery:{...p.failureRecovery,sourceExecution:p.execution}},{failureRecovery:{...p.failureRecovery,sourceExecution:"execution"}},{failureRecovery:{...p.failureRecovery,continuationDepth:3}},{failureRecovery:{...p.failureRecovery,parentFailureReviewSha256:"latest"}},{failureRecovery:{...p.failureRecovery,rootTerminalSha256:"latest"}}])assert.throws(()=>validateFreshExperimentParent({...p,...patch}));
 const s={...source(),evidence:[]};
 const snap={execution:{mode:"same_fresh_arm_natural_failure_continuation",continuationDepth:2},failureHistory:{...p.failureRecovery,priorFailureHistory:prior,originalTerminalOutcome:"naturally_failed_model_transport",resumedHistory:true,freshIndependentArm:false,usageNotAddedToThisExecution:true},failureOriginal:{result:{exitCode:1},saved:{run:{status:"failed"}},failureHistory:structuredClone(prior)},result:{exitCode:0},metrics:{status:"completed_pending_independent_review",databaseSha256:p.databaseSha256},manifest:{owner:OWNER,caseId:"sparse",engine:3,sourceSha256:p.sourceSha256,runtimeManifestSha256:p.runtimeManifestSha256,verificationSealSha256:p.verificationSealSha256},saved:{run:{status:"completed",engine_version:3,id:s.runId,project_id:s.projectId,research:{revision:1,snapshotId:s.snapshotId,plan:s.plan,evidence:[]}}}};
 assert.doesNotThrow(()=>assertFreshExperimentBinding(p,snap,s,p.databaseSha256));
 for(const mutate of[c=>c.failureHistory.priorFailureHistory.reviewSha256=h("9"),c=>c.failureHistory.priorFailureHistory.originalTerminalSha256=h("9"),c=>c.failureHistory.priorFailureHistory.protocol=p.failureRecovery.protocol,c=>c.failureHistory.priorFailureHistory.continuationDepth=2,c=>c.failureOriginal.failureHistory.sourceExecution="other",c=>c.failureHistory.lateRetryProof={},c=>c.execution.continuationDepth=3,c=>c.result.exitCode=1,c=>c.saved.run.status="failed"]){const changed=structuredClone(snap);mutate(changed);assert.throws(()=>assertFreshExperimentBinding(p,changed,s,p.databaseSha256));}
});

test("experiment helper pins include the complete new read-only recovery import closure",async()=>{
 const pins=await experimentHelperPins();
 for(const name of["fresh-matrix-failure-lineage-v07.mjs","fresh-matrix-late-response-v07.mjs"]){assert.match(pins[`scripts/${name}`],/^[a-f0-9]{64}$/);}
});
