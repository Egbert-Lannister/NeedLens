import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, writeFile, copyFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ROOT, SOURCE, MODEL, sha256 } from "./gateway-report-review-v07.mjs";
import { prepareBatch, verifyBatch } from "./gateway-chunked-review-v07.mjs";
import { validateShardOutput } from "./gateway-chunked-contract-v07.mjs";
import { prepareReferenceBatch, verifyReferenceBatch, runReferenceBatch, REPAIR_BATCH } from "./gateway-reference-repair-v07.mjs";

const files = ["gateway-report-review-v07.mjs", "gateway-retry-transport-v07.mjs", "gateway-chunked-contract-v07.mjs", "gateway-chunked-review-v07.mjs", "gateway-reference-repair-v07.mjs", "gateway-reference-repair-contract-v07.mjs"];
const json = value => Buffer.from(JSON.stringify(value));
async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), "n2c-reference-driver-"));
  t.after(async () => { await rm(root, { recursive: true, force: true }); });
  await mkdir(path.dirname(path.join(root, SOURCE)), { recursive: true });
  await copyFile(path.join(ROOT, SOURCE), path.join(root, SOURCE));
  await mkdir(path.join(root, "scripts"));
  for (const name of files) await copyFile(path.join(ROOT, "scripts", name), path.join(root, "scripts", name));
  await prepareBatch(root);
  const parent = await verifyBatch(root);
  for (const [index, unit] of parent.units.entries()) {
    const raw = { findings: [], observations: [], coverage: { reviewedEvidenceIds: unit.context.expectedEvidenceIds, limitations: ["Fixture coverage is not a model review."] } };
    if (index === 0) raw.observations.push({ hypothesisId: "h1", status: "context", sourceRefs: ["p99999-0"], statement: "Fixture statement; no semantic evaluation.", limitations: ["Fixture only."] });
    const bytes = json({ model: MODEL, choices: [{ finish_reason: "stop", message: { content: JSON.stringify(raw) } }] });
    const result = { unit: unit.id, attempt: 1, inputsUnchanged: true, requestSha256: sha256(unit.bytes), responseSha256: sha256(bytes), httpStatus: 200, status: index === 0 ? "failed" : "validated", code: index === 0 ? "UNKNOWN_OR_WRONG_SCOPE_SOURCE_REF" : null };
    if (index !== 0) result.output = validateShardOutput(raw, unit.context, unit.registry);
    const dir = path.join(parent.destination, unit.id);
    await writeFile(path.join(dir, "attempt-1.response.json"), bytes);
    await writeFile(path.join(dir, "result.json"), json(result));
  }
  return { root, parent };
}

test("driver freezes only failed reference fields in separate lineage without changing parent", async t => {
  const { root, parent } = await fixture(t);
  const parentFile = path.join(parent.destination, "shard-1", "result.json");
  const before = await readFile(parentFile);
  const prepared = await prepareReferenceBatch(root);
  assert.equal(prepared.manifest.units.length, 1);
  assert.equal(prepared.manifest.units[0].id, "shard-1");
  assert.equal(prepared.manifest.maxAdditionalPhysicalCalls, 6);
  assert.equal(prepared.manifest.parentManifestSha256, parent.manifestSha256);
  const verified = await verifyReferenceBatch(root);
  assert.equal(verified.records.length, 6);
  assert.equal(verified.repairUnits.length, 1);
  assert.deepEqual(await readFile(parentFile), before);
  const request = JSON.parse(await readFile(path.join(prepared.destination, "shard-1", "request.json")));
  assert.equal(request.model, MODEL);
  assert.deepEqual(JSON.parse(request.messages[1].content).fields.map(f => f.path), ["observations.0.sourceRefs"]);
});

test("driver refuses a running parent before creating repair batch", async t => {
  const { root, parent } = await fixture(t);
  await mkdir(path.join(parent.destination, ".run-lock"));
  await assert.rejects(prepareReferenceBatch(root), { code: "PARENT_STILL_RUNNING" });
  await assert.rejects(readFile(path.join(path.dirname(parent.destination), REPAIR_BATCH, "manifest.json")), { code: "ENOENT" });
});

test("driver rejects changed parent bytes, non-reference failures and changed dependencies", async t => {
  const { root, parent } = await fixture(t);
  const file = path.join(parent.destination, "shard-1", "result.json");
  const original = await readFile(file), record = JSON.parse(original);
  await writeFile(file, json({ ...record, code: "RESPONSE_MODEL_MISMATCH" }));
  await assert.rejects(prepareReferenceBatch(root), { code: "PARENT_FAILURE_NOT_REFERENCE_REPAIRABLE" });
  await writeFile(file, original);
  await prepareReferenceBatch(root);
  const responseFile = path.join(parent.destination, "shard-1", "attempt-1.response.json"), response = await readFile(responseFile);
  await writeFile(responseFile, Buffer.concat([response, Buffer.from(" ")]));
  await assert.rejects(verifyReferenceBatch(root), { code: "PARENT_RESPONSE_CHANGED" });
  await writeFile(responseFile, response);
  const dependency = path.join(root, "scripts", "gateway-reference-repair-v07.mjs");
  await writeFile(dependency, Buffer.concat([await readFile(dependency), Buffer.from("\n// Fixture mutation\n")]));
  await assert.rejects(verifyReferenceBatch(root), { code: "REPAIR_INPUTS_CHANGED" });
});

test("driver requires explicit execution approval before accessing any workspace or credentials", async () => {
  await assert.rejects(runReferenceBatch({ workspaceRoot: path.join(os.tmpdir(), "nonexistent-n2c-fixture"), executeApproved: false }), { code: "EXPLICIT_EXECUTION_APPROVAL_REQUIRED" });
});
