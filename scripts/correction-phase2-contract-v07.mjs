/** Offline contracts only. These checks do not certify semantic truth or human acceptance. */
import { isDeepStrictEqual } from "node:util";
import { ensure, FIXTURES, sha } from "./current-agent-acceptance-v07.mjs";

const hash = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const batch = value => /^current-production-[0-9]{8}-r[1-9][0-9]*$/.test(value || "");
const keys = ["schemaVersion", "caseId", "batch", "execution", "sourceSha256", "manifestSha256", "databaseSha256", "executionTreeSha256", "baseRevision", "baseSnapshotId"];
export function validateParentContract(value, expectedCase) {
  ensure(value && isDeepStrictEqual(Object.keys(value).sort(), [...keys].sort()), "CORRECTION_V2_PARENT_CONTRACT_SCHEMA");
  ensure(value.schemaVersion === 1 && Object.hasOwn(FIXTURES, value.caseId) && value.caseId === expectedCase && batch(value.batch) && /^[\w-]+$/.test(value.execution || ""), "CORRECTION_V2_PARENT_IDENTITY_REQUIRED");
  ensure(["sourceSha256", "manifestSha256", "databaseSha256", "executionTreeSha256"].every(k => hash(value[k])) && Number.isSafeInteger(value.baseRevision) && value.baseRevision > 0 && typeof value.baseSnapshotId === "string" && value.baseSnapshotId.trim(), "CORRECTION_V2_PARENT_PINS_REQUIRED");
  return value;
}

/** Values here must be observed from the sealed parent, never caller assertions. */
export function assertParentContractMatches(contract, actual) {
  validateParentContract(contract, actual.caseId);
  ensure(actual.status === "completed" && actual.approved === true && actual.closed === true && actual.publicOnly === true && actual.engineVersion === 3 && actual.serverAdvance === false, "CORRECTION_V2_NATURAL_COMPLETION_REQUIRED");
  for (const key of keys.filter(k => k !== "schemaVersion")) ensure(isDeepStrictEqual(contract[key], actual[key]), `CORRECTION_V2_PARENT_PIN_MISMATCH_${key}`);
}

/** The production frozen validators supply current units/checks; this adds independent reporting and citation gates. */
export function auditPhaseTwo({ runId, revision, baseRevision, policy, units, citations, conclusion, requiredEvidenceRoles = [], dirtyHypothesisIds = [], modelHypothesisIds = [], rawClaimCount = 0 }) {
  ensure(revision === baseRevision + 1 && typeof policy === "string" && policy.trim() && Array.isArray(units) && Array.isArray(citations), "CORRECTION_V2_PHASE2_INPUT_INVALID");
  const seen = new Set();
  const rows = units.map(unit => {
    const key = `${unit.claimId}:${unit.citationIndex}`;
    ensure(unit.revision === revision && typeof unit.claimId === "string" && !seen.has(key) && Number.isInteger(unit.citationIndex) && unit.citationIndex >= 0, "CORRECTION_V2_PHASE2_UNIT_IDENTITY"); seen.add(key);
    const binding = unit.binding, check = unit.check, failure = unit.failure;
    ensure(!(check && failure), "CORRECTION_V2_PHASE2_CONTRADICTORY_TERMINAL");
    const state = !unit.phaseOneCurrent ? "phase_one_pending" : failure ? "check_failed" : !check ? "phase_two_pending" : check.verdict;
    if (check) {
      ensure(unit.phaseOneCurrent && binding && check.policyRevision === policy && binding.policyRevision === policy && ["passed", "rejected", "uncertain"].includes(check.verdict), "CORRECTION_V2_PHASE2_INVALID_CHECK");
      for (const field of ["fingerprint", "semanticFingerprint", "phase1OutputHash", "exactQuoteHash"]) ensure(hash(binding[field]) && binding[field] === check[field], `CORRECTION_V2_PHASE2_STALE_${field}`);
      ensure(binding.exactQuoteHash === sha(JSON.stringify(unit.quote)) && check.citationIndex === unit.citationIndex, "CORRECTION_V2_PHASE2_QUOTE_BINDING");
      ensure(check.verdict !== "passed" || check.effectiveRole === undefined || check.effectiveRole === unit.role, "CORRECTION_V2_PHASE2_EFFECTIVE_ROLE_MISMATCH");
    }
    if (failure) {
      ensure(typeof runId === "string" && runId && unit.phaseOneCurrent && binding && failure.protocolVersion === 1 && failure.status === "check_failed" && failure.runId === runId && failure.revision === revision && failure.claimId === unit.claimId && failure.citationIndex === unit.citationIndex && failure.policyRevision === policy && binding.policyRevision === policy, "CORRECTION_V2_PHASE2_FAILURE_SCOPE");
      for (const field of ["fingerprint", "semanticFingerprint", "phase1OutputHash", "exactQuoteHash"]) ensure(hash(binding[field]) && binding[field] === failure[field], `CORRECTION_V2_PHASE2_FAILURE_STALE_${field}`);
      ensure(binding.exactQuoteHash === sha(JSON.stringify(unit.quote)), "CORRECTION_V2_PHASE2_FAILURE_QUOTE");
      const fingerprints = failure.batchUnitFingerprints;
      ensure(hash(failure.requestPayloadSha256) && Array.isArray(fingerprints) && fingerprints.length > 0 && fingerprints.length <= 4 && fingerprints.every(hash) && new Set(fingerprints).size === fingerprints.length && /^u[0-3]$/.test(failure.unitRef) && fingerprints[Number(failure.unitRef.slice(1))] === binding.fingerprint && failure.batchFingerprint === sha(JSON.stringify({protocolVersion: 1, runId, revision, requestPayloadSha256: failure.requestPayloadSha256, batchUnitFingerprints: fingerprints})), "CORRECTION_V2_PHASE2_FAILURE_BATCH");
      ensure(["INVALID_MODEL_OUTPUT", "MODEL_OUTPUT_TRUNCATED"].includes(failure.errorCode) && Array.isArray(failure.attempts) && failure.attempts.length === 2 && failure.attempts.every(a => hash(a.responseSha256) && (a.failureKind === "truncated" ? a.finishReason === "length" : ["schema", "json_parse"].includes(a.failureKind) && a.finishReason === "stop")) && (failure.attempts[1].failureKind === "truncated") === (failure.errorCode === "MODEL_OUTPUT_TRUNCATED"), "CORRECTION_V2_PHASE2_FAILURE_ATTEMPTS");
    }
    return { claimId: unit.claimId, citationIndex: unit.citationIndex, hypothesisId: unit.hypothesisId, evidenceId: unit.evidenceId, language: unit.language, region: unit.region || null, exactQuoteSha256: sha(JSON.stringify(unit.quote)), quote: unit.quote, phaseOneRole: unit.phaseOneRole || null, role: failure ? null : unit.role || null, grounding: unit.grounding || null, state, binding: binding || null, check: check || null, failure: failure || null };
  });
  const references = citations.map(citation => {
    const roles = citation.allowedRoles || [citation.role];
    ensure(roles.length > 0 && roles.every(role => ["support", "oppose", "context"].includes(role)), "CORRECTION_V2_PHASE2_CITATION_ROLE");
    const matching = rows.filter(row => row.hypothesisId === citation.hypothesisId && row.evidenceId === citation.evidenceId && row.quote === citation.quote && roles.includes(row.role) && row.grounding !== "unsupported");
    return { ...citation, passedClaimIds: matching.filter(row => row.state === "passed").map(row => row.claimId), passedRoles: [...new Set(matching.filter(row => row.state === "passed").map(row => row.role))], authorized: matching.some(row => row.state === "passed") };
  });
  const unsupportedEvidenceRoles = requiredEvidenceRoles.filter(required => !references.some(reference => reference.hypothesisId === required.hypothesisId && reference.evidenceId === required.evidenceId && reference.passedRoles.includes(required.role)));
  const scope = [...new Set([...rows.map(row => row.hypothesisId), ...modelHypothesisIds])].sort();
  const failedHypothesisIds = [...new Set(rows.filter(row => row.state === "check_failed").map(row => row.hypothesisId))].sort();
  const limitedConclusionValid = !failedHypothesisIds.length || Boolean(conclusion && conclusion.opportunity === "uncertain" && ["partial", "insufficient"].includes(conclusion.sufficiency) && failedHypothesisIds.every(id => conclusion.hypotheses?.some(h => h.hypothesisId === id && h.status === "insufficient")));
  return { protocol: "correction_quote_fidelity_audit_v2_technical_failures", reviewer: "engineering_automated_contract_check_not_human_semantic_review", baseRevision, revision, policy, rawClaimCount, eligibleCitationUnits: rows.length, pendingUnits: rows.filter(row => ["phase_one_pending", "phase_two_pending"].includes(row.state)).length, passedUnits: rows.filter(row => row.state === "passed").length, rejectedUnits: rows.filter(row => row.state === "rejected").length, uncertainUnits: rows.filter(row => row.state === "uncertain").length, technicalFailedUnits: rows.filter(row => row.state === "check_failed").length, failedHypothesisIds, limitedConclusionValid, citations: references, unauthorizedCitations: references.filter(row => !row.authorized).length, unsupportedEvidenceRoles, units: rows, reassessmentScope: { correctionDirtyHypothesisIds: [...new Set(dirtyHypothesisIds)].sort(), gatedHypothesisIds: scope, beyondCorrectionDirtyHypothesisIds: scope.filter(id => !dirtyHypothesisIds.includes(id)), modelObservedHypothesisIds: [...new Set(modelHypothesisIds)].sort(), note: "Gate eligibility is not proof of a fresh model call. Current cached checks may be reused only when their frozen production binding is valid. Technical failures are settled but NOT reviewed or semantically passed; they grant no citation role. Policy upgrades can reopen hypotheses outside the user's correction scope without expanding the approved research plan." }, qualityAcceptance: false };
}
export function assertPhaseTwoComplete(audit) {
  ensure(audit && audit.pendingUnits === 0 && audit.unauthorizedCitations === 0 && audit.unsupportedEvidenceRoles.length === 0 && audit.limitedConclusionValid === true, "CORRECTION_V2_PHASE2_NOT_COMPLETE");
  return audit;
}

/** Record only registered hypothesis IDs visible in the actual request, not guesses from prose. */
export function modelRequestHypotheses(body, registeredHypotheses) {
  const registeredIds = registeredHypotheses.map(h => typeof h === "string" ? h : h.id);
  const allowed = new Set(registeredIds), found = new Set();
  const walk = (value, depth = 0) => {
    if (depth > 30 || !value || typeof value !== "object") return;
    if (Array.isArray(value)) { value.forEach(v => walk(v, depth + 1)); return; }
    for (const [key, child] of Object.entries(value)) {
      if (["hypothesisId", "id"].includes(key) && typeof child === "string" && allowed.has(child)) found.add(child);
      if (key === "hypothesisIds" && Array.isArray(child)) child.forEach(id => { if (allowed.has(id)) found.add(id); });
      walk(child, depth + 1);
    }
  };
  walk(body);
  for (const message of body?.messages || []) if (message.role === "user" && typeof message.content === "string") {
    try {
      const payload = JSON.parse(message.content); walk(payload);
      // The production compact evaluator assigns hN by approved plan order. Do not
      // treat the short handle h1 as the real hypothesis ID h1 by coincidence.
      const hypotheses = payload.goal?.hypotheses;
      if (Array.isArray(payload.activeHypothesisRefs) && Array.isArray(hypotheses) && hypotheses.length === registeredHypotheses.length && hypotheses.every((h, index) => typeof registeredHypotheses[index] === "object" && h.ref === `h${index}` && h.question === registeredHypotheses[index].question)) {
        for (const ref of payload.activeHypothesisRefs) { const index = hypotheses.findIndex(h => h.ref === ref); if (index >= 0) found.add(registeredIds[index]); }
      }
    } catch { /* Text is not a structured binding. */ }
  }
  return [...found].sort();
}
