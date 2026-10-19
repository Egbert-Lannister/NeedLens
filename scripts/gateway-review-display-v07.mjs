/** Explicit offline editorial projection; never relabels a failed model response as accepted. */
import { readFile, writeFile, mkdir, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ROOT, sha256 } from "./gateway-report-review-v07.mjs";
import { verifyJsonCompat } from "./gateway-opposition-json-compat-v07.mjs";
import { decodeReview, renderResult } from "./gateway-chunked-review-v07.mjs";
import { validateOppositionAudit } from "./gateway-opposition-audit-contract-v07.mjs";
import { validateAggregateOutput } from "./gateway-chunked-contract-v07.mjs";

export const BATCH = "gateway-luna-reviewed-display-20261004-r1";
const ensure = (value, code) => { if (!value) throw Object.assign(new Error(code), { code }); };
const bytesOf = value => Buffer.from(JSON.stringify(value, null, 2) + "\n");

/** Only one cross-field reference already registered in the OTHER target may be omitted.
 * Unknown corpus refs, duplicate rationales and a resulting empty field fail closed.
 * Raw model output stays failed; this creates a separately disclosed editorial draft.
 */
export function projectRegisteredOpposition(reply, context) {
  const projected = JSON.parse(JSON.stringify(reply)), omissions = [];
  ensure(Array.isArray(projected.hypotheses) && projected.hypotheses.length === 2, "DISPLAY_ROLE_OUTPUT_INVALID");
  const all = new Set(context.modelContext.hypotheses.flatMap(h => h.allowedRefs));
  for (const item of projected.hypotheses) {
    const target = context.modelContext.hypotheses.find(h => h.hypothesisId === item.hypothesisId);
    ensure(target && Array.isArray(item.opposeRefs) && Array.isArray(item.rationales), "DISPLAY_ROLE_OUTPUT_INVALID");
    const removed = item.opposeRefs.filter(ref => !target.allowedRefs.includes(ref));
    ensure(removed.every(ref => all.has(ref)), "DISPLAY_UNKNOWN_REFERENCE_NOT_PRUNABLE");
    for (const ref of removed) omissions.push({ hypothesisId: item.hypothesisId, ref, reason: "Registered in the other hypothesis only; omitted from this field. Original model response remains failed and reference is retained in its authorized field." });
    item.opposeRefs = item.opposeRefs.filter(ref => target.allowedRefs.includes(ref));
    item.rationales = item.rationales.filter(r => !removed.includes(r.ref));
    ensure(item.opposeRefs.length > 0, "DISPLAY_NO_REGISTERED_OPPOSITION_REMAINS");
  }
  ensure(omissions.length === 1, "DISPLAY_EXPECTED_SINGLE_CROSS_FIELD_REFERENCE");
  return { projected, omissions };
}

export async function buildDisplay({ workspaceRoot = ROOT } = {}) {
  const frozen = await verifyJsonCompat(workspaceRoot), resultBytes = await readFile(path.join(frozen.destination, "result.json")), result = JSON.parse(resultBytes);
  ensure(result.status === "failed" && result.code === "OPPOSITION_AUDIT_INVALID_OR_WRONG_ROLE_CANDIDATE_REF" && result.httpStatus === 200 && result.inputsUnchanged && result.requestSha256 === sha256(frozen.requestBytes) && Number.isInteger(result.attempt) && result.attempt >= 1 && result.attempt <= 3, "DISPLAY_EXPECTED_FAILED_ROLE_RESPONSE");
  const response = await readFile(path.join(frozen.destination, `attempt-${result.attempt}.response.json`));
  ensure(sha256(response) === result.responseSha256, "DISPLAY_RESPONSE_CHANGED");
  const raw = decodeReview(response, value => value).rawOutput;
  const { projected, omissions } = projectRegisteredOpposition(raw, frozen.built.context);
  const output = validateAggregateOutput(validateOppositionAudit(projected, frozen.accepted, frozen.built.context, frozen.prior.aggregate.registry), frozen.prior.aggregate.context, frozen.prior.aggregate.registry);
  const sourceSummary = (await readdir(frozen.destination)).filter(f => /^summary-.*\.json$/.test(f)).sort().at(-1);
  ensure(sourceSummary, "DISPLAY_SOURCE_ACCOUNTING_MISSING");
  const accountingBytes = await readFile(path.join(frozen.destination, sourceSummary)), accounting = JSON.parse(accountingBytes);
  const dependencies = { sourceResultSha256: sha256(resultBytes), sourceResponseSha256: sha256(response), sourceAccountingSha256: sha256(accountingBytes), sourceManifestSha256: frozen.manifestSha256,
    projectionScriptSha256: sha256(await readFile(path.join(workspaceRoot, "scripts/gateway-review-display-v07.mjs"))) };
  const destination = path.join(path.dirname(frozen.destination), BATCH);
  const review = { batch: BATCH, finishedAt: new Date().toISOString(), dependencies, shards: frozen.prior.records,
    aggregate: { status: "validated", output, sourceModelStatus: "failed", modelOutputAcceptedUnmodified: false },
    schemaAndReferencesValid: true, qualityAcceptance: false, fullAgentAcceptance: false, userConfirmed: false,
    intervention: { actor: "Codex engineering/editorial review (AI, not human)", mode: "offline_projection", networkCalls: 0, omissions, appliedRoleAudit: projected,
      disclosure: "The gateway role response failed its per-field allowlist. This draft omits one extra cross-field reference, keeps all other registered model-selected opposition references, and does not rewrite any conclusion, verdict, finding assessment or unknown. Original failed responses and prior drafts remain unchanged." },
    usage: accounting.usage };
  try { await mkdir(destination); }
  catch (error) {
    if (error.code !== "EEXIST") throw error;
    const existing = JSON.parse(await readFile(path.join(destination, "display.json")));
    ensure(JSON.stringify(existing.dependencies) === JSON.stringify(dependencies) && JSON.stringify(existing.aggregate.output) === JSON.stringify(output), "DISPLAY_EXISTING_DRAFT_CHANGED");
    return { ...existing, reportFile: path.join(destination, "display.md"), destination };
  }
  const disclosure = "> 展示稿经 Codex 做了显式的本地引用整理（AI 工程复核，不是人工验收）：网关原角色核对响应未通过逐栏候选校验；仅删除 h6 中额外跨栏引用 p127-0，该材料仍在 h3/h4 保留。其余模型选中的反证原样保留，所有结论、49 项问题处置和未知项未改。旧响应仍为失败，不倒填为通过。本稿尚未由用户确认，也不是全链路 Agent 验收通过。\n\n";
  const report = disclosure + renderResult(review, frozen.prior.prior.parent.packet).replace(/!\[/g, "\\!\\[");
  await writeFile(path.join(destination, "display.json"), bytesOf(review), { flag: "wx" });
  await writeFile(path.join(destination, "display.md"), report, { flag: "wx" });
  return { ...review, reportFile: path.join(destination, "display.md"), destination };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    ensure(process.argv.length === 2, "DISPLAY_TAKES_NO_NETWORK_FLAGS");
    const result = await buildDisplay(); console.log(JSON.stringify({ batch: BATCH, reportFile: result.reportFile, verdict: result.aggregate.output.verdict, networkCalls: 0, editorialProjection: true, sourceModelStatus: result.aggregate.sourceModelStatus, usage: result.usage }));
  } catch (error) { console.error(/^[A-Z][A-Z0-9_]+$/.test(error?.code || "") ? error.code : "DISPLAY_BUILD_FAILED"); process.exitCode = 1; }
}
