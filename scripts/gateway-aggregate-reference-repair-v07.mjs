/** Final narrow reference repair; immutable synthesis prose and prior failures retained. */
import { readFile, writeFile, mkdir, rmdir, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ROOT, MODEL, sha256, parseCredentials, assertNoSecret } from "./gateway-report-review-v07.mjs";
import { verifyReferenceBatch } from "./gateway-reference-repair-v07.mjs";
import { executeUnit, decodeReview, summarizeUsage, renderResult } from "./gateway-chunked-review-v07.mjs";
import { validateReferenceRepair } from "./gateway-reference-repair-contract-v07.mjs";
import { validateShardOutput, buildAggregateRequest, validateAggregateOutput } from "./gateway-chunked-contract-v07.mjs";
import { buildAggregateReferenceRepair, validateAggregateReferenceRepair } from "./gateway-aggregate-reference-contract-v07.mjs";

export const BATCH = "gateway-luna-synthesis-reference-repair-20261004-r1";
const files = ["scripts/gateway-aggregate-reference-repair-v07.mjs", "scripts/gateway-aggregate-reference-contract-v07.mjs"];
const ensure = (value, code) => { if (!value) throw Object.assign(new Error(code), { code }); };
const jsonBytes = value => Buffer.from(JSON.stringify(value, null, 2) + "\n");
const writeOnce = (file, bytes) => writeFile(file, bytes, { flag: "wx" });
const readJson = async file => JSON.parse(await readFile(file, "utf8"));

export async function inspectSynthesis(workspaceRoot = ROOT) {
  const prior = await verifyReferenceBatch(workspaceRoot), dependencies = {};
  ensure(!(await readdir(prior.destination)).includes(".run-lock"), "PARENT_STILL_RUNNING");
  const bindings = {}, records = [...prior.records];
  async function boundRead(file) { const bytes = await readFile(file); bindings[path.relative(workspaceRoot, file)] = sha256(bytes); return bytes; }
  for (const unit of prior.repairUnits) {
    const dir = path.join(prior.destination, unit.id), result = JSON.parse(await boundRead(path.join(dir, "result.json")));
    ensure(result.status === "validated" && result.inputsUnchanged && Number.isInteger(result.attempt) && result.attempt >= 1 && result.attempt <= 3 && result.requestSha256 === sha256(unit.bytes), "PARENT_REPAIR_NOT_VALID");
    const bytes = await boundRead(path.join(dir, `attempt-${result.attempt}.response.json`));
    ensure(sha256(bytes) === result.responseSha256, "PARENT_RESPONSE_CHANGED");
    const decoded = decodeReview(bytes, reply => validateShardOutput(validateReferenceRepair(reply, unit.originalRaw, unit.context, unit.originalRegistry), unit.originalContext, unit.originalRegistry));
    ensure(JSON.stringify(decoded.output) === JSON.stringify(result.output), "PARENT_OUTPUT_CHANGED");
    records[records.findIndex(r => r.unit === unit.id)] = result;
  }
  const aggregate = buildAggregateRequest(records.map(r => r.output), prior.parent.packet), dir = path.join(prior.destination, "aggregate");
  ensure((await boundRead(path.join(dir, "request.json"))).equals(aggregate.bytes), "AGGREGATE_REQUEST_CHANGED");
  const result = JSON.parse(await boundRead(path.join(dir, "result.json")));
  ensure(result.status === "failed" && ["UNKNOWN_AGGREGATE_SOURCE_REF", "SEARCH_SNIPPET_CANNOT_ESTABLISH_FACT"].includes(result.code) && result.httpStatus === 200 && result.inputsUnchanged && Number.isInteger(result.attempt) && result.attempt >= 1 && result.attempt <= 3 && result.requestSha256 === sha256(aggregate.bytes), "SYNTHESIS_FAILURE_NOT_REPAIRABLE");
  const bytes = await boundRead(path.join(dir, `attempt-${result.attempt}.response.json`));
  ensure(sha256(bytes) === result.responseSha256, "PARENT_RESPONSE_CHANGED");
  const raw = decodeReview(bytes, value => value).rawOutput;
  const built = buildAggregateReferenceRepair(raw, aggregate.context, aggregate.registry);
  for (const file of files) dependencies[file] = sha256(await readFile(path.join(workspaceRoot, file)));
  return { prior, aggregate, raw, built, bindings, dependencies, records, destination: path.join(path.dirname(prior.destination), BATCH) };
}

export async function prepareSynthesisRepair(workspaceRoot = ROOT) {
  const input = await inspectSynthesis(workspaceRoot); await mkdir(input.destination);
  const manifest = { batch: BATCH, preparedAt: new Date().toISOString(), parentManifestSha256: input.prior.manifestSha256,
    bindings: input.bindings, dependencies: input.dependencies, requestSha256: sha256(input.built.bytes), requestBytes: input.built.bytes.length,
    model: MODEL, maxPhysicalCalls: 3, fullAgentAcceptance: false,
    scope: "One schema repair of server-identified synthesis citation arrays only; unchanged verdict, findings, conclusions, uncertainty and next actions. Same authorized corpus/gateway; no new collection or business DB writes." };
  await writeOnce(path.join(input.destination, "request.json"), input.built.bytes);
  await writeOnce(path.join(input.destination, "manifest.json"), jsonBytes(manifest));
  return { destination: input.destination, manifest };
}

export async function verifySynthesisRepair(workspaceRoot = ROOT) {
  const input = await inspectSynthesis(workspaceRoot), manifestBytes = await readFile(path.join(input.destination, "manifest.json")), manifest = JSON.parse(manifestBytes);
  ensure(manifest.batch === BATCH && manifest.parentManifestSha256 === input.prior.manifestSha256 && manifest.model === MODEL && manifest.maxPhysicalCalls === 3, "REPAIR_PARENT_CHANGED");
  ensure(JSON.stringify(manifest.bindings) === JSON.stringify(input.bindings) && JSON.stringify(manifest.dependencies) === JSON.stringify(input.dependencies), "REPAIR_INPUTS_CHANGED");
  ensure((await readFile(path.join(input.destination, "request.json"))).equals(input.built.bytes) && manifest.requestSha256 === sha256(input.built.bytes), "REPAIR_REQUEST_CHANGED");
  return { ...input, manifestSha256: sha256(manifestBytes) };
}

async function attemptsAt(destination) {
  const attempts = [];
  for (const file of await readdir(destination, { recursive: true })) if (/(?:^|[\\/])attempt-\d\.result\.json$/.test(file)) attempts.push(await readJson(path.join(destination, file)));
  return attempts;
}

export async function runSynthesisRepair({ workspaceRoot = ROOT, executeApproved = false } = {}) {
  ensure(executeApproved, "EXPLICIT_EXECUTION_APPROVAL_REQUIRED");
  const frozen = await verifySynthesisRepair(workspaceRoot), lock = path.join(frozen.destination, ".run-lock"); await mkdir(lock);
  try {
    const credentials = parseCredentials(await readFile(path.join(workspaceRoot, ".env.research-resume.local")));
    const verifyIntegrity = async () => { const after = await verifySynthesisRepair(workspaceRoot); ensure(after.manifestSha256 === frozen.manifestSha256, "REPAIR_MANIFEST_CHANGED"); };
    const aggregate = await executeUnit({ dir: frozen.destination, unit: { id: "synthesis-reference-repair", bytes: frozen.built.bytes }, credentials,
      emit: value => console.log(JSON.stringify(value)), verifyIntegrity, validator: reply => {
        const raw = validateAggregateReferenceRepair(reply, frozen.raw, frozen.built.context, frozen.aggregate.registry);
        return validateAggregateOutput(raw, frozen.aggregate.context, frozen.aggregate.registry);
      } });
    await verifyIntegrity();
    const attempts = [...(await attemptsAt(frozen.prior.parent.destination)), ...(await attemptsAt(frozen.prior.destination)), ...(await attemptsAt(frozen.destination))];
    const result = { batch: BATCH, finishedAt: new Date().toISOString(), manifestSha256: frozen.manifestSha256, shards: frozen.records, aggregate,
      schemaAndReferencesValid: aggregate.status === "validated", fullAgentAcceptance: false, scope: "Same frozen old report/corpus corrected draft, not a full current-Agent run", usage: summarizeUsage(attempts), code: aggregate.code };
    const report = renderResult(result, frozen.prior.parent.packet).replace(/!\[/g, "\\!\\["); assertNoSecret(Buffer.from(report), credentials.apiKey);
    const suffix = new Date().toISOString().replace(/[:.]/g, "-"), reportFile = path.join(frozen.destination, `report-${suffix}.md`);
    await writeOnce(path.join(frozen.destination, `summary-${suffix}.json`), jsonBytes(result)); await writeOnce(reportFile, report);
    console.log(JSON.stringify({ batch: BATCH, reportFile, schemaAndReferencesValid: result.schemaAndReferencesValid, verdict: aggregate.output?.verdict ?? null, usage: result.usage }));
    return result;
  } finally { await rmdir(lock); }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2);
    if (args.length === 1 && args[0] === "--prepare") console.log(JSON.stringify(await prepareSynthesisRepair()));
    else if (args.length === 2 && args.includes("--run") && args.includes("--execute-approved")) { const result = await runSynthesisRepair({ executeApproved: true }); if (!result.schemaAndReferencesValid) process.exitCode = 1; }
    else ensure(false, "USE_PREPARE_OR_EXPLICIT_APPROVED_RUN");
  } catch (error) { console.error(/^[A-Z][A-Z0-9_]+$/.test(error?.code || "") ? error.code : "SYNTHESIS_REFERENCE_REPAIR_FAILED"); process.exitCode = 1; }
}
