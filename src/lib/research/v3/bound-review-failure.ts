import { z } from "zod";
import { boundHash, boundMarketKey } from "./bound-evaluation-identity";
import { definiteReviewFailure, ISOLATED_REVIEW_FAILURE_POLICY, reviewFailureAttemptSchemaFor } from "./semantic-review-failure";
import type { BoundReviewInput, BoundStatement, BoundStatementReview, BoundReviewAudit } from "./bound-evaluation-types";

const paths=["checks","statementRef","statementId","statementSha256","bindingsSha256","atomic","assertions","fragmentRef","fragment","assessment","quoteRefs","quoteSnippets","selectionRef","text","applicability","hypothesisFit","actor","market","modality","counterevidence","omissionWitnesses","quoteRef","explanation","qualificationChecks","qualificationRef","reason"];
const digest=z.string().regex(/^[a-f0-9]{64}$/),id=z.string().min(1).max(256);
const identitySchema=z.object({statementId:id,statementSha256:digest,bindingsSha256:digest}).strict();
const executionSchema=z.object({runId:id,revision:z.number().int().positive(),inputFingerprint:digest,taskId:id}).strict();
const proofSchema=z.object({protocol:z.literal("bound-review-check-failure-v1"),policyRevision:z.literal(ISOLATED_REVIEW_FAILURE_POLICY),
  execution:executionSchema,ownerHash:digest,scopeHash:digest,policyHash:digest,requestPayloadSha256:digest,
  statementIdentities:z.array(identitySchema).min(1).max(6),errorCode:z.enum(["INVALID_MODEL_OUTPUT","MODEL_OUTPUT_TRUNCATED"]),
  attempts:z.array(reviewFailureAttemptSchemaFor(paths)).length(2),receiptHash:digest}).strict();
export type BoundReviewTechnicalFailure=z.infer<typeof proofSchema>;
const identity=(s:BoundStatement)=>({statementId:s.id,statementSha256:boundHash(s),bindingsSha256:boundHash(s.bindings)});
type Context=Pick<BoundReviewInput,"hypothesis"|"reviewProtocol"|"audiencePolicy"|"textPolicy"|"reviewFailurePolicy"|"failureScope"|"counterevidencePolicy"|"statementSemanticPolicy" | "reviewContractPolicy">&{inputFingerprint?:string};
const policyHash=(i:Context)=>boundHash({reviewProtocol:i.reviewProtocol??"legacy-v1",audiencePolicy:i.audiencePolicy,textPolicy:i.textPolicy,reviewFailurePolicy:i.reviewFailurePolicy,...(i.counterevidencePolicy?{counterevidencePolicy:i.counterevidencePolicy}:{}),...(i.statementSemanticPolicy?{statementSemanticPolicy:i.statementSemanticPolicy}:{}),...(i.reviewContractPolicy?{reviewContractPolicy:i.reviewContractPolicy}:{}),hypothesis:i.hypothesis});
const receiptHash=(p:Omit<BoundReviewTechnicalFailure,"receiptHash">)=>boundHash(p);

/** Called only inside the genuine model-error catch after input/quote registry
 * validation. Never accepts or rewrites any part of the failed model response. */
export function createBoundReviewTechnicalFailure(input:BoundReviewInput,payload:unknown,scopeHash:string,error:unknown):BoundReviewTechnicalFailure|undefined{
  if(input.reviewFailurePolicy!==ISOLATED_REVIEW_FAILURE_POLICY||!executionSchema.safeParse(input.failureScope).success)return;
  const failure=definiteReviewFailure(error,paths);if(!failure||!input.statements.length||input.statements.length>6)return;
  const statementIdentities=input.statements.map(identity);if(new Set(statementIdentities.map(s=>s.statementId)).size!==statementIdentities.length)return;
  const receipt={protocol:"bound-review-check-failure-v1" as const,policyRevision:ISOLATED_REVIEW_FAILURE_POLICY,execution:input.failureScope!,
    ownerHash:boundHash(input.userId),scopeHash,policyHash:policyHash(input),requestPayloadSha256:boundHash(payload),statementIdentities,...failure};
  return proofSchema.parse({...receipt,receiptHash:receiptHash(receipt)});
}
/** Read validation never confers role/meaning. It binds a terminal failure to
 * the exact unchanged candidate and this evaluation, not a later revision. */
export function assertBoundReviewTechnicalFailure(statement:BoundStatement,review:BoundStatementReview,context:Context):void{
  const parsed=proofSchema.safeParse(review.technicalFailure);if(!parsed.success)throw Error("BOUND_TECHNICAL_FAILURE_INVALID");
  const proof=parsed.data,{receiptHash:expected,...receipt}=proof;
  const currentFingerprint=context.failureScope?.inputFingerprint??context.inputFingerprint;
  if(context.reviewFailurePolicy!==ISOLATED_REVIEW_FAILURE_POLICY||review.status!=="failed"||currentFingerprint!==proof.execution.inputFingerprint||
    proof.policyHash!==policyHash(context)||expected!==receiptHash(receipt)||proof.statementIdentities.filter(s=>s.statementId===statement.id).length!==1||
    boundHash(proof.statementIdentities.find(s=>s.statementId===statement.id))!==boundHash(identity(statement))||
    new Set(proof.statementIdentities.map(s=>s.statementId)).size!==proof.statementIdentities.length||
    (proof.attempts[1].failureKind==="truncated")!==(proof.errorCode==="MODEL_OUTPUT_TRUNCATED"))throw Error("BOUND_TECHNICAL_FAILURE_SCOPE_CHANGED");
  if(context.failureScope&&boundHash(context.failureScope)!==boundHash(proof.execution))throw Error("BOUND_TECHNICAL_FAILURE_EXECUTION_CHANGED");
}
/** The controller calls this only for the entire expected registered batch.
 * A partial/mocked/identity-only failed response cannot unlock continuation. */
export function assertBoundReviewFailureBatch(input:BoundReviewInput,payload:unknown,audit:BoundReviewAudit,reviews:BoundStatementReview[]):void{
  if(audit.complete||audit.reviewedStatementIds.length||reviews.length!==input.statements.length||!reviews.length||reviews.some(r=>r.status!=="failed")||
    boundHash(audit.records)!==boundHash(reviews)||boundHash(audit.technicalFailure)!==boundHash(reviews[0].technicalFailure))throw Error("BOUND_TECHNICAL_FAILURE_BATCH_INVALID");
  const proof=reviews[0].technicalFailure!;
  if(proof.ownerHash!==boundHash(input.userId)||proof.requestPayloadSha256!==boundHash(payload)||proof.scopeHash!==audit.scopeHash||audit.inputHash!==boundHash(payload)||
    boundHash(proof.statementIdentities)!==boundHash(input.statements.map(identity)))throw Error("BOUND_TECHNICAL_FAILURE_BATCH_CHANGED");
  for(const statement of input.statements){const review=reviews.find(r=>r.statementId===statement.id);if(!review||boundHash(review.technicalFailure)!==boundHash(proof)||
    statement.hypothesisId!==input.hypothesis.id||boundMarketKey(statement.market)!==boundMarketKey(input.market))throw Error("BOUND_TECHNICAL_FAILURE_BATCH_SCOPE");assertBoundReviewTechnicalFailure(statement,review,input);}
}
