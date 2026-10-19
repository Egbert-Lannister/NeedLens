/** Registered JSON-mode prompt compatibility fix after a preserved HTTP 400. */
import { readFile, writeFile, mkdir, rmdir, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ROOT, MODEL, sha256, parseCredentials, assertNoSecret } from "./gateway-report-review-v07.mjs";
import { inspectOpposition } from "./gateway-opposition-audit-v07.mjs";
import { validateOppositionAudit } from "./gateway-opposition-audit-contract-v07.mjs";
import { executeUnit, summarizeUsage, renderResult } from "./gateway-chunked-review-v07.mjs";
import { validateAggregateOutput } from "./gateway-chunked-contract-v07.mjs";

export const BATCH = "gateway-luna-opposition-json-compat-20261004-r2";
const ensure = (value, code) => { if (!value) throw Object.assign(new Error(code), { code }); };
const jsonBytes = value => Buffer.from(JSON.stringify(value, null, 2) + "\n");
const writeOnce = (file, bytes) => writeFile(file, bytes, { flag: "wx" });
const readJson = async file => JSON.parse(await readFile(file, "utf8"));

export function requireExplicitJson(originalBytes) {
  const request = JSON.parse(originalBytes);
  ensure(request.model === MODEL && request.response_format?.type === "json_object" && request.messages?.[0]?.role === "system", "JSON_COMPAT_TARGET_INVALID");
  request.messages[0].content += "\nReturn exactly one JSON object, without Markdown fences.";
  return Buffer.from(JSON.stringify(request));
}

async function inputFor(workspaceRoot) {
  const input = await inspectOpposition(workspaceRoot), previousDir = input.destination;
  ensure(!(await readdir(previousDir)).includes(".run-lock"), "PARENT_STILL_RUNNING");
  const resultBytes = await readFile(path.join(previousDir, "result.json")), result = JSON.parse(resultBytes);
  ensure(result.status === "failed" && result.httpStatus === 400 && result.attempt === 1 && result.requestSha256 === sha256(input.built.bytes), "JSON_COMPAT_EXPECTED_FAILURE_REQUIRED");
  const bytes = await readFile(path.join(previousDir, "attempt-1.response.json"));
  ensure(sha256(bytes) === result.responseSha256, "PARENT_RESPONSE_CHANGED");
  const error = JSON.parse(bytes);
  ensure(error.error?.type === "invalid_request_error" && /messages must contain the word 'json'/i.test(error.error?.message ?? ""), "JSON_COMPAT_FAILURE_NOT_RECOGNIZED");
  const ownFile = "scripts/gateway-opposition-json-compat-v07.mjs";
  return { ...input, previousDir, requestBytes: requireExplicitJson(input.built.bytes),
    bindings: { ...input.bindings, priorFailureSha256: sha256(resultBytes), priorFailureResponseSha256: sha256(bytes) },
    dependencies: { ...input.dependencies, [ownFile]: sha256(await readFile(path.join(workspaceRoot, ownFile))) },
    destination: path.join(path.dirname(previousDir), BATCH) };
}

export async function prepareJsonCompat(workspaceRoot = ROOT) {
  const input = await inputFor(workspaceRoot); await mkdir(input.destination);
  const manifest = { batch: BATCH, preparedAt: new Date().toISOString(), bindings: input.bindings, dependencies: input.dependencies,
    requestSha256: sha256(input.requestBytes), requestBytes: input.requestBytes.length, model: MODEL, maxPhysicalCalls: 3,
    patch: "Append an explicit JSON-object instruction only; no research text, candidate, scope, model or validation change.", fullAgentAcceptance: false };
  await writeOnce(path.join(input.destination, "request.json"), input.requestBytes); await writeOnce(path.join(input.destination, "manifest.json"), jsonBytes(manifest));
  return { destination: input.destination, manifest };
}

export async function verifyJsonCompat(workspaceRoot = ROOT) {
  const input = await inputFor(workspaceRoot), bytes = await readFile(path.join(input.destination, "manifest.json")), manifest = JSON.parse(bytes);
  ensure(manifest.batch === BATCH && manifest.model === MODEL && manifest.maxPhysicalCalls === 3 && JSON.stringify(manifest.bindings) === JSON.stringify(input.bindings) && JSON.stringify(manifest.dependencies) === JSON.stringify(input.dependencies), "JSON_COMPAT_INPUTS_CHANGED");
  ensure((await readFile(path.join(input.destination, "request.json"))).equals(input.requestBytes) && manifest.requestSha256 === sha256(input.requestBytes), "JSON_COMPAT_REQUEST_CHANGED");
  return { ...input, manifestSha256: sha256(bytes) };
}

async function attemptsAt(destination) {
  const result = [];
  for (const file of await readdir(destination, { recursive: true })) if (/(?:^|[\\/])attempt-\d\.result\.json$/.test(file)) result.push(await readJson(path.join(destination, file)));
  return result;
}

export async function runJsonCompat({ workspaceRoot = ROOT, executeApproved = false } = {}) {
  ensure(executeApproved, "EXPLICIT_EXECUTION_APPROVAL_REQUIRED");
  const frozen = await verifyJsonCompat(workspaceRoot), lock = path.join(frozen.destination, ".run-lock"); await mkdir(lock);
  try {
    const credentials = parseCredentials(await readFile(path.join(workspaceRoot, ".env.research-resume.local")));
    const verifyIntegrity = async () => { const next = await verifyJsonCompat(workspaceRoot); ensure(next.manifestSha256 === frozen.manifestSha256, "JSON_COMPAT_MANIFEST_CHANGED"); };
    const aggregate = await executeUnit({ dir: frozen.destination, unit: { id: "opposition-role-audit-json-compat", bytes: frozen.requestBytes }, credentials, verifyIntegrity,
      emit: value => console.log(JSON.stringify(value)), validator: reply => validateAggregateOutput(validateOppositionAudit(reply, frozen.accepted, frozen.built.context, frozen.prior.aggregate.registry), frozen.prior.aggregate.context, frozen.prior.aggregate.registry) });
    await verifyIntegrity();
    const roots = [frozen.prior.prior.parent.destination, frozen.prior.prior.destination, frozen.prior.destination, frozen.previousDir, frozen.destination];
    const result = { batch: BATCH, finishedAt: new Date().toISOString(), manifestSha256: frozen.manifestSha256, shards: frozen.prior.records, aggregate,
      schemaAndReferencesValid: aggregate.status === "validated", fullAgentAcceptance: false, scope: "Fixed-corpus corrected draft with narrow opposition-role audit; not full Agent or human acceptance", usage: summarizeUsage((await Promise.all(roots.map(attemptsAt))).flat()), code: aggregate.code };
    const report = renderResult(result, frozen.prior.prior.parent.packet).replace(/!\[/g, "\\!\\["); assertNoSecret(Buffer.from(report), credentials.apiKey);
    const suffix = new Date().toISOString().replace(/[:.]/g, "-"), reportFile = path.join(frozen.destination, `report-${suffix}.md`);
    await writeOnce(path.join(frozen.destination, `summary-${suffix}.json`), jsonBytes(result)); await writeOnce(reportFile, report);
    console.log(JSON.stringify({ batch: BATCH, reportFile, schemaAndReferencesValid: result.schemaAndReferencesValid, verdict: aggregate.output?.verdict ?? null, usage: result.usage })); return result;
  } finally { await rmdir(lock); }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2);
    if (args.length === 1 && args[0] === "--prepare") console.log(JSON.stringify(await prepareJsonCompat()));
    else if (args.length === 2 && args.includes("--run") && args.includes("--execute-approved")) { const result = await runJsonCompat({ executeApproved: true }); if (!result.schemaAndReferencesValid) process.exitCode = 1; }
    else ensure(false, "USE_EXPLICIT_APPROVED_RUN");
  } catch (error) { console.error(/^[A-Z][A-Z0-9_]+$/.test(error?.code || "") ? error.code : "JSON_COMPAT_REVIEW_FAILED"); process.exitCode = 1; }
}
