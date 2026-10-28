/** Offline synthetic contracts only. No provider, credential or research DB access. */
import test from "node:test";
import assert from "node:assert/strict";
import {bindSameMaterialRows,SAME_MATERIAL_PROTOCOL,SAME_MATERIAL_LANE} from "./research-same-material-input-v07.mjs";
import {prepareBoundMaterialSession,advanceBoundMaterialSession,assertBoundMaterialSession,BOUND_PURPOSES,sameMaterialPolicyTransition,assertSameMaterialPolicyTransition,assertSameMaterialEffectivePolicies,EFFICIENCY_RECOVERY_PROFILE,STATEMENT_SEMANTICS_PROFILE,REVIEW_COVERAGE_PROFILE,REVIEW_COVERAGE_POLICIES,REVIEW_COVERAGE_INHERITED_POLICY_KEYS,QUALIFICATION_CHOICES_PROFILE,QUALIFICATION_CHOICES_POLICIES} from "./research-same-material-driver-v07.mjs";
import {inspectClosedProcess} from "./research-sealed-process-v07.mjs";
import {digest} from "./research-recovery-dag-v07.mjs";
const OWNER="benchmark-v07-isolated-owner",hash=v=>digest(JSON.stringify(v));
function fixture(){
 const plan={objective:"Synthetic public question",hypotheses:[{id:"h"}],markets:[{language:"en"}]};
 const evidence={id:"e",sourceId:"web",kind:"public_post",url:"https://example.org/original",contentHash:"hash",text:"Original bounded statement.",hypothesisIds:["h"],metadata:{visibility:"public"},language:"en",method:"public_page"};
 const claim={id:"model-id",hypothesisId:"h",semanticKey:"semantic-label",storageKey:"interpretation-v1:synthetic",statement:evidence.text,evidenceIds:["e"],citations:[{evidenceId:"e",quote:evidence.text}],semanticReview:{reviewScope:{runId:"run",revision:1},rawOldPermission:"unchanged"}};
 const run={id:"run",project_id:"project",engine_version:3,status:"completed",server_advance:false,objective:plan.objective,research:{revision:1,snapshotId:"snapshot",plan,evidence:[evidence]}};
 const state={revision:1,snapshotId:"snapshot",planVersion:1,sourceStatuses:[]};
 const rows={ValidationRun:[{id:"run",projectId:"project",engineVersion:3,status:"completed",objective:plan.objective,serverAdvance:false,researchState:JSON.stringify(state)}],ResearchPlan:[{runId:"run",revision:1,version:1,approvedAt:"synthetic",data:JSON.stringify(plan)}],ResearchEvidence:[{...evidence,runId:"run",revision:1,hypothesisIds:JSON.stringify(evidence.hypothesisIds),data:JSON.stringify(evidence)}],ResearchClaimV3:[{id:"claim-row",runId:"run",revision:1,hypothesisId:"h",semanticKey:claim.storageKey,statement:claim.statement,data:JSON.stringify(claim)}]};
 return {run,rows,caseId:"sparse",producerProof:{owner:OWNER}};
}
function registration(){const f=fixture(),b=bindSameMaterialRows(f),publicEvidenceManifest={protocol:"synthetic_public_materials",materials:b.input.evidence};return {...b,protocol:SAME_MATERIAL_PROTOCOL,acceptanceLane:SAME_MATERIAL_LANE,readOnly:true,networkCalls:0,databaseReads:0,databaseWrites:0,qualityAcceptance:false,inputSha256:hash(b.input),publicEvidenceManifest,publicEvidenceManifestSha256:hash(publicEvidenceManifest)};}
function runtime(){
 const observations={next:0,render:0,integrity:0};let guard,audit;
 const r={observations,initialGaps:()=>[{id:"gap",status:"open"}],hasCurrentClaimIdentity:c=>c.storageKey?.startsWith("interpretation-v1:"),prepareBoundEvaluation:input=>({protocol:"bound-statements-v1",checkpointHash:"b".repeat(64),inputFingerprint:hash(input),sequence:0,status:"working",selections:[],tasks:[]}),withResearchModelGuard:async(g,fn)=>{guard=g;try{return await fn();}finally{guard=undefined;}},withResearchResponseAudit:async(a,fn)=>{audit=a;try{return await fn();}finally{audit=undefined;}},nextBoundEvaluation:async(_input,work)=>{observations.next++;await guard({userId:OWNER,memoryVersionIds:[],purpose:BOUND_PURPOSES[0]});audit.push({purpose:BOUND_PURPOSES[0],responseText:"synthetic only",usage:{totalTokens:1}});return {work:{...work,sequence:work.sequence+1,status:"completed"},evaluation:{synthetic:true}};},renderResearchReport:()=>{observations.render++;return "Synthetic report, not research";},verifyIntegrity:async()=>{observations.integrity++;}};
 return r;
}
test("same-material adapter binds stored identity without rewriting old semantic labels or review scope",()=>{
 const f=fixture(),before=JSON.stringify(f),r=bindSameMaterialRows(f);assert.equal(JSON.stringify(f),before);assert.equal(r.input.claims[0].id,"claim-row");assert.equal(r.input.claims[0].semanticKey,"semantic-label");assert.equal(r.input.claims[0].storageKey,f.rows.ResearchClaimV3[0].semanticKey);assert.deepEqual(r.input.claims[0].semanticReview,JSON.parse(f.rows.ResearchClaimV3[0].data).semanticReview);assert.deepEqual(r.input.reviewScope,{runId:"run",revision:1});assert.equal(r.gapPolicy,"formal_initial_gaps");assert.equal(r.input.gaps,undefined);
});
test("adapter refuses foreign revisions, private originals, changed claim binding and fabricated quotations",()=>{
 for(const mutate of [f=>f.rows.ResearchClaimV3[0].revision=2,f=>{f.run.research.evidence[0].metadata={visibility:"private"};},f=>f.rows.ResearchClaimV3[0].semanticKey="changed",f=>{const c=JSON.parse(f.rows.ResearchClaimV3[0].data);c.citations[0].quote="Not in original";f.rows.ResearchClaimV3[0].data=JSON.stringify(c);},f=>f.producerProof.owner="other"]){const f=fixture();mutate(f);assert.throws(()=>bindSameMaterialRows(f),/SAME_MATERIAL_/);}
});
test("formal prepare starts missing gaps open and refuses rather than drops stale identities",()=>{
 const r=registration(),rt=runtime(),before=JSON.stringify(r),s=prepareBoundMaterialSession(r,rt);assert.equal(JSON.stringify(r),before);assert.equal(s.selectionCounts.withheldClaims,0);assert.equal(s.input.gaps[0].status,"open");assert.deepEqual(s.input.reviewScope,r.input.reviewScope);assertBoundMaterialSession(s);
 const stale=structuredClone(r);stale.input.claims.push({...stale.input.claims[0],stance:"oppose",storageKey:undefined});stale.inputSha256=hash(stale.input);assert.throws(()=>prepareBoundMaterialSession(stale,rt),/STALE_CLAIM_REQUIRES_FORMAL_REANALYSIS/);assert.equal(stale.input.claims.length,2);
 rt.initialGaps=()=>[{status:"answered"}];assert.throws(()=>prepareBoundMaterialSession(r,rt),/INITIAL_GAP_STATUS/);
});
test("fixed remediation profile changes only two declared policies and preserves old reviews byte-for-byte",()=>{
 const r=registration();r.input.reviewProtocol="locator-v2";r.inputSha256=hash(r.input);
 const rt=runtime(),prepare=rt.prepareBoundEvaluation;rt.prepareBoundEvaluation=input=>({...prepare(input),reviewProtocol:"locator-v2"});
 const before=JSON.stringify(r),oldClaims=JSON.stringify(r.input.claims),plain=prepareBoundMaterialSession(r,rt);
 assert.equal(plain.evaluationPolicyTransition,undefined);assert.equal(plain.input.counterevidencePolicy,undefined);
 const declared=sameMaterialPolicyTransition(r,EFFICIENCY_RECOVERY_PROFILE),s=prepareBoundMaterialSession(r,rt,{evaluationPolicy:EFFICIENCY_RECOVERY_PROFILE});
 assert.equal(JSON.stringify(r),before);assert.equal(JSON.stringify(s.input.claims),oldClaims);assert.deepEqual(s.evaluationPolicyTransition,declared);
 assert.deepEqual(declared.from,{counterevidencePolicy:null,reportPresentationPolicy:null});
 assert.deepEqual(declared.to,{counterevidencePolicy:"visible-omission-witness-v1",reportPresentationPolicy:"separate-audit-v1"});
 assertSameMaterialPolicyTransition(s,r,declared);assert.notEqual(s.inputSha256,plain.inputSha256);
 for(const mutate of [x=>x.input.evidence[0].text="tampered",x=>x.input.claims[0].semanticReview.status="pass",x=>x.input.textPolicy="unregistered",x=>x.input.counterevidencePolicy=undefined,x=>x.evaluationPolicyTransition.from.counterevidencePolicy="wrong"]){const x=structuredClone(s);mutate(x);assert.throws(()=>assertSameMaterialPolicyTransition(x,r,declared),/SAME_MATERIAL_/);}
 assert.throws(()=>assertSameMaterialPolicyTransition(s,r,undefined),/UNDECLARED_POLICY_TRANSITION/);
 assert.throws(()=>prepareBoundMaterialSession(r,runtime(),{evaluationPolicy:{counterevidencePolicy:"arbitrary"}}),/POLICY_PROFILE_INVALID/);
 assert.throws(()=>prepareBoundMaterialSession(r,runtime(),{counterevidencePolicy:"arbitrary"}),/POLICY_OPTIONS_INVALID/);
 delete r.input.reviewProtocol;r.inputSha256=hash(r.input);
 assert.equal(prepareBoundMaterialSession(r,rt,{evaluationPolicy:EFFICIENCY_RECOVERY_PROFILE}).evaluationPolicyTransition.sourceReviewProtocol,"formal_default_verified_at_prepare");
 assert.throws(()=>prepareBoundMaterialSession(r,runtime(),{evaluationPolicy:EFFICIENCY_RECOVERY_PROFILE}),/REQUIRES_LOCATOR_V2/);
 r.input.reviewProtocol="legacy-v1";r.inputSha256=hash(r.input);assert.throws(()=>prepareBoundMaterialSession(r,rt,{evaluationPolicy:EFFICIENCY_RECOVERY_PROFILE}),/REQUIRES_LOCATOR_V2/);
});
test("new fixed semantic profile changes only its three declared policies, never old material or old profile",()=>{
 const r=registration(),rt=runtime(),prepare=rt.prepareBoundEvaluation;rt.prepareBoundEvaluation=input=>({...prepare(input),reviewProtocol:"locator-v2"});
 const before=JSON.stringify(r),old=sameMaterialPolicyTransition(r,EFFICIENCY_RECOVERY_PROFILE),s=prepareBoundMaterialSession(r,rt,{evaluationPolicy:STATEMENT_SEMANTICS_PROFILE});
 assert.equal(JSON.stringify(r),before);assert.deepEqual(s.input.evidence,r.input.evidence);assert.deepEqual(s.input.claims,r.input.claims);
 assert.deepEqual(s.evaluationPolicyTransition.to,{...old.to,statementSemanticPolicy:"evidence-use-qualifications-v1"});assert.equal(old.to.statementSemanticPolicy,undefined);
 assertSameMaterialPolicyTransition(s,r,s.evaluationPolicyTransition);
 const changed=structuredClone(s.evaluationPolicyTransition);changed.to.statementSemanticPolicy="arbitrary";assert.throws(()=>assertSameMaterialPolicyTransition(s,r,changed),/UNDECLARED_POLICY_TRANSITION/);
});
test("unmarked historical session does not gain an implicit remediation profile",()=>{
 const r=registration(),s=prepareBoundMaterialSession(r,runtime());assertSameMaterialPolicyTransition(s,r,undefined);
 const changed=structuredClone(s);changed.input.counterevidencePolicy="visible-omission-witness-v1";assert.throws(()=>assertSameMaterialPolicyTransition(changed,r,undefined),/EFFECTIVE_INPUT_CHANGED/);
});
test("coverage profile declares failure isolation plus every effective policy without relabeling upstream reviews",()=>{
 const r=registration(),rt=runtime(),prepare=rt.prepareBoundEvaluation;
 rt.prepareBoundEvaluation=input=>({...prepare(input),...Object.fromEntries([...Object.keys(REVIEW_COVERAGE_POLICIES),...REVIEW_COVERAGE_INHERITED_POLICY_KEYS].filter(key=>input[key]!==undefined).map(key=>[key,input[key]]))});
 const s=prepareBoundMaterialSession(r,rt,{evaluationPolicy:REVIEW_COVERAGE_PROFILE});
 assert.deepEqual(s.input.claims,r.input.claims);assert.deepEqual(s.evaluationPolicyTransition.to,REVIEW_COVERAGE_POLICIES);
 assert.equal(s.input.reviewFailurePolicy,"isolated-check-failures-v1");assert.equal(s.input.reviewContractPolicy,"registered-review-coverage-v1");
 for(const key of REVIEW_COVERAGE_INHERITED_POLICY_KEYS){assert.equal(s.input[key],undefined);assert.equal(s.evaluationPolicyTransition.effectivePolicies[key],null);}
 assertSameMaterialPolicyTransition(s,r,s.evaluationPolicyTransition);
 for(const key of Object.keys(REVIEW_COVERAGE_POLICIES)){const work=structuredClone(s.initialWork);delete work[key];assert.throws(()=>assertSameMaterialEffectivePolicies(s,work),/EFFECTIVE_POLICY_BUNDLE_MISMATCH/);}
 const originalPrepare=rt.prepareBoundEvaluation;rt.prepareBoundEvaluation=input=>{const w=originalPrepare(input);delete w.reviewFailurePolicy;return w;};
 assert.throws(()=>prepareBoundMaterialSession(r,rt,{evaluationPolicy:REVIEW_COVERAGE_PROFILE}),/EFFECTIVE_POLICY_BUNDLE_MISMATCH/);
});
test("qualification choices require a distinct declared profile and preserve the old coverage profile",()=>{
 const r=registration(),before=JSON.stringify(r),rt=runtime(),prepare=rt.prepareBoundEvaluation;
 rt.prepareBoundEvaluation=input=>({...prepare(input),...Object.fromEntries([...Object.keys(QUALIFICATION_CHOICES_POLICIES),...REVIEW_COVERAGE_INHERITED_POLICY_KEYS].filter(key=>input[key]!==undefined).map(key=>[key,input[key]]))});
 const old=prepareBoundMaterialSession(r,rt,{evaluationPolicy:REVIEW_COVERAGE_PROFILE});
 const current=prepareBoundMaterialSession(r,rt,{evaluationPolicy:QUALIFICATION_CHOICES_PROFILE});
 assert.equal(old.input.qualificationDraftPolicy,undefined);assert.equal(old.initialWork.qualificationDraftPolicy,undefined);
 assert.equal(current.input.qualificationDraftPolicy,"bound-qualification-choice-v1");
 assert.notEqual(current.inputSha256,old.inputSha256);
 assert.deepEqual(current.evaluationPolicyTransition.to,QUALIFICATION_CHOICES_POLICIES);
 assertSameMaterialPolicyTransition(current,r,current.evaluationPolicyTransition);
 const lost=structuredClone(current.initialWork);delete lost.qualificationDraftPolicy;
 assert.throws(()=>assertSameMaterialEffectivePolicies(current,lost),/EFFECTIVE_POLICY_BUNDLE_MISMATCH/);
 const mixed=structuredClone(r);mixed.input.qualificationDraftPolicy="bound-qualification-choice-v1";mixed.inputSha256=hash(mixed.input);
 for(const profile of [EFFICIENCY_RECOVERY_PROFILE,STATEMENT_SEMANTICS_PROFILE,REVIEW_COVERAGE_PROFILE])
   assert.throws(()=>sameMaterialPolicyTransition(mixed,profile),/UNDECLARED_QUALIFICATION_POLICY/);
 const changedOld=structuredClone(old);changedOld.input.qualificationDraftPolicy="bound-qualification-choice-v1";
 assert.throws(()=>assertSameMaterialEffectivePolicies(changedOld,old.initialWork),/UNDECLARED_QUALIFICATION_POLICY/);
 assert.throws(()=>assertSameMaterialEffectivePolicies(old,{...old.initialWork,qualificationDraftPolicy:"bound-qualification-choice-v1"}),/UNDECLARED_QUALIFICATION_POLICY/);
 assert.equal(JSON.stringify(r),before);
});
test("one driver step calls formal next once, audits and renders without changing prepared source",async()=>{
 const r=registration(),rt=runtime(),s=prepareBoundMaterialSession(r,rt),before=JSON.stringify(s),checkpoint=structuredClone(s.initialWork),workBefore=JSON.stringify(checkpoint);const result=await advanceBoundMaterialSession(s,checkpoint,{runtime:rt,executeAuthorized:true,verifyIntegrity:rt.verifyIntegrity});assert.equal(rt.observations.next,1);assert.equal(rt.observations.render,1);assert.equal(rt.observations.integrity,3);assert.equal(result.responseAudit.length,1);assert.equal(result.usage[0].totalTokens,1);assert.equal(result.work.sequence,1);assert.equal(result.sameMaterialOnly,true);assert.equal(result.qualityAcceptance,false);assert.equal(JSON.stringify(s),before);assert.equal(JSON.stringify(checkpoint),workBefore);
});
test("missing authorization, changed scope and blocked checkpoint fail before formal next",async()=>{
 const rt=runtime(),s=prepareBoundMaterialSession(registration(),rt),call=(value=s,checkpoint=s.initialWork,extra={})=>advanceBoundMaterialSession(value,checkpoint,{runtime:rt,verifyIntegrity:rt.verifyIntegrity,...extra});await assert.rejects(call(),/AUTHORIZATION/);await assert.rejects(call(s,{...s.initialWork,status:"blocked"},{executeAuthorized:true}),/NOT_CONTINUABLE/);const changed=structuredClone(s);changed.input.reviewScope.runId="new";await assert.rejects(call(changed,s.initialWork,{executeAuthorized:true}),/SESSION_CHANGED/);assert.equal(rt.observations.next,0);
});
test("model purpose guard and response failures never cause hidden executor retries",async()=>{
 const rt=runtime(),s=prepareBoundMaterialSession(registration(),rt);let guard,audit;rt.withResearchModelGuard=async(g,fn)=>{guard=g;return fn();};rt.withResearchResponseAudit=async(a,fn)=>{audit=a;return fn();};let calls=0;rt.nextBoundEvaluation=async()=>{calls++;await guard({userId:OWNER,memoryVersionIds:[],purpose:"research_v3_unapproved"});};await assert.rejects(advanceBoundMaterialSession(s,s.initialWork,{runtime:rt,executeAuthorized:true,verifyIntegrity:rt.verifyIntegrity}),/MODEL_SCOPE_REJECTED/);assert.equal(calls,1);
 const failure=Error("SYNTHETIC_SCHEMA_FAILURE");rt.nextBoundEvaluation=async()=>{calls++;audit.push({failure:"synthetic"});throw failure;};await assert.rejects(advanceBoundMaterialSession(s,s.initialWork,{runtime:rt,executeAuthorized:true,verifyIntegrity:rt.verifyIntegrity}),e=>{assert.equal(e,failure);assert.deepEqual(e.responseAudit,[{failure:"synthetic"}]);return true;});assert.equal(calls,2);assert.equal(s.initialWork.sequence,0);
});
test("closed PID proofs distinguish PID reuse from a still-running or unknown old executor",async()=>{
 const closedAt="2026-10-15T09:00:00Z";assert.equal((await inspectClosedProcess(123,closedAt,{isAlive:()=>false})).status,"not_running");assert.equal((await inspectClosedProcess(123,closedAt,{isAlive:()=>true,birth:async()=>"2026-10-15T10:00:00Z",platform:"win32"})).status,"reused_after_original_close");await assert.rejects(inspectClosedProcess(123,closedAt,{isAlive:()=>true,birth:async()=>"2026-10-15T08:00:00Z",platform:"win32"}),/STILL_ALIVE_OR_UNKNOWN/);await assert.rejects(inspectClosedProcess(123,closedAt,{isAlive:()=>true,birth:async()=>null,platform:"win32"}),/CHANGED_DURING_READ/);await assert.rejects(inspectClosedProcess(123,closedAt,{isAlive:()=>true,platform:"linux"}),/STILL_ALIVE_OR_UNKNOWN/);await assert.rejects(inspectClosedProcess("123",closedAt),/IDENTITY_REQUIRED/);
});
