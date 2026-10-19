/** Internal, versioned material contract. It does not grant execution authority.
 * Only the revision reader may construct this from a closed, authorized native
 * action; the old public CLI/reader never accepts this material exception. */
import assert from 'node:assert/strict';
import {isDeepStrictEqual as equal} from 'node:util';
import {createHash} from 'node:crypto';
import {FIXTURES,objectiveFor,assertPlanScope} from './current-agent-acceptance-v07.mjs';
import {validateSyntheticMaterial,validateSyntheticAuthorization,assertSyntheticEvidence,MARKER} from './experiment-result-contract-v07.mjs';
export const REVISION_UNIT_PROTOCOL='sealed-revision-action-units-v1';
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const textHash=v=>createHash('sha256').update(v).digest('hex');
const keys=(v,k)=>assert(v&&equal(Object.keys(v).sort(),[...k].sort()),'REVISION_REVIEW_CONTRACT_FIELDS');
const ANALYSIS_KEY='researchAnalysisV1',ANALYSIS_PROTOCOL='saved-original-hypothesis-analysis-v1';
const orderedHash=v=>textHash(JSON.stringify(v,(_key,item)=>item&&typeof item==='object'&&!Array.isArray(item)?Object.fromEntries(Object.entries(item).sort(([a],[b])=>a.localeCompare(b))):item));
/** Read-only egress validation of native bookkeeping, NOT claim authorization.
 * The complete input key additionally binds owner/revision/corrections that are
 * verified by the closed producer/DB contract, not inferred from this packet.
 * In particular, do not pretend absent correction context means corrections=[]. */
function assertAnalysisLedger(e,plan,collectionHypothesisIds){
  const ledger=e.metadata[ANALYSIS_KEY];
  keys(ledger,['protocol','collectionHypothesisIds','registrations']);
  assert(ledger.protocol===ANALYSIS_PROTOCOL&&equal(ledger.collectionHypothesisIds,collectionHypothesisIds)&&Array.isArray(ledger.registrations),'REVISION_REVIEW_ANALYSIS_REGISTRY');
  const {hypothesisIds:_associations,metadata,...original}=e;void _associations;
  const baseMetadata={...metadata};delete baseMetadata[ANALYSIS_KEY];
  const sourceDigest=orderedHash({...original,metadata:baseMetadata});
  const seen=new Set();
  for(const r of ledger.registrations){
    keys(r,['key','hypothesisId','language','sourceDigest','planDigest','outcome','claimCount',...(Object.hasOwn(r,'region')?['region']:[])]);
    const hypothesis=plan.hypotheses.find(h=>h.id===r.hypothesisId);
    // This approved synthetic self-report has no verified geographic region.
    // A registry can record only its existing hypothesis/language permissions.
    assert(hypothesis&&collectionHypothesisIds.includes(r.hypothesisId)&&r.language===e.language&&['zh','en'].includes(r.language)&&!Object.hasOwn(r,'region')&&plan.markets.some(m=>m.language===r.language&&!m.region),'REVISION_REVIEW_ANALYSIS_SCOPE');
    assert(typeof r.key==='string'&&/^analysis-v1:[a-f0-9]{64}$/.test(r.key)&&!seen.has(r.key),'REVISION_REVIEW_ANALYSIS_KEY');seen.add(r.key);
    assert(['candidate_claims','no_candidate_claims'].includes(r.outcome)&&Number.isSafeInteger(r.claimCount)&&r.claimCount>=0&&(r.outcome==='no_candidate_claims')===(r.claimCount===0),'REVISION_REVIEW_ANALYSIS_OUTCOME');
    const planDigest=hash({objective:plan.objective,targetUsers:plan.targetUsers,hypothesis,markets:plan.markets,sourceIds:plan.sourceIds,assumptions:plan.assumptions});
    assert(r.sourceDigest===sourceDigest&&r.planDigest===planDigest,'REVISION_REVIEW_ANALYSIS_DERIVED_IDENTITY');
  }
}
function publicMetadata(v,depth=0){return depth<=20&&(!v||typeof v!=='object'||Object.entries(v).every(([k,c])=>{
  if(/private|memory|shared|import|survey|interview/i.test(k)&&c!==false&&c!==null&&c!==undefined&&c!==''&&!(Array.isArray(c)&&!c.length))return false;
  if(/scope|access|visibility/i.test(k)&&typeof c==='string'&&/private|restricted|owner.only|internal.only/i.test(c))return false;
  return publicMetadata(c,depth+1);
}));}
export function revisionReviewMaterial(packet,contract){
  keys(contract,['protocol','actionKind','sourceState','input','inputSha256','binding','authorization','authorizationPins']);
  assert(contract.protocol===REVISION_UNIT_PROTOCOL&&['correction','experiment_result'].includes(contract.actionKind),'REVISION_REVIEW_CONTRACT_PROTOCOL');
  const source=contract.sourceState;
  assert(Object.hasOwn(FIXTURES,packet.caseId)&&packet.caseId===source.caseId&&packet.objective===objectiveFor(packet.caseId)&&packet.audience===FIXTURES[packet.caseId].audience,'REVISION_REVIEW_FIXED_CASE');
  assertPlanScope(packet.plan);assert(packet.plan.objective===source.plan.objective&&packet.plan.targetUsers===source.plan.targetUsers&&equal(packet.plan.markets,source.plan.markets)&&equal(packet.plan.hypotheses,source.plan.hypotheses)&&equal([...packet.plan.sourceIds].sort(),[...source.plan.sourceIds].sort()),'REVISION_REVIEW_PLAN_SCOPE');
  assert(contract.inputSha256===hash(contract.input),'REVISION_REVIEW_INPUT_CHANGED');
  assert(packet.evaluation?.boundEvaluation&&packet.artifacts&&typeof packet.artifacts==='object'&&!Array.isArray(packet.artifacts)&&packet.artifacts.report===packet.report,'REVISION_REVIEW_COMPLETE_ARTIFACTS_REQUIRED');
  const privateRows=packet.evidence.filter(e=>!publicMetadata(e.metadata)||['manual','survey','interview','private_import'].includes(e.kind)||e.metadata?.userAttested||/private|interview|upload|manual/i.test(e.method||''));
  if(contract.actionKind==='correction'){assert(privateRows.length===0,'REVISION_REVIEW_PRIVATE_MATERIAL_FORBIDDEN');return new Map();}
  assert(packet.caseId==='sparse'&&privateRows.length===1,'REVISION_REVIEW_EXACT_SINGLE_SYNTHETIC_EXCEPTION');
  validateSyntheticMaterial(contract.input,source);validateSyntheticAuthorization(contract.authorization,contract.authorizationPins);
  assert(contract.authorizationPins.inputSha256===contract.inputSha256,'REVISION_REVIEW_AUTHORIZED_INPUT_CHANGED');
  const e=privateRows[0],receipt=assertSyntheticEvidence(e,contract.input,contract.binding);
  // These are exactly the JSON fields produced by submitExperimentResult and
  // readEvidence for this single native result. Optional EvidenceInput fields
  // are not authority to export a user-supplied author, translation or date.
  keys(e,['sourceId','externalId','parentId','url','title','text','kind','language','retrievedAt','method','completeness','metadata','id','contentHash','independentKey','hypothesisIds']);
  keys(contract.binding,['resultId','experimentId','experimentVersion']);
  const cuid=v=>typeof v==='string'&&/^c[a-z0-9]{24}$/.test(v);
  assert(cuid(e.id)&&cuid(contract.binding.resultId)&&cuid(contract.binding.experimentId)&&contract.binding.experimentVersion===2,'REVISION_REVIEW_NATIVE_RESULT_IDENTITY');
  assert(typeof e.retrievedAt==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(e.retrievedAt)&&Number.isFinite(Date.parse(e.retrievedAt))&&new Date(e.retrievedAt).toISOString()===e.retrievedAt,'REVISION_REVIEW_NATIVE_TIMESTAMP');
  const contentHash=textHash(e.text.normalize('NFKC').toLowerCase().replace(/\s+/g,' ').trim());
  assert(e.contentHash===contentHash&&e.independentKey==='manual:'+contract.binding.experimentId,'REVISION_REVIEW_DERIVED_IDENTITY_CHANGED');
  // The original helper proves the native fields. An independent egress contract
  // additionally rejects unregistered metadata rather than hiding or stripping it.
  const metadataKeys=['experimentId','experimentVersion','resultId','resultKind','userAttested','marketVerified','marketIndependentlyVerified','marketAttribution','directFeedbackVerified','provenanceAttestation','independentlyVerified','paymentVerified','private','metrics','sources','limitations'];
  const hasAnalysis=Object.hasOwn(e.metadata,ANALYSIS_KEY);
  keys(e.metadata,[...metadataKeys,...(hasAnalysis?[ANALYSIS_KEY]:[])]);
  if(hasAnalysis)assertAnalysisLedger(e,packet.plan,contract.input.cardReady.hypothesisIds);
  assert(equal(e.metadata.limitations,[...contract.input.result.limitations,'User-submitted evidence; payment and source authenticity have not been independently verified.','No geographic market was supplied; language and the approved plan do not establish a region.']),'REVISION_REVIEW_SYNTHETIC_LIMITATIONS_CHANGED');
  return new Map([[e.id,{...receipt,provenance:MARKER,resultKind:'self_report',directFeedbackVerified:false,independentlyVerified:false,paymentVerified:false,...(hasAnalysis?{analysisBookkeepingOnly:true}:{}),metadata:e.metadata}]]);
}
/** Exact serialized fields, including future task-list shapes; no generated
 * artifact is silently dropped merely because its field name is unfamiliar. */
export function revisionArtifactFields(artifacts){
  const fields=[];const escape=s=>s.replaceAll('~','~0').replaceAll('/','~1');
  function visit(value,field){
    if(value&&typeof value==='object'){
      const entries=Object.entries(value);if(entries.length){for(const [key,child]of entries)visit(child,field+'/'+escape(key));return;}
    }
    assert(value!==undefined&&typeof value!=='function'&&typeof value!=='symbol','REVISION_REVIEW_ARTIFACT_NOT_JSON');
    fields.push({field,text:typeof value==='string'?value:JSON.stringify(value)});
  }
  for(const [key,value]of Object.entries(artifacts))if(key!=='report')visit(value,'artifacts/'+escape(key));
  return fields;
}
export const REVISION_SYSTEM_ADDITION=`This is a versioned native revision-action review, not a new collection or a human acceptance. normative_artifact passages are the exact delivered PRD, development Prompt, task list or other artifact fields; review every provided artifact passage as a delivered claim/design. A proposed experimental feature is NOT a validated MVP. If a source passage has revisionProvenance.private=true and synthetic=true, it is exactly one authorized fictional engineering self-report, NOT a real participant, interview, observed behavior, payment or verified demand. Preserve these explicit provenance fields even when the narrative sounds plausible. Neither user attestation nor an AI review promotes it to fact. researchAnalysisV1 is server bookkeeping only: candidate counts and completed registrations grant no fact, semantic-pass, hypothesis or market authority. Audit-only candidate and technical-failure records remain non-normative. Do not treat absence of artifacts (explicit N/A) as an omitted or reviewed artifact.`;
