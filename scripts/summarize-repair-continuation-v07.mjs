/** Read-only accounting for repaired-runtime continuations; never runs or resumes research. */
import { readFile, writeFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { root, home, REPAIR_SOURCE, readRepairSource, verifyRepairRuntime } from "./repair-provider-continuation-v07.mjs";
import { inspectDatabase, assertRetained, fileHash } from "./continue-benchmark-v07.mjs";
import { TERMINAL_STATUSES, partitionUsage, usageSummary, sumUsage } from "./summarize-provider-continuation-v07.mjs";
import { writeNew } from "./replay-evaluation-v07.mjs";
const parse = async file => JSON.parse(await readFile(file, "utf8"));
const optional = file => parse(file).catch(error => { if (error.code === "ENOENT") return null; throw error; });
export const REPAIR_KIND = "repaired_runtime_provider_changed_continuation";
export function repairAccounting({ metrics, initial, final, originalBase }) {
  const r5 = partitionUsage(originalBase.usage, initial.usage);
  const current = final ? partitionUsage(initial.usage, final.usage) : null;
  if (metrics && (metrics.kind !== REPAIR_KIND || !final)) throw Error("Repair terminal metric scope/checkpoint mismatch");
  if (metrics && ["calls", "modelCalls", "toolCalls", "inputTokens", "outputTokens", "totalTokens"].some(key => metrics.newUsage[key] !== current.new[key])) throw Error("Repair new usage does not match row-ID partition");
  if (metrics && ["calls", "modelCalls", "toolCalls", "inputTokens", "outputTokens", "totalTokens"].some(key => metrics.historicalUsage[key] !== current.historical[key])) throw Error("Repair history does not match retained usage rows");
  return { originalBase: r5.historical, r5Additional: r5.new, historicalCopiedTotal: usageSummary(initial.usage), repairAdditional: current?.new || null };
}
export function assertWritableSummary(summary) {
  if (!summary.terminal || !summary.integrity.runtimeVerified || !summary.arms.every(a => a.sourceR5Verified && a.childClosed && a.finalDatabaseVerified)) throw Error("Cannot write a final summary before all child and integrity checks complete");
}
export function renderRepairSummary(summary) {
  const lines = [`# Repaired-runtime continuation: ${summary.batch}`, "", "This is a repaired-code continuation with mixed historical model/provider provenance and shared root dependencies. It is not an independently installed or same-configuration fair comparison. Completion does not imply semantic acceptance.", "", `Frozen source: \`${summary.runtime.sourceSha256}\`. Retained semantic module: \`${summary.runtime.semanticModuleSha256}\`. Source batch: \`${summary.sourceBatch}\`.`, "", "| Case | Outcome | Stage | New calls / tokens | r5 calls / tokens | Retained / final review units | Child exit |", "|---|---|---|---:|---:|---:|---:|"];
  for (const arm of summary.arms) lines.push(`| ${arm.caseId} | ${arm.status} | ${arm.stage} | ${arm.accounting.repairAdditional ? `${arm.accounting.repairAdditional.calls} / ${arm.accounting.repairAdditional.totalTokens}` : "pending"} | ${arm.accounting.r5Additional.calls} / ${arm.accounting.r5Additional.totalTokens} | ${arm.initialReviewUnits} / ${arm.finalReviewUnits ?? "pending"} | ${arm.childExitCode ?? "not closed"} |`);
  lines.push("", `New repaired-run consumption: ${summary.accounting.repairAdditional.calls} calls / ${summary.accounting.repairAdditional.totalTokens} tokens. Cost: ${summary.accounting.repairAdditional.estimatedCostUsd === null ? "unknown, not zero" : summary.accounting.repairAdditional.estimatedCostUsd}.`, "", `Copied history is separate: original pre-r5 ${summary.accounting.originalBase.calls} calls / ${summary.accounting.originalBase.totalTokens} tokens; r5 additional ${summary.accounting.r5Additional.calls} calls / ${summary.accounting.r5Additional.totalTokens} tokens. These rows are not charged again as new work. Prior r1–r4 transport attempts remain recorded in the earlier provider-continuation summary, not silently substituted or erased.`, "", "Integrity: r5 source database/metrics/final-checkpoint hashes verified; repaired snapshot source/schema/lock and shared dependency fingerprints verified. Successful semantic reviews retain their recorded provenance. A parent exit of zero means orchestration closed its children, not acceptance.", "", "No raw source text, model prompt, credentials, headers or SDK response bodies are included in this summary. Report packets, when present, still need semantic citation and conclusion review. Gateway model identity remains a provider declaration, not independently verified.", "");
  return lines.join("\n");
}
export async function buildRepairSummary(batch) {
  if (!/^[\w-]+$/.test(batch || "")) throw Error("Simple batch identifier required");
  const folder = path.join(home, batch), manifest = await parse(path.join(folder, "manifest.json"));
  if (manifest.kind !== REPAIR_KIND || manifest.sourceBatch !== REPAIR_SOURCE) throw Error("Unsupported repaired lineage");
  await verifyRepairRuntime(manifest);
  const children = await optional(path.join(folder, "child-results.json"));
  if (children && children.kind !== REPAIR_KIND) throw Error("Child manifest kind mismatch");
  const arms = [];
  for (const arm of manifest.arms) {
    const source = await readRepairSource(arm.caseId, arm.sourceHashes), directory = path.join(folder, arm.directory);
    const [metrics, initial, final, progress, transport, originalBase] = await Promise.all([optional(path.join(directory, "metrics.json")), parse(path.join(directory, "original-checkpoint.json")), optional(path.join(directory, "final-checkpoint.json")), optional(path.join(directory, "progress.json")), optional(path.join(directory, "transport-diagnostics.json")), parse(path.join(home, REPAIR_SOURCE, `${arm.caseId}-engine3`, "original-checkpoint.json"))]);
    if (JSON.stringify(initial) !== JSON.stringify(source.checkpoint)) throw Error("Copied source checkpoint diverged");
    if (metrics && (metrics.caseId !== arm.caseId || metrics.frozenSourceSha256 !== manifest.sourceSha256 || metrics.semanticModuleSha256 !== manifest.semanticModuleSha256)) throw Error("Repair metric runtime/case mismatch");
    const child = children?.results.find(c => c.caseId === arm.caseId), terminal = Boolean(metrics && TERMINAL_STATUSES.has(metrics.status)), childClosed = child?.exitCode !== null && child?.exitCode !== undefined;
    let finalDatabaseVerified = false, finalDatabaseSha256 = null;
    if (terminal && childClosed) {
      const current = inspectDatabase(path.join(directory, "research.db"));
      if (JSON.stringify(final) !== JSON.stringify(current)) throw Error("Final repaired checkpoint does not match database");
      assertRetained(initial, current); finalDatabaseVerified = true; finalDatabaseSha256 = await fileHash(path.join(directory, "research.db"));
    }
    const accounting = repairAccounting({ metrics, initial, final, originalBase });
    let reportPresent = false, blindPacket = null;
    if (metrics?.blindId) {
      if (!/^[a-f0-9]{12}$/.test(metrics.blindId)) throw Error("Invalid blind packet identifier");
      const file = path.join(directory, `blind-${metrics.blindId}.json`), packet = await parse(file);
      reportPresent = Boolean(packet.report?.trim()); blindPacket = path.relative(root, file).replaceAll("\\", "/");
    }
    arms.push({ caseId: arm.caseId, status: metrics?.status || "not_terminal", terminal, childClosed, childExitCode: child?.exitCode ?? null, stage: final?.run.stage || progress?.stage || arm.stage,
      round: final?.run.round || progress?.round || null, evidenceRecords: metrics?.evidenceRecords ?? progress?.counts?.ResearchEvidence ?? null,
      initialReviewUnits: initial.retainedReviews.length, finalReviewUnits: final?.retainedReviews.length ?? progress?.savedReviewUnits ?? null,
      accounting, failure: metrics?.failure || null, elapsedMs: metrics?.elapsedMs ?? null, sufficiency: metrics?.sufficiency || null, opportunity: metrics?.opportunity || null,
      httpResponses: (transport || []).filter(t => t.phase === "response").reduce((counts, t) => ({ ...counts, [t.httpStatus]: (counts[t.httpStatus] || 0) + 1 }), {}),
      sourceR5Hashes: arm.sourceHashes, sourceR5Verified: true, finalDatabaseVerified, finalDatabaseSha256, reportPresent, blindPacket, accepted: false, acceptanceStatus: "not_established_by_this_accounting_tool" });
  }
  const execution = await optional(path.join(folder, "execution-exclusive.json"));
  const allClosed = arms.every(a => a.terminal && a.childClosed);
  return { batch, kind: REPAIR_KIND, sourceBatch: REPAIR_SOURCE, generatedAt: new Date().toISOString(), terminal: allClosed, fairSameConfigurationComparison: false, independentlyInstalledDependencies: false,
    runtime: { sourceSha256: manifest.sourceSha256, semanticModuleSha256: manifest.semanticModuleSha256, snapshotFiles: manifest.snapshotFiles, sharedDependencyFingerprint: manifest.dependencies }, gateway: manifest.target,
    integrity: { runtimeVerified: true, sourcesVerified: true }, timing: { executionStartedAt: execution?.startedAt || null, finalChildRecordAt: allClosed ? (await stat(path.join(folder, "child-results.json"))).mtime.toISOString() : null, note: "Arm durations are not summed as wall-clock time; artifact timestamp is not proof of parent process exit" },
    arms, accountingScope: allClosed ? "All closed arms; historical and new rows partitioned" : "Preview counts only finalized repair arms; pending-arm consumption is unavailable here, not zero", accounting: { originalBase: sumUsage(arms.map(a => a.accounting.originalBase)), r5Additional: sumUsage(arms.map(a => a.accounting.r5Additional)), historicalCopiedTotal: sumUsage(arms.map(a => a.accounting.historicalCopiedTotal)), repairAdditional: sumUsage(arms.flatMap(a => a.accounting.repairAdditional ? [a.accounting.repairAdditional] : [])) }, parentExitZeroIsNotAcceptance: true };
}
export async function main(args = process.argv.slice(2)) {
  const value = name => args.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3), batch = value("batch"), label = value("label") || batch;
  const summary = await buildRepairSummary(batch);
  if (args.includes("--write")) {
    assertWritableSummary(summary); if (!/^[\w-]+$/.test(label || "")) throw Error("Simple output label required");
    const base = path.join(root, "docs/benchmark-v07", label + "-summary");
    await writeNew(base + ".json", summary); await writeFile(base + ".md", renderRepairSummary(summary), { flag: "wx" });
    console.log(JSON.stringify({ status: "written_new_summary", json: base + ".json", markdown: base + ".md" }));
  } else console.log(JSON.stringify({ batch, terminal: summary.terminal, runtimeVerified: summary.integrity.runtimeVerified, accountingScope: summary.accountingScope, arms: summary.arms.map(a => ({ caseId: a.caseId, status: a.status, childClosed: a.childClosed, newUsage: a.accounting.repairAdditional })), accounting: summary.accounting }));
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(error => { console.error(error.message); process.exitCode = 1; });
