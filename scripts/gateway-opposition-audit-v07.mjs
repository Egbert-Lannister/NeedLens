/** One narrowly scoped semantic-role audit; prior syntactic success is not quality acceptance. */
import { readFile, writeFile, mkdir, rmdir, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ROOT, MODEL, sha256, parseCredentials, assertNoSecret } from "./gateway-report-review-v07.mjs";
import { verifySynthesisRepair } from "./gateway-aggregate-reference-repair-v07.mjs";
import { validateAggregateReferenceRepair } from "./gateway-aggregate-reference-contract-v07.mjs";
import { executeUnit, decodeReview, summarizeUsage, renderResult } from "./gateway-chunked-review-v07.mjs";
import { validateAggregateOutput } from "./gateway-chunked-contract-v07.mjs";
import { buildOppositionAudit, validateOppositionAudit } from "./gateway-opposition-audit-contract-v07.mjs";

export const BATCH = "gateway-luna-opposition-audit-20261004-r1";
const ensure = (value, code) => { if (!value) throw Object.assign(new Error(code), { code }); };
const jsonBytes = value => Buffer.from(JSON.stringify(value, null, 2) + "\n");
const writeOnce = (file, bytes) => writeFile(file, bytes, { flag: "wx" });
const readJson = async file => JSON.parse(await readFile(file, "utf8"));

export async function inspectOpposition(workspaceRoot = ROOT) {
  const prior = await verifySynthesisRepair(workspaceRoot);
  ensure(!(await readdir(prior.destination)).includes(".run-lock"), "PARENT_STILL_RUNNING");
  const resultBytes = await readFile(path.join(prior.destination, "result.json")), result = JSON.parse(resultBytes);
  ensure(result.status === "validated" && result.inputsUnchanged && result.requestSha256 === sha256(prior.built.bytes) && Number.isInteger(result.attempt) && result.attempt >= 1 && result.attempt <= 3, "PARENT_RESULT_INVALID");
  const responseBytes = await readFile(path.join(prior.destination, `attempt-${result.attempt}.response.json`));
  ensure(sha256(responseBytes) === result.responseSha256, "PARENT_RESPONSE_CHANGED");
  const decoded = decodeReview(responseBytes, reply => validateAggregateOutput(validateAggregateReferenceRepair(reply, prior.raw, prior.built.context, prior.aggregate.registry), prior.aggregate.context, prior.aggregate.registry));
  ensure(JSON.stringify(decoded.output) === JSON.stringify(result.output), "PARENT_OUTPUT_CHANGED");
  const built = buildOppositionAudit(prior.raw, result.output, prior.aggregate.context, prior.aggregate.registry);
  const dependencies = Object.fromEntries(await Promise.all(["scripts/gateway-opposition-audit-v07.mjs", "scripts/gateway-opposition-audit-contract-v07.mjs"].map(async file => [file, sha256(await readFile(path.join(workspaceRoot, file)))])));
  return { prior, accepted: result.output, built, dependencies, bindings: { parentManifestSha256: prior.manifestSha256, parentResultSha256: sha256(resultBytes), parentResponseSha256: sha256(responseBytes) }, destination: path.join(path.dirname(prior.destination), BATCH) };
}

export async function prepareOppositionAudit(workspaceRoot = ROOT) {
  const input = await inspectOpposition(workspaceRoot); await mkdir(input.destination);
  const manifest = { batch: BATCH, preparedAt: new Date().toISOString(), bindings: input.bindings, dependencies: input.dependencies,
    requestSha256: sha256(input.built.bytes), requestBytes: input.built.bytes.length, model: MODEL, maxPhysicalCalls: 3, fullAgentAcceptance: false,
    scope: "Only h3/h6 opposition arrays: audit counterexample/adequacy role from original registered pre-repair candidates. No conclusion, finding, verdict, unknown or next-action edits. No new collection or business DB writes." };
  await writeOnce(path.join(input.destination, "request.json"), input.built.bytes); await writeOnce(path.join(input.destination, "manifest.json"), jsonBytes(manifest));
  return { destination: input.destination, manifest };
}

export async function verifyOppositionAudit(workspaceRoot = ROOT) {
  const input = await inspectOpposition(workspaceRoot), manifestBytes = await readFile(path.join(input.destination, "manifest.json")), manifest = JSON.parse(manifestBytes);
  ensure(manifest.batch === BATCH && manifest.model === MODEL && manifest.maxPhysicalCalls === 3 && JSON.stringify(manifest.bindings) === JSON.stringify(input.bindings) && JSON.stringify(manifest.dependencies) === JSON.stringify(input.dependencies), "OPPOSITION_INPUTS_CHANGED");
  ensure((await readFile(path.join(input.destination, "request.json"))).equals(input.built.bytes) && manifest.requestSha256 === sha256(input.built.bytes), "OPPOSITION_REQUEST_CHANGED");
  return { ...input, manifestSha256: sha256(manifestBytes) };
}

async function attemptsAt(destination) {
  const result = [];
  for (const file of await readdir(destination, { recursive: true })) if (/(?:^|[\\/])attempt-\d\.result\.json$/.test(file)) result.push(await readJson(path.join(destination, file)));
  return result;
}

export async function runOppositionAudit({ workspaceRoot = ROOT, executeApproved = false } = {}) {
  ensure(executeApproved, "EXPLICIT_EXECUTION_APPROVAL_REQUIRED");
  const frozen = await verifyOppositionAudit(workspaceRoot), lock = path.join(frozen.destination, ".run-lock"); await mkdir(lock);
  try {
    const credentials = parseCredentials(await readFile(path.join(workspaceRoot, ".env.research-resume.local")));
    const verifyIntegrity = async () => { const after = await verifyOppositionAudit(workspaceRoot); ensure(after.manifestSha256 === frozen.manifestSha256, "OPPOSITION_MANIFEST_CHANGED"); };
    const aggregate = await executeUnit({ dir: frozen.destination, unit: { id: "opposition-role-audit", bytes: frozen.built.bytes }, credentials, verifyIntegrity,
      emit: value => console.log(JSON.stringify(value)), validator: reply => validateAggregateOutput(validateOppositionAudit(reply, frozen.accepted, frozen.built.context, frozen.prior.aggregate.registry), frozen.prior.aggregate.context, frozen.prior.aggregate.registry) });
    await verifyIntegrity();
    const roots = [frozen.prior.prior.parent.destination, frozen.prior.prior.destination, frozen.prior.destination, frozen.destination];
    const attempts = (await Promise.all(roots.map(attemptsAt))).flat();
    const result = { batch: BATCH, finishedAt: new Date().toISOString(), manifestSha256: frozen.manifestSha256, shards: frozen.prior.records, aggregate,
      schemaAndReferencesValid: aggregate.status === "validated", fullAgentAcceptance: false, scope: "Same frozen corpus corrected draft; narrow model role audit, not full semantic/human acceptance", usage: summarizeUsage(attempts), code: aggregate.code };
    const report = renderResult(result, frozen.prior.prior.parent.packet).replace(/!\[/g, "\\!\\["); assertNoSecret(Buffer.from(report), credentials.apiKey);
    const suffix = new Date().toISOString().replace(/[:.]/g, "-"), reportFile = path.join(frozen.destination, `report-${suffix}.md`);
    await writeOnce(path.join(frozen.destination, `summary-${suffix}.json`), jsonBytes(result)); await writeOnce(reportFile, report);
    console.log(JSON.stringify({ batch: BATCH, reportFile, schemaAndReferencesValid: result.schemaAndReferencesValid, verdict: aggregate.output?.verdict ?? null, usage: result.usage }));
    return result;
  } finally { await rmdir(lock); }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2);
    if (args.length === 1 && args[0] === "--prepare") console.log(JSON.stringify(await prepareOppositionAudit()));
    else if (args.length === 2 && args.includes("--run") && args.includes("--execute-approved")) { const result = await runOppositionAudit({ executeApproved: true }); if (!result.schemaAndReferencesValid) process.exitCode = 1; }
    else ensure(false, "USE_EXPLICIT_APPROVED_RUN");
  } catch (error) { console.error(/^[A-Z][A-Z0-9_]+$/.test(error?.code || "") ? error.code : "OPPOSITION_AUDIT_FAILED"); process.exitCode = 1; }
}
