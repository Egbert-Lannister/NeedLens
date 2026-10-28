/** One formal evaluation step. No filesystem, credentials, transport, loop or retry implementation. */
import {isDeepStrictEqual as same} from "node:util";
import {digest} from "./research-recovery-dag-v07.mjs";
import {SAME_MATERIAL_PROTOCOL,SAME_MATERIAL_LANE} from "./research-same-material-input-v07.mjs";
export const BOUND_SESSION_PROTOCOL="same-material-bound-session-v1";
export const EFFICIENCY_RECOVERY_PROFILE="efficiency-recovery-v1";
export const STATEMENT_SEMANTICS_PROFILE="efficiency-semantics-v2";
export const REVIEW_COVERAGE_PROFILE="efficiency-review-v3";
export const QUALIFICATION_CHOICES_PROFILE="efficiency-qualification-v4";
const EFFICIENCY_POLICIES=Object.freeze({counterevidencePolicy:"visible-omission-witness-v1",reportPresentationPolicy:"separate-audit-v1"});
// Fixed and fully declared. An offline parity test binds this harness profile to
// production BOUND_REASSESSMENT_POLICIES; old profiles retain their exact shape.
export const REVIEW_COVERAGE_POLICIES=Object.freeze({reviewProtocol:"locator-v2",counterevidencePolicy:"visible-omission-witness-v1",statementSemanticPolicy:"evidence-use-qualifications-v1",reviewFailurePolicy:"isolated-check-failures-v1",reviewContractPolicy:"registered-review-coverage-v1",reportPresentationPolicy:"separate-audit-v1"});
export const QUALIFICATION_CHOICES_POLICIES=Object.freeze({...REVIEW_COVERAGE_POLICIES,qualificationDraftPolicy:"bound-qualification-choice-v1"});
export const REVIEW_COVERAGE_INHERITED_POLICY_KEYS=Object.freeze(["audiencePolicy","scopeReusePolicy","sufficiencyPolicy","textPolicy","citationRolePolicy"]);
const policyProfile=profile=>profile===EFFICIENCY_RECOVERY_PROFILE?EFFICIENCY_POLICIES:profile===STATEMENT_SEMANTICS_PROFILE?{...EFFICIENCY_POLICIES,statementSemanticPolicy:"evidence-use-qualifications-v1"}:profile===REVIEW_COVERAGE_PROFILE?REVIEW_COVERAGE_POLICIES:profile===QUALIFICATION_CHOICES_PROFILE?QUALIFICATION_CHOICES_POLICIES:undefined;
const completePolicyProfile=profile=>profile===REVIEW_COVERAGE_PROFILE||profile===QUALIFICATION_CHOICES_PROFILE;
export const BOUND_PURPOSES=Object.freeze(["research_v3_bound_statements","research_v3_bound_statement_review","research_v3_bound_scope","research_v3_bound_gap_verification","research_v3_bound_aggregate"]);
const OWNER="benchmark-v07-isolated-owner",BOUND="bound-statements-v1",ensure=(ok,code)=>{if(!ok)throw Error(code);},hash=s=>typeof s==="string"&&/^[a-f0-9]{64}$/.test(s);
const jsonHash=value=>digest(JSON.stringify(value));
function sealSession(value){const {sessionSha256:_old,...body}=value;return {...body,sessionSha256:jsonHash(body)};}
function assertRuntime(runtime,names){ensure(names.every(n=>typeof runtime?.[n]==="function"),"SAME_MATERIAL_FORMAL_RUNTIME_REQUIRED");}

/** A fixed, explicit experiment profile, never an arbitrary policy override.
 * The archived input and all prior reviews remain unchanged and unapproved. */
export function sameMaterialPolicyTransition(registration,profile){
  if(profile===undefined)return undefined;
  const policies=policyProfile(profile);ensure(policies,"SAME_MATERIAL_POLICY_PROFILE_INVALID");
  ensure(profile===QUALIFICATION_CHOICES_PROFILE||registration.input.qualificationDraftPolicy===undefined,"SAME_MATERIAL_UNDECLARED_QUALIFICATION_POLICY");
  ensure(registration.inputSha256===jsonHash(registration.input),"SAME_MATERIAL_POLICY_SOURCE_CHANGED");
  ensure(registration.input.reviewProtocol===undefined||registration.input.reviewProtocol==="locator-v2","SAME_MATERIAL_POLICY_REQUIRES_LOCATOR_V2");
  return {protocol:"same-material-evaluation-policy-transition-v1",profile,sourceInputSha256:registration.inputSha256,requiredReviewProtocol:"locator-v2",sourceReviewProtocol:registration.input.reviewProtocol??"formal_default_verified_at_prepare",from:Object.fromEntries(Object.keys(policies).map(key=>[key,registration.input[key]??null])),to:{...policies},...(completePolicyProfile(profile)?{inheritedPolicyKeys:[...REVIEW_COVERAGE_INHERITED_POLICY_KEYS],effectivePolicies:{...policies,...Object.fromEntries(REVIEW_COVERAGE_INHERITED_POLICY_KEYS.map(key=>[key,registration.input[key]??null]))}}:{})};
}
export function assertSameMaterialPolicyTransition(session,registration,declared){
  const expected=sameMaterialPolicyTransition(registration,declared?.profile);
  ensure(same(declared,expected)&&same(session.evaluationPolicyTransition,expected),"SAME_MATERIAL_UNDECLARED_POLICY_TRANSITION");
  const effective=structuredClone(registration.input);
  if(expected)Object.assign(effective,expected.to);
  if(registration.gapPolicy==="formal_initial_gaps"){
    ensure(effective.gaps===undefined&&Array.isArray(session.input.gaps),"SAME_MATERIAL_GAP_POLICY_CHANGED");
    effective.gaps=session.input.gaps;
  }
  ensure(same(session.input,effective),"SAME_MATERIAL_EFFECTIVE_INPUT_CHANGED");
  assertSameMaterialEffectivePolicies(session,session.initialWork);
  return expected;
}

export function assertSameMaterialEffectivePolicies(session,work){
  if(session.evaluationPolicyTransition&&session.evaluationPolicyTransition.profile!==QUALIFICATION_CHOICES_PROFILE)
    ensure(session.input.qualificationDraftPolicy===undefined&&work?.qualificationDraftPolicy===undefined,"SAME_MATERIAL_UNDECLARED_QUALIFICATION_POLICY");
  if(!completePolicyProfile(session.evaluationPolicyTransition?.profile))return;
  const effective={...policyProfile(session.evaluationPolicyTransition.profile),...Object.fromEntries(REVIEW_COVERAGE_INHERITED_POLICY_KEYS.map(key=>[key,session.input[key]??null]))};
  ensure(same(session.evaluationPolicyTransition.inheritedPolicyKeys,REVIEW_COVERAGE_INHERITED_POLICY_KEYS)&&same(session.evaluationPolicyTransition.effectivePolicies,effective)&&Object.entries(effective).every(([key,value])=>(session.input[key]??null)===value&&(work?.[key]??null)===value),"SAME_MATERIAL_EFFECTIVE_POLICY_BUNDLE_MISMATCH");
}

/** Uses formal fresh-open-gap generation, claim identity validation and prepare.
 * Archived identity fields are never rewritten to make a review reusable. */
export function prepareBoundMaterialSession(registration,runtime,options={}){
  ensure(options&&Object.keys(options).every(key=>key==="evaluationPolicy"),"SAME_MATERIAL_POLICY_OPTIONS_INVALID");
  assertRuntime(runtime,["initialGaps","hasCurrentClaimIdentity","prepareBoundEvaluation"]);
  ensure(registration?.protocol===SAME_MATERIAL_PROTOCOL&&registration.acceptanceLane===SAME_MATERIAL_LANE&&registration.readOnly===true&&registration.networkCalls===0&&registration.databaseReads===0&&registration.databaseWrites===0&&registration.qualityAcceptance===false&&registration.inputSha256===jsonHash(registration.input)&&registration.publicEvidenceManifestSha256===jsonHash(registration.publicEvidenceManifest),"SAME_MATERIAL_REGISTRATION_CHANGED");
  const original=JSON.stringify(registration.input),input=structuredClone(registration.input);
  const evaluationPolicyTransition=sameMaterialPolicyTransition(registration,options.evaluationPolicy);
  if(evaluationPolicyTransition)Object.assign(input,evaluationPolicyTransition.to);
  ensure(input.userId===OWNER&&registration.identity.owner===OWNER&&same(input.reviewScope,registration.identity.reviewScope)&&input.reviewScope.runId===registration.identity.runId&&Number.isSafeInteger(input.reviewScope.revision)&&input.reviewScope.revision>0,"SAME_MATERIAL_REVIEW_SCOPE_CHANGED");
  const originalClaimCount=input.claims.length,originalClaimBytes=input.claims.map(c=>JSON.stringify(c));
  // Unlike the full Controller this lane cannot re-analyze stale claims. Even
  // one excluded old interpretation could be decisive opposition, so silently
  // filtering it cannot authorize a new definite conclusion.
  ensure(input.claims.every(runtime.hasCurrentClaimIdentity),"SAME_MATERIAL_STALE_CLAIM_REQUIRES_FORMAL_REANALYSIS");
  ensure(input.claims.every((c,i)=>originalClaimBytes[i]===JSON.stringify(c)),"SAME_MATERIAL_CLAIM_IDENTITY_REWRITTEN");
  if(registration.gapPolicy==="formal_initial_gaps"){
    ensure(input.gaps===undefined,"SAME_MATERIAL_GAP_POLICY_CHANGED");input.gaps=runtime.initialGaps(input.plan);
    ensure(Array.isArray(input.gaps)&&input.gaps.every(g=>g.status!=="answered"),"SAME_MATERIAL_INITIAL_GAP_STATUS_CHANGED");
  }else ensure(registration.gapPolicy==="pinned_original_gaps"&&Array.isArray(input.gaps),"SAME_MATERIAL_GAP_POLICY_CHANGED");
  const inputSha256=jsonHash(input),initialWork=runtime.prepareBoundEvaluation(input);
  if(evaluationPolicyTransition)ensure(initialWork.reviewProtocol==="locator-v2","SAME_MATERIAL_POLICY_REQUIRES_LOCATOR_V2");
  ensure(JSON.stringify(registration.input)===original&&jsonHash(input)===inputSha256&&initialWork?.protocol===BOUND&&hash(initialWork.checkpointHash)&&initialWork.sequence===0,"SAME_MATERIAL_PREPARE_CHANGED_INPUT");
  const session=sealSession({protocol:BOUND_SESSION_PROTOCOL,acceptanceLane:SAME_MATERIAL_LANE,identity:registration.identity,sourceInputSha256:registration.inputSha256,publicEvidenceManifestSha256:registration.publicEvidenceManifestSha256,gapPolicy:registration.gapPolicy,...(evaluationPolicyTransition?{evaluationPolicyTransition}:{}),input,inputSha256,initialWork,selectionCounts:{originalClaims:originalClaimCount,currentIdentityClaims:input.claims.length,withheldClaims:originalClaimCount-input.claims.length,evidence:input.evidence.length,selections:initialWork.selections.length},limitations:registration.limitations,nativeFreshRun:false,fairThreeEngineComparison:false,qualityAcceptance:false});
  assertBoundMaterialSession(session);assertSameMaterialPolicyTransition(session,registration,evaluationPolicyTransition);return session;
}
export function assertBoundMaterialSession(session){
  ensure(session?.protocol===BOUND_SESSION_PROTOCOL&&session.acceptanceLane===SAME_MATERIAL_LANE&&session.sessionSha256===sealSession(session).sessionSha256&&hash(session.sourceInputSha256)&&hash(session.publicEvidenceManifestSha256)&&session.inputSha256===jsonHash(session.input)&&session.identity?.owner===OWNER&&session.input.userId===OWNER&&session.identity.runId===session.input.reviewScope?.runId&&same(session.identity.reviewScope,session.input.reviewScope)&&session.nativeFreshRun===false&&session.fairThreeEngineComparison===false&&session.qualityAcceptance===false,"SAME_MATERIAL_SESSION_CHANGED");
  if(session.evaluationPolicyTransition){const transition=session.evaluationPolicyTransition,policies=policyProfile(transition.profile);ensure(policies&&transition.protocol==="same-material-evaluation-policy-transition-v1"&&transition.sourceInputSha256===session.sourceInputSha256&&transition.requiredReviewProtocol==="locator-v2"&&(session.input.reviewProtocol===undefined||session.input.reviewProtocol==="locator-v2")&&session.initialWork.reviewProtocol==="locator-v2"&&transition.sourceReviewProtocol===((completePolicyProfile(transition.profile)?transition.from.reviewProtocol:session.input.reviewProtocol)??"formal_default_verified_at_prepare")&&same(transition.to,policies)&&Object.keys(policies).every(key=>session.input[key]===transition.to[key]),"SAME_MATERIAL_SESSION_POLICY_CHANGED");}
  assertSameMaterialEffectivePolicies(session,session.initialWork);
  return session;
}

/** The caller owns append-only started/finished ledgers, raw transport receipts,
 * process claims and durable checkpoint writes. A throw does not advance work;
 * error.responseAudit preserves the formal model's completed audit records.
 * No hidden retry: only nextBoundEvaluation's native per-call policy executes. */
export async function advanceBoundMaterialSession(session,checkpoint,{runtime,executeAuthorized=false,verifyIntegrity}={}){
  ensure(executeAuthorized===true,"SAME_MATERIAL_EXECUTION_AUTHORIZATION_REQUIRED");
  assertRuntime(runtime,["prepareBoundEvaluation","nextBoundEvaluation","renderResearchReport","withResearchModelGuard","withResearchResponseAudit"]);
  ensure(typeof verifyIntegrity==="function","SAME_MATERIAL_INTEGRITY_GUARD_REQUIRED");assertBoundMaterialSession(session);
  ensure(checkpoint?.protocol===BOUND&&checkpoint.inputFingerprint===session.initialWork.inputFingerprint&&["working","completed"].includes(checkpoint.status),"SAME_MATERIAL_CHECKPOINT_NOT_CONTINUABLE");
  assertSameMaterialEffectivePolicies(session,checkpoint);
  await verifyIntegrity();const responseAudit=[],before=JSON.stringify(checkpoint),input=structuredClone(session.input),inputSha256=jsonHash(input);
  const guard=async context=>{
    ensure(context.userId===OWNER&&Array.isArray(context.memoryVersionIds)&&context.memoryVersionIds.length===0&&BOUND_PURPOSES.includes(context.purpose),"SAME_MATERIAL_MODEL_SCOPE_REJECTED");
    assertBoundMaterialSession(session);ensure(jsonHash(input)===inputSha256,"SAME_MATERIAL_INPUT_MUTATED");await verifyIntegrity();
  };
  try{
    const result=await runtime.withResearchModelGuard(guard,()=>runtime.withResearchResponseAudit(responseAudit,()=>runtime.nextBoundEvaluation(input,structuredClone(checkpoint))));
    ensure(JSON.stringify(checkpoint)===before&&jsonHash(input)===inputSha256&&result.work?.protocol===BOUND&&result.work.inputFingerprint===checkpoint.inputFingerprint,"SAME_MATERIAL_STEP_IDENTITY_CHANGED");
    ensure(result.work.sequence===checkpoint.sequence+(checkpoint.status==="completed"?0:1),"SAME_MATERIAL_STEP_SEQUENCE_CHANGED");
    assertSameMaterialEffectivePolicies(session,result.work);
    await verifyIntegrity();let report;
    if(result.evaluation){ensure(result.work.status==="completed","SAME_MATERIAL_EVALUATION_WITHOUT_COMPLETION");report=runtime.renderResearchReport(input.plan,result.evaluation,input.evidence);}
    return {...result,...(report!==undefined?{report}:{}),responseAudit,usage:responseAudit.map(r=>r.usage),sameMaterialOnly:true,qualityAcceptance:false,humanReview:"not_performed"};
  }catch(error){
    // Raw provider observations stay in the caller's transport ledger; never
    // replace a structured model/schema failure with a transport retry label.
    if(error&&typeof error==="object")Object.defineProperty(error,"responseAudit",{value:responseAudit,configurable:true,enumerable:false});
    throw error;
  }
}
