/** Synthetic engineering material only. This module grants no authority or network access. */
import { isDeepStrictEqual as same } from "node:util";
import { ensure, sha, TARGET } from "./current-agent-acceptance-v07.mjs";

export const PROTOCOL = "synthetic_experiment_result_revision_v1";
export const MARKER = "synthetic_engineering_not_real_participant";
export const RETRY_SCOPE = "unchanged_production_bounded_per_call_retries_and_explicit_resume_same_material";
const exactKeys = (value, keys, code) => ensure(value && same(Object.keys(value).sort(), keys.sort()), code);
const hash = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);

export function syntheticMaterial(source, hypothesisId) {
  ensure(source.caseId === "sparse" && source.plan.hypotheses.some(h => h.id === hypothesisId) && source.plan.markets.some(m => m.language === "en"), "EXPERIMENT_SPARSE_APPROVED_HYPOTHESIS_REQUIRED");
  const label = `[${MARKER}]`;
  const card = { template: "interview", title: `${label} Fictional weekend-stall self-report pipeline check`, hypothesisIds: [hypothesisId], audience: "Synthetic fictional weekend-market stallholder; no real participant", recruitment: "No recruitment or contact occurred. This is an engineering fixture, not participant research.", steps: ["Read the explicitly fictional scenario; do not execute an interview or make a purchase."], questions: ["In the fictional scenario only, which stocking decision is described as uncertain?"], metrics: [{ name: "synthetic distinction preserved", definition: "The output explicitly retains that no real participant or payment exists.", decisionRule: "Proposed engineering criterion: do not treat this fixture as validated demand or payment.", proposed: true }], risks: ["Fictional self-report must not become real-world evidence."], materials: ["Synthetic text only; no real interview, receipt, questionnaire or attachment."], features: [{ name: "Synthetic observation note input", hypothesisId, kind: "experiment", measurement: "Retain synthetic label and unverified provenance." }], limitations: [label, "No empirical observation, real participant, transaction or verified demand exists."] };
  return { schemaVersion: 1, caseId: "sparse", runId: source.runId, projectId: source.projectId, expectedRevision: source.revision, sourceSnapshotId: source.snapshotId, provenance: MARKER, artifactMode: "experiment", cardDraft: card, cardReady: { ...card, title: `${label} Edited fictional scenario — UNVALIDATED`, questions: [...card.questions, "Confirm this is invented input, not a report from a real participant."] }, language: "en", directObservationConfirmed: false, result: { kind: "self_report", observations: `${label} FICTIONAL ENGINEERING FIXTURE: No real participant, interview, field observation or transaction exists.\n${label} In an invented weekend-market scenario, a fictional stallholder says that uncertain demand makes stock planning difficult and says they might try a small prototype. These invented statements do not establish real pain, behavior, adoption or willingness to pay.\n${label} No payment was made or observed; no empirical result should be inferred.`, metrics: [{ name: "real participants", value: "0; fictional fixture only", sampleSize: 0 }], sources: [{ label, note: "Locally authored synthetic engineering input; no real person or external attachment." }], limitations: [label, "No real participant or payment. This input only tests provenance and revision handling, not product opportunity."], attested: true } };
}

export function validateSyntheticMaterial(input, source) {
  ensure(input?.cardDraft?.hypothesisIds?.length === 1, "EXPERIMENT_EXACT_SYNTHETIC_INPUT_REQUIRED");
  ensure(same(input, syntheticMaterial(source, input.cardDraft.hypothesisIds[0])), "EXPERIMENT_EXACT_SYNTHETIC_INPUT_REQUIRED");
  return input;
}

export function validateSyntheticAuthorization(value, { batch, manifestSha256, parentContractSha256, inputSha256 }) {
  exactKeys(value, ["schemaVersion", "protocol", "authorized", "authority", "grantedAt", "batch", "manifestSha256", "parentContractSha256", "inputSha256", "target", "retryScope", "sourceEgressAllowed", "allowedPrivateMaterial", "artifactMode"], "EXPERIMENT_AUTHORIZATION_SCHEMA");
  exactKeys(value.authority, ["kind", "reference"], "EXPERIMENT_AUTHORITY_SCHEMA");
  ensure(value.schemaVersion === 1 && value.protocol === PROTOCOL && value.authorized === true && value.authority.kind === "direct_human_user_approval" && typeof value.authority.reference === "string" && value.authority.reference.trim().length >= 8 && Number.isFinite(Date.parse(value.grantedAt)), "EXPERIMENT_SEPARATE_HUMAN_AUTHORIZATION_REQUIRED");
  ensure(value.batch === batch && value.manifestSha256 === manifestSha256 && value.parentContractSha256 === parentContractSha256 && value.inputSha256 === inputSha256 && [manifestSha256, parentContractSha256, inputSha256].every(hash), "EXPERIMENT_AUTHORIZATION_PIN_MISMATCH");
  ensure(same(value.target, TARGET) && value.retryScope === RETRY_SCOPE && value.sourceEgressAllowed === false && value.allowedPrivateMaterial === "exact_registered_synthetic_result_only" && value.artifactMode === "experiment", "EXPERIMENT_AUTHORIZATION_SCOPE_MISMATCH");
  return value;
}

/** Never promote the application's intentionally private result to public evidence. */
export function assertSyntheticEvidence(evidence, input, binding) {
  const metadata = evidence.metadata || {};
  ensure(binding && typeof binding.resultId === "string" && typeof binding.experimentId === "string" && Number.isInteger(binding.experimentVersion), "EXPERIMENT_RESULT_BINDING_REQUIRED");
  ensure(evidence.sourceId === "manual" && evidence.kind === "manual" && evidence.method === "user_submitted_experiment" && evidence.externalId === binding.resultId && evidence.parentId === binding.experimentId && evidence.url === `experiment:${binding.experimentId}/results/${binding.resultId}` && evidence.title === input.cardReady.title && evidence.text === input.result.observations && evidence.language === input.language && evidence.market === undefined && evidence.completeness === "partial", "EXPERIMENT_SYNTHETIC_EVIDENCE_MISMATCH");
  ensure(metadata.resultId === binding.resultId && metadata.experimentId === binding.experimentId && metadata.experimentVersion === binding.experimentVersion && metadata.resultKind === "self_report" && metadata.private === true && metadata.userAttested === true && metadata.directFeedbackVerified === false && metadata.paymentVerified === false && metadata.independentlyVerified === false && metadata.marketVerified === false && metadata.marketIndependentlyVerified === false && metadata.marketAttribution === "unknown" && metadata.provenanceAttestation === "not_confirmed_as_first_hand", "EXPERIMENT_PROVENANCE_PROMOTION_FORBIDDEN");
  ensure(same(metadata.metrics, input.result.metrics) && same(metadata.sources, input.result.sources) && input.result.limitations.every(limit => metadata.limitations?.includes(limit)) && !metadata.memory && !metadata.shared && !metadata.import, "EXPERIMENT_SYNTHETIC_METADATA_MISMATCH");
  ensure(same(evidence.hypothesisIds, input.cardReady.hypothesisIds), "EXPERIMENT_SYNTHETIC_HYPOTHESIS_MISMATCH");
  return { evidenceId: evidence.id, resultId: binding.resultId, experimentId: binding.experimentId, textSha256: sha(evidence.text), private: true, synthetic: true, verifiedPayment: false, realParticipant: false };
}

/** A structural safeguard, not independent semantic acceptance of arbitrary narrative. */
export function auditSyntheticConclusion(evaluation, evidenceId, hypothesisId, artifacts) {
  ensure(evaluation && !evaluation.hypotheses.some(h => h.supportingEvidenceIds.includes(evidenceId) || h.opposingEvidenceIds.includes(evidenceId)), "EXPERIMENT_SYNTHETIC_NOT_REAL_SUPPORT_OR_OPPOSITION");
  const synthetic = text => /synthetic|fictional|合成|虚构|工程测试/i.test(text || "");
  const finding = evaluation.hypotheses.find(h => h.hypothesisId === hypothesisId);
  ensure(finding && synthetic([evaluation.summary, ...evaluation.unknowns, finding.rationale, ...finding.gaps].join("\n")), "EXPERIMENT_SYNTHETIC_NATURE_NOT_DISCLOSED");
  for (const h of evaluation.hypotheses) if ((h.contextCitations || []).some(c => c.evidenceId === evidenceId)) ensure(synthetic(h.rationale), "EXPERIMENT_SYNTHETIC_CONTEXT_UNLABELED");
  if (artifacts) for (const field of ["prd", "prompt"]) ensure(typeof artifacts[field] === "string" && /UNVALIDATED|未验证/.test(artifacts[field]), "EXPERIMENT_UNVALIDATED_HANDOFF_REQUIRED");
  return { syntheticEvidenceId: evidenceId, hypothesisId, noRealSupportOrOpposition: true, syntheticDisclosurePresent: true, artifactMode: "experiment", semanticReview: "pending_independent_review", qualityAcceptance: false };
}
