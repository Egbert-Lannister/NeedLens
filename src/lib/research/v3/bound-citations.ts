/** One authority for new-protocol quotation roles: the original, reviewed
 * statement -> binding. Document IDs and display projections grant no role. */
import type { EvidenceRecord, ResearchEvaluation, ResearchPlan } from "../types";
import { isExcluded } from "./types";
import { boundHash, boundMarketKey, boundTextHash } from "./bound-evaluation-identity";
import { assertCurrentBoundStatementReview } from "./bound-evaluation-reuse";
import type { BoundStatement } from "./bound-evaluation-types";
export const BOUND_CITATION_ROLE_POLICY = "statement-quote-role-v1" as const;
export type BoundRoleCitation = { hypothesisId: string; statementId: string; market: BoundStatement["market"]; role: BoundStatement["role"]; evidenceId: string; quote: string };
const unique = <T>(items:T[]) => [...new Set(items)];
const sameSet = (left:unknown[],right:unknown[]) => left.length === new Set(left.map(boundHash)).size && boundHash(left.map(boundHash).sort()) === boundHash(unique(right.map(boundHash)).sort());

/** Return undefined for archived protocols; never reinterpret their old role
 * projections. This validates the exact same original reviews, not new ones. */
export function boundRoleCitations(evaluation:ResearchEvaluation,plan:ResearchPlan,evidence:EvidenceRecord[]):BoundRoleCitation[]|undefined {
  const seal=evaluation.boundEvaluation;
  if(!seal?.citationRolePolicy)return;
  if(seal.citationRolePolicy!==BOUND_CITATION_ROLE_POLICY)throw Error("BOUND_CITATION_POLICY_INVALID");
  const byId=new Map(evidence.map(e=>[e.id,e])),registry=new Map(seal.selections.map(s=>[s.ref,s]));
  if(registry.size!==seal.selections.length||new Set(seal.statements.map(s=>s.id)).size!==seal.statements.length)throw Error("BOUND_CITATION_DUPLICATE_IDENTITY");
  const citations:BoundRoleCitation[]=[];
  for(const statement of seal.statements){
    const hypothesis=plan.hypotheses.find(h=>h.id===statement.hypothesisId),reviews=seal.reviews.filter(r=>r.statementId===statement.id);
    if(!hypothesis||reviews.length!==1||!plan.markets.some(m=>boundMarketKey(m)===boundMarketKey(statement.market)))throw Error("BOUND_CITATION_REVIEW_SCOPE");
    assertCurrentBoundStatementReview(statement,reviews[0],{...seal,hypothesis,reviewProtocol:seal.reviewProtocol||"legacy-v1"});
    if(reviews[0].status!=="pass")continue;
    if(!statement.bindings.length||statement.bindings.length!==statement.selectionRefs.length)throw Error("BOUND_CITATION_BINDING_SCOPE");
    for(const [index,binding] of statement.bindings.entries()){
      const record=byId.get(binding.evidenceId);
      if(!record||isExcluded(record)||binding.ref!==statement.selectionRefs[index]||boundHash(registry.get(binding.ref))!==boundHash(binding)||binding.role!==statement.role||binding.hypothesisId!==statement.hypothesisId||!record.hypothesisIds.includes(statement.hypothesisId)||
        boundMarketKey(binding.market)!==boundMarketKey(statement.market)||record.language!==statement.market.language||statement.market.region&&(record.metadata?.marketVerified!==true||boundMarketKey({language:statement.market.language,region:record.market})!==boundMarketKey(statement.market))||
        !binding.quote.trim()||!record.text.includes(binding.quote)||record.contentHash!==binding.contentHash||boundTextHash(record.text)!==binding.textSha256||boundTextHash(binding.quote)!==binding.quoteSha256)
        throw Error("BOUND_CITATION_ORIGINAL_ROLE_CHANGED");
      citations.push({hypothesisId:statement.hypothesisId,statementId:statement.id,market:statement.market,role:statement.role,evidenceId:binding.evidenceId,quote:binding.quote});
    }
  }
  // These are compatibility/display projections only. Exact role permission
  // comes from the reviewed statement above, including multiple roles per ID.
  for(const finding of evaluation.hypotheses){
    const rows=citations.filter(c=>c.hypothesisId===finding.hypothesisId),originals=(role:"factual"|"context")=>rows.filter(c=>role==="factual"?c.role!=="context":c.role==="context").map(({evidenceId,quote})=>({evidenceId,quote}));
    if(!sameSet(finding.supportingEvidenceIds,rows.filter(c=>c.role==="support").map(c=>c.evidenceId))||!sameSet(finding.opposingEvidenceIds,rows.filter(c=>c.role==="oppose").map(c=>c.evidenceId))||
      !sameSet(finding.citations||[],originals("factual"))||!sameSet(finding.contextCitations||[],originals("context")))throw Error("BOUND_CITATION_ROLE_PROJECTION_CHANGED");
  }
  return citations;
}
