/** Offline, read-only aggregation of immutable continuation artifacts. Never invokes a model. */
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { root, home, FROZEN_ROOT, FROZEN_SHA, SOURCES, SOURCE_BATCH, fileHash, sourceDigest } from "./continue-benchmark-v07.mjs";
import { writeNew } from "./replay-evaluation-v07.mjs";

export const TERMINAL_STATUSES = new Set(["completed_pending_semantic_review", "failed_not_accepted", "requires_operator_input"]);
const parse = async file => JSON.parse(await readFile(file, "utf8"));
const optional = file => parse(file).catch(error => { if (error.code === "ENOENT") return null; throw error; });
export function usageSummary(rows) {
  return { calls: rows.length, modelCalls: rows.filter(r => !r.model.startsWith("source/")).length, toolCalls: rows.filter(r => r.model.startsWith("source/")).length,
    inputTokens: rows.reduce((n, r) => n + r.inputTokens, 0), outputTokens: rows.reduce((n, r) => n + r.outputTokens, 0), totalTokens: rows.reduce((n, r) => n + r.totalTokens, 0),
    successCalls: rows.filter(r => r.status === "success").length, failedCalls: rows.filter(r => r.status === "failed").length,
    unknownCostCalls: rows.filter(r => r.estimatedCostUsd === null).length,
    estimatedCostUsd: rows.some(r => r.estimatedCostUsd === null) ? null : rows.reduce((n, r) => n + (r.estimatedCostUsd || 0), 0) };
}
export function sumUsage(groups) {
  const keys = ["calls", "modelCalls", "toolCalls", "inputTokens", "outputTokens", "totalTokens", "successCalls", "failedCalls", "unknownCostCalls"];
  return { ...Object.fromEntries(keys.map(key => [key, groups.reduce((n, g) => n + (g[key] || 0), 0)])), estimatedCostUsd: groups.some(g => g.estimatedCostUsd === null) ? null : groups.reduce((n, g) => n + g.estimatedCostUsd, 0) };
}
export function partitionUsage(before, final) {
  const original = new Map(before.map(row => [row.id, JSON.stringify(row)]));
  if (original.size !== before.length || new Set(final.map(row => row.id)).size !== final.length) throw Error("Duplicate usage row IDs");
  const current = new Map(final.map(row => [row.id, JSON.stringify(row)]));
  if (before.some(row => current.get(row.id) !== original.get(row.id))) throw Error("Historical usage changed or disappeared");
  return { historical: usageSummary(before), new: usageSummary(final.filter(row => !original.has(row.id))) };
}
export function validateArm({ arm, metrics, initial, final, progress, childExitCode, transport }) {
  const terminal = metrics !== null && TERMINAL_STATUSES.has(metrics.status);
  if (metrics && (metrics.caseId !== arm.caseId || metrics.kind !== "provider_changed_continuation")) throw Error("Continuation metric scope mismatch");
  if (terminal && !final) throw Error("Terminal arm is missing its retained final checkpoint");
  const usage = final ? partitionUsage(initial.usage, final.usage) : { historical: usageSummary(initial.usage), new: null };
  if (metrics && usage.new && ["calls", "modelCalls", "toolCalls", "inputTokens", "outputTokens", "totalTokens"].some(k => metrics.newUsage[k] !== usage.new[k])) throw Error("Persisted usage totals do not match checkpoint rows");
  const last = final || null;
  return { caseId: arm.caseId, status: metrics?.status || "not_terminal", terminal, childExitCode: childExitCode ?? null,
    accepted: false, acceptanceStatus: "requires_independent_semantic_review_and_user_acceptance",
    stage: last?.run.stage || progress?.stage || arm.stage, round: last?.run.round || progress?.round || null,
    originalFailure: arm.originalFailure, historicalModel: metrics?.historicalModel || "deepseek/deepseek-chat", continuedAdapterModel: metrics?.model || null,
    gatewayDeclaredModel: metrics?.gatewayDeclaredModel || null,
    evidenceRecords: metrics?.evidenceRecords ?? last?.counts.ResearchEvidence ?? progress?.evidence ?? null,
    claims: last?.counts.ResearchClaimV3 ?? progress?.claims ?? null, processedBodyChunks: last?.counts.ResearchProcessedEvidenceV3 ?? progress?.processedBodyChunks ?? null,
    retainedSemanticUnitsAtStart: initial.retainedReviews.length, savedSemanticUnits: last?.retainedReviews.length ?? progress?.savedReviewedUnits ?? null,
    tasks: last?.taskStatuses || progress?.tasks || initial.taskStatuses,
    elapsedMs: metrics?.elapsedMs ?? null, newUsage: usage.new, historicalUsage: usage.historical,
    failure: metrics?.failure || null, httpResponses: transport.filter(e => e.phase === "response").reduce((counts, e) => ({ ...counts, [e.httpStatus]: (counts[e.httpStatus] || 0) + 1 }), {}),
    localTransportFailures: transport.filter(e => e.phase === "native_fetch" && e.outcome === "failed").length,
    blindId: metrics?.blindId || null, sufficiency: metrics?.sufficiency || null, opportunity: metrics?.opportunity || null,
    reportPresent: false, blindPacket: null, sourceDatabaseSha256: arm.sourceDatabaseSha256 };
}
export function renderSummary(summary) {
  const lines = [`# Provider-changed continuation: ${summary.batch}`, "", "This is recovery under a changed gateway/model, not a same-configuration fair benchmark. Existing evidence, claims and successful semantic reviews retain their original provenance. Completion is not semantic acceptance.", "", `Runtime: frozen source \`${summary.runtime.sourceSha256}\`; ${summary.runtime.unchanged ? "unchanged" : "HASH MISMATCH"}.`, "", "| Case | Outcome | Stage | New calls / tokens | Historical calls / tokens | Saved semantic units | Child exit |", "|---|---|---|---:|---:|---:|---:|"];
  for (const arm of summary.arms) lines.push(`| ${arm.caseId} | ${arm.status} | ${arm.stage} | ${arm.newUsage ? `${arm.newUsage.calls} / ${arm.newUsage.totalTokens}` : "pending"} | ${arm.historicalUsage.calls} / ${arm.historicalUsage.totalTokens} | ${arm.savedSemanticUnits ?? "unknown"} | ${arm.childExitCode ?? "not closed"} |`);
  lines.push("", `New continuation usage: ${summary.newUsage.calls} calls, ${summary.newUsage.totalTokens} tokens. Estimated cost: ${summary.newUsage.estimatedCostUsd === null ? "unknown (not zero)" : summary.newUsage.estimatedCostUsd}.`, "", "Historical usage is shown once per original arm and is never added to new consumption. Prior harness-failure batches are separate attempts, not discarded samples.", "", "| Prior harness batch | Closed arms | New calls / tokens | Result |", "|---|---:|---:|---|");
  for (const prior of summary.priorHarnessAttempts) lines.push(`| ${prior.batch} | ${prior.closedArms} | ${prior.newUsage.calls} / ${prior.newUsage.totalTokens} | ${prior.status} |`);
  lines.push("", "Transport compatibility: preserve the exact request body and all endpoint/model/secret guards; let native fetch compute Content-Length to avoid the reproduced embedded/external Undici incompatibility. Earlier failed copies and original source databases remain retained.", "", "No model output, HTTP 200, mechanical citation check or child-process exit alone is a quality acceptance. Gateway model naming is the provider's declaration, not independently verified identity.", "");
  return lines.join("\n");
}
export async function buildSummary(batch, priorBatches = [1, 2, 3, 4].map(n => `provider-continuation-20260929-r${n}`)) {
  if (!/^[\w-]+$/.test(batch || "")) throw Error("Simple batch identifier required");
  const folder = path.join(home, batch), manifest = await parse(path.join(folder, "manifest.json"));
  if (manifest.kind !== "provider_changed_continuation" || manifest.sourceBatch !== SOURCE_BATCH || manifest.frozenSourceSha256 !== FROZEN_SHA) throw Error("Unexpected continuation lineage");
  const children = await optional(path.join(folder, "child-results.json"));
  const arms = [];
  for (const arm of manifest.arms) {
    const directory = path.join(folder, arm.directory);
    const [metrics, initial, final, progress, transport] = await Promise.all([optional(path.join(directory, "metrics.json")), parse(path.join(directory, "original-checkpoint.json")), optional(path.join(directory, "final-checkpoint.json")), optional(path.join(directory, "progress.json")), optional(path.join(directory, "transport-diagnostics.json"))]);
    const result = validateArm({ arm, metrics, initial, final, progress, transport: transport || [], childExitCode: children?.results.find(c => c.caseId === arm.caseId)?.exitCode });
    const originalHash = await fileHash(path.join(home, SOURCE_BATCH, `${arm.caseId}-engine3`, "research.db"));
    result.originalUnchanged = originalHash === SOURCES[arm.caseId].hash && originalHash === arm.sourceDatabaseSha256;
    if (!result.originalUnchanged) throw Error("Original source database changed");
    if (result.blindId) {
      const file = path.join(directory, `blind-${result.blindId}.json`), packet = await parse(file);
      result.blindPacket = path.relative(root, file).replaceAll("\\", "/"); result.reportPresent = Boolean(packet.report?.trim());
    }
    arms.push(result);
  }
  const priorHarnessAttempts = [];
  for (const name of priorBatches.filter(n => n !== batch)) {
    if (!/^[\w-]+$/.test(name)) throw Error("Invalid prior batch");
    const directory = path.join(home, name), prior = await optional(path.join(directory, "manifest.json")); if (!prior) continue;
    const children = await optional(path.join(directory, "child-results.json")); const usages = [], outcomes = [];
    for (const arm of prior.arms) {
      const metrics = await optional(path.join(directory, arm.directory, "metrics.json"));
      if (metrics) {
        const rows = await parse(path.join(directory, arm.directory, "new-usage.json"));
        const usage = usageSummary(rows);
        if (usage.calls !== metrics.newUsage.calls || usage.totalTokens !== metrics.newUsage.totalTokens) throw Error("Prior attempt usage totals mismatch");
        usages.push(usage); outcomes.push(metrics.status);
      }
    }
    priorHarnessAttempts.push({ batch: name, closedArms: children?.results.length || 0, newUsage: sumUsage(usages), status: outcomes.length === prior.arms.length && outcomes.every(s => s === "failed_not_accepted") ? "all_failed_retained_not_accepted" : "inspect_individual_outcomes" });
  }
  const frozen = await sourceDigest(FROZEN_ROOT);
  if (frozen !== FROZEN_SHA) throw Error("Frozen runtime changed");
  const execution = await optional(path.join(folder, "execution-exclusive.json"));
  const finalChildAt = children?.results.length === arms.length ? (await stat(path.join(folder, "child-results.json"))).mtime.toISOString() : null;
  return { batch, kind: manifest.kind, generatedAt: new Date().toISOString(), terminal: arms.every(a => a.terminal) && children?.results.length === arms.length, fairSameConfigurationComparison: false,
    runtime: { sourceSha256: frozen, unchanged: true }, gateway: manifest.target,
    timings: { executionStartedAt: execution?.startedAt || null, finalChildResultsSavedAt: finalChildAt, note: "Arm elapsed sums are not wall-clock time; artifact timestamp is not process exit proof" },
    parentExitZeroIsNotAcceptance: true, arms, newUsage: sumUsage(arms.flatMap(a => a.newUsage ? [a.newUsage] : [])), historicalUsageOncePerArm: sumUsage(arms.map(a => a.historicalUsage)), priorHarnessAttempts };
}
export async function main(args = process.argv.slice(2)) {
  const value = name => args.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3);
  const batch = value("batch"), label = value("label") || batch;
  const summary = await buildSummary(batch);
  if (args.includes("--write")) {
    if (!summary.terminal) throw Error("Only final closed-arm summaries may be written");
    if (!/^[\w-]+$/.test(label || "")) throw Error("Simple output label required");
    const base = path.join(root, "docs/benchmark-v07", label + "-summary");
    await writeNew(base + ".json", summary);
    const { writeFile } = await import("node:fs/promises"); await writeFile(base + ".md", renderSummary(summary), { flag: "wx" });
    console.log(JSON.stringify({ status: "written", json: base + ".json", markdown: base + ".md" }));
  } else console.log(JSON.stringify({ batch, terminal: summary.terminal, arms: summary.arms.map(a => ({ caseId: a.caseId, status: a.status, newUsage: a.newUsage })), newUsage: summary.newUsage }));
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(error => { console.error(error.message); process.exitCode = 1; });
