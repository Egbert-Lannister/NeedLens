/** Read-only accounting for registered single-arm continuations. No API or DB writes. */
import { readFile, stat, writeFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { root, home, sha, fileHash, inspectDatabase, safeFailure } from "./continue-benchmark-v07.mjs";
import { KIND as DEVELOPER_KIND, SOURCE_BATCH as DEVELOPER_SOURCE, SAVED_REVIEWS, verifyDeveloperRuntime, readDeveloperSource, partitionDeveloperUsage, aggregateUsage } from "./developer-model-continuation-v07.mjs";
import { KIND as FIELD_KIND, SOURCE_BATCH as FIELD_SOURCE, verifyFieldRuntime, verifyFieldLedger } from "./field-repair-continuation-v07.mjs";
import { assertVersionedHistory } from "./versioned-repair-continuation-v07.mjs";
import { verifyAuditLedger } from "./summarize-versioned-repair-v07.mjs";
import { verifyFileHashes } from "./summarize-probe-continuation-v07.mjs";
import { TERMINAL_STATUSES, partitionUsage, usageSummary } from "./summarize-provider-continuation-v07.mjs";

export const BATCHES = Object.freeze({
  "developer-model-continuation-20261003-r1": { caseId: "developer", kind: DEVELOPER_KIND, sourceBatch: DEVELOPER_SOURCE },
  "field-repair-continuation-20261003-r1": { caseId: "consumer", kind: FIELD_KIND, sourceBatch: FIELD_SOURCE },
  // Both consumer batches clone the same closed probe-full parent. Their new
  // usage stays in separate branch summaries; neither inherits the other.
  "selection-protocol-continuation-20261003-r1": { caseId: "consumer", kind: FIELD_KIND, sourceBatch: FIELD_SOURCE },
});
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const ensure = (value, code) => { if (!value) throw Object.assign(Error(code), { code }); };
const parse = async file => JSON.parse(await readFile(file, "utf8"));
const optional = async (file, active = false) => { try { return await parse(file); } catch (error) { if (error.code === "ENOENT" || active && error instanceof SyntaxError) return null; throw error; } };
const digest = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const finite = value => Number.isFinite(value) && value >= 0 ? value : null;
const stage = value => typeof value === "string" && /^[a-z_]{1,40}$/.test(value) ? value : null;
const relative = file => path.relative(root, file).replaceAll("\\", "/");

export function validateScope(batch, manifest, children = null) {
  const registered = Object.hasOwn(BATCHES, batch) ? BATCHES[batch] : null;
  ensure(registered && manifest.batch === batch && manifest.kind === registered.kind && manifest.caseId === registered.caseId && manifest.sourceBatch === registered.sourceBatch && manifest.directory === `${registered.caseId}-engine3`, "SINGLE_SUMMARY_UNREGISTERED_SCOPE");
  if (children) ensure(children.kind === registered.kind && Array.isArray(children.results) && children.results.length === 1 && children.results[0].caseId === registered.caseId, "SINGLE_SUMMARY_CHILD_SCOPE");
  return registered;
}

function reportedUsage(value) {
  if (!value || typeof value !== "object") return null;
  return { calls: finite(value.calls), modelCalls: finite(value.modelCalls), toolCalls: finite(value.toolCalls), totalTokens: finite(value.totalTokens), estimatedCostUsd: null, costStatus: "unknown_not_zero" };
}
export function snapshotSummary(batch, manifest, children, metrics, progress) {
  validateScope(batch, manifest, children);
  for (const item of [metrics, progress]) if (item) ensure(item.caseId === manifest.caseId && item.kind === manifest.kind, "SINGLE_SUMMARY_REPORTED_SCOPE");
  const child = children?.results[0], childClosed = Number.isInteger(child?.exitCode);
  return { batch, caseId: manifest.caseId, kind: manifest.kind, status: "snapshot_unverified", terminal: false, childClosed, childExitCode: childClosed ? child.exitCode : null,
    reportedOutcome: TERMINAL_STATUSES.has(metrics?.status) ? metrics.status : null, stage: stage(progress?.stage || metrics?.stage), round: finite(progress?.round),
    reportedNewUsage: reportedUsage(metrics?.newUsage || progress?.newUsage), accepted: false, integrityVerified: false,
    scope: "Reported local progress only. No parent, runtime, database, seed, or audit verification. Missing/active usage is unknown; no acceptance claim." };
}

export function validateTerminal({ manifest, child, metrics, initial, final, source }) {
  ensure(Number.isInteger(child?.exitCode) && child.caseId === manifest.caseId && !child.launchFailure && TERMINAL_STATUSES.has(metrics?.status), "SINGLE_SUMMARY_CHILD_NOT_CLOSED");
  ensure(same(initial, source.checkpoint) && final.run.id === manifest.runId && initial.run.id === manifest.runId, "SINGLE_SUMMARY_CHECKPOINT_BINDING");
  ensure(metrics.kind === manifest.kind && metrics.caseId === manifest.caseId && metrics.stage === final.run.stage && same(metrics.sourceHashes, manifest.sourceHashes), "SINGLE_SUMMARY_METRICS_BINDING");
  ensure(metrics.model === manifest.target.adapterModelLabel && metrics.model === "openai/gpt-5.5" && metrics.gatewayDeclaredModel === "gpt-5.5" && metrics.timeoutMs === manifest.timeoutMs && metrics.sharedDependenciesNotIndependent === true, "SINGLE_SUMMARY_MODEL_OR_RUNTIME");
  ensure(digest(metrics.finalDatabaseSha256) && final.run.engineVersion === 3 && final.run.revision === 1 && !final.run.purged && !final.run.serverAdvance && final.run.leaseToken === null && final.run.leaseUntil === null, "SINGLE_SUMMARY_FINAL_NOT_QUIESCENT");
  ensure(!metrics.integrityFailure, "SINGLE_SUMMARY_WORKER_INTEGRITY_FAILURE");
  if (metrics.status === "completed_pending_semantic_review") ensure(child.exitCode === 0 && final.run.status === "completed" && !metrics.failure, "SINGLE_SUMMARY_FALSE_COMPLETION");
  else ensure(child.exitCode !== 0, "SINGLE_SUMMARY_NONCOMPLETION_EXIT_ZERO");
  if (metrics.status === "requires_operator_input") ensure(["clarifying", "awaiting_plan", "paused", "cancelled"].includes(final.run.status), "SINGLE_SUMMARY_OPERATOR_STATE");
  if (manifest.kind === DEVELOPER_KIND) {
    ensure(metrics.frozenSourceSha256 === manifest.snapshot.sourceSha256 && metrics.semanticModuleSha256 === manifest.snapshot.semanticModuleSha256 && same(metrics.parentTarget, manifest.parentTarget) && metrics.fairSameConfigurationComparison === false, "SINGLE_SUMMARY_DEVELOPER_RUNTIME");
    ensure(["parentVerified", "runtimeVerified", "accountingValid", "additionalUsageModelsVerified"].every(key => metrics.integrity?.[key] === true), "SINGLE_SUMMARY_DEVELOPER_INTEGRITY");
  } else {
    ensure(metrics.sourceSha256 === manifest.sourceSha256 && metrics.semanticModuleSha256 === manifest.semanticModuleSha256 && metrics.semanticPolicy === manifest.semanticPolicy && metrics.runStatus === final.run.status && metrics.semanticAcceptance === false && metrics.seedApiCalls === 0, "SINGLE_SUMMARY_FIELD_RUNTIME");
  }
  assertVersionedHistory(initial, final);
  // The pinned helper predates evaluation-history preservation. Add the stronger
  // reporting gate here without changing any running/frozen continuation code.
  const priorEvaluations = initial.hashes.ResearchEvaluation, finalEvaluations = final.hashes.ResearchEvaluation;
  ensure(Array.isArray(priorEvaluations) && Array.isArray(finalEvaluations), "SINGLE_SUMMARY_EVALUATION_HISTORY_MISSING");
  const evaluations = new Map(finalEvaluations.map(row => [row.id, row.hash]));
  ensure(evaluations.size === finalEvaluations.length && new Set(priorEvaluations.map(row => row.id)).size === priorEvaluations.length && priorEvaluations.every(row => evaluations.get(row.id) === row.hash), "SINGLE_SUMMARY_EVALUATION_HISTORY_CHANGED");
}

export function accountUsage(manifest, initial, final, metrics, persistedNewRows) {
  const { historical, additional } = partitionDeveloperUsage(initial.usage, final.usage);
  ensure(same(additional, persistedNewRows), "SINGLE_SUMMARY_NEW_USAGE_ARTIFACT");
  const exact = manifest.kind === DEVELOPER_KIND ? { historical: aggregateUsage(historical), new: aggregateUsage(additional) } : partitionUsage(initial.usage, final.usage);
  ensure(same(exact.historical, metrics.historicalUsage) && same(exact.new, metrics.newUsage), "SINGLE_SUMMARY_USAGE_TOTALS");
  // This gateway has no verified price schedule, including calls returning zero tokens.
  const summarize = rows => ({ ...usageSummary(rows), durationMs: rows.reduce((n, row) => n + row.durationMs, 0), estimatedCostUsd: null, costStatus: "unknown_not_zero", usageIdsSha256: sha(JSON.stringify(rows.map(row => row.id))) });
  return { historicalCopiedTotal: summarize(historical), continuationAdditional: summarize(additional), seedApiCalls: 0, boundary: "Immutable usage row IDs; copied history is a non-additive subtotal, not new consumption" };
}

export function validateDeveloperSeed(manifest, initial, metrics, proof) {
  const validation = proof?.validation;
  ensure(manifest.savedReviews === SAVED_REVIEWS && initial.retainedReviews.length === SAVED_REVIEWS && same(validation, metrics.initialValidation), "SINGLE_SUMMARY_DEVELOPER_SEED_BINDING");
  ensure(validation.storedUnits === SAVED_REVIEWS && validation.validUnits === SAVED_REVIEWS && Number.isInteger(validation.eligibleUnits) && validation.eligibleUnits > SAVED_REVIEWS && validation.pendingUnits === validation.eligibleUnits - SAVED_REVIEWS && validation.nextBatchUnits > 0 && validation.nextBatchUnits <= validation.pendingUnits && validation.originalReviewsReusedWithoutRelabeling === true, "SINGLE_SUMMARY_DEVELOPER_SEED_VALIDATION");
  ensure(same(proof.audit, { archivedReviewUnits: SAVED_REVIEWS, pendingInvalidations: 0, writeOnceAuditFiles: SAVED_REVIEWS }), "SINGLE_SUMMARY_DEVELOPER_SEED_COUNT");
}

async function verifyDeveloperLedger(directory, manifest, initial, final, metrics, proof) {
  validateDeveloperSeed(manifest, initial, metrics, proof);
  const lineage = { batch: manifest.batch, caseId: "developer", sourceHashes: manifest.sourceHashes, parentTarget: manifest.parentTarget, executionTarget: manifest.target };
  const result = await verifyAuditLedger(directory, { lineage, closure: metrics.auditClosure, initialReviews: initial.retainedReviews, finalReviews: final.retainedReviews, expectedSummary: metrics.audit });
  const index = await parse(path.join(directory, "audit-index.json")), saved = new Map(initial.retainedReviews.map(r => [`${r.claimId}:${r.citationIndex}`, r.hash]));
  for (const name of Object.keys(index.files).sort((a, b) => Number(a.split("-")[0]) - Number(b.split("-")[0])).slice(0, SAVED_REVIEWS)) {
    const event = await parse(path.join(directory, name));
    ensure(event.type === "review-version" && event.origin === "source-current-valid" && saved.get(event.key) === event.reviewHash, "SINGLE_SUMMARY_DEVELOPER_SEED_ARCHIVE"); saved.delete(event.key);
  }
  ensure(saved.size === 0, "SINGLE_SUMMARY_DEVELOPER_SEED_MISSING");
  return result;
}

export function assertWritableSummary(summary) {
  const flags = ["manifestVerified", "closedChildVerified", "runtimeAndParentsVerified", "originalAndFinalHistoryVerified", "finalDatabaseVerified", "retainedReviewProofVerified", "usageIdPartitionVerified", "artifactHashesVerified"];
  ensure(summary.status === "terminal_verified_accounting" && summary.terminal === true && summary.accepted === false && flags.every(key => summary.integrity?.[key] === true) && ["allArchiveHashesVerified", "lineageVerified", "activeReviewsVerified"].every(key => summary.audit?.[key] === true), "SINGLE_SUMMARY_NOT_WRITABLE");
}

function verifyReport(database, final, metrics, packet) {
  ensure(packet.blindId === metrics.blindId && packet.caseId === metrics.caseId, "SINGLE_SUMMARY_REPORT_SCOPE");
  const db = new DatabaseSync(database, { readOnly: true });
  try {
    const row = db.prepare("SELECT report,artifacts FROM ResearchSnapshot WHERE runId=? AND revision=?").get(final.run.id, final.run.revision);
    const saved = row?.artifacts ? JSON.parse(row.artifacts).report : row?.report || "";
    ensure(packet.report === saved, "SINGLE_SUMMARY_REPORT_NOT_SAVED");
    if (metrics.status === "completed_pending_semantic_review") ensure(Boolean(saved?.trim()), "SINGLE_SUMMARY_COMPLETED_REPORT_MISSING");
    return { reportPresent: Boolean(saved?.trim()), reportSha256: saved ? sha(saved) : null, semanticQualityReviewed: false };
  } finally { db.close(); }
}

async function requireNoJournal(database) {
  for (const suffix of ["-wal", "-journal"]) ensure(!await stat(database + suffix).then(value => value.size > 0).catch(error => { if (error.code === "ENOENT") return false; throw error; }), "SINGLE_SUMMARY_ACTIVE_DATABASE_JOURNAL");
}

export async function buildSingleSummary(batch, { snapshot = true } = {}) {
  ensure(Object.hasOwn(BATCHES, batch), "SINGLE_SUMMARY_UNREGISTERED_BATCH");
  const folder = path.join(home, batch), manifestFile = path.join(folder, "manifest.json"), childrenFile = path.join(folder, "child-results.json");
  const manifest = await parse(manifestFile), children = await optional(childrenFile, snapshot);
  validateScope(batch, manifest, children);
  const directory = path.join(folder, manifest.directory);
  if (snapshot) return snapshotSummary(batch, manifest, children, await optional(path.join(directory, "metrics.json"), true), await optional(path.join(directory, "progress.json"), true));
  const child = children?.results[0]; ensure(Number.isInteger(child?.exitCode), "SINGLE_SUMMARY_CHILD_NOT_CLOSED");
  const fixed = { [manifestFile]: await fileHash(manifestFile) }, closedChildHash = sha(JSON.stringify(child));
  // The selected child entry is stable; never hash any ancestor's sibling result file.
  const runtime = async () => manifest.kind === DEVELOPER_KIND
    ? { snapshot: await verifyDeveloperRuntime(manifest), source: await readDeveloperSource(manifest.sourceHashes) }
    : verifyFieldRuntime(manifest);
  const verified = await runtime();
  const tracked = ["original-checkpoint.json", "final-checkpoint.json", "metrics.json", "new-usage.json", "retained-review-validation.json"];
  for (const name of tracked) fixed[path.join(directory, name)] = await fileHash(path.join(directory, name));
  const initial = await parse(path.join(directory, tracked[0])), final = await parse(path.join(directory, tracked[1])), metrics = await parse(path.join(directory, tracked[2])), rows = await parse(path.join(directory, tracked[3])), proof = await parse(path.join(directory, tracked[4]));
  validateTerminal({ manifest, child, metrics, initial, final, source: verified.source });
  const database = path.join(directory, "research.db"); await requireNoJournal(database);
  fixed[database] = metrics.finalDatabaseSha256;
  await verifyFileHashes({ [database]: metrics.finalDatabaseSha256 });
  ensure(same(inspectDatabase(database), final), "SINGLE_SUMMARY_FINAL_CHECKPOINT_CHANGED");
  const accounting = accountUsage(manifest, initial, final, metrics, rows);
  if (manifest.kind === FIELD_KIND) ensure(fixed[path.join(directory, "retained-review-validation.json")] === metrics.seedProofSha256, "SINGLE_SUMMARY_SEED_PROOF_HASH");
  const auditDir = path.join(directory, "review-audits");
  const audit = manifest.kind === DEVELOPER_KIND ? await verifyDeveloperLedger(auditDir, manifest, initial, final, metrics, proof) : await verifyFieldLedger(auditDir, manifest, initial, final, metrics.auditClosure, metrics.audit, proof);
  ensure(same(audit, metrics.ledgerChecks), "SINGLE_SUMMARY_WORKER_LEDGER_DIFFERENCE");
  const index = await parse(path.join(auditDir, "audit-index.json")); fixed[path.join(auditDir, "audit-index.json")] = metrics.auditClosure.sha256;
  for (const [name, hash] of Object.entries(index.files)) fixed[path.join(auditDir, name)] = hash;
  ensure(/^[a-f0-9]{12}$/.test(metrics.blindId || ""), "SINGLE_SUMMARY_BLIND_ID");
  const blindFile = path.join(directory, `blind-${metrics.blindId}.json`); fixed[blindFile] = await fileHash(blindFile);
  const report = verifyReport(database, final, metrics, await parse(blindFile));
  await runtime(); await requireNoJournal(database); await verifyFileHashes(fixed);
  const afterChildren = await parse(childrenFile); validateScope(batch, manifest, afterChildren);
  ensure(sha(JSON.stringify(afterChildren.results[0])) === closedChildHash, "SINGLE_SUMMARY_CLOSED_CHILD_CHANGED");
  const summary = { batch, kind: manifest.kind, caseId: manifest.caseId, sourceBatch: manifest.sourceBatch, generatedAt: new Date().toISOString(), status: "terminal_verified_accounting", outcome: metrics.status, terminal: true, accepted: false,
    childExitCode: child.exitCode, stage: final.run.stage, round: final.run.round, failure: metrics.failure ? safeFailure(metrics.failure) : null,
    gateway: { endpoint: manifest.target.endpoint, adapterModelLabel: manifest.target.adapterModelLabel, gatewayDeclaredModel: manifest.target.gatewayDeclaredModel, identity: "gateway_declaration_not_independently_verified" },
    runtime: { sourceSha256: manifest.snapshot?.sourceSha256 || manifest.sourceSha256, semanticModuleSha256: manifest.snapshot?.semanticModuleSha256 || manifest.semanticModuleSha256, timeoutMs: manifest.timeoutMs },
    integrity: { manifestVerified: true, closedChildVerified: true, runtimeAndParentsVerified: true, originalAndFinalHistoryVerified: true, finalDatabaseVerified: true, retainedReviewProofVerified: true, usageIdPartitionVerified: true, artifactHashesVerified: true },
    finalDatabaseSha256: metrics.finalDatabaseSha256, closedChildEntrySha256: closedChildHash, sourceHashesSha256: sha(JSON.stringify(manifest.sourceHashes)), audit, accounting,
    retainedReviewProof: { initialStoredUnits: initial.retainedReviews.length, finalStoredUnits: final.retainedReviews.length, initialProofSha256: fixed[path.join(directory, "retained-review-validation.json")], seedApiCalls: 0, scope: "Worker proof and archived historical bytes verified; this tool does not re-evaluate semantic judgments or recompute current cache validity" },
    counts: final.counts, elapsedMs: finite(metrics.elapsedMs), guardedCalls: finite(metrics.guardedCalls), sufficiency: stage(metrics.sufficiency), opportunity: stage(metrics.opportunity),
    report: { ...report, packet: relative(blindFile) }, artifactHashes: Object.fromEntries(tracked.map(name => [name, fixed[path.join(directory, name)]])),
    fairSameConfigurationComparison: false, independentlyInstalledDependencies: false, qualityAcceptance: "not_established_by_completion_integrity_or_accounting", priorFailuresRetained: true };
  assertWritableSummary(summary); return summary;
}

export function renderSingleSummary(summary) {
  assertWritableSummary(summary);
  const lines = [`# Single continuation: ${summary.batch}`, "", `Case: ${summary.caseId}. Outcome: **${summary.outcome}**, stage ${summary.stage}, round ${summary.round}. Child exit: ${summary.childExitCode}.`, "", "Completion is not semantic acceptance. This is mixed historical provenance with shared dependencies, not a fair same-configuration benchmark.", "", `Frozen source: \`${summary.runtime.sourceSha256}\`. Target: \`${summary.gateway.adapterModelLabel}\` (gateway declaration; underlying identity not independently verified).`, "", "| Usage layer | Calls | Tokens | Call duration (ms) | Cost |", "|---|---:|---:|---:|---|"];
  for (const name of ["historicalCopiedTotal", "continuationAdditional"]) { const u = summary.accounting[name]; lines.push(`| ${name} | ${u.calls} | ${u.totalTokens} | ${u.durationMs} | unknown, not zero |`); }
  lines.push("", "Historical usage is copied, not new spending. The new layer is derived from immutable usage IDs. Seed/import performed zero API calls; this does not mean prior review calls were free. Observed zero-token failed calls do not establish zero cost.", "", `Saved review units: ${summary.retainedReviewProof.initialStoredUnits} initially, ${summary.retainedReviewProof.finalStoredUnits} finally. Report saved: ${summary.report.reportPresent ? "yes; needs quality review" : "no"}. Failure: ${summary.failure?.code || "none reported"}.`, "", "Verified: closed child, source/runtime/harness and parent chain, retained-review proof, original/final history, complete audit ledger and closure, final database hash, report packet and usage-ID partition. The tool does not recompute current semantic cache validity or independently judge citation interpretation. Seed validity is not semantic acceptance.", "", "Previous failures remain retained. Test-operator report confirmation is not user acceptance. No credentials, original source text, prompts or model response bodies are included.", "");
  return lines.join("\n");
}

export async function writeSummaryFiles(summary, directory = path.join(root, "docs/benchmark-v07")) {
  assertWritableSummary(summary); ensure(Object.hasOwn(BATCHES, summary.batch), "SINGLE_SUMMARY_UNREGISTERED_BATCH");
  const base = path.join(directory, `${summary.batch}-single-summary`), json = base + ".json", markdown = base + ".md";
  for (const file of [json, markdown]) ensure(!await stat(file).then(() => true).catch(error => { if (error.code === "ENOENT") return false; throw error; }), "SINGLE_SUMMARY_OUTPUT_EXISTS");
  await writeFile(json, JSON.stringify(summary, null, 2) + "\n", { flag: "wx" });
  await writeFile(markdown, renderSingleSummary(summary), { flag: "wx" });
  return { status: "written_verified_accounting_not_acceptance", json, markdown };
}
export async function main(args = process.argv.slice(2)) {
  ensure(args.every(a => ["--snapshot", "--write"].includes(a) || a.startsWith("--batch=")) && args.filter(a => a.startsWith("--batch=")).length === 1 && args.filter(a => ["--snapshot", "--write"].includes(a)).length <= 1, "SINGLE_SUMMARY_ARGUMENTS");
  const batch = args.find(a => a.startsWith("--batch="))?.slice(8), writing = args.includes("--write");
  const summary = await buildSingleSummary(batch, { snapshot: !writing });
  console.log(JSON.stringify(writing ? await writeSummaryFiles(summary) : summary));
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(error => { console.error(JSON.stringify(safeFailure(error))); process.exitCode = 1; });
