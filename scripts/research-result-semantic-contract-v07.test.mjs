/** Independent synthetic coverage review. No network, credentials, DB or source writes. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {existsSync,readFileSync} from 'node:fs';
import {buildResultReviewUnits,expectedBoundAuditParts,expectedPriorAuditFragments,boundReportRegions,BOUND_AUDIT_MARKER,LEGACY_AUDIT_MARKER,FAILED_AUDIT_MARKER,RESULT_UNIT_PROTOCOL,QUALIFICATION_REVIEW_POLICY,RESULT_BATCHED_UNIT_PROTOCOL,validateIndependentUnitReview} from './research-result-semantic-contract-v07.mjs';

const sha=v=>createHash('sha256').update(v).digest('hex');
function fixture(){
  const evidence=[
    {id:'e1',text:'中文原文：产品说明并不是用户行为观察。🙂'.repeat(3),sourceId:'web',url:'https://example.com/zh',kind:'product_description',language:'zh',method:'public_web',hypothesisIds:['h1']},
    {id:'e2',text:'An English description is context, not observed payment. 🧪',sourceId:'appstore',url:'https://apps.apple.com/us/app/example/id123',kind:'product_description',language:'en',method:'official_api',hypothesisIds:['h2']},
    {id:'e3',text:'未分配到假设的公开材料，也必须进入原文 census。',sourceId:'web',url:'https://example.com/unassigned',kind:'public_post',language:'zh',method:'public_web',hypothesisIds:[]},
  ];
  const statements=[{id:'b-pass',text:'这段是明确标注的产品背景，不是已验证支付。',hypothesisId:'h1',market:{language:'zh'},role:'context',bindings:[{evidenceId:'e1',quote:'中文原文：产品说明并不是用户行为观察。'}]},{id:'b-withheld',text:'WITHHELD_CANDIDATE 用户已经支付（未核实，不是正式结论）。',hypothesisId:'h2',market:{language:'en'},role:'support',bindings:[{evidenceId:'e2',quote:'An English description is context, not observed payment.'}]}];
  const packet={caseId:'sparse',objective:'Synthetic public research question',audience:'Synthetic target users',plan:{objective:'Synthetic public research question',targetUsers:'Synthetic target users',markets:[{language:'zh'},{language:'en'}],hypotheses:[{id:'h1',question:'中文问题？'},{id:'h2',question:'English question?'}]},evidence,evaluation:{sufficiency:'insufficient',opportunity:'uncertain',summary:'未确认真实需求或支付。',conflicts:[],unknowns:['需要一手验证。'],nextActions:['请用户确认实验阈值。'],needsUserEvidence:true,needsPublicEvidence:false,suggestedTasks:[],hypotheses:[{hypothesisId:'h1',status:'insufficient',rationale:'H1_SCOPED_ONLY 中文范围判断。',gaps:['中文缺口'],citations:[],contextCitations:[{evidenceId:'e1',quote:'中文原文：产品说明并不是用户行为观察。'}]},{hypothesisId:'h2',status:'insufficient',rationale:'H2_SCOPED_ONLY English scope judgment.',gaps:['English gap'],citations:[],contextCitations:[{evidenceId:'e2',quote:'An English description is context, not observed payment.'}]}],marketFindings:[{language:'zh',summary:'ZH_MARKET_ONLY 中文市场独立判断。',evidenceIds:['e1']},{language:'en',summary:'EN_MARKET_ONLY English market independently.',evidenceIds:['e2']}],boundEvaluation:{protocol:'bound-statements-v1',compileHash:'a'.repeat(64),statements,reviews:[{statementId:'b-pass',status:'pass',reason:'限定背景，不升级成行为。',limitations:['不是一手验证']},{statementId:'b-withheld',status:'needs_revision',reason:'产品介绍不能证明支付。',limitations:['扣留候选，不放入结论']}]}}};
  packet.report='# Synthetic 研究报告🙂\n\n未知状态。背景 [evidence:e1] [evidence:e2]\n\n'+expectedBoundAuditParts(packet.evaluation.boundEvaluation).map(p=>p.text).join('\n\n');return packet;
}
function freeze(value){if(value&&typeof value==='object'){for(const child of Object.values(value))freeze(child);Object.freeze(value);}return value;}
test('new semantic policy retains typed qualification audit and distinguishes research unknowns from review gaps without waiving coverage',()=>{
  const old=fixture(),oldBuilt=buildResultReviewUnits(old),p=fixture(),s=p.evaluation.boundEvaluation.statements[0],r=p.evaluation.boundEvaluation.reviews[0];
  p.evaluation.boundEvaluation.statementSemanticPolicy='evidence-use-qualifications-v1';
  s.qualifications=[{ref:'synthetic-l0',code:'context_not_observation',classification:'interpretive',selectionRef:'synthetic-b0',scope:'selected_quote_only',text:'Synthetic engineering use limitation, not world absence.'}];
  r.locatorUnit={statementRef:'s0',qualifications:[{qualificationRef:'s0:l0',...s.qualifications[0]}]};r.locatorCheck={qualificationChecks:[{qualificationRef:'s0:l0',assessment:'uncertain',quoteRefs:[],reason:'Synthetic unresolved interpretation.'}]};
  r.status='uncertain';p.report='# Synthetic qualified context\n\n'+expectedBoundAuditParts(p.evaluation.boundEvaluation).map(x=>x.text).join('\n\n');
  const before=JSON.stringify(p),built=buildResultReviewUnits(p,{partitionProtocol:RESULT_BATCHED_UNIT_PROTOCOL});assert.equal(JSON.stringify(p),before);
  assert.equal(built.manifest.qualificationReviewPolicy,QUALIFICATION_REVIEW_POLICY);assert(built.units.every(u=>u.context.qualificationReviewPolicy===QUALIFICATION_REVIEW_POLICY));
  const texts=built.units.flatMap(u=>Object.values(u.registry));assert(texts.some(x=>x.reportRole==='bound_candidate_audit'&&x.text.includes('qualificationChecks')));assert(texts.some(x=>x.text.includes('Synthetic unresolved interpretation.')));
  assert(built.units.every(u=>JSON.parse(u.bytes).messages[0].content.includes('not by itself a review defect')));assert(!oldBuilt.units.some(u=>JSON.parse(u.bytes).messages[0].content.includes('Qualification review policy')));assert.equal(oldBuilt.manifest.qualificationReviewPolicy,undefined);
  const unit=built.units[0],all=Object.keys(unit.registry),pass={status:'pass',summary:'Synthetic unit-only review',findings:[],coverage:{passageRefs:all,limitations:[]}};
  assert.equal(validateIndependentUnitReview(pass,unit).status,'pass');assert.throws(()=>validateIndependentUnitReview({...pass,coverage:{passageRefs:all,limitations:['Actual reviewer uncertainty remains.']}},unit));
  assert.throws(()=>validateIndependentUnitReview({...pass,coverage:{passageRefs:all.slice(1),limitations:[]}},unit),/INCOMPLETE_UNIT_COVERAGE/);
});
function assertRanges(entries,value,units){
  let end=0;for(const p of [...entries].sort((a,b)=>a.start-b.start)){assert(p.start<=end);assert(p.end>=p.start&&p.end<=value.length);const text=value.slice(p.start,p.end);assert.equal(sha(text),p.sha256);assert(!/[\uDC00-\uDFFF]/.test(text[0]||''),'must not begin inside surrogate pair');assert(!/[\uD800-\uDBFF]/.test(text.at(-1)||''),'must not end inside surrogate pair');assert(p.unitIds.length>0);for(const id of p.unitIds){const unit=units.find(u=>u.id===id);assert.equal(unit.registry[p.ref].text,text);assert.equal(unit.registry[p.ref].start,p.start);assert.equal(unit.registry[p.ref].end,p.end);}end=Math.max(end,p.end);}assert.equal(end,value.length);
}
function priorAudit(overrides={}){return {hypothesisId:'h1',evidenceId:'e1',role:'context',grounding:'supported',originalStatement:'旧 AI 原稿：保留错误，不宣称事实🙂',groundedStatement:'供应商说明，只能作为背景。',quote:'中文原文：产品说明并不是用户行为观察。',audienceFit:'not_required',reason:'合成审核理由；不是人工验收。',limitations:['仍需一手验证'],model:'synthetic-no-external',reviewedAt:'2026-10-15T00:00:00.000Z',...overrides};}
function appendPriorAudit(packet,audits=[priorAudit()]){
  packet.evaluation.semanticReviewSummary={reviewedCitationUnits:audits.length,totalCitationUnits:audits.length,pendingCitationUnits:0,limitations:['仅合成工程测试'],audits};
  const fragments=expectedPriorAuditFragments(packet.evaluation.semanticReviewSummary);
  packet.report+='\n\n'+fragments.map(p=>p.text+(p.part==='head'?'\n\nSOURCE_PROVENANCE_OR_UNREGISTERED_TEXT':'')).join('\n\n');return packet;
}

test('all report and original UTF-16 characters have exact immutable coverage including Chinese and emoji',()=>{
  const packet=fixture();packet.evidence[0].text='中'.repeat(4095)+'🙂'+'更多中文🧪'.repeat(2500);packet.report='# 报告🙂\n'+('中文结论🧪'.repeat(2200))+'\n\n'+expectedBoundAuditParts(packet.evaluation.boundEvaluation).map(p=>p.text).join('\n\n');
  // Keep the registered binding present while creating a surrogate-boundary stress input.
  packet.evidence[0].text+='中文原文：产品说明并不是用户行为观察。';const before=JSON.stringify(packet);freeze(packet);const built=buildResultReviewUnits(packet);assert.equal(JSON.stringify(packet),before);assert.equal(built.manifest.protocol,RESULT_UNIT_PROTOCOL);assert.equal(built.manifest.reportAppendixExcluded,false);assert.equal(built.manifest.sourceSha256,sha(before));assertRanges(built.manifest.report.passages,packet.report,built.units);
  for(const record of built.manifest.originals)assertRanges(record.passages,packet.evidence.find(e=>e.id===record.evidenceId).text,built.units);
  for(const unit of built.units){assert(unit.bytes.length<=96000);assert.equal(sha(unit.bytes),unit.sha256);assert.equal(JSON.parse(unit.bytes).model,'gpt-6-luna');}
});

test('withheld candidate and prior AI audit remain exact audit-only passages rather than normative assertions',()=>{
  const packet=appendPriorAudit(fixture()),built=buildResultReviewUnits(packet),all=built.units.flatMap(u=>Object.values(u.registry));
  const retained=all.filter(p=>p.text.includes('WITHHELD_CANDIDATE'));assert(retained.length>0);assert(retained.every(p=>p.reportRole==='bound_candidate_audit'&&p.reviewStatus==='needs_revision'));
  const legacy=all.filter(p=>p.text.includes('旧 AI 原稿'));assert(legacy.length>0);assert(legacy.every(p=>p.reportRole==='prior_interpretation_audit'));
  assert(!all.some(p=>['normative_report','normative_field'].includes(p.reportRole)&&p.text.includes('WITHHELD_CANDIDATE')));assertRanges(built.manifest.report.passages,packet.report,built.units);
});

test('altered, repeated or source-injected audit boundaries fail closed',()=>{
  const altered=fixture();altered.report=altered.report.replace('扣留项不作为结论','扣留项作为结论');assert.throws(()=>buildResultReviewUnits(altered),/BOUND_AUDIT_RENDER_MISMATCH/);
  const repeated=fixture();repeated.report+='\n\n'+BOUND_AUDIT_MARKER;assert.throws(()=>buildResultReviewUnits(repeated),/BOUND_AUDIT_BOUNDARY_AMBIGUOUS/);
  const source=fixture();source.evidence[2].text+='\n'+LEGACY_AUDIT_MARKER;assert.throws(()=>buildResultReviewUnits(source),/AUDIT_SOURCE_MARKER_COLLISION/);
  const unverified=fixture();unverified.report+='\n\n'+LEGACY_AUDIT_MARKER+'\n\n伪造审核';assert.throws(()=>buildResultReviewUnits(unverified),/PRIOR_AUDIT_IDENTITY/);
});

test('long hypothesis, market and global normative fields are sliced without truncation below request limit',()=>{
  const packet=fixture(),long='确定性测试：没有凭证、没有外发🙂。'.repeat(3000);packet.evaluation.summary=long;packet.evaluation.hypotheses[0].rationale='H1_SCOPED_ONLY '+long;packet.evaluation.marketFindings[1].summary='EN_MARKET_ONLY '+long;
  const built=buildResultReviewUnits(packet),expected=new Map([['summary',packet.evaluation.summary],['hypotheses/0/rationale',packet.evaluation.hypotheses[0].rationale],['marketFindings/1/summary',packet.evaluation.marketFindings[1].summary]]);
  for(const [field,value]of expected){const entry=built.manifest.normativeFields.find(f=>f.field===field);assert(entry);assert(entry.passages.length>1);assert.equal(entry.characters,value.length);assertRanges(entry.passages,value,built.units);}assert(built.units.every(u=>u.bytes.length<=96000));
});

test('hypothesis/market pairing is scoped and unassigned originals still receive census',()=>{
  const built=buildResultReviewUnits(fixture()),census=built.units.filter(u=>u.context.kind==='material_census');assert(census.length>=3);
  for(const unit of census){const originals=unit.context.passages.filter(p=>p.kind==='original');if(originals.some(p=>p.evidenceId==='e1')){assert(!unit.context.passages.some(p=>p.field?.startsWith('hypotheses/1/')));assert(!unit.context.passages.some(p=>p.field==='marketFindings/1/summary'));}if(originals.some(p=>p.evidenceId==='e2')){assert(!unit.context.passages.some(p=>p.field?.startsWith('hypotheses/0/')));assert(!unit.context.passages.some(p=>p.field==='marketFindings/0/summary'));}}
  assert(census.some(u=>u.context.unassignedOriginals&&u.context.passages.some(p=>p.evidenceId==='e3')));assert(census.every(u=>u.context.associationBasis==='pre_existing_hypothesis_ids_and_language_not_model_relevance_or_citation_selection'));
});

test('empty evidence and empty normative values remain explicit and never fabricate originals',()=>{
  const packet=fixture();packet.evidence=[];packet.evaluation.boundEvaluation.statements=[];packet.evaluation.boundEvaluation.reviews=[];packet.evaluation.summary='';packet.evaluation.unknowns=[];packet.evaluation.nextActions=[];for(const h of packet.evaluation.hypotheses){h.contextCitations=[];h.rationale='';h.gaps=[];}packet.evaluation.marketFindings=[];packet.report='# 空证据并非无需求\n\n'+expectedBoundAuditParts(packet.evaluation.boundEvaluation).map(p=>p.text).join('\n\n');
  const built=buildResultReviewUnits(packet);assert.equal(built.manifest.sourceOriginalCount,0);assert.equal(built.manifest.originalPassageCount,0);assert(built.units.every(u=>u.context.passages.every(p=>p.kind!=='original')));assert(built.manifest.normativeFields.some(f=>f.field==='summary'&&f.characters===0));assert(built.manifest.normativeFields.some(f=>f.field==='unknowns'&&f.characters===2));assert(built.units.some(u=>u.context.kind==='unpaired_normative_fields'));assertRanges(built.manifest.report.passages,packet.report,built.units);
});

test('response coverage cannot pass when any registered passage is omitted',()=>{
  const unit=buildResultReviewUnits(fixture()).units[0],all=Object.keys(unit.registry);assert(all.length>1);const pass={status:'pass',summary:'仅本片段工程测试',findings:[],coverage:{passageRefs:all,limitations:[]}};assert.equal(validateIndependentUnitReview(pass,unit).status,'pass');assert.throws(()=>validateIndependentUnitReview({...pass,coverage:{passageRefs:all.slice(1),limitations:[]}},unit),/INCOMPLETE_UNIT_COVERAGE/);
});

test('legacy packets keep the pre-existing contract instead of silently receiving new audit semantics',()=>{
  const packet=fixture();delete packet.evaluation.boundEvaluation;packet.report='# Legacy scope\n\nNo proven payment. [evidence:e1]';const built=buildResultReviewUnits(packet);assert.equal(built.manifest.protocol,'independent-current-agent-review-v2');assert.equal(built.manifest.reportAppendixExcluded,false);
});

test('report regions are contiguous, nonoverlapping and cover exact full report boundaries',()=>{
  const packet=fixture(),regions=boundReportRegions(packet);let position=0;for(const r of regions){assert.equal(r.start,position);assert(r.end>=r.start);position=r.end;}assert.equal(position,packet.report.length);assert.equal(regions[0].role,'normative_report');assert(regions.some(r=>r.statementId==='b-withheld'&&r.reviewStatus==='needs_revision'));
});
test('unknown text after exact audit remains normative and cannot hide as relationship metadata',()=>{
  const packet=fixture(),tail='UNVERIFIED_TAIL_ASSERTION：所有用户已经支付。';packet.report+='\n\n'+tail;const built=buildResultReviewUnits(packet),found=built.units.flatMap(u=>Object.values(u.registry)).filter(p=>p.text.includes(tail));assert(found.length>0);assert(found.every(p=>p.reportRole==='normative_report'));assertRanges(built.manifest.report.passages,packet.report,built.units);
});
test('reconstructed audit cannot launder invented binding text into an original quote',()=>{
  const packet=fixture();packet.evaluation.boundEvaluation.statements[1].bindings[0].quote='invented payment that is absent from original';packet.report='# Synthetic report\n\n'+expectedBoundAuditParts(packet.evaluation.boundEvaluation).map(p=>p.text).join('\n\n');assert.throws(()=>buildResultReviewUnits(packet),/RESULT_AUDIT_QUOTE_NOT_ORIGINAL/);
});
test('manifest survives JSON serialization without dropping identity-bearing region fields',()=>{
  const result=buildResultReviewUnits(fixture());assert.deepEqual(JSON.parse(JSON.stringify(result.manifest)),result.manifest);
});

function withFailedAudit(){
  const p=fixture(),a={hypothesisId:'h1',claimId:'claim-failed',citationIndex:0,evidenceId:'e1',quote:'中文原文：产品说明并不是用户行为观察。',errorCode:'INVALID_MODEL_OUTPUT',responseSha256:'b'.repeat(64)};
  p.evaluation.semanticReviewSummary={reviewedCitationUnits:0,totalCitationUnits:1,pendingCitationUnits:1,limitations:[],audits:[],semanticReviewFailures:{policyRevision:'isolated-check-failures-v1',failedCitationUnits:1,audits:[a]}};
  p.report+='\n\n'+FAILED_AUDIT_MARKER+'\n\n本研究版本有 1 项引用解释在有界修复后仍未能完成结构校验。以下是失败账本，不是模型语义判断、反证或新事实，不授予事实或背景使用权限；它们仍计入待审核数量，受影响假设保持未知。只有显式新研究版本可重新尝试；不会把旧失败改写成通过。策略：isolated-check-failures-v1'+
  '\n\n<details>\n<summary>check_failed · h1 · claim-failed:0</summary>\n\n\n原始材料（不是已批准的解释） [evidence:e1]:\n\n> 中文原文：产品说明并不是用户行为观察。'+
  '\n\nSOURCE_PROVENANCE_OR_UNREGISTERED_TEXT\n\n完整服务器失败记录（无伪造的审核观点）:\n\n```json\n'+JSON.stringify(a,null,2)+'\n```\n\n</details>'+
  '\n\n'+expectedPriorAuditFragments(p.evaluation.semanticReviewSummary).map(f=>f.text).join('\n\n');return p;
}
test('registered failed-check fragments stay audit-only, while arbitrary intervening text is not hidden',()=>{
  const p=withFailedAudit(),b=buildResultReviewUnits(p),all=b.units.flatMap(u=>Object.values(u.registry));
  assert(all.some(x=>x.reportRole==='technical_failure_audit'&&x.text.includes('INVALID_MODEL_OUTPUT')));
  assert(all.filter(x=>x.text.includes('SOURCE_PROVENANCE_OR_UNREGISTERED_TEXT')).every(x=>x.reportRole==='normative_report'));
  assertRanges(b.manifest.report.passages,p.report,b.units);
});
test('failed-check changed receipt, count, original, repeated header and unregistered section fail closed',()=>{
  const changed=withFailedAudit();changed.report=changed.report.replace('"errorCode": "INVALID_MODEL_OUTPUT"','"errorCode": "PASS"');assert.throws(()=>buildResultReviewUnits(changed),/FAILED_AUDIT_RENDER_MISMATCH/);
  const count=withFailedAudit();count.evaluation.semanticReviewSummary.semanticReviewFailures.failedCitationUnits=2;assert.throws(()=>buildResultReviewUnits(count),/FAILED_AUDIT_IDENTITY/);
  const quote=withFailedAudit();quote.evaluation.semanticReviewSummary.semanticReviewFailures.audits[0].quote='invented';assert.throws(()=>buildResultReviewUnits(quote),/FAILED_AUDIT_QUOTE_NOT_ORIGINAL/);
  const repeat=withFailedAudit();repeat.report+='\n'+FAILED_AUDIT_MARKER;assert.throws(()=>buildResultReviewUnits(repeat),/FAILED_AUDIT_BOUNDARY/);
  const missing=withFailedAudit();delete missing.evaluation.semanticReviewSummary.semanticReviewFailures;assert.throws(()=>buildResultReviewUnits(missing),/FAILED_AUDIT_UNREGISTERED/);
});
test('bound failed review receipt is retained as audit, and unchanged old policy cannot opt into new display',()=>{
  const p=fixture(),seal=p.evaluation.boundEvaluation,r=seal.reviews[1];seal.reviewFailurePolicy='isolated-check-failures-v1';r.status='failed';r.technicalFailure={protocol:'synthetic-engineering-receipt',responseSha256:'c'.repeat(64)};
  const audit=expectedBoundAuditParts(seal);assert(audit[2].text.includes('判断核验技术失败 / check_failed'));assert(!audit[2].text.includes('模型核验解释（可能误判'));
  p.report='# Synthetic report\n\n'+audit.map(x=>x.text).join('\n\n');const b=buildResultReviewUnits(p),all=b.units.flatMap(u=>Object.values(u.registry));assert(all.filter(x=>x.text.includes('synthetic-engineering-receipt')).every(x=>x.reportRole==='bound_candidate_audit'&&x.reviewStatus==='failed'));
  delete seal.reviewFailurePolicy;assert.throws(()=>buildResultReviewUnits(p),/BOUND_AUDIT_RENDER_MISMATCH/);
});
const rendererFixture='prisma/backups/verification/remediation-candidate-20261015-r1/verification/bound-failure-renderer-fixture/packet.json';
test('actual candidate production renderer output partitions without relabeling failed checks as facts',{skip:!existsSync(rendererFixture)},()=>{
  const bytes=readFileSync(rendererFixture);assert.equal(sha(bytes),'30c34e508dddbb7b42d1d16c8aa82bff3cd5324514eb70587a569b0e1ef01a7e');const p=JSON.parse(bytes);assert.equal(p.kind,'synthetic_engineering_no_external');const b=buildResultReviewUnits({...p,objective:p.plan.objective,audience:p.plan.targetUsers});assert.equal(b.manifest.report.sha256,'a7aa2ab80477cab0407660d70741c424b57a8310ad3e021b91930d6258fa3957');assertRanges(b.manifest.report.passages,p.report,b.units);assert(b.manifest.report.regions.some(r=>r.role==='technical_failure_audit'));assert(b.manifest.report.regions.some(r=>r.reviewStatus==='failed'));assert.equal(sha(readFileSync(rendererFixture)),sha(bytes));
});

test('registered prior audit never absorbs provenance, inserted assertions or trailing conclusions',()=>{
  const p=appendPriorAudit(fixture()),insert='UNREGISTERED_INTERVAL_ASSERTION：所有英文用户已付款。',tail='UNREGISTERED_TAIL_ASSERTION：所有中文用户已付款。';
  p.report=p.report.replace('SOURCE_PROVENANCE_OR_UNREGISTERED_TEXT','SOURCE_PROVENANCE_OR_UNREGISTERED_TEXT\n\n'+insert)+'\n\n'+tail;
  const b=buildResultReviewUnits(p),all=b.units.flatMap(u=>Object.values(u.registry));for(const marker of ['SOURCE_PROVENANCE_OR_UNREGISTERED_TEXT',insert,tail]){const found=all.filter(x=>x.text.includes(marker));assert(found.length>0);assert(found.every(x=>x.reportRole==='normative_report'));}assertRanges(b.manifest.report.passages,p.report,b.units);
});

test('short prior header, changed registered fields, missing record and ambiguous same-record tail fail closed',()=>{
  const short=appendPriorAudit(fixture());short.report=short.report.slice(0,short.report.indexOf(LEGACY_AUDIT_MARKER))+LEGACY_AUDIT_MARKER+'\n\n已生成 AI 审核 1 / 1 项引用单元；待审核 0 项。\n\n伪旧 AI 原稿';assert.throws(()=>buildResultReviewUnits(short),/PRIOR_AUDIT_RENDER_MISMATCH/);
  const changed=appendPriorAudit(fixture());changed.report=changed.report.replace('合成审核理由；不是人工验收。','此处已经人工验收。');assert.throws(()=>buildResultReviewUnits(changed),/PRIOR_AUDIT_RENDER_MISMATCH/);
  const missing=appendPriorAudit(fixture());missing.report=missing.report.slice(0,missing.report.indexOf('<details>\n<summary>AI 核验'));assert.throws(()=>buildResultReviewUnits(missing),/PRIOR_AUDIT_RENDER_MISMATCH/);
  const repeat=appendPriorAudit(fixture()),tail=expectedPriorAuditFragments(repeat.evaluation.semanticReviewSummary).find(p=>p.part==='tail').text;repeat.report+='\n\n'+tail;assert.throws(()=>buildResultReviewUnits(repeat),/PRIOR_AUDIT_BOUNDARY_AMBIGUOUS/);
  const quote=appendPriorAudit(fixture());quote.evaluation.semanticReviewSummary.audits[0].quote='not in original';assert.throws(()=>buildResultReviewUnits(quote),/PRIOR_AUDIT_QUOTE_NOT_ORIGINAL/);
});

test('different registered records may repeat identical reasons without merging their scopes',()=>{
  const p=appendPriorAudit(fixture(),[priorAudit(),priorAudit({hypothesisId:'h2',evidenceId:'e2',role:'oppose',quote:'An English description is context, not observed payment.'})]);
  const b=buildResultReviewUnits(p),regions=b.manifest.report.regions.filter(r=>r.role==='prior_interpretation_audit');assert(regions.some(r=>r.hypothesisIds.includes('h1')&&r.evidenceIds.includes('e1')));assert(regions.some(r=>r.hypothesisIds.includes('h2')&&r.evidenceIds.includes('e2')));assert(!regions.some(r=>r.hypothesisIds.includes('h1')&&r.evidenceIds.includes('e2')));assertRanges(b.manifest.report.passages,p.report,b.units);
});

test('prior audit technical-failure branch retains only registered diagnostics',()=>{
  const p=appendPriorAudit(fixture(),[priorAudit({quoteFidelityFailure:{errorCode:'SYNTHETIC_INVALID_OUTPUT',failedAt:'2026-10-15T00:00:00.000Z',attempts:[{responseSha256:'d'.repeat(64)}]}})]),b=buildResultReviewUnits(p),all=b.units.flatMap(u=>Object.values(u.registry));assert(all.some(x=>x.reportRole==='prior_interpretation_audit'&&x.text.includes('SYNTHETIC_INVALID_OUTPUT')));assertRanges(b.manifest.report.passages,p.report,b.units);
});

test('actual renderer packet appended and intervening assertions are normative, with exact originals unchanged',{skip:!existsSync(rendererFixture)},()=>{
  const bytes=readFileSync(rendererFixture);assert.equal(sha(bytes),'30c34e508dddbb7b42d1d16c8aa82bff3cd5324514eb70587a569b0e1ef01a7e');const p=JSON.parse(bytes);p.objective=p.plan.objective;p.audience=p.plan.targetUsers;
  const registered=expectedPriorAuditFragments(p.evaluation.semanticReviewSummary),tail=registered.find(x=>x.part==='tail');assert(tail);const at=p.report.indexOf(tail.text);assert(at>0);
  const middle='ACTUAL_PACKET_INSERTED_UNVERIFIED_PAYMENT_ASSERTION',end='ACTUAL_PACKET_APPENDED_UNVERIFIED_PAYMENT_ASSERTION';p.report=p.report.slice(0,at)+middle+'\n\n'+p.report.slice(at)+'\n\n'+end;
  const b=buildResultReviewUnits(p),all=b.units.flatMap(u=>Object.values(u.registry));for(const marker of [middle,end]){const found=all.filter(x=>x.text.includes(marker));assert(found.length>0);assert(found.every(x=>x.reportRole==='normative_report'));}assertRanges(b.manifest.report.passages,p.report,b.units);for(const record of b.manifest.originals)assertRanges(record.passages,p.evidence.find(e=>e.id===record.evidenceId).text,b.units);assert.equal(sha(readFileSync(rendererFixture)),sha(bytes));
});
