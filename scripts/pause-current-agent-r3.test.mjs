import test from "node:test";
import assert from "node:assert/strict";
import { BATCH, pauseArguments, pauseEnvironment } from "./pause-current-agent-r3.mjs";
test("pause requires exact frozen batch, explicit cases and authorization", () => {
  assert.deepEqual(pauseArguments(["--pause", "--execute-authorized", `--batch=${BATCH}`, "--cases=developer"]), ["developer"]);
  for (const args of [["--pause", `--batch=${BATCH}`, "--cases=developer"], ["--pause", "--execute-authorized", "--batch=other", "--cases=developer"], ["--pause", "--execute-authorized", `--batch=${BATCH}`, "--cases=developer,developer"], ["--pause", "--execute-authorized", `--batch=${BATCH}`]]) assert.throws(() => pauseArguments(args));
});
test("pause child receives no credentials, database path, proxies or node injection", () => {
  assert.deepEqual(pauseEnvironment({ PATH: "node", DATABASE_URL: "private", OPENAI_API_KEY: "private", TAVILY_API_KEY: "private", BROWSER_SIDECAR_TOKEN: "private", HTTPS_PROXY: "private", NODE_OPTIONS: "unsafe" }), { PATH: "node" });
});

