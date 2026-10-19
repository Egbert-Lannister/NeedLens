/** Resumable public-corpus acceptance harness. Never mutates the application DB. */
import { mkdir, readFile, writeFile, rmdir, readdir, realpath } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ROOT, SOURCE, SOURCE_SHA256, MODEL, BASE_URL, sha256, parseCredentials, assertNoSecret, usageSummary } from "./gateway-report-review-v07.mjs";
import { attemptRequest, shouldRetry, backoffMs, RETRY_POLICY } from "./gateway-retry-transport-v07.mjs";
import { prepareShards, buildShardRequest, validateShardOutput, buildAggregateRequest, validateAggregateOutput } from "./gateway-chunked-contract-v07.mjs";

export const BATCH = "gateway-luna-chunked-review-20261004-r1";
const BENCH = "prisma/backups/verification/bench-v07";
const DEPENDENCIES = ["gateway-report-review-v07.mjs", "gateway-retry-transport-v07.mjs", "gateway-chunked-contract-v07.mjs", "gateway-chunked-review-v07.mjs"].map(x => `scripts/${x}`);
const ensure = (value, code) => { if (!value) throw Object.assign(new Error(code), { code }); };
const jsonBytes = value => Buffer.from(JSON.stringify(value, null, 2) + "\n");
const writeOnce = (file, bytes) => writeFile(file, bytes, { flag: "wx" });
const readJson = async file => JSON.parse(await readFile(file, "utf8"));
const safeCode = error => /^[A-Z][A-Z0-9_]+$/.test(error?.code || "") ? error.code : "LOCAL_VALIDATION_OR_IO_FAILED";
const exists = async file => { try { await readFile(file); return true; } catch (error) { if (error.code === "ENOENT") return false; throw error; } };
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

async function frozenInputs(workspaceRoot) {
  const bytes = await readFile(path.join(workspaceRoot, SOURCE));
  ensure(sha256(bytes) === SOURCE_SHA256, "SOURCE_PACKET_CHANGED");
  const packet = JSON.parse(bytes);
  const dependencies = Object.fromEntries(await Promise.all(DEPENDENCIES.map(async file => [file, sha256(await readFile(path.join(workspaceRoot, file)))])));
  const units = prepareShards(packet).map(shard => ({ id: shard.id, ...buildShardRequest(shard, packet) }));
  return { packet, dependencies, units };
}

async function destinationFor(workspaceRoot) {
  const expected = path.resolve(workspaceRoot, BENCH);
  ensure((await realpath(expected)).toLowerCase() === expected.toLowerCase(), "BENCH_PATH_ALIAS_NOT_ALLOWED");
  const destination = path.join(expected, BATCH);
  try { ensure((await realpath(destination)).toLowerCase() === destination.toLowerCase(), "BATCH_PATH_ALIAS_NOT_ALLOWED"); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
  return destination;
}

export async function prepareBatch(workspaceRoot = ROOT) {
  const input = await frozenInputs(workspaceRoot), destination = await destinationFor(workspaceRoot);
  await mkdir(destination);
  const manifest = {
    version: 1, batch: BATCH, preparedAt: new Date().toISOString(), source: SOURCE, sourceSha256: SOURCE_SHA256,
    dependencies: input.dependencies, node: process.version, endpoint: `${BASE_URL}/chat/completions`, model: MODEL,
    retryPolicy: RETRY_POLICY, concurrency: 2, units: input.units.map(u => ({ id: u.id, bytes: u.bytes.length, sha256: sha256(u.bytes) })),
    originalCount: input.packet.evidence.length, totalOriginalCharacters: input.packet.evidence.reduce((n, e) => n + e.text.length, 0),
    scope: "Same authorized public corpus, six partial reviews plus synthesis; no new research, no business DB writes. All originals included across shards, no original truncation. Coverage remains model self-report.",
    authorization: "User: 自动重试啊 继续 改好 我要看效果; continuation of explicitly authorized public research package via sytokens.cn/gpt-6-luna.",
    maxPhysicalCalls: 21, price: null, underlyingModelIdentityVerified: false, fullAgentAcceptance: false,
  };
  for (const unit of input.units) {
    const dir = path.join(destination, unit.id); await mkdir(dir);
    await writeOnce(path.join(dir, "request.json"), unit.bytes);
  }
  await writeOnce(path.join(destination, "manifest.json"), jsonBytes(manifest));
  return { destination, manifest };
}

export async function verifyBatch(workspaceRoot = ROOT) {
  const input = await frozenInputs(workspaceRoot), destination = await destinationFor(workspaceRoot);
  const manifestBytes = await readFile(path.join(destination, "manifest.json")), manifest = JSON.parse(manifestBytes);
  ensure(manifest.batch === BATCH && manifest.sourceSha256 === SOURCE_SHA256 && manifest.model === MODEL && manifest.endpoint === `${BASE_URL}/chat/completions`, "FROZEN_TARGET_CHANGED");
  ensure(JSON.stringify(manifest.dependencies) === JSON.stringify(input.dependencies) && manifest.node === process.version, "FROZEN_DEPENDENCY_CHANGED");
  ensure(JSON.stringify(manifest.retryPolicy) === JSON.stringify(RETRY_POLICY) && manifest.concurrency === 2 && manifest.maxPhysicalCalls === 21, "FROZEN_POLICY_CHANGED");
  ensure(manifest.units.length === input.units.length, "FROZEN_UNITS_CHANGED");
  for (const [index, unit] of input.units.entries()) {
    const saved = await readFile(path.join(destination, unit.id, "request.json")), recorded = manifest.units[index];
    ensure(saved.equals(unit.bytes) && recorded.id === unit.id && recorded.sha256 === sha256(saved) && recorded.bytes === saved.length, "FROZEN_REQUEST_CHANGED");
  }
  return { ...input, destination, manifest, manifestSha256: sha256(manifestBytes) };
}

export function decodeReview(bytes, validator) {
  let envelope; try { envelope = JSON.parse(bytes); } catch { ensure(false, "RESPONSE_INVALID_JSON"); }
  ensure(envelope.model === MODEL, "RESPONSE_MODEL_MISMATCH");
  ensure(envelope.choices?.length === 1 && envelope.choices[0].finish_reason === "stop" && typeof envelope.choices[0].message?.content === "string", "RESPONSE_CONTENT_OR_FINISH_INVALID");
  let value; try { value = JSON.parse(envelope.choices[0].message.content); } catch { ensure(false, "REVIEW_INVALID_JSON"); }
  return { output: validator(value), rawOutput: value, usage: usageSummary(envelope), reportedModel: envelope.model };
}

/** Exactly three physical slots; every start/response/failure is append-only. */
export async function executeUnit({ dir, unit, credentials, validator, verifyIntegrity, emit = () => {}, request = attemptRequest, sleep = pause, random = Math.random }) {
  assertNoSecret(unit.bytes, credentials.apiKey);
  await verifyIntegrity();
  async function verifySaved(result) {
    ensure(result.requestSha256 === sha256(unit.bytes), "RESUME_REQUEST_CHANGED");
    ensure(Number.isInteger(result.attempt) && result.attempt >= 1 && result.attempt <= 3 && ["validated", "failed"].includes(result.status), "RESUME_ATTEMPT_INVALID");
    if (result.responseSha256) {
      const bytes = await readFile(path.join(dir, `attempt-${result.attempt}.response.json`));
      assertNoSecret(bytes, credentials.apiKey);
      ensure(sha256(bytes) === result.responseSha256, "RESUME_RESPONSE_CHANGED");
      if (result.status === "validated") {
        const decoded = decodeReview(bytes, validator);
        ensure(result.inputsUnchanged === true && JSON.stringify(decoded.output) === JSON.stringify(result.output), "RESUME_OUTPUT_CHANGED");
      }
    } else ensure(result.status !== "validated", "RESUME_RESPONSE_MISSING");
    if (result.retryScheduled) ensure(result.inputsUnchanged === true && shouldRetry({ ok: false, code: result.code, httpStatus: result.httpStatus }, result.attempt), "RESUME_RETRY_NOT_ALLOWED");
  }
  const resultFile = path.join(dir, "result.json");
  if (await exists(resultFile)) {
    const result = await readJson(resultFile);
    await verifySaved(result);
    emit({ unit: unit.id, status: "resumed", outcome: result.status }); return result;
  }
  let last;
  for (let attempt = 1; attempt <= RETRY_POLICY.maxAttempts; attempt++) {
    const prefix = path.join(dir, `attempt-${attempt}`);
    if (await exists(`${prefix}.start.json`)) {
      // Do not guess whether an interrupted gateway call ran or billed. Keep its slot consumed.
      if (!await exists(`${prefix}.result.json`)) throw Object.assign(new Error("INTERRUPTED_ATTEMPT_REQUIRES_RECONCILIATION"), { code: "INTERRUPTED_ATTEMPT_REQUIRES_RECONCILIATION" });
      const previous = await readJson(`${prefix}.result.json`);
      await verifySaved(previous);
      ensure(previous.attempt === attempt, "RESUME_ATTEMPT_INVALID");
      last = previous;
      if (previous.status === "validated" || !previous.retryScheduled) break;
      const remaining = Math.max(0, Date.parse(previous.retryNotBefore) - Date.now());
      ensure(Number.isFinite(remaining), "RESUME_BACKOFF_MISSING");
      if (remaining) await sleep(remaining);
      continue;
    }
    await verifyIntegrity();
    const startedAt = new Date().toISOString(), requestSha256 = sha256(unit.bytes);
    await writeOnce(`${prefix}.start.json`, jsonBytes({ startedAt, requestSha256, model: MODEL, attempt }));
    emit({ unit: unit.id, attempt, status: "requesting", bytes: unit.bytes.length });
    const response = await request({ requestBytes: unit.bytes, credentials, onHeaders: async headers => {
      await writeOnce(`${prefix}.headers.json`, jsonBytes({ ...headers, at: new Date().toISOString() }));
      emit({ unit: unit.id, attempt, status: "headers", ...headers });
    } });
    last = { unit: unit.id, attempt, startedAt, finishedAt: new Date().toISOString(), requestSha256,
      durationMs: response.durationMs, httpStatus: response.httpStatus, status: "failed", code: response.code ?? null,
      usage: response.usage ?? usageSummary(null), reportedModel: null, inputsUnchanged: false,
      coverageIsModelSelfReport: true, underlyingModelIdentityVerified: false, fullAgentAcceptance: false };
    if (response.bytes) {
      assertNoSecret(response.bytes, credentials.apiKey);
      await writeOnce(`${prefix}.response.json`, response.bytes);
      last.responseSha256 = sha256(response.bytes);
    }
    try {
      await verifyIntegrity(); last.inputsUnchanged = true;
      if (response.ok) {
        const decoded = decodeReview(response.bytes, validator);
        Object.assign(last, decoded, { status: "validated", code: null });
      }
    } catch (error) { last.code = safeCode(error); }
    const retry = last.inputsUnchanged && last.status !== "validated" && shouldRetry(response, attempt);
    last.retryScheduled = retry;
    if (retry) {
      last.backoffMs = backoffMs(response, attempt, random);
      last.retryNotBefore = new Date(Date.now() + last.backoffMs).toISOString();
    }
    await writeOnce(`${prefix}.result.json`, jsonBytes(last));
    emit({ unit: unit.id, attempt, status: last.status, code: last.code, httpStatus: last.httpStatus, usage: last.usage, retryInMs: last.backoffMs ?? null });
    if (!retry) break;
    await sleep(last.backoffMs);
  }
  ensure(last, "NO_ATTEMPT_RESULT");
  await writeOnce(resultFile, jsonBytes(last));
  return last;
}

export function summarizeUsage(attempts) {
  const fields = ["promptTokens", "completionTokens", "totalTokens", "reasoningTokens"];
  return { physicalCalls: attempts.length, unknownUsageCalls: attempts.filter(a => a.usage?.totalTokens == null).length,
    knownReportedTokens: Object.fromEntries(fields.map(key => [key, attempts.reduce((sum, a) => sum + (a.usage?.[key] ?? 0), 0)])),
    allCallsUsageKnown: attempts.every(a => a.usage?.totalTokens != null), pricing: "unknown", cost: null,
    note: "Known subtotals exclude unknown calls; a client timeout does not prove no provider processing or charge." };
}

const plain = value => String(value ?? "").replace(/</g, "&lt;").replace(/>/g, "&gt;");
function quoteLines(quotes = []) {
  return quotes.map(q => {
    const m = q.metadata;
    let provenance = "";
    if (m) {
      const url = m.canonicalUrl ?? m.url;
      let safeUrl = null; try { const u = new URL(url); if (["http:", "https:"].includes(u.protocol)) safeUrl = u.href.replace(/[()]/g, c => c === "(" ? "%28" : "%29"); } catch { /* unlinked */ }
      provenance = `\n\n  来源：${plain(m.sourceId)}；类型：${plain(m.kind)}；作者字段：${plain(m.author ?? "未知")}（身份未核验）；发布时间：${plain(m.publishedAt ?? "未知")}；采集时间：${plain(m.retrievedAt ?? "未知")}；完整度：${plain(m.completeness ?? "未知")}。${safeUrl ? ` [查看原网址](${safeUrl})` : ""}`;
    }
    return `- **${plain(q.ref ?? q.evidenceId)}** (${plain(q.evidenceId ?? "")})${provenance}\n\n${plain(q.quote ?? q.text).split(/\r?\n/).map(line => `  > ${line}`).join("\n")}`;
  }).join("\n\n");
}
export function renderResult(result, packet) {
  const aggregate = result.aggregate?.output;
  let out = `# gpt-6-luna 分批复核与纠错草稿\n\n生成时间：${result.finishedAt}（UTC）。网关：sytokens.cn；响应声明模型：gpt-6-luna，底层身份未独立认证。\n\n`;
  out += `范围：封存消费产品研究的 195 条公开材料、6 个假设及旧报告主文。不是当前 Agent 全链路重跑；没有写回原研究结论。模型复核不是人工验收。\n\n`;
  out += `已完成分批：${result.shards.filter(s => s.status === "validated").length}/6；实际调用 ${result.usage.physicalCalls} 次；已知 token 小计 ${result.usage.knownReportedTokens.totalTokens}；用量未知调用 ${result.usage.unknownUsageCalls} 次；费用未知。\n\n`;
  if (!aggregate) return out + `汇总尚未完成：${plain(result.code ?? "某分批未通过结构／引用检查")}。失败记录保留，不宣称质量通过。\n`;
  out += `## 旧报告的复核结论\n\n**${plain(aggregate.verdict)}**\n\n${plain(aggregate.summary)}\n\n`;
  out += `## 可供确认的纠错草稿（未验证产品机会）\n\n以下为对固定语料的重新归纳，不替代用户确认，也不是已验证 MVP／付费结论。\n\n`;
  for (const h of aggregate.hypotheses) {
    const hypothesis = packet.hypotheses.find(x => x.id === h.hypothesisId);
    out += `### ${plain(h.hypothesisId)} · ${plain(hypothesis?.statement ?? hypothesis?.question ?? hypothesis?.title ?? "")}\n\n判断：${plain(h.judgment)}\n\n${plain(h.conclusion)}\n\n`;
    out += `支持片段：${plain((h.supportRefs ?? []).join(", ")) || "无"}；反对片段：${plain((h.opposeRefs ?? []).join(", ")) || "无"}；背景片段：${plain((h.contextRefs ?? []).join(", ")) || "无"}。\n\n`;
    out += quoteLines(h.evidenceQuotes) + "\n\n";
    if (h.unknowns?.length) out += `待验证：\n\n${h.unknowns.map(x => `- ${plain(x)}`).join("\n")}\n\n`;
  }
  out += `## 分市场限制\n\n`;
  for (const m of aggregate.marketDifferences) out += `### ${plain(m.market)}\n\n${plain(m.assessment)}\n\n${quoteLines(m.evidenceQuotes)}\n\n${m.limitations.map(x => `- ${plain(x)}`).join("\n")}\n\n`;
  out += `## 已发现问题及处置\n\n`;
  const findings = result.shards.flatMap(s => s.output?.findings ?? []);
  for (const a of aggregate.findingAssessments) {
    const f = findings.find(x => x.id === a.findingId);
    out += `### ${plain(a.findingId)} · ${plain(a.disposition)}\n\n${plain(f?.explanation)}\n\n汇总复核：${plain(a.explanation)}\n\n`;
    if (f?.reportQuotes?.length) out += `原报告相关表述：\n\n${quoteLines(f.reportQuotes)}\n\n`;
    out += `原始材料：\n\n${quoteLines(f?.evidenceQuotes)}\n\n`;
  }
  out += `## 限制与下一步\n\n${aggregate.limitations.map(x => `- ${plain(x)}`).join("\n")}\n\n${aggregate.nextActions.map(x => `- ${plain(x)}`).join("\n")}\n\n`;
  out += `所有结构化引用均由登记片段在本地回填；文本匹配不证明解释正确。搜索摘要仅作线索，公开表达不证明对本产品付费。六份材料覆盖是模型自报；汇总只见分批挑出的原文片段，不宣称再次阅读全部原文。\n`;
  return out;
}

export async function runBatch({ workspaceRoot = ROOT, executeApproved = false, emit = value => console.log(JSON.stringify(value)) } = {}) {
  ensure(executeApproved, "EXPLICIT_EXECUTION_APPROVAL_REQUIRED");
  const frozen = await verifyBatch(workspaceRoot), destination = frozen.destination;
  const lock = path.join(destination, ".run-lock"); await mkdir(lock);
  try {
    const credentials = parseCredentials(await readFile(path.join(workspaceRoot, ".env.research-resume.local")));
    const verifyIntegrity = async () => { const next = await verifyBatch(workspaceRoot); ensure(next.manifestSha256 === frozen.manifestSha256, "FROZEN_MANIFEST_CHANGED"); };
    const results = new Array(frozen.units.length); let cursor = 0, fatal = false;
    async function worker() {
      while (cursor < frozen.units.length && !fatal) {
        const index = cursor++, unit = frozen.units[index];
        results[index] = await executeUnit({ dir: path.join(destination, unit.id), unit, credentials, verifyIntegrity, emit,
          validator: value => validateShardOutput(value, unit.context, unit.registry) });
        if ([400, 401, 402, 403, 404].includes(results[index].httpStatus) || !results[index].inputsUnchanged || ["RESPONSE_POLICY_ERROR", "RESPONSE_SECRET_DETECTED", "RESPONSE_MODEL_MISMATCH"].includes(results[index].code)) fatal = true;
      }
    }
    // allSettled prevents a failed local write from abandoning another in-flight call.
    const workers = await Promise.allSettled([worker(), worker()]);
    for (const worker of workers) if (worker.status === "rejected") throw worker.reason;
    const shards = results.filter(Boolean); let aggregate = null;
    if (shards.length === 6 && shards.every(s => s.status === "validated")) {
      const built = buildAggregateRequest(shards.map(s => s.output), frozen.packet), unit = { id: "aggregate", ...built };
      const dir = path.join(destination, unit.id);
      try { await mkdir(dir); await writeOnce(path.join(dir, "request.json"), unit.bytes); }
      catch (error) { if (error.code !== "EEXIST") throw error; ensure((await readFile(path.join(dir, "request.json"))).equals(unit.bytes), "AGGREGATE_REQUEST_CHANGED"); }
      aggregate = await executeUnit({ dir, unit, credentials, verifyIntegrity, emit, validator: value => validateAggregateOutput(value, unit.context, unit.registry) });
    }
    await verifyIntegrity();
    const attempts = [];
    for (const unit of [...frozen.units, { id: "aggregate" }]) {
      const dir = path.join(destination, unit.id); let files;
      try { files = await readdir(dir); } catch (error) { if (error.code === "ENOENT") continue; throw error; }
      for (const file of files.filter(f => /^attempt-\d\.result\.json$/.test(f))) attempts.push(await readJson(path.join(dir, file)));
    }
    const result = { batch: BATCH, finishedAt: new Date().toISOString(), manifestSha256: frozen.manifestSha256, shards, aggregate,
      usage: summarizeUsage(attempts), schemaAndReferencesValid: aggregate?.status === "validated", fullAgentAcceptance: false,
      code: aggregate?.code ?? (shards.every(s => s.status === "validated") && shards.length === 6 ? null : "PARTIAL_SHARD_FAILURE") };
    // Run-level snapshots never overwrite previous attempts or prior summaries.
    const suffix = new Date().toISOString().replace(/[:.]/g, "-");
    const reportFile = path.join(destination, `result-${suffix}.md`);
    const report = renderResult(result, frozen.packet); assertNoSecret(Buffer.from(report), credentials.apiKey);
    await writeOnce(path.join(destination, `result-${suffix}.json`), jsonBytes(result));
    await writeOnce(reportFile, report);
    emit({ batch: BATCH, reportFile, schemaAndReferencesValid: result.schemaAndReferencesValid, verdict: aggregate?.output?.verdict ?? null, usage: result.usage });
    return result;
  } finally { await rmdir(lock); }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2);
    if (args.length === 1 && args[0] === "--prepare") console.log(JSON.stringify(await prepareBatch()));
    else if (args.length === 2 && args.includes("--run") && args.includes("--execute-approved")) {
      const result = await runBatch({ executeApproved: true }); if (!result.schemaAndReferencesValid) process.exitCode = 1;
    } else ensure(false, "USE_PREPARE_OR_EXPLICIT_APPROVED_RUN");
  } catch (error) { console.error(safeCode(error)); process.exitCode = 1; }
}
