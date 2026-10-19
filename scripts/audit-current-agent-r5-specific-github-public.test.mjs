import test from "node:test";
import assert from "node:assert/strict";
import { readFile, mkdir, mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { PIN, auditArguments, assertPinnedInventory, auditAnonymousRepository, auditAnonymousInventory, buildAudit } from "./audit-current-agent-r5-specific-github-public.mjs";
import { sha, fileHash } from "./current-agent-acceptance-v07.mjs";
import { verifyGithubVisibilityAudit } from "./prepare-current-agent-continuation-v07.mjs";
const prepause = JSON.parse(await readFile(new URL("../docs/research-validation-v07/r5-specific-failure-prepause-20261004.json", import.meta.url), "utf8"));
const pausedProof = () => ({ ...prepause, databaseSha256: "a".repeat(64), pauseProof: { path: "operator-controls/pause-fixture/specific/result.json", sha256: "b".repeat(64), afterDatabaseSha256: "a".repeat(64) } });
const args = () => ["--audit-public-visibility", "--execute-authorized", `--batch=${PIN.batch}`, "--case=specific", `--execution=${PIN.execution}`, "--output=github-specific-fixture", "--pause-audit=operator-controls/pause-fixture/specific/result.json", `--expected-pause-audit-sha256=${"a".repeat(64)}`, `--expected-database-sha256=${"b".repeat(64)}`];
const repo = "public-owner/public-repo", registration = () => new Set([repo]), payload = extra => ({ id: 123, full_name: repo, private: false, visibility: "public", url: `https://api.github.com/repos/${repo}`, html_url: `https://github.com/${repo}`, ...extra });

test("inspect is read-only; live audit requires exact specific execution, pause and DB pins", () => {
  assert.equal(auditArguments(["--inspect"]).execute, false);
  assert.equal(auditArguments(args()).execute, true);
  for (const invalid of [[], ["--inspect", "--execute-authorized"], args().filter(a => a !== "--execute-authorized"), args().filter(a => !a.startsWith("--expected-database-sha256=")), args().map(a => a === "--case=specific" ? "--case=developer" : a), args().map(a => a.startsWith("--execution=") ? "--execution=latest" : a), args().map(a => a.startsWith("--batch=") ? "--batch=current-production-20261004-r4" : a), args().map(a => a.startsWith("--output=") ? "--output=../outside" : a), [...args(), "--token=private"], [...args(), "--execute-authorized"], [...args(), "--resume"]]) assert.throws(() => auditArguments(invalid));
});
test("only the exact frozen 60-record/17-repository specific inventory is registered", () => {
  assertPinnedInventory(prepause.inventory);
  for (const rows of [prepause.inventory.slice(1), prepause.inventory.toReversed(), prepause.inventory.map((e, i) => i ? e : { ...e, caseId: "developer" }), prepause.inventory.map((e, i) => i ? e : { ...e, runId: "other" }), prepause.inventory.map((e, i) => i ? e : { ...e, repo: "other/repo" })]) assert.throws(() => assertPinnedInventory(rows));
});
test("anonymous metadata uses fixed GET, omits credentials/cookies, retains exact public response bytes", async () => {
  const raw = Buffer.from(JSON.stringify(payload()) + "\n"), saved = [], times = ["2026-10-04T18:00:00.000Z", "2026-10-04T18:00:00.010Z"];
  const result = await auditAnonymousRepository(repo, registration(), { timestamp: () => times.shift(), fetchImpl: async (url, init) => { assert.equal(url, `https://api.github.com/repos/${repo}`); assert.equal(init.method, "GET"); assert.equal(init.redirect, "error"); assert.equal(init.credentials, "omit"); assert(!Object.keys(init.headers).some(k => /authorization|cookie/i.test(k))); assert(init.signal instanceof AbortSignal); return new Response(raw); }, savePublicRaw: async (file, bytes) => saved.push({ file, bytes }) });
  assert.equal(result.status, "public"); assert.equal(result.rawSha256, sha(raw)); assert.equal(result.checkedAtPrecision, "per_repository_response"); assert.equal(result.checkedAt, "2026-10-04T18:00:00.010Z"); assert.equal(saved.length, 1); assert.deepEqual(saved[0].bytes, raw); assert.equal(saved[0].file, result.rawFile);
});
test("unregistered repositories are rejected before fetch", async () => {
  let calls = 0; await assert.rejects(() => auditAnonymousRepository("other/repo", registration(), { fetchImpl: async () => { calls++; throw Error("must not reach"); } }), /NOT_REGISTERED/); assert.equal(calls, 0);
});
test("private, redirected, wrong identity, malformed and oversized metadata are not saved", async () => {
  let writes = 0;
  for (const response of [new Response(JSON.stringify(payload({ private: true, visibility: "private" }))), new Response(JSON.stringify(payload({ full_name: "other/repo" }))), new Response(JSON.stringify(payload({ visibility: "internal" }))), new Response("not json"), new Response("small", { headers: { "content-length": "2097153" } }), { status: 200, redirected: true, body: { cancel: async () => {} } }]) {
    const result = await auditAnonymousRepository(repo, registration(), { fetchImpl: async () => response, savePublicRaw: async () => { writes++; } }); assert.equal(result.rawStored, false); assert.notEqual(result.status, "public");
  }
  assert.equal(writes, 0);
});
test("error bodies are never consumed; auth/rate failures stop all subsequent sequential calls without retries", async () => {
  let calls = 0, consumed = 0, cancelled = 0;
  const rows = [0, 1, 2].map(i => ({ caseId: "specific", evidenceId: `e${i}`, runId: PIN.runId, repo: `owner/repo${i}` }));
  const results = await auditAnonymousInventory(rows, { fetchImpl: async () => { calls++; return { status: 429, redirected: false, body: { cancel: async () => { cancelled++; }, getReader: () => { consumed++; throw Error("error body"); } } }; }, savePublicRaw: async () => assert.fail("must not save") });
  assert.equal(calls, 1); assert.equal(cancelled, 1); assert.equal(consumed, 0); assert.equal(results.length, 3); assert.equal(results.filter(r => r.code === "NOT_REQUESTED_AFTER_AUTH_OR_RATE_STOP").length, 2);
});
test("timeouts stay unverified with no retry or credential fallback", async () => {
  let calls = 0; const result = await auditAnonymousRepository(repo, registration(), { fetchImpl: async () => { calls++; throw new DOMException("private implementation text", "TimeoutError"); }, savePublicRaw: async () => assert.fail("must not save") });
  assert.equal(result.code, "METADATA_REQUEST_TIMEOUT"); assert.equal(calls, 1); assert.equal(JSON.stringify(result).includes("private implementation text"), false);
});
test("R5 audit contract uses fresh anonymous specific-only identity and preserves limited outcomes", () => {
  const repositories = prepause.repositories.map(repo => ({ repo, status: "unverified", private: null }));
  assert.throws(() => buildAudit(prepause, repositories, {}), /PAUSED_PROOF_REQUIRED/);
  const audit = buildAudit(pausedProof(), repositories, { startedAt: "2026-10-04T18:00:00.000Z", completedAt: "2026-10-04T18:00:01.000Z" });
  assert.equal(audit.batch, PIN.batch); assert.equal(audit.sourceSha256, PIN.sourceSha256); assert.equal(audit.inventorySha256, PIN.inventorySha256); assert.equal(audit.summary.repositoryCount, 17); assert.equal(audit.summary.evidenceCount, 60); assert.equal(audit.summary.unverified, 17); assert.deepEqual(audit.summary.caseCounts, { specific: 60 }); assert.equal(audit.method.concurrency, 1); assert.equal(audit.method.automaticRetries, 0); assert.match(audit.method.credentials, /none/); assert.match(audit.resultBasis, /No R4 result was relabeled/); assert.equal(audit.method.issueBodiesRead, 0); assert.equal(audit.method.commentsRead, 0); assert.equal(audit.method.searchesPerformed, 0);
});
test("synthetic anonymous transcript is accepted by the unchanged failed-continuation visibility verifier", async () => {
  const base = await mkdtemp(path.join(tmpdir(), "n2c-specific-audit-")), relative = `${PIN.batch}/operator-audits/synthetic/audit.json`, folder = path.dirname(path.join(base, relative));
  await mkdir(path.join(folder, "raw"), { recursive: true }); let calls = 0;
  try {
    const repositories = await auditAnonymousInventory(prepause.inventory, { timestamp: () => "2026-10-04T18:00:00.010Z", fetchImpl: async (url, init) => { calls++; assert.equal(init.credentials, "omit"); const name = url.slice("https://api.github.com/repos/".length); return new Response(JSON.stringify({ id: calls, full_name: name, private: false, visibility: "public", url, html_url: `https://github.com/${name}` })); }, savePublicRaw: async (file, bytes) => writeFile(path.join(folder, file), bytes, { flag: "wx" }) });
    const audit = buildAudit(pausedProof(), repositories, { startedAt: "2026-10-04T18:00:00.000Z", completedAt: "2026-10-04T18:00:01.000Z" }); await writeFile(path.join(base, relative), JSON.stringify(audit), { flag: "wx" });
    const result = await verifyGithubVisibilityAudit({ parent: PIN.batch, parentSourceSha256: PIN.sourceSha256, cases: ["specific"], githubVisibilityAudit: relative, githubVisibilityAuditSha256: await fileHash(path.join(base, relative)) }, base, prepause.inventory);
    assert.equal(calls, 17); assert.equal(result.selectedGithubRecords, 60); assert.equal(result.responseRetention.retainedAndVerified, 17);
  } finally { assert(path.resolve(base).startsWith(path.join(tmpdir(), "n2c-specific-audit-"))); await rm(base, { recursive: true }); }
});
