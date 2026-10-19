/** Read-only, independent mechanical verification. It never declares semantic acceptance. */
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual as same } from "node:util";
import {
  BATCH, REGISTRY, POLICY, TARGET, folder, runtime, output, MODULE,
  verifyPrepared, validateModelRequest, frozenSystemText, fileHash, sha, ensure,
} from "./quote-applicability-probe-v07.mjs";

const parse = async file => JSON.parse(await readFile(file, "utf8"));
const factual = role => role === "support" || role === "oppose";
const token = value => Number.isSafeInteger(value) && value >= 0;

// Deliberately independent of the production helper: detect a persisted role that
// contradicts the frozen plan, and never treat a faithful paraphrase as approval.
export function expectedRole(prior, application, requiresDirectFeedback) {
  if (prior === "irrelevant" || application.hypothesisFit === "irrelevant" || application.proposedRole === "irrelevant") return "irrelevant";
  if (requiresDirectFeedback && application.audienceFit === "not_required") return "context";
  return factual(prior) && application.proposedRole === prior && application.hypothesisFit === "direct"
    && ["match", "not_required"].includes(application.audienceFit) && application.quoteSpans.length
    ? prior : "context";
}

export function observedUsage(response, httpStatus) {
  // Failed HTTP responses are not consumed by the production SDK as usage.
  const reported = httpStatus >= 200 && httpStatus < 300 ? response?.usage : undefined;
  const inputKnown = token(reported?.prompt_tokens), outputKnown = token(reported?.completion_tokens), totalKnown = token(reported?.total_tokens);
  const inputTokens = inputKnown ? reported.prompt_tokens : 0, outputTokens = outputKnown ? reported.completion_tokens : 0;
  return {
    inputTokens, outputTokens, totalTokens: totalKnown ? reported.total_tokens : inputTokens + outputTokens,
    availability: inputKnown && outputKnown ? "reported" : inputKnown || outputKnown || totalKnown ? "partial" : "unknown",
  };
}

function spans(quote, snippets) {
  ensure(Array.isArray(snippets) && snippets.length <= 4, "QUOTE_APPLICATION_INVALID_SNIPPET_LIST");
  return snippets.map(text => {
    ensure(typeof text === "string" && text.length > 0 && text.length <= 1600 && quote.includes(text), "QUOTE_APPLICATION_BORROWED_SNIPPET");
    return { start: quote.indexOf(text), end: quote.indexOf(text) + text.length, text };
  });
}

export function verifySavedUnit(input, result, answer) {
  const sourceClaim = input.originalInput.claims[0], { quoteFidelityChecks, ...unmodifiedClaim } = result.claim;
  ensure(same(unmodifiedClaim, sourceClaim), "QUOTE_APPLICATION_ORIGINAL_CLAIM_CHANGED");
  ensure(same(input.phaseOneReview, sourceClaim.semanticReview.citations.find(c => c.citationIndex === result.check.citationIndex)), "QUOTE_APPLICATION_PHASE_ONE_CHANGED");
  ensure(quoteFidelityChecks.length === 1 && same(quoteFidelityChecks[0], result.check), "QUOTE_APPLICATION_CHECK_STORAGE_MISMATCH");
  ensure(Object.entries(input.fidelityBinding).every(([k, v]) => same(result.check[k], v)) && result.check.policyRevision === POLICY, "QUOTE_APPLICATION_BINDING_CHANGED");
  const hypothesis = input.originalInput.plan.hypotheses.find(h => h.id === sourceClaim.hypothesisId);
  ensure(hypothesis && same(hypothesis, input.payload.hypothesis), "QUOTE_APPLICATION_HYPOTHESIS_CHANGED");
  const quote = sourceClaim.citations[result.check.citationIndex].quote;
  ensure(quote === input.payload.exactQuote && input.payload.units.length === 1, "QUOTE_APPLICATION_QUOTE_SCOPE_CHANGED");
  ensure(answer.checks?.length === 1 && answer.checks[0].unitRef === "u0", "QUOTE_APPLICATION_RAW_UNIT_CHANGED");
  const raw = answer.checks[0];
  const fields = raw.fields.map(f => ({
    fieldRef: f.fieldRef,
    assertions: f.assertions.map(a => ({ fragment: a.fragment, assessment: a.assessment, quoteSpans: spans(quote, a.quoteSnippets) })),
  }));
  const { quoteSnippets, ...application } = raw.applicability;
  const applicability = { ...application, quoteSpans: spans(quote, quoteSnippets) };
  ensure(same(fields, result.check.fields) && same(applicability, result.check.applicability)
    && raw.candidateRelation === result.check.candidateRelation, "QUOTE_APPLICATION_RAW_RESULT_CHANGED");
  const originals = input.payload.units[0].fields;
  ensure(fields.length === originals.length && new Set(fields.map(f => f.fieldRef)).size === fields.length, "QUOTE_APPLICATION_FIELD_SET_CHANGED");
  for (const field of fields) {
    const original = originals.find(f => f.fieldRef === field.fieldRef);
    ensure(original && field.assertions.length > 0, "QUOTE_APPLICATION_FIELD_UNREGISTERED");
    const covered = new Uint8Array(original.text.length);
    for (const assertion of field.assertions) {
      ensure(typeof assertion.fragment === "string" && assertion.fragment.length > 0 && original.text.includes(assertion.fragment), "QUOTE_APPLICATION_FRAGMENT_CHANGED");
      ensure(assertion.assessment !== "supported" || assertion.quoteSpans.length > 0, "QUOTE_APPLICATION_SUPPORT_UNANCHORED");
      let start = 0;
      for (;;) {
        const at = original.text.indexOf(assertion.fragment, start);
        if (at < 0) break;
        covered.fill(1, at, at + assertion.fragment.length); start = at + 1;
      }
    }
    for (let i = 0; i < original.text.length; i++) ensure(!/[\p{L}\p{N}]/u.test(original.text[i]) || covered[i], "QUOTE_APPLICATION_FIELD_NOT_COVERED");
  }
  const prior = input.phaseOneReview.role, assertions = fields.flatMap(f => f.assertions);
  const verdict = raw.candidateRelation === "changed" || (raw.candidateRelation === "narrowed" && factual(prior)) || assertions.some(a => a.assessment === "unsupported")
    ? "rejected" : raw.candidateRelation === "uncertain" || assertions.some(a => a.assessment === "uncertain") ? "uncertain" : "passed";
  ensure(result.check.verdict === verdict, "QUOTE_APPLICATION_VERDICT_CHANGED");
  ensure(!factual(applicability.proposedRole) || applicability.quoteSpans.length > 0, "QUOTE_APPLICATION_ROLE_UNANCHORED");
  const effectiveRole = expectedRole(prior, applicability, hypothesis.requiresDirectFeedback === true);
  ensure(result.check.effectiveRole === effectiveRole, "QUOTE_APPLICATION_EFFECTIVE_ROLE_CHANGED");
  return {
    unitId: input.registered.id, textVerdict: verdict, candidateRelation: raw.candidateRelation,
    originalRole: prior, effectiveRole, allowedFactualRole: verdict === "passed" && factual(effectiveRole) ? effectiveRole : null,
    applicability, requiresDirectFeedback: hypothesis.requiresDirectFeedback === true,
    unsupportedFragments: fields.flatMap(f => f.assertions.filter(a => a.assessment === "unsupported").map(a => ({ field: f.fieldRef, fragment: a.fragment }))),
    semanticAcceptance: false,
  };
}

export async function verifyTerminal() {
  const manifest = await parse(path.join(folder, "manifest.json")), { sources } = await verifyPrepared(manifest);
  const finish = await parse(path.join(folder, "execution-finished.json")), metrics = await parse(path.join(output, "metrics.json"));
  const closure = await parse(path.join(output, "closure.json")), attempts = await parse(path.join(output, "attempts.json")), usage = await parse(path.join(output, "usage.json"));
  ensure(finish.exitCode === 0 && finish.childExitObserved && finish.sourceAndRuntimeVerified && !finish.failure
    && metrics.status === "complete_pending_independent_semantic_review" && !metrics.failure && !metrics.integrityFailure
    && closure.integrityVerified, "QUOTE_APPLICATION_NOT_VERIFIED_TERMINAL");
  for (const [relative, digest] of Object.entries(closure.files)) {
    const file = path.resolve(output, relative);
    ensure(file.startsWith(path.resolve(output) + path.sep) && await fileHash(file) === digest, "QUOTE_APPLICATION_CLOSURE_CHANGED");
  }
  ensure(metrics.unitsCompleted === REGISTRY.length && usage.length === attempts.length
    && new Set(attempts.map(a => a.usageId)).size === attempts.length
    && metrics.guardedCalls === attempts.length && metrics.physicalRequests === attempts.filter(a => a.networkStarted).length
    && attempts.every(a => REGISTRY.some(r => r.id === a.unitId)), "QUOTE_APPLICATION_ACCOUNTING_COUNT_MISMATCH");
  const system = frozenSystemText(await readFile(path.join(runtime, MODULE), "utf8")), units = [], callUsage = [];
  for (const registered of REGISTRY) {
    const input = await parse(path.join(output, "units", `${registered.id}.input.json`)), result = await parse(path.join(output, "units", `${registered.id}.result.json`));
    const source = sources.entries.find(e => e.registered.id === registered.id);
    ensure(same(input.registered, registered) && same(input.originalInput.plan, JSON.parse(source.planRow.data))
      && same(input.originalInput.claims, [{ ...JSON.parse(source.claimRow.data), id: source.claimRow.id }])
      && input.payload.exactQuote === source.originalUnit.quote, "QUOTE_APPLICATION_FROZEN_ORIGINAL_CHANGED");
    const calls = attempts.filter(a => a.unitId === registered.id);
    ensure(calls.length > 0 && calls.length <= manifest.maxAttemptsPerUnit && calls.every(a => a.networkStarted), "QUOTE_APPLICATION_CALL_LIMIT_OR_STATE");
    let finalResponse;
    for (const call of calls) {
      const stem = String(call.number).padStart(6, "0"), raw = await readFile(path.join(output, "calls", `${stem}.request.raw.json`), "utf8");
      const proof = await parse(path.join(output, "calls", `${stem}.request-proof.json`)), validated = validateModelRequest(raw, input.payload, system);
      ensure(same(proof, validated.proof) && proof.rawRequestSha256 === sha(raw), "QUOTE_APPLICATION_REQUEST_PROOF_CHANGED");
      let response;
      if (call.responseSha256) {
        const bytes = await readFile(path.join(output, "calls", `${stem}.response.raw.json`));
        ensure(sha(bytes) === call.responseSha256 && bytes.length === call.responseBytes, "QUOTE_APPLICATION_RESPONSE_CHANGED");
        try { response = JSON.parse(bytes.toString("utf8")); } catch { /* A failed HTTP body may be non-JSON; retained, not accepted. */ }
      }
      const stored = usage.find(u => u.id === call.usageId), perCall = await parse(path.join(output, "calls", `${stem}.usage.json`));
      ensure(stored && same(stored, perCall) && stored.runId === "quote-applicability-four-unit-probe" && stored.revision === 1
        && stored.purpose === "research_v3_quote_fidelity" && stored.model === TARGET.adapterModelLabel && stored.estimatedCostUsd === null,
      "QUOTE_APPLICATION_USAGE_BINDING_CHANGED");
      const observed = observedUsage(response, call.httpStatus);
      ensure(["inputTokens", "outputTokens", "totalTokens"].every(k => stored[k] === observed[k]), "QUOTE_APPLICATION_RAW_USAGE_MISMATCH");
      callUsage.push({ call: call.number, unitId: registered.id, usageId: call.usageId, httpStatus: call.httpStatus ?? null, ...observed, estimatedCostUsd: null });
      finalResponse = response;
    }
    ensure(calls.at(-1).httpStatus === 200 && finalResponse?.choices?.[0]?.finish_reason === "stop", "QUOTE_APPLICATION_FINAL_RESPONSE_NOT_COMPLETE");
    const row = verifySavedUnit(input, result, JSON.parse(finalResponse.choices[0].message.content));
    const returned = result.returnedUsage;
    ensure(Array.isArray(returned) && returned.length === 1 && returned[0].requestCount === calls.length
      && ["inputTokens", "outputTokens", "totalTokens"].every(k => returned[0][k] === callUsage.filter(c => c.unitId === registered.id).reduce((n, c) => n + c[k], 0)),
    "QUOTE_APPLICATION_RETURNED_USAGE_CHANGED");
    units.push({ ...row, physicalRequests: calls.length });
  }
  ensure(["inputTokens", "outputTokens", "totalTokens"].every(k => metrics[k] === usage.reduce((n, u) => n + u[k], 0)), "QUOTE_APPLICATION_TOTAL_USAGE_CHANGED");
  const files = await readdir(path.join(output, "calls"));
  ensure(files.filter(f => f.endsWith(".request.raw.json")).length === metrics.physicalRequests, "QUOTE_APPLICATION_EXTRA_REQUEST_FILE");
  return {
    batch: BATCH, sourceSha256: manifest.sourceSha256, closed: true, originalPhaseOnePreserved: true,
    rawAnswerAndSavedResultMatch: true, exactQuoteLocalization: true, deterministicRoleRuleMatches: true,
    units, physicalRequests: metrics.physicalRequests, callUsage,
    inputTokens: metrics.inputTokens, outputTokens: metrics.outputTokens, totalTokens: metrics.totalTokens,
    unknownUsageCalls: callUsage.filter(c => c.availability !== "reported").length,
    estimatedCostUsd: null, costStatus: "gateway_price_unknown", elapsedMs: metrics.elapsedMs,
    semanticAcceptance: false, fullAgentAcceptance: false,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  verifyTerminal().then(result => console.log(JSON.stringify(result, null, 2))).catch(error => {
    console.error(JSON.stringify({ status: "verification_failed", code: error.code || "UNCLASSIFIED" })); process.exitCode = 1;
  });
}
