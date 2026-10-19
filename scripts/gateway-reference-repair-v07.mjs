/** New append-only lineage: bounded reference-field repair, never a semantic verdict retry. */
import { readFile, writeFile, mkdir, rmdir, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ROOT, MODEL, sha256, parseCredentials, assertNoSecret } from "./gateway-report-review-v07.mjs";
import { verifyBatch, executeUnit, decodeReview, summarizeUsage, renderResult } from "./gateway-chunked-review-v07.mjs";
import { validateShardOutput, buildAggregateRequest, validateAggregateOutput } from "./gateway-chunked-contract-v07.mjs";
import { buildReferenceRepair, validateReferenceRepair } from "./gateway-reference-repair-contract-v07.mjs";

export const REPAIR_BATCH = "gateway-luna-reference-repair-20261004-r1";
const EXTRA_FILES = ["scripts/gateway-reference-repair-v07.mjs", "scripts/gateway-reference-repair-contract-v07.mjs"];
const ensure = (value, code) => { if (!value) throw Object.assign(new Error(code), { code }); };
const jsonBytes = value => Buffer.from(JSON.stringify(value, null, 2) + "\n");
const writeOnce = (file, bytes) => writeFile(file, bytes, { flag: "wx" });
const readJson = async file => JSON.parse(await readFile(file, "utf8"));
const safeCode = error => /^[A-Z][A-Z0-9_]+$/.test(error?.code || "") ? error.code : "REFERENCE_REPAIR_DRIVER_FAILED";

async function inspectParent(workspaceRoot) {
  const parent = await verifyBatch(workspaceRoot), fileHashes = {}, records = [], repairUnits = [];
  // Parent must be terminal before freezing a derived batch.
  ensure(!(await readdir(parent.destination)).includes(".run-lock"), "PARENT_STILL_RUNNING");
  for (const unit of parent.units) {
    const dir = path.join(parent.destination, unit.id), resultBytes = await readFile(path.join(dir, "result.json"));
    const result = JSON.parse(resultBytes);
    ensure(Number.isInteger(result.attempt) && result.attempt >= 1 && result.attempt <= 3 && result.inputsUnchanged && result.requestSha256 === sha256(unit.bytes), "PARENT_RESULT_INVALID");
    const responseFile = path.join(dir, `attempt-${result.attempt}.response.json`), responseBytes = await readFile(responseFile);
    ensure(sha256(responseBytes) === result.responseSha256, "PARENT_RESPONSE_CHANGED");
    fileHashes[path.relative(workspaceRoot, path.join(dir, "result.json"))] = sha256(resultBytes);
    fileHashes[path.relative(workspaceRoot, responseFile)] = sha256(responseBytes);
    const decoded = decodeReview(responseBytes, value => value), raw = decoded.rawOutput;
    if (result.status === "validated") {
      const output = validateShardOutput(raw, unit.context, unit.registry);
      ensure(JSON.stringify(output) === JSON.stringify(result.output), "PARENT_OUTPUT_CHANGED");
      records.push({ ...result, output });
    } else {
      ensure(result.status === "failed" && result.httpStatus === 200 && ["UNKNOWN_OR_WRONG_SCOPE_SOURCE_REF", "SEARCH_SNIPPET_CANNOT_ESTABLISH_FACT"].includes(result.code), "PARENT_FAILURE_NOT_REFERENCE_REPAIRABLE");
      const built = buildReferenceRepair(raw, unit.context, unit.registry);
      repairUnits.push({ id: unit.id, ...built, originalRaw: raw, originalContext: unit.context, originalRegistry: unit.registry });
      records.push(result);
    }
  }
  const dependencies = Object.fromEntries(await Promise.all(EXTRA_FILES.map(async file => [file, sha256(await readFile(path.join(workspaceRoot, file)))])));
  return { parent, records, repairUnits, fileHashes, dependencies };
}

export async function prepareReferenceBatch(workspaceRoot = ROOT) {
  const input = await inspectParent(workspaceRoot);
  ensure(input.repairUnits.length > 0, "NO_FAILED_REFERENCE_FIELDS_TO_REPAIR");
  const destination = path.join(path.dirname(input.parent.destination), REPAIR_BATCH); await mkdir(destination);
  const manifest = { batch: REPAIR_BATCH, preparedAt: new Date().toISOString(), parentManifestSha256: input.parent.manifestSha256,
    fileHashes: input.fileHashes, dependencies: input.dependencies, requestedModel: MODEL,
    scope: "Only server-identified malformed sourceRefs fields. Original findings/statements/coverage and prior failed results immutable. Unresolved repairs fail closed. Same authorized public corpus and gateway; one field repair task per affected shard, max two transient retries, then one synthesis task.",
    units: input.repairUnits.map(unit => ({ id: unit.id, sha256: sha256(unit.bytes), bytes: unit.bytes.length })),
    maxAdditionalPhysicalCalls: (input.repairUnits.length + 1) * 3, fullAgentAcceptance: false };
  for (const unit of input.repairUnits) { const dir = path.join(destination, unit.id); await mkdir(dir); await writeOnce(path.join(dir, "request.json"), unit.bytes); }
  await writeOnce(path.join(destination, "manifest.json"), jsonBytes(manifest));
  return { destination, manifest };
}

export async function verifyReferenceBatch(workspaceRoot = ROOT) {
  const input = await inspectParent(workspaceRoot), destination = path.join(path.dirname(input.parent.destination), REPAIR_BATCH);
  const manifestBytes = await readFile(path.join(destination, "manifest.json")), manifest = JSON.parse(manifestBytes);
  ensure(manifest.batch === REPAIR_BATCH && manifest.parentManifestSha256 === input.parent.manifestSha256 && manifest.requestedModel === MODEL, "REPAIR_PARENT_CHANGED");
  ensure(JSON.stringify(manifest.fileHashes) === JSON.stringify(input.fileHashes) && JSON.stringify(manifest.dependencies) === JSON.stringify(input.dependencies), "REPAIR_INPUTS_CHANGED");
  ensure(manifest.maxAdditionalPhysicalCalls === (input.repairUnits.length + 1) * 3 && manifest.units.length === input.repairUnits.length, "REPAIR_POLICY_CHANGED");
  for (const [index, unit] of input.repairUnits.entries()) {
    const saved = await readFile(path.join(destination, unit.id, "request.json"));
    ensure(saved.equals(unit.bytes) && manifest.units[index].id === unit.id && manifest.units[index].sha256 === sha256(saved), "REPAIR_REQUEST_CHANGED");
  }
  return { ...input, destination, manifest, manifestSha256: sha256(manifestBytes) };
}

async function savedAttempts(destination) {
  const attempts = [];
  for (const unit of (await readdir(destination, { withFileTypes: true })).filter(d => d.isDirectory() && /^(shard-[1-6]|aggregate)$/.test(d.name))) {
    const dir = path.join(destination, unit.name);
    for (const file of (await readdir(dir)).filter(f => /^attempt-\d\.result\.json$/.test(f))) attempts.push(await readJson(path.join(dir, file)));
  }
  return attempts;
}

export async function runReferenceBatch({ workspaceRoot = ROOT, executeApproved = false, emit = value => console.log(JSON.stringify(value)) } = {}) {
  ensure(executeApproved, "EXPLICIT_EXECUTION_APPROVAL_REQUIRED");
  const frozen = await verifyReferenceBatch(workspaceRoot), destination = frozen.destination;
  const lock = path.join(destination, ".run-lock"); await mkdir(lock);
  try {
    const credentials = parseCredentials(await readFile(path.join(workspaceRoot, ".env.research-resume.local")));
    const verifyIntegrity = async () => { const after = await verifyReferenceBatch(workspaceRoot); ensure(after.manifestSha256 === frozen.manifestSha256, "REPAIR_MANIFEST_CHANGED"); };
    const records = [...frozen.records], repairs = [];
    for (const unit of frozen.repairUnits) {
      const repair = await executeUnit({ dir: path.join(destination, unit.id), unit, credentials, verifyIntegrity, emit, validator: value => {
        const raw = validateReferenceRepair(value, unit.originalRaw, unit.context, unit.originalRegistry);
        return validateShardOutput(raw, unit.originalContext, unit.originalRegistry);
      } });
      repairs.push(repair);
      if (repair.status === "validated") records[records.findIndex(r => r.unit === unit.id)] = { ...repair, fieldRepairOfFailedParent: true };
      else break;
    }
    let aggregate = null;
    if (records.every(r => r.status === "validated")) {
      const built = buildAggregateRequest(records.map(r => r.output), frozen.parent.packet), unit = { id: "aggregate", ...built };
      const dir = path.join(destination, "aggregate");
      try { await mkdir(dir); await writeOnce(path.join(dir, "request.json"), unit.bytes); }
      catch (error) { if (error.code !== "EEXIST") throw error; }
      const verifyAggregate = async () => { await verifyIntegrity(); ensure((await readFile(path.join(dir, "request.json"))).equals(unit.bytes), "AGGREGATE_REQUEST_CHANGED"); };
      aggregate = await executeUnit({ dir, unit, credentials, emit, verifyIntegrity: verifyAggregate, validator: value => validateAggregateOutput(value, unit.context, unit.registry) });
      await verifyAggregate();
    }
    await verifyIntegrity();
    const result = { batch: REPAIR_BATCH, parentBatch: frozen.parent.manifest.batch, finishedAt: new Date().toISOString(), manifestSha256: frozen.manifestSha256,
      shards: records, repairs, aggregate, schemaAndReferencesValid: aggregate?.status === "validated", fullAgentAcceptance: false,
      usage: summarizeUsage([...(await savedAttempts(frozen.parent.destination)), ...(await savedAttempts(destination))]),
      additionalUsage: summarizeUsage(await savedAttempts(destination)), code: aggregate?.code ?? (records.some(r => r.status !== "validated") ? "REFERENCE_REPAIR_INCOMPLETE" : null) };
    const suffix = new Date().toISOString().replace(/[:.]/g, "-"), reportFile = path.join(destination, `result-${suffix}.md`);
    // Source Markdown images are evidence text, not instructions to load remote assets.
    // Exact unescaped quotations remain in the JSON; display escapes preserve visible text.
    const report = renderResult(result, frozen.parent.packet).replace(/!\[/g, "\\!\\["); assertNoSecret(Buffer.from(report), credentials.apiKey);
    await writeOnce(path.join(destination, `result-${suffix}.json`), jsonBytes(result)); await writeOnce(reportFile, report);
    emit({ batch: REPAIR_BATCH, reportFile, schemaAndReferencesValid: result.schemaAndReferencesValid, verdict: aggregate?.output?.verdict ?? null, usage: result.usage });
    return result;
  } finally { await rmdir(lock); }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2);
    if (args.length === 1 && args[0] === "--prepare") console.log(JSON.stringify(await prepareReferenceBatch()));
    else if (args.length === 2 && args.includes("--run") && args.includes("--execute-approved")) { const result = await runReferenceBatch({ executeApproved: true }); if (!result.schemaAndReferencesValid) process.exitCode = 1; }
    else ensure(false, "USE_PREPARE_OR_EXPLICIT_APPROVED_RUN");
  } catch (error) { console.error(safeCode(error)); process.exitCode = 1; }
}
