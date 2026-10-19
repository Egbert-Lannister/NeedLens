/** TEST ONLY: synthetic cached review metadata; never real semantic acceptance. */
import { semanticPolicyRevision, semanticReviewFingerprint, semanticReviewUnits, type SemanticReviewInput } from "./semantic-review";
import { fidelityBinding, fidelityFields } from "./quote-fidelity-policy";
import type { ResearchClaim } from "./types";
export function fixtureReviewedClaims(input: SemanticReviewInput): ResearchClaim[] {
  const claims:ResearchClaim[]=input.claims.map(claim => ({...claim, semanticReview: {protocolVersion: 1, policyRevision: semanticPolicyRevision(input), fingerprint: semanticReviewFingerprint(input, claim), ...(input.textPolicy ? {textPolicy:input.textPolicy} : {}),
    citations: claim.citations.map((_, citationIndex) => ({citationIndex, audienceFit: "match", grounding: claim.stance === "context" ? "qualified" : "explicit", role: claim.stance,
      groundedStatement: claim.statement, reason: "Synthetic engineering fixture, not real semantic verification", limitations: [], model: "fixture", reviewedAt: new Date(0).toISOString(), ...(input.textPolicy ? {textPolicy:input.textPolicy} : {})}))}}));
  return fixtureFidelityClaims({...input,claims});
}
/** TEST ONLY: explicitly synthetic pass records for protocol fixtures, never for saved research. */
export function fixtureFidelityClaims(input:SemanticReviewInput):ResearchClaim[]{
  const claims=input.claims.map(c=>({...c,quoteFidelityChecks:[]})),units=semanticReviewUnits(input);
  for(const unit of units)if(unit.review){
    const quote=unit.claim.citations[unit.citationIndex].quote;
    (claims[unit.claimIndex] as ResearchClaim).quoteFidelityChecks!.push({protocolVersion:1,...fidelityBinding(unit),citationIndex:unit.citationIndex,candidateRelation:"preserved",verdict:"passed",fields:fidelityFields(unit.review).map(f=>({fieldRef:f.fieldRef,assertions:[{fragment:f.text,assessment:"interpretive",quoteSpans:[]}]})),applicability:{audienceFit:"match",hypothesisFit:unit.review.role==="context"?"contextual":unit.review.role==="irrelevant"?"irrelevant":"direct",proposedRole:unit.review.role,reason:"Synthetic engineering fixture only, not real applicability approval",quoteSpans:[{start:0,end:quote.length,text:quote}]},effectiveRole:unit.review.role,model:"synthetic-fixture-not-real-verification",checkedAt:new Date(0).toISOString(), ...(input.textPolicy ? {textPolicy:input.textPolicy} : {})});
  }
  return claims;
}
