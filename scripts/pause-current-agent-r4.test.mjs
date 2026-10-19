import test from "node:test";
import assert from "node:assert/strict";
import { BATCH, SOURCE_SHA256, assertPauseManifest, pauseArguments, pauseEnvironment } from "./pause-current-agent-r4.mjs";

test("r4 pause pins source and checkpoint lineage rather than claiming a new fresh run", () => {
  assert.equal(BATCH, "current-production-20261004-r4");
  assert.equal(SOURCE_SHA256, "5d14bc41e2f22754431ad26eece6fcb76b11d5877fb1a28c9dd34346a59bf0e3");
  const manifest = { batch: BATCH, sourceSha256: SOURCE_SHA256, researchOrigin: "checkpoint_continuation", freshResearch: false, continuationFrom: { batch: "current-production-20261004-r3", sourceSha256: "47542c277ab3403f9e5bd4f54453621b7353a8341768c94e3b2fda89a7b399ab" } };
  assert.doesNotThrow(() => assertPauseManifest(manifest));
  for (const changed of [{ ...manifest, batch: "current-production-20261004-r3" }, { ...manifest, sourceSha256: "0".repeat(64) }, { ...manifest, freshResearch: true }, { ...manifest, continuationFrom: null }]) assert.throws(() => assertPauseManifest(changed));
  assert.deepEqual(pauseArguments(["--pause", "--execute-authorized", `--batch=${BATCH}`, "--cases=consumer,developer,specific,sparse"]), ["consumer", "developer", "specific", "sparse"]);
});
test("pause requires exact frozen batch, explicit cases and authorization", () => {
  assert.deepEqual(pauseArguments(["--pause", "--execute-authorized", `--batch=${BATCH}`, "--cases=developer"]), ["developer"]);
  for (const args of [["--pause", `--batch=${BATCH}`, "--cases=developer"], ["--pause", "--execute-authorized", "--batch=other", "--cases=developer"], ["--pause", "--execute-authorized", `--batch=${BATCH}`, "--cases=developer,developer"], ["--pause", "--execute-authorized", `--batch=${BATCH}`]]) assert.throws(() => pauseArguments(args));
});
test("pause child receives no credentials, database path, proxies or node injection", () => {
  assert.deepEqual(pauseEnvironment({ PATH: "node", DATABASE_URL: "private", OPENAI_API_KEY: "private", TAVILY_API_KEY: "private", BROWSER_SIDECAR_TOKEN: "private", HTTPS_PROXY: "private", NODE_OPTIONS: "unsafe" }), { PATH: "node" });
});
