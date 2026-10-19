import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { BATCH, SOURCE_SHA256, REASON, PAUSE_REASONS, assertPauseManifest, pauseArguments, pauseOptions, pauseReason, pauseEnvironment } from "./pause-current-agent-r5.mjs";

test("r5 pause pins source and checkpoint lineage rather than claiming a new fresh run", () => {
  assert.equal(BATCH, "current-production-20261004-r5");
  assert.equal(SOURCE_SHA256, "5d1e942f667aad0a2821fe365dc4cdd66669adf7aaf737c25d3abbbe0ea0c903");
  const manifest = { batch: BATCH, sourceSha256: SOURCE_SHA256, researchOrigin: "checkpoint_continuation", freshResearch: false, continuationFrom: { batch: "current-production-20261004-r4", sourceSha256: "5d14bc41e2f22754431ad26eece6fcb76b11d5877fb1a28c9dd34346a59bf0e3" } };
  assert.doesNotThrow(() => assertPauseManifest(manifest));
  for (const changed of [{ ...manifest, batch: "current-production-20261004-r4" }, { ...manifest, sourceSha256: "0".repeat(64) }, { ...manifest, freshResearch: true }, { ...manifest, continuationFrom: null }]) assert.throws(() => assertPauseManifest(changed));
  assert.deepEqual(pauseArguments(["--pause", "--execute-authorized", `--batch=${BATCH}`, "--cases=consumer,developer,specific,sparse", "--reason=superseded_policy"]), ["consumer", "developer", "specific", "sparse"]);
});
test("pause requires exact frozen batch, explicit cases and authorization", () => {
  assert.deepEqual(pauseArguments(["--pause", "--execute-authorized", `--batch=${BATCH}`, "--cases=developer", "--reason=superseded_policy"]), ["developer"]);
  for (const args of [["--pause", `--batch=${BATCH}`, "--cases=developer"], ["--pause", "--execute-authorized", "--batch=other", "--cases=developer"], ["--pause", "--execute-authorized", `--batch=${BATCH}`, "--cases=developer,developer"], ["--pause", "--execute-authorized", `--batch=${BATCH}`]]) assert.throws(() => pauseArguments(args));
});
test("historical failure reason is unchanged by default, developer requires an explicit enum", () => {
  const argv = ["--pause", "--execute-authorized", `--batch=${BATCH}`];
  assert.deepEqual(pauseOptions([...argv, "--cases=specific"]), { cases: ["specific"], reasonCode: "evaluation_failure", reason: REASON, qualityAcceptance: false, humanReview: "not_performed" });
  assert.throws(() => pauseOptions([...argv, "--cases=developer"]), /DEVELOPER_PAUSE_EXPLICIT_REASON_REQUIRED/);
  assert.throws(() => pauseOptions([...argv, "--cases=specific,developer"]), /DEVELOPER_PAUSE_EXPLICIT_REASON_REQUIRED/);
  assert.deepEqual(pauseOptions([...argv, "--cases=developer", "--reason=superseded_policy"]), { cases: ["developer"], reasonCode: "superseded_policy", reason: PAUSE_REASONS.superseded_policy, qualityAcceptance: false, humanReview: "not_performed" });
  assert.equal(pauseOptions([...argv, "--cases=developer", "--reason=evaluation_failure"]).reason, REASON);
  assert.match(PAUSE_REASONS.superseded_policy, /not natural completion, quality acceptance/);
  assert.match(PAUSE_REASONS.superseded_policy, /unknown in-flight outcomes/);
});
test("reason is allowlisted, duplicate or arbitrary text cannot alter the fixed control", () => {
  const argv = ["--pause", "--execute-authorized", `--batch=${BATCH}`, "--cases=developer"];
  for (const extra of [["--reason=anything"], ["--reason="], ["--reason=superseded_policy", "--reason=evaluation_failure"], ["--reason=superseded_policy", "--reason=superseded_policy"], ["--reason=completed"], ["--reason=../../elsewhere"]]) assert.throws(() => pauseOptions([...argv, ...extra]));
  assert.throws(() => pauseReason(["developer"], undefined), /EXPLICIT_REASON/);
  assert.throws(() => pauseReason(["developer"], "constructor"), /INVALID_PAUSE_REASON/);
  assert.deepEqual(pauseReason(["developer"], "superseded_policy"), pauseReason(["specific"], "superseded_policy"));
});
test("pause child receives no credentials, database path, proxies or node injection", () => {
  assert.deepEqual(pauseEnvironment({ PATH: "node", DATABASE_URL: "private", OPENAI_API_KEY: "private", TAVILY_API_KEY: "private", BROWSER_SIDECAR_TOKEN: "private", HTTPS_PROXY: "private", NODE_OPTIONS: "unsafe" }), { PATH: "node" });
});
test("pause config explicitly disables dotenv discovery and does not reload credentials", async () => {
  const config = await readFile(new URL("./pause-current-agent-r5.config.ts", import.meta.url), "utf8");
  assert.match(config, /defineConfig\(\{\s*envDir:\s*false\s*,/);
  assert.doesNotMatch(config, /\b(?:loadEnv|dotenv)\b/);
  assert.match(config, /pause-current-agent-r5\.worker\.test\.ts/);
});
