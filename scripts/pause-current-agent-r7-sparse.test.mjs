import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { BATCH, SOURCE_SHA256, assertPauseManifest, pauseArguments, pauseEnvironment } from "./pause-current-agent-r7-sparse.mjs";
import { PIN, assertR7FailureEvidence } from "./inspect-failed-r7-sparse-v07.mjs";
import { ROOT } from "./current-agent-acceptance-v07.mjs";

const argv = () => ["--pause", "--execute-authorized", `--batch=${BATCH}`, "--cases=sparse"];
const manifest = () => ({ batch: BATCH, sourceSha256: SOURCE_SHA256, researchOrigin: "repaired_failure_continuation", freshResearch: false, continuationProtocol: "explicit_failed_r6_sparse_arm_continuation_v1", continuationFrom: { batch: "current-production-20261004-r6", sourceSha256: "3229614c9023a7f4aa47c5281027db1ea1aede303783cd24939893bdf1d7a49b" } });

test("R7 pause requires explicit authorization and exactly the sparse arm", () => {
  assert.deepEqual(pauseArguments(argv()), ["sparse"]);
  for (const args of [argv().filter(a => a !== "--execute-authorized"), argv().map(a => a === "--cases=sparse" ? "--cases=sparse,consumer" : a), argv().map(a => a === "--cases=sparse" ? "--cases=consumer" : a), [...argv(), "--resume"], [...argv(), "--execute-authorized"], argv().map(a => a.startsWith("--batch=") ? "--batch=current-production-20261004-r6" : a), [...argv(), "--api-key=secret"]]) assert.throws(() => pauseArguments(args));
});

test("R7 pause preserves the exact failed-continuation lineage, not a fresh arm", () => {
  assert.doesNotThrow(() => assertPauseManifest(manifest()));
  for (const value of [{ ...manifest(), sourceSha256: "0".repeat(64) }, { ...manifest(), freshResearch: true }, { ...manifest(), continuationProtocol: "fresh" }, { ...manifest(), continuationFrom: null }]) assert.throws(() => assertPauseManifest(value));
});

test("pause environment strips credentials, database, proxies and process injection", () => {
  assert.deepEqual(pauseEnvironment({ PATH: "node", TEMP: "scratch", DATABASE_URL: "private", OPENAI_API_KEY: "private", TAVILY_API_KEY: "private", BROWSER_SIDECAR_TOKEN: "private", HTTPS_PROXY: "private", NODE_OPTIONS: "unsafe", NODE_PATH: "unsafe", npm_config_registry: "wrong", N2C_PAUSE_R7_SPARSE_AUTHORIZED: "1" }), { PATH: "node", TEMP: "scratch" });
});

test("read-only real R7 terminal replay rejects live, incomplete, altered and non-fidelity failure records", async () => {
  const folder = path.join(ROOT, "prisma/backups/verification/bench-v07", PIN.batch, "sparse-engine3", PIN.execution);
  const json = async file => JSON.parse(await readFile(path.join(folder, file), "utf8"));
  const calls = await Promise.all(PIN.calls.map(async pin => { const id = String(pin.number).padStart(6, "0"), response = await json(`calls/${id}.response.raw.json`), content = response.choices[0].message.content; return { finished: await json(`calls/${id}.finished.json`), content, candidate: JSON.parse(content) }; }));
  const input = { metrics: await json("metrics.json"), run: await json("run.json"), result: await json("process-result.json"), calls, owner: await json("released-executor-lock/owner.json"), child: await json("released-executor-lock/child.json"), ownerAlive: false, childAlive: false, activeLock: false };
  // Replays immutable public raw records in memory; no database open or process-control call.
  assert.doesNotThrow(() => assertR7FailureEvidence(input));
  for (const changed of [{ ...input, ownerAlive: true }, { ...input, childAlive: true }, { ...input, activeLock: true }, { ...input, child: null }, { ...input, result: { ...input.result, exitCode: 0 } }, { ...input, result: { ...input.result, signal: "SIGTERM" } }, { ...input, metrics: { ...input.metrics, unknownUsageRequests: 1 } }, { ...input, calls: [] }, { ...input, calls: calls.slice(0, 1) }, { ...input, calls: [{ ...calls[0], finished: { ...calls[0].finished, responseSha256: "0".repeat(64) } }, calls[1]] }, { ...input, run: { ...input.run, status: "completed" } }, { ...input, run: { ...input.run, error: "different failure" } }, { ...input, calls: [{ ...calls[0], candidate: { checks: [] } }, calls[1]] }]) assert.throws(() => assertR7FailureEvidence(changed));
});
