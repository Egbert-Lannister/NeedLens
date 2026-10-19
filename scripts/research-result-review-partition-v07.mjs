/** Versioned lossless partitioning. No model/network, source mutation or verdict reuse. */
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
export const RESULT_BATCHED_UNIT_PROTOCOL='sealed-result-role-aware-batched-review-v2';
const sha=v=>createHash('sha256').update(v).digest('hex');
const FORMAT=/^[\t\r\n ]*$/u;
const roleScope=u=>JSON.stringify([u.context.kind,u.context.reportRole,[...new Set(u.context.passages.filter(p=>p.kind==='report').flatMap(p=>p.hypothesisIds||[]))].sort()]);
const ADDITION='Partition v2: sectionAssociations binds each report passage to its own cited originals, original companion batch and original scope. Multiple passages share one request only for efficiency; never transfer an original, role or assessment to another passage. Every non-format registered passage must be reviewed individually. Whitespace-only report ranges are accounted for deterministically outside model requests; that is not semantic acceptance. No previous review result is reused.';

export function repartitionResultReview(built,{maxRequestBytes=96_000}={}){
  assert(built?.manifest&&Array.isArray(built.units),'RESULT_PARTITION_INPUT');
  const before=JSON.stringify(built.manifest),units=[],format=new Map(),groups=new Map();
  const request=(base,context)=>{const wire=JSON.parse(base.bytes);wire.messages=wire.messages.map((m,i)=>i===0?{...m,content:m.content+'\n'+ADDITION}:m.role==='user'?{...m,content:JSON.stringify(context)}:m);return Buffer.from(JSON.stringify(wire));};
  const append=(base,parts,associations,oldIds)=>{
    const {passages:_p,reportCitationOriginalIds:_c,reportCompanionBatch:_b,reportCompanionBatches:_bs,artifactCitationOriginalIds:_ac,artifactCompanionBatch:_ab,artifactCompanionBatches:_abs,...scope}=base.context;void [_p,_c,_b,_bs,_ac,_ab,_abs];
    const context={...scope,protocol:RESULT_BATCHED_UNIT_PROTOCOL,passages:parts,...(associations.length?{sectionAssociations:associations}:{}),partitionPolicy:'lossless_same_role_scoped_batching_v1'};
    const bytes=request(base,context);assert(bytes.length<=maxRequestBytes,'RESULT_REQUEST_SIZE_GUARD_NO_TRUNCATION');
    const unit={id:'review-'+String(units.length+1).padStart(4,'0'),bytes,sha256:sha(bytes),context,registry:Object.fromEntries(parts.map(p=>[p.ref,p]))};
    assert(Object.keys(unit.registry).length===parts.length,'RESULT_DUPLICATE_PASSAGE_REF');units.push(unit);return {unit,oldIds};
  };
  for(const u of built.units){
    if(!['report_sections','artifact_sections'].includes(u.context.kind)){append(u,u.context.passages,[],[u.id]);continue;}
    const report=u.context.passages.filter(p=>p.kind==='report');assert(report.length===1,'RESULT_PARTITION_ONE_REGISTERED_SECTION');const p=report[0];
    if(p.reportRole==='normative_report'&&FORMAT.test(p.text)){
      assert(u.context.passages.length===1&&!p.evidenceIds?.length,'RESULT_FORMAT_CANNOT_HIDE_EVIDENCE');
      const entry={ref:p.ref,start:p.start,end:p.end,sha256:sha(p.text),reportRole:p.reportRole,coverageKind:'deterministic_format_only',semanticReview:'not_applicable_no_claim',modelReviewed:false};
      if(format.has(p.ref))assert(JSON.stringify(format.get(p.ref))===JSON.stringify(entry),'RESULT_FORMAT_IDENTITY');format.set(p.ref,entry);continue;
    }
    const key=roleScope(u);if(!groups.has(key))groups.set(key,[]);groups.get(key).push(u);
  }
  for(const group of groups.values()){
    let batch=[],parts=new Map(),associations=[];
    const flush=()=>{if(batch.length)append(batch[0],[...parts.values()],associations,batch.map(u=>u.id));batch=[];parts=new Map();associations=[];};
    for(const u of group){
      const p=u.context.passages.find(p=>p.kind==='report');const association={reportRef:p.ref,originalRefs:u.context.passages.filter(p=>p.kind==='original').map(p=>p.ref),hypothesisIds:p.hypothesisIds||[],evidenceIds:p.evidenceIds||[],...(u.context.kind==='report_sections'?{citationOriginalIds:u.context.reportCitationOriginalIds,companionBatch:u.context.reportCompanionBatch,companionBatches:u.context.reportCompanionBatches}:{citationOriginalIds:u.context.artifactCitationOriginalIds,companionBatch:u.context.artifactCompanionBatch,companionBatches:u.context.artifactCompanionBatches})};
      const next=new Map(parts);for(const x of u.context.passages){if(next.has(x.ref))assert(JSON.stringify(next.get(x.ref))===JSON.stringify(x),'RESULT_PARTITION_PASSAGE_IDENTITY');next.set(x.ref,x);}
      const base=batch[0]||u,{passages:_p,reportCitationOriginalIds:_c,reportCompanionBatch:_b,reportCompanionBatches:_bs,artifactCitationOriginalIds:_ac,artifactCompanionBatch:_ab,artifactCompanionBatches:_abs,...scope}=base.context;void [_p,_c,_b,_bs,_ac,_ab,_abs];
      const ctx={...scope,protocol:RESULT_BATCHED_UNIT_PROTOCOL,passages:[...next.values()],sectionAssociations:[...associations,association],partitionPolicy:'lossless_same_role_scoped_batching_v1'};
      if(batch.length&&request(base,ctx).length>Math.min(maxRequestBytes,80_000))flush();
      for(const x of u.context.passages){if(parts.has(x.ref))assert(JSON.stringify(parts.get(x.ref))===JSON.stringify(x),'RESULT_PARTITION_PASSAGE_IDENTITY');parts.set(x.ref,x);}batch.push(u);associations.push(association);
    }
    flush();
  }
  const mapPassage=p=>{const ids=units.filter(u=>Object.hasOwn(u.registry,p.ref)).map(u=>u.id),formatOnly=format.get(p.ref);assert(ids.length||formatOnly,'RESULT_PARTITION_COVERAGE_GAP');assert(!(ids.length&&formatOnly),'RESULT_PARTITION_AMBIGUOUS_COVERAGE');return {...p,unitIds:ids,...(formatOnly?{coverageKind:'deterministic_format_only',modelReviewed:false}:{coverageKind:'model_review_required'})};};
  const manifest={...built.manifest,protocol:RESULT_BATCHED_UNIT_PROTOCOL,previousPartitionProtocol:built.manifest.protocol,previousUnitCount:built.units.length,unitCount:units.length,
    report:{...built.manifest.report,passages:built.manifest.report.passages.map(mapPassage)},originals:built.manifest.originals.map(o=>({...o,passages:o.passages.map(mapPassage)})),normativeFields:built.manifest.normativeFields.map(f=>({...f,passages:f.passages.map(mapPassage)})),
    ...(built.manifest.artifacts?{artifacts:{...built.manifest.artifacts,fields:built.manifest.artifacts.fields.map(f=>({...f,passages:f.passages.map(mapPassage)}))}}:{}),
    ...(built.manifest.detachedAudits?{detachedAudits:{...built.manifest.detachedAudits,parts:built.manifest.detachedAudits.parts.map(f=>({...f,passages:f.passages.map(mapPassage)}))}}:{}),
    deterministicFormatCoverage:[...format.values()],formatCoverageIsSemanticAcceptance:false,oldModelResultsReused:false,
    scope:built.manifest.scope+' Versioned batching retains every original location and per-section binding. ASCII whitespace-only report ranges receive deterministic format coverage, never a model pass.'};
  assert(before===JSON.stringify(built.manifest),'RESULT_PARTITION_MUTATED_INPUT');return {units,manifest};
}
