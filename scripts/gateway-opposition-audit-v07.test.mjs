import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, copyFile, cp, readFile, writeFile, rm, rmdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ROOT, SOURCE } from "./gateway-report-review-v07.mjs";
import { BATCH as ORIGINAL_BATCH } from "./gateway-chunked-review-v07.mjs";
import { REPAIR_BATCH } from "./gateway-reference-repair-v07.mjs";
import { BATCH as SYNTHESIS_BATCH } from "./gateway-aggregate-reference-repair-v07.mjs";
import { inspectOpposition, prepareOppositionAudit, verifyOppositionAudit, runOppositionAudit } from "./gateway-opposition-audit-v07.mjs";

// Copies only the already frozen public corpus and records. No credentials, application DB or network.
const dependencies = ["gateway-report-review-v07.mjs", "gateway-retry-transport-v07.mjs", "gateway-chunked-contract-v07.mjs", "gateway-chunked-review-v07.mjs", "gateway-reference-repair-v07.mjs", "gateway-reference-repair-contract-v07.mjs", "gateway-aggregate-reference-repair-v07.mjs", "gateway-aggregate-reference-contract-v07.mjs", "gateway-opposition-audit-v07.mjs", "gateway-opposition-audit-contract-v07.mjs"];
const bench = "prisma/backups/verification/bench-v07";
async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), "n2c-opposition-driver-"));
  t.after(async () => { assert.equal(path.dirname(root), path.resolve(os.tmpdir())); await rm(root, { recursive: true, force: true }); });
  await mkdir(path.dirname(path.join(root, SOURCE)), { recursive: true });
  await copyFile(path.join(ROOT, SOURCE), path.join(root, SOURCE));
  await mkdir(path.join(root, "scripts"));
  for (const file of dependencies) await copyFile(path.join(ROOT, "scripts", file), path.join(root, "scripts", file));
  for (const batch of [ORIGINAL_BATCH, REPAIR_BATCH, SYNTHESIS_BATCH]) await cp(path.join(ROOT, bench, batch), path.join(root, bench, batch), { recursive: true, errorOnExist: true });
  return root;
}

test("opposition driver rebuilds immutable nested lineage with distinct batch roots", async t => {
  const root = await fixture(t), inspected = await inspectOpposition(root);
  const paths = [inspected.prior.prior.parent.destination, inspected.prior.prior.destination, inspected.prior.destination, inspected.destination];
  assert.equal(new Set(paths).size, 4);
  assert.equal(inspected.prior.records.length, 6);
  assert.equal(inspected.prior.prior.parent.packet.evidence.length, 195);
  const parentFile = path.join(inspected.prior.destination, "result.json"), before = await readFile(parentFile);
  const prepared = await prepareOppositionAudit(root), verified = await verifyOppositionAudit(root);
  assert.equal(prepared.manifest.maxPhysicalCalls, 3);
  assert.equal(prepared.manifest.bindings.parentManifestSha256, inspected.prior.manifestSha256);
  assert.match(verified.manifestSha256, /^[a-f0-9]{64}$/);
  assert.deepEqual(await readFile(parentFile), before);
});

test("opposition driver refuses active parent and changed synthesis response", async t => {
  const root = await fixture(t), parent = path.join(root, bench, SYNTHESIS_BATCH), lock = path.join(parent, ".run-lock");
  await mkdir(lock);
  await assert.rejects(inspectOpposition(root), { code: "PARENT_STILL_RUNNING" });
  await rmdir(lock);
  const result = JSON.parse(await readFile(path.join(parent, "result.json")));
  const responseFile = path.join(parent, `attempt-${result.attempt}.response.json`);
  await writeFile(responseFile, Buffer.concat([await readFile(responseFile), Buffer.from(" ")]));
  await assert.rejects(inspectOpposition(root), { code: "PARENT_RESPONSE_CHANGED" });
});

test("opposition driver refuses request and implementation drift after preparation", async t => {
  const root = await fixture(t), prepared = await prepareOppositionAudit(root);
  const file = path.join(prepared.destination, "request.json"), original = await readFile(file);
  await writeFile(file, Buffer.concat([original, Buffer.from(" ")]));
  await assert.rejects(verifyOppositionAudit(root), { code: "OPPOSITION_REQUEST_CHANGED" });
  await writeFile(file, original);
  const dependency = path.join(root, "scripts", "gateway-opposition-audit-v07.mjs");
  await writeFile(dependency, Buffer.concat([await readFile(dependency), Buffer.from("\n// Fixture mutation\n")]));
  await assert.rejects(verifyOppositionAudit(root), { code: "OPPOSITION_INPUTS_CHANGED" });
});

test("opposition driver refuses missing execution approval before credential access", async () => {
  await assert.rejects(runOppositionAudit({ workspaceRoot: path.join(os.tmpdir(), "nonexistent-n2c-fixture"), executeApproved: false }), { code: "EXPLICIT_EXECUTION_APPROVAL_REQUIRED" });
});
