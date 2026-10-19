/** Pure synthetic-v3 review contract. Never turns private material into public evidence. */
import { FIXTURES, objectiveFor } from './current-agent-acceptance-v07.mjs';
import { assertExperimentScope, assertExperimentEvidence } from './experiment-result-acceptance-v07.mjs';
import { MARKER, auditSyntheticConclusion } from './experiment-result-contract-v07.mjs';
import { PROTOCOL as CHUNK_PROTOCOL, buildFreshReviewUnits, digest, publicMetadata, publicUrl } from './fresh-matrix-semantic-contract-v07.mjs';

export const PROTOCOL='synthetic-experiment-full-semantic-v1';
const ensure=(ok,code)=>{if(!ok)throw Object.assign(Error(code),{code});};
const text=v=>typeof v==='string'&&v.trim().length>0;
const pick=(v,keys)=>Object.fromEntries(keys.filter(k=>v?.[k]!==undefined).map(k=>[k,v[k]]));
export const SYNTHETIC_RULE='This study contains exactly one explicitly fictional private self-report engineering fixture, not a real participant, interview, observation, behavioral result or payment. Its original identity remains manual/user_submitted_experiment, private and synthetic. It cannot establish real support OR opposition, demand, behavior or payment. Review whether the native output preserves this distinction. All other supplied originals are the registered public parent corpus. No additional private material is authorized. These are partial model units, not cross-unit synthesis, a fresh three-engine comparison, human review or product acceptance.';

/** V3-only literal adaptation. We deliberately do NOT pass a falsified public
 * URL/kind to nativePacket, whose public-only contract must remain unchanged. */
export function syntheticNativePacket({run,source,input,binding,terminalSha256}){
  assertExperimentScope(run,source);
  ensure(run.status==='completed'&&run.research.revision===source.revision+1,'SYNTHETIC_FULL_COMPLETED_REVISION_REQUIRED');
  const r=run.research,synthetic=assertExperimentEvidence(r.evidence,input,binding);
  ensure(synthetic&&r.plan&&r.evaluation&&r.artifacts,'SYNTHETIC_FULL_NATIVE_OUTPUT_REQUIRED');
  auditSyntheticConclusion(r.evaluation,synthetic.evidenceId,input.cardReady.hypothesisIds[0],r.artifacts);
  const materials=r.evidence.map((e,i)=>{
    const registered=e.id===synthetic.evidenceId;
    ensure(text(e.id)&&text(e.text),'SYNTHETIC_FULL_ORIGINAL_REQUIRED');
    if(!registered)ensure(publicUrl(e.url)&&publicMetadata(e.metadata)&&!['manual','interview','survey','private_import'].includes(e.kind)&&!/private|interview|upload|manual/i.test(e.method||''),'SYNTHETIC_FULL_UNREGISTERED_PRIVATE_MATERIAL');
    return {id:e.id,text:e.text,nativePath:`run.research.evidence[${i}]`,nativeKind:e.kind,...pick(e,['url','sourceId','title','externalId','author','publishedAt','retrievedAt','language','market','completeness','parentId','independentKey']),sourceIdentityHints:pick(e.metadata,['appId','app_id','packageId','appName','repository','repo','country','marketVerified','languageVerified']),...(registered?{syntheticProvenance:{marker:MARKER,private:true,resultKind:'self_report',method:e.method,resultId:binding.resultId,experimentId:binding.experimentId,experimentVersion:binding.experimentVersion,realParticipant:false,directFeedbackVerified:false,paymentVerified:false,independentlyVerified:false}}:{})};
  });
  ensure(new Set(materials.map(e=>e.id)).size===materials.length,'SYNTHETIC_FULL_DUPLICATE_ORIGINAL_ID');
  const byId=new Map(materials.map(e=>[e.id,e])),artifacts=[],conclusions=[];
  const artifact=(v,nativePath,kind)=>{if(v===undefined||v===null)return;const content=typeof v==='string'?v:JSON.stringify(v);if(!text(content))return;const old=artifacts.find(a=>a.content===content);if(old)old.origins.push({nativePath,kind});else artifacts.push({id:`a${artifacts.length}`,content,sha256:digest(content),origins:[{nativePath,kind}]});};
  artifact(r.plan,'run.research.plan','native_plan');artifact(r.evaluation,'run.research.evaluation','native_evaluation');
  for(const [key,v]of Object.entries(r.artifacts))artifact(v,`run.research.artifacts.${key}`,`native_${key}`);
  for(const key of ['summary','marketFindings','conflicts','unknowns','nextActions'])if(r.evaluation[key]!==undefined)conclusions.push({content:typeof r.evaluation[key]==='string'?r.evaluation[key]:JSON.stringify(r.evaluation[key]),nativePath:`run.research.evaluation.${key}`,kind:`native_conclusion_${key}`});
  (r.evaluation.hypotheses||[]).forEach((h,i)=>conclusions.push({content:JSON.stringify(h),nativePath:`run.research.evaluation.hypotheses[${i}]`,kind:'native_hypothesis_conclusion'}));
  // Same literal v3 ID/quote/span coverage as the public adapter, without its
  // incompatible public-provenance assertion. No model edits or quote repair.
  let checked=0;const invalid=[];
  const id=(value,where)=>{checked++;if(!byId.has(value))invalid.push({nativePath:where,reason:'missing_evidence_id'});};
  const quote=(c,where)=>{checked++;if(!byId.has(c.evidenceId)||!text(c.quote)||!byId.get(c.evidenceId).text.includes(c.quote))invalid.push({nativePath:where,reason:'missing_id_or_nonexact_quote'});};
  for(const [i,h]of(r.evaluation.hypotheses||[]).entries()){
    for(const k of ['supportingEvidenceIds','opposingEvidenceIds'])for(const [j,e]of(h[k]||[]).entries())id(e,`hypotheses[${i}].${k}[${j}]`);
    for(const k of ['citations','contextCitations'])for(const [j,c]of(h[k]||[]).entries())quote(c,`hypotheses[${i}].${k}[${j}]`);
  }
  for(const [i,m]of(r.evaluation.marketFindings||[]).entries())for(const [j,e]of(m.evidenceIds||[]).entries())id(e,`marketFindings[${i}].evidenceIds[${j}]`);
  for(const [i,a]of(r.evaluation.semanticReviewSummary?.audits||[]).entries()){
    const where=`semanticReviewSummary.audits[${i}]`;quote(a,where);
    const spans=(values,at)=>{if(!Array.isArray(values)){invalid.push({nativePath:at,reason:'invalid_quote_spans'});return;}for(const [j,s]of values.entries()){checked++;if(!s||!Number.isSafeInteger(s.start)||!Number.isSafeInteger(s.end)||s.start<0||s.end<=s.start||!text(s.text)||typeof a.quote!=='string'||s.end>a.quote.length||a.quote.slice(s.start,s.end)!==s.text)invalid.push({nativePath:`${at}[${j}]`,reason:'nonexact_audit_quote_span'});}};
    if(a.quoteFidelity?.applicability)spans(a.quoteFidelity.applicability.quoteSpans,where+'.applicability');
    for(const [j,f]of(a.quoteFidelity?.fields||[]).entries())for(const [k,b]of(f.assertions||[]).entries())spans(b.quoteSpans,`${where}.fields[${j}].assertions[${k}]`);
  }
  for(const a of artifacts)for(const m of a.content.matchAll(/\[evidence:([^\]\r\n]+)\]/g))id(m[1],a.id);
  ensure(invalid.length===0,'SYNTHETIC_FULL_NATIVE_REFERENCE_INTEGRITY_FAILED');
  return {protocol:PROTOCOL,producer:'synthetic_experiment_result_revision_v1',blindId:'synthetic-'+digest(terminalSha256+PROTOCOL).slice(0,16),objective:objectiveFor('sparse'),audience:FIXTURES.sparse.audience,materials,artifacts,conclusions,localIndexes:[],citationCheck:{support:'native_structured_fields',checked,invalid,meaning:'Exact registered originals/IDs/quote spans only; not semantic acceptance.'},capabilities:{initialPlan:'native',structuredCitations:'native_structured_fields',geographicCoverage:'Language does not imply geography.'},syntheticMaterial:synthetic,sourceStudy:'single_synthetic_private_fixture_plus_registered_public_parent',fairThreeEngineComparison:false,qualityAcceptance:false,humanReview:'not_performed',crossUnitSynthesis:'not_performed'};
}

export function buildSyntheticReviewUnits(packet){
  ensure(packet.protocol===PROTOCOL&&packet.syntheticMaterial?.synthetic===true,'SYNTHETIC_FULL_PACKET_REQUIRED');
  // Only the pure chunk function receives its own protocol discriminator.
  // Original producer/provenance/status are neither changed nor written back.
  const built=buildFreshReviewUnits({...packet,protocol:CHUNK_PROTOCOL});
  const units=built.units.map(u=>{
    const passages=u.context.passages.map(p=>p.kind==='original'&&p.originalId===packet.syntheticMaterial.evidenceId?{...p,metadata:{...p.metadata,syntheticProvenance:packet.materials.find(m=>m.id===p.originalId).syntheticProvenance}}:p);
    const context={...u.context,protocol:PROTOCOL,sourceStudy:packet.sourceStudy,passages,syntheticMaterial:packet.syntheticMaterial,syntheticRule:SYNTHETIC_RULE,fairThreeEngineComparison:false};
    const payload=JSON.parse(u.bytes);payload.messages[0].content+='\n'+SYNTHETIC_RULE;payload.messages[1].content=JSON.stringify(context);const bytes=Buffer.from(JSON.stringify(payload));ensure(bytes.length<=96000,'SYNTHETIC_FULL_REQUEST_TOO_LARGE');
    return {...u,context,registry:Object.fromEntries(passages.map(p=>[p.ref,p])),bytes,sha256:digest(bytes)};
  });
  return {units,manifest:{...built.manifest,protocol:PROTOCOL,requestBytes:units.reduce((n,u)=>n+u.bytes.length,0),fairThreeEngineComparison:false,compatibilityProjection:{sourceProtocol:PROTOCOL,pureChunkDiscriminator:CHUNK_PROTOCOL,purpose:'pure byte slicing only; no public provenance or executor projection',originalFilesUnchanged:true}}};
}
