import { z } from "zod";
import { boundHash } from "./bound-evaluation-identity";
import { BOUND_STATEMENT_SEMANTIC_POLICY, type BoundQualification, type BoundQualificationCode, type BoundSelection, type BoundStatement, type BoundStatementReview } from "./bound-evaluation-types";
import type { BoundLocatorUnit } from "./bound-evaluation-locators";

const codes: BoundQualificationCode[] = ["context_not_observation", "supplier_claim_not_verified", "quote_lacks_target_observation", "quote_lacks_payment_observation"];
const templates: Record<BoundQualificationCode, {en:string;zh:string}> = {
  context_not_observation: {en:"This statement is used only as context; this use does not credit it as observed target-user behavior, adoption, outcomes or payment.",zh:"本条仅作为背景使用；这种用途不将其计为目标人群的行为、使用、结果或支付观察。"},
  supplier_claim_not_verified: {en:"This statement records an attributed source claim; this review does not independently verify the claimed product performance, adoption, outcomes or payment.",zh:"本条记录有来源归属的主张；本次核验不独立验证其声称的产品表现、使用、结果或支付。"},
  quote_lacks_target_observation: {en:"Only the selected quotation for this qualification lacks an observation of the target users; this says nothing about other passages, the full source, other markets or real-world absence.",zh:"本限制仅指其绑定的选中引文未提供目标人群观察；不据此判断其他片段、全文、其他市场或现实中是否存在。"},
  quote_lacks_payment_observation: {en:"Only the selected quotation for this qualification lacks an observation of actual payment; this says nothing about other passages, the full source, other markets or real-world willingness to pay.",zh:"本限制仅指其绑定的选中引文未提供实际支付观察；不据此判断其他片段、全文、其他市场或现实中的付费意愿。"},
};
const allowed=(selection:BoundSelection,code:BoundQualificationCode)=>code!=="context_not_observation"&&code!=="supplier_claim_not_verified"||code==="context_not_observation"&&selection.role==="context"||code==="supplier_claim_not_verified"&&selection.source.kind==="product_description";
export const mandatoryQualification=(code:BoundQualificationCode)=>code==="context_not_observation"||code==="supplier_claim_not_verified";
export const OPTIONAL_QUALIFICATION_CODES = ["quote_lacks_target_observation", "quote_lacks_payment_observation"] as const;
export type BoundQualificationChoice = { selectionRef: string; code: typeof OPTIONAL_QUALIFICATION_CODES[number] };
/** Display only: the sealed producer validates these records. Keep typed source
 * scope and the actual qualification checks visible, including reused checks. */
export function renderBoundQualificationAudit(statement:BoundStatement,review:BoundStatementReview):string[]{
  if(!statement.qualifications?.length)return [];
  let original=review;while(original.reuse)original=original.reuse.originalReview;
  const record=original as BoundStatementReview&{locatorUnit?:unknown;locatorCheck?:{qualificationChecks?:unknown}};
  return ["服务端登记的证据用途限制（与核心命题分别核验）：\n\n"+statement.qualifications.map(q=>`- ${q.classification} / ${q.code} / ${q.selectionRef}: ${q.text}`).join("\n"),
    "限制登记与对应 AI 核验（不是新增事实或人工验收）：\n\n```json\n"+JSON.stringify({qualifications:statement.qualifications,reviewSourceStatementId:original.statementId,
      ...(review.reuse?{selectionMapping:review.reuse.selectionMapping}:{}),locatorUnit:record.locatorUnit||null,qualificationChecks:record.locatorCheck?.qualificationChecks||null},null,2)+"\n```"];
}
/** Closed vocabulary, fixed wording and exact source scope. A model may select a
 * registered absence proposition, never author an exempt factual sentence. */
export function qualificationRegistry(selections:readonly BoundSelection[]):BoundQualification[]{
  return selections.flatMap(selection=>codes.filter(code=>allowed(selection,code)).map(code=>{
    const body={protocol:BOUND_STATEMENT_SEMANTIC_POLICY,ref:`l-${boundHash([selection.ref,selection.quoteSha256,code,selection.hypothesisId,selection.market,selection.role,selection.contentHash]).slice(0,20)}`,code,
      classification:mandatoryQualification(code)?"interpretive" as const:"bounded_absence" as const,selectionRef:selection.ref,quoteSha256:selection.quoteSha256,
      hypothesisId:selection.hypothesisId,market:selection.market,role:selection.role,contentHash:selection.contentHash,
      scope:"selected_quote_only" as const,text:templates[code][selection.market.language]};
    return {...body,recordHash:boundHash(body)};
  }));
}
export function materializeQualifications(bindings:readonly BoundSelection[],selectedValue:unknown):BoundQualification[]{
  const selected=z.array(z.string()).parse(selectedValue);
  const registry=qualificationRegistry(bindings);
  if(new Set(selected).size!==selected.length||selected.some(ref=>!registry.some(q=>q.ref===ref)))throw Error("BOUND_QUALIFICATION_UNREGISTERED_SELECTION");
  return registry.filter(q=>mandatoryQualification(q.code)||selected.includes(q.ref));
}
/** New draft wire choices never change canonical registry identities. Unknown,
 * mandatory, duplicate or cross-binding choices fail; no fuzzy ID correction. */
export function qualificationRefsForChoices(bindings:readonly BoundSelection[],value:unknown):string[]{
  const choices=z.array(z.object({selectionRef:z.string(),code:z.enum(OPTIONAL_QUALIFICATION_CODES)}).strict()).max(16).parse(value);
  const registry=qualificationRegistry(bindings),seen=new Set<string>();
  return choices.map(choice=>{
    const record=registry.find(q=>q.selectionRef===choice.selectionRef&&q.code===choice.code);
    if(!record||seen.has(record.ref))throw Error("BOUND_QUALIFICATION_UNREGISTERED_CHOICE");
    seen.add(record.ref);return record.ref;
  });
}
export function assertStatementQualifications(statement:BoundStatement,policy?:typeof BOUND_STATEMENT_SEMANTIC_POLICY){
  if(policy===undefined){if(statement.qualifications!==undefined)throw Error("BOUND_QUALIFICATION_POLICY_REQUIRED");return;}
  if(policy!==BOUND_STATEMENT_SEMANTIC_POLICY||!Array.isArray(statement.qualifications))throw Error("BOUND_QUALIFICATION_POLICY_INVALID");
  const actual=statement.qualifications,expected=materializeQualifications(statement.bindings,actual.map(q=>q.ref));
  if(boundHash(actual)!==boundHash(expected))throw Error("BOUND_QUALIFICATION_REGISTRY_CHANGED");
}
/** One-to-one source remapping preserves codes, never a new semantic review. */
export function remapQualifications(original:BoundStatement,bindings:readonly BoundSelection[]):BoundQualification[]|undefined{
  if(!original.qualifications)return;
  if(bindings.length!==original.bindings.length)throw Error("BOUND_QUALIFICATION_REMAP");
  const registry=qualificationRegistry(bindings),refs=original.qualifications.map(q=>{
    const index=original.bindings.findIndex(b=>b.ref===q.selectionRef),next=registry.find(r=>r.code===q.code&&r.selectionRef===bindings[index]?.ref);
    if(!next)throw Error("BOUND_QUALIFICATION_REMAP");return next.ref;
  });
  return materializeQualifications(bindings,refs);
}
export const qualificationCheckSchema=z.object({qualificationRef:z.string().min(1).max(80),assessment:z.enum(["warranted","unsupported","uncertain"]),
  quoteRefs:z.array(z.string().min(1).max(80)).max(64),reason:z.string().trim().min(1).max(2048)}).strict();
export type BoundQualificationCheck=z.infer<typeof qualificationCheckSchema>;
export function assertQualificationChecks(statement:BoundStatement,unit:BoundLocatorUnit,value:unknown,policy?:typeof BOUND_STATEMENT_SEMANTIC_POLICY){
  assertStatementQualifications(statement,policy);
  if(!policy){if(value!==undefined)throw Error("BOUND_QUALIFICATION_POLICY_REQUIRED");return;}
  const checks=z.array(qualificationCheckSchema).parse(value);
  const registry=unit.qualifications||[];
  if(!checks||checks.length!==registry.length||new Set(checks.map(c=>c.qualificationRef)).size!==registry.length)throw Error("BOUND_QUALIFICATION_REVIEW_COVERAGE");
  for(const check of checks){
    const q=registry.find(q=>q.qualificationRef===check.qualificationRef);
    if(!q)throw Error("BOUND_QUALIFICATION_REVIEW_SCOPE");
    const original=unit.originals.find(o=>o.selectionRef===q.selectionRef);
    if(!original||new Set(check.quoteRefs).size!==check.quoteRefs.length||check.quoteRefs.some(ref=>!original.quotes.some(p=>p.quoteRef===ref)))throw Error("BOUND_QUALIFICATION_REVIEW_SCOPE");
    // An absence assertion must inspect its entire bounded quotation. These
    // locators prove coverage, NOT absence; semantic judgment can still reject.
    if(q.classification==="bounded_absence"&&check.assessment==="warranted"&&(check.quoteRefs.length!==original.quotes.length||original.quotes.some(p=>!check.quoteRefs.includes(p.quoteRef))))throw Error("BOUND_QUALIFICATION_ABSENCE_COVERAGE");
  }
}
export const QUALIFICATION_DRAFT_INSTRUCTION=`STATEMENT SEMANTICS evidence-use-qualifications-v1: Return each statement with qualificationRefs:[] in addition to kind, role, text and selectionRefs. text remains ONE source-grounded core proposition: preserve source attribution, modality and factual uncertainty, but do not append general evidence-use disclaimers or quote-absence assertions as a second factual clause. The server appends the mandatory interpretive qualification records for the chosen bindings. You may select additional qualificationRefs ONLY from qualificationRegistry, and ONLY for a chosen selectionRef. The only optional absence assertions concern that exact selected quotation; never infer absence from all sources, a market or the real world. Do not select an absence when that quotation contains the observation. All qualifications have server-owned text and exact scope, cannot supply features or facts, and receive independent review. Do not drop decisive opposition. Two unrelated factual propositions must still be separate statements.`;
export const QUALIFICATION_REVIEW_INSTRUCTION=`STATEMENT SEMANTICS evidence-use-qualifications-v1: Core statement fragments remain subject to every factual quote-anchor, role, actor, market and opposition rule. Each registered qualification is separately server-authored: classify ALL in qualificationChecks:[{qualificationRef,assessment:"warranted"|"unsupported"|"uncertain",quoteRefs:[],reason}]. Interpretive evidence-use limits describe how THIS statement is credited, not a claim that no testing, users, adoption or payment exists. They cannot support a new capability or factual assertion. For bounded_absence assess only its one selected quotation, read ALL registered quote fragments, and return all their quoteRefs for warranted; any actual observation in that quote contradicting the absence must be unsupported, ambiguity uncertain. Never borrow another binding or infer full-source, cross-market or real-world absence. Warranted qualifications do NOT make an unsupported core pass or count as evidence of need/payment. Atomicity concerns one core research proposition plus its necessary qualification: that related qualification alone is not a second unrelated fact; multiple independent facts remain non-atomic. A factual clause embedded in core text cannot escape quote review by being called a limitation. Register every core fragment and every qualification exactly once; do not silently rewrite the original candidate. Review reason/limitations do not replace these checks.`;
