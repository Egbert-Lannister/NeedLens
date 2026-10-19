import { BOUND_REVIEW_CONTRACT_POLICY, type BoundReviewPolicy, type BoundStatement } from "./bound-evaluation-types";
import { registerBoundStatement, type BoundLocatorUnit } from "./bound-evaluation-locators";

// These are planning budgets, not evidence/coverage limits. A single complex
// statement stays intact, under the existing per-statement resource caps.
export const BOUND_REVIEW_COVERAGE_BUDGET = { maxStatements: 3, maxObligations: 12, maxOriginalBytes: 96 * 1024 } as const;
const obligations = (unit: BoundLocatorUnit) => 1 + unit.fragments.length + (unit.qualifications?.length || 0);

/** Stable, lossless partition. No accepted units, originals or opposition are
 * removed; each batch is persisted as its own task before any review request. */
export function planBoundReviewBatches(statements: BoundStatement[], policy: BoundReviewPolicy): BoundStatement[][] {
  if (!policy.reviewContractPolicy) return Array.from({ length: Math.ceil(statements.length / 6) }, (_, i) => statements.slice(i * 6, i * 6 + 6));
  if (policy.reviewContractPolicy !== BOUND_REVIEW_CONTRACT_POLICY || policy.reviewProtocol !== "locator-v2") throw Error("BOUND_REVIEW_CONTRACT_POLICY");
  const batches: BoundStatement[][] = [];
  let batch: BoundStatement[] = [], weight = 0, bytes = 0;
  for (const statement of statements) {
    const unit = registerBoundStatement(statement, 0), nextWeight = obligations(unit), nextBytes = Buffer.byteLength(JSON.stringify(unit), "utf8");
    if (batch.length && (batch.length >= BOUND_REVIEW_COVERAGE_BUDGET.maxStatements || weight + nextWeight > BOUND_REVIEW_COVERAGE_BUDGET.maxObligations || bytes + nextBytes > BOUND_REVIEW_COVERAGE_BUDGET.maxOriginalBytes)) {
      batches.push(batch); batch = []; weight = 0; bytes = 0;
    }
    batch.push(statement); weight += nextWeight; bytes += nextBytes;
  }
  if (batch.length) batches.push(batch);
  return batches;
}

/** This descriptor carries no suggested verdict. Generation and the one
 * existing repair both receive it with the unchanged authorized originals. */
export function registeredBoundReviewContract(units: BoundLocatorUnit[], policy: BoundReviewPolicy) {
  return {
    policy: BOUND_REVIEW_CONTRACT_POLICY,
    root: { onlyKeys: ["checks"], checks: { type: "array", exactLength: units.length, itemType: "object" } },
    check: {
      statementRef: "exact registered statementRef", atomic: "boolean",
      assertions: [{ fragmentRef: "exact registered fragmentRef", assessment: ["supported", "unsupported", "uncertain"], quoteRefs: "array of at most 64 unique same-unit registered quoteRefs; supported requires an anchor" }],
      applicability: { hypothesisFit: ["direct", "contextual", "irrelevant", "uncertain"], audienceFit: ["match", "mismatch", "uncertain", "not_required"], actor: ["preserved", "violated", "uncertain"], market: ["preserved", "violated", "uncertain"], role: ["preserved", "violated", "uncertain"], modality: ["preserved", "violated", "uncertain"], counterevidence: policy.counterevidencePolicy ? ["addressed", "not_applicable", "not_available", "omitted", "uncertain"] : ["addressed", "not_applicable", "omitted", "uncertain"] },
      ...(policy.counterevidencePolicy ? { omissionWitnesses: [{ fragmentRef: "same-unit affected fragment", quoteRef: "visible registered counterevidence quote", explanation: "specific contradiction, 24-2048 UTF-16 units" }] } : {}),
      ...(policy.statementSemanticPolicy ? { qualificationChecks: [{ qualificationRef: "exact registered qualificationRef", assessment: ["warranted", "unsupported", "uncertain"], quoteRefs: "array of at most 64 unique quoteRefs from that qualification's chosen binding", reason: "nonempty reason, at most 2048 UTF-16 units" }] } : {}),
      reason: `nonempty audit explanation; target 900, maximum ${policy.textPolicy ? 2048 : 900} UTF-16 units`, limitations: `array of at most 6 strings, allowed empty; each nonempty string target 480, maximum ${policy.textPolicy ? 1024 : 480} UTF-16 units`,
    },
    coverage: units.map(unit => ({ statementRef: unit.statementRef, fragmentRefs: unit.fragments.map(f => f.fragmentRef), ...(policy.statementSemanticPolicy ? { qualificationRefs: (unit.qualifications || []).map(q => q.qualificationRef) } : {}) })),
    instruction: "Every key in check is required INSIDE EACH checks object. Descriptor arrays list enums or item shapes, not suggested judgments. Return all registered statements, fragments and qualifications exactly once. checks must contain objects only: no strings, ellipses or omitted units. omissionWitnesses and qualificationChecks, when declared, must be arrays inside every check even when empty. Neither root-level fields nor reason/limitations can substitute for them. Evaluate every unit independently; unknown remains uncertain, never a guessed pass. On the single existing repair, generate a fresh COMPLETE envelope from these originals and coverage; never copy or salvage partial checks from invalidOutput. No additional retry is granted.",
  };
}

export const REGISTERED_BOUND_REVIEW_INSTRUCTION = "The authoritative complete response shape is originalInput.responseContract on a repair, or responseContract on the first request. Its check descriptor includes ALL active policy fields, inside EACH checks object. Follow the full registered coverage, including empty required arrays; there are no valid string items or root-level check fields. Do not output the descriptor itself. The only accepted output is one complete checks envelope with independent judgments.";
