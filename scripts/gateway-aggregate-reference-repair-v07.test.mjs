import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, copyFile, cp, readFile, writeFile, rm, rmdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ROOT, SOURCE } from "./gateway-report-review-v07.mjs";
import { BATCH as ORIGINAL_BATCH } from "./gateway-chunked-review-v07.mjs";
import { REPAIR_BATCH } from "./gateway-reference-repair-v07.mjs";
import { inspectSynthesis, prepareSynthesisRepair, verifySynthesisRepair, runSynthesisRepair } from "./gateway-aggregate-reference-repair-v07.mjs";

// Local regression against copies of immutable public-corpus artifacts; never credentials or network.
const dependencies = ["gateway-report-review-v07.mjs", "gateway-retry-transport-v07.mjs", "gateway-chunked-contract-v07.mjs", "gateway-chunked-review-v07.mjs", "gateway-reference-repair-v07.mjs", "gateway-reference-repair-contract-v07.mjs", "gateway-aggregate-reference-repair-v07.mjs", "gateway-aggregate-reference-contract-v07.mjs"];
const bench = "prisma/backups/verification/bench-v07";
async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), "n2c-synthesis-driver-"));
  t.after(async () => { assert.equal(path.dirname(root), path.resolve(os.tmpdir())); await rm(root, { recursive: true, force: true }); });
  await mkdir(path.dirname(path.join(root, SOURCE)), { recursive: true });
  await copyFile(path.join(ROOT, SOURCE), path.join(root, SOURCE));
  await mkdir(path.join(root, "scripts"));
  for (const file of dependencies) await copyFile(path.join(ROOT, "scripts", file), path.join(root, "scripts", file));
  for (const batch of [ORIGINAL_BATCH, REPAIR_BATCH]) await cp(path.join(ROOT, bench, batch), path.join(root, bench, batch), { recursive: true, errorOnExist: true });
  return root;
}

test("synthesis repair reconstructs full parent lineage without mutating original aggregate", async t => {
  const root = await fixture(t), inspected = await inspectSynthesis(root);
  assert.equal(inspected.records.length, 6);
  assert.equal(inspected.records.every(record => record.status === "validated"), true);
  const sourceFile = path.join(root, bench, REPAIR_BATCH, "aggregate", "attempt-1.response.json"), original = await readFile(sourceFile);
  const prepared = await prepareSynthesisRepair(root), verified = await verifySynthesisRepair(root);
  assert.equal(prepared.manifest.maxPhysicalCalls, 3);
  assert.match(verified.manifestSha256, /^[a-f0-9]{64}$/);
  assert.equal(prepared.manifest.parentManifestSha256, inspected.prior.manifestSha256);
  assert.deepEqual(await readFile(sourceFile), original);
  assert.deepEqual(await readFile(path.join(prepared.destination, "request.json")), inspected.built.bytes);
});

test("synthesis repair refuses active parent and changed failed aggregate response", async t => {
  const root = await fixture(t), parent = path.join(root, bench, REPAIR_BATCH), lock = path.join(parent, ".run-lock");
  await mkdir(lock);
  await assert.rejects(inspectSynthesis(root), { code: "PARENT_STILL_RUNNING" });
  await rmdir(lock);
  const result = JSON.parse(await readFile(path.join(parent, "aggregate", "result.json")));
  const responseFile = path.join(parent, "aggregate", `attempt-${result.attempt}.response.json`);
  await writeFile(responseFile, Buffer.concat([await readFile(responseFile), Buffer.from(" ")]));
  await assert.rejects(inspectSynthesis(root), { code: "PARENT_RESPONSE_CHANGED" });
});

test("synthesis repair refuses request or implementation drift after preparation", async t => {
  const root = await fixture(t), prepared = await prepareSynthesisRepair(root);
  const file = path.join(prepared.destination, "request.json"), original = await readFile(file);
  await writeFile(file, Buffer.concat([original, Buffer.from(" ")]));
  await assert.rejects(verifySynthesisRepair(root), { code: "REPAIR_REQUEST_CHANGED" });
  await writeFile(file, original);
  const dependency = path.join(root, "scripts", "gateway-aggregate-reference-repair-v07.mjs");
  await writeFile(dependency, Buffer.concat([await readFile(dependency), Buffer.from("\n// Fixture mutation\n")]));
  await assert.rejects(verifySynthesisRepair(root), { code: "REPAIR_INPUTS_CHANGED" });
});

test("synthesis execution fails closed before reading credentials without explicit approval", async () => {
  await assert.rejects(runSynthesisRepair({ workspaceRoot: path.join(os.tmpdir(), "nonexistent-n2c-fixture"), executeApproved: false }), { code: "EXPLICIT_EXECUTION_APPROVAL_REQUIRED" });
});
