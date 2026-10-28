import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { documentExtractionEnvironment } from "./document-extract-environment.mjs";

test("whitelist retains runtime configuration without unrelated secrets", () => {
  const env = documentExtractionEnvironment({ Path: "runtime-path", SystemRoot: "system", DOCUMENT_EXTRACT_TOKEN: "test-token", DOCUMENT_EXTRACT_PORT: "8767", OPENAI_API_KEY: "secret", NEXTAUTH_SECRET: "secret", CREDENTIALS_ENCRYPTION_KEY: "secret", DATABASE_URL: "secret", BROWSER_SIDECAR_TOKEN: "secret", PYTHONPATH: "unexpected-imports", UNKNOWN_SECRET: "secret" });
  assert.deepEqual(env, { Path: "runtime-path", SystemRoot: "system", DOCUMENT_EXTRACT_TOKEN: "test-token", DOCUMENT_EXTRACT_PORT: "8767" });
});

test("spawned process cannot see application credentials", () => {
  const env = documentExtractionEnvironment({ ...process.env, OPENAI_API_KEY: "test-secret", CREDENTIALS_ENCRYPTION_KEY: "test-secret", UNKNOWN_SECRET: "test-secret", DOCUMENT_EXTRACT_TOKEN: "test-extractor-token" });
  const child = spawnSync(process.execPath, ["-e", "console.log(JSON.stringify({model:!!process.env.OPENAI_API_KEY,encryption:!!process.env.CREDENTIALS_ENCRYPTION_KEY,unknown:!!process.env.UNKNOWN_SECRET,extractor:process.env.DOCUMENT_EXTRACT_TOKEN}))"], { env, encoding: "utf8" });
  assert.equal(child.status, 0, child.stderr);
  assert.deepEqual(JSON.parse(child.stdout), { model: false, encryption: false, unknown: false, extractor: "test-extractor-token" });
});
