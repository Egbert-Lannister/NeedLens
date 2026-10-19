import test from "node:test";
import assert from "node:assert/strict";
import { auditArguments, metadataUrl, auditRepository, auditInventory, buildAudit } from "./audit-current-agent-r4-github-public.mjs";
import { BATCH, SOURCE_SHA256 } from "./pause-current-agent-r4.mjs";
import { sha } from "./current-agent-acceptance-v07.mjs";
const token = "synthetic-test-token-never-real";
const repository = (repo = "public-owner/public-repo", extra = {}) => ({ id: 123, full_name: repo, private: false, visibility: "public", url: `https://api.github.com/repos/${repo}`, html_url: `https://github.com/${repo}`, ...extra });

test("audit requires exact r4 batch, explicit authorization and safe new output name; no research actions", () => {
  const args = ["--audit-public-visibility", "--execute-authorized", `--batch=${BATCH}`, "--output=github-visibility-fixture"];
  assert.equal(auditArguments(args).output, "github-visibility-fixture");
  for (const invalid of [args.filter(x => x !== "--execute-authorized"), [...args, "--resume"], [...args, "--output=other"], args.map(x => x.startsWith("--batch=") ? "--batch=current-production-20261004-r3" : x), args.map(x => x.startsWith("--output=") ? "--output=../outside" : x)]) assert.throws(() => auditArguments(invalid));
});
test("request URL can only address an existing repository metadata endpoint", () => {
  assert.equal(metadataUrl("owner/repo"), "https://api.github.com/repos/owner/repo");
  for (const repo of ["KyaniteLabs/.github", "owner/.git", "owner/_repo", "owner/-repo"]) assert.equal(metadataUrl(repo), `https://api.github.com/repos/${repo}`);
  for (const value of ["owner/.", "owner/..", ".owner/repo", "owner/repo/issues/1", "../private", "owner/%2f", "owner/repo?token=x", "https://github.com/owner/repo", "owner/repo#comment", "owner\\repo"]) assert.throws(() => metadataUrl(value));
});
test("verified public metadata retains byte-exact raw JSON and per-response time without request headers", async () => {
  const raw = Buffer.from(JSON.stringify(repository()) + "\n"), stored = [], times = ["2026-10-04T12:00:00.000Z", "2026-10-04T12:00:00.010Z"];
  const result = await auditRepository("public-owner/public-repo", token, { timestamp: () => times.shift(), fetchImpl: async (url, init) => { assert.equal(url, "https://api.github.com/repos/public-owner/public-repo"); assert.equal(init.method, "GET"); assert.equal(init.redirect, "error"); assert.equal(init.headers.Authorization, `Bearer ${token}`); assert.ok(init.signal instanceof AbortSignal); return new Response(raw); }, savePublicRaw: async (name, bytes) => stored.push({ name, bytes }) });
  assert.equal(result.status, "public"); assert.equal(result.rawSha256, sha(raw)); assert.equal(result.checkedAt, "2026-10-04T12:00:00.010Z"); assert.equal(result.checkedAtPrecision, "per_repository_response");
  assert.equal(stored.length, 1); assert.equal(Buffer.compare(stored[0].bytes, raw), 0); assert.equal(result.rawFile, stored[0].name); assert.equal(JSON.stringify(result).includes(token), false); assert.equal(result.headers, undefined);
});
test("private/internal/unknown and mismatched identity metadata never reach raw storage", async () => {
  let writes = 0;
  for (const extra of [{ private: true, visibility: "private" }, { private: false, visibility: "internal" }, { private: false, visibility: undefined }, { full_name: "other/repo" }, { id: null }, { url: "https://api.github.com/repos/other/repo" }, { html_url: "https://github.com/other/repo" }]) {
    const result = await auditRepository("public-owner/public-repo", token, { fetchImpl: async () => new Response(JSON.stringify(repository(undefined, extra))), savePublicRaw: async () => { writes++; } });
    assert.equal(result.rawStored, false); assert.notEqual(result.status, "public");
  }
  assert.equal(writes, 0);
});
test("redirected responses and HTTP errors are rejected without storing or consuming their body", async () => {
  let consumed = 0, cancelled = 0;
  const errorResponse = { status: 403, redirected: false, url: "https://api.github.com/repos/public-owner/public-repo", body: { cancel: async () => { cancelled++; }, getReader: () => { consumed++; throw Error("must not consume"); } } };
  const result = await auditRepository("public-owner/public-repo", token, { fetchImpl: async () => errorResponse, savePublicRaw: async () => assert.fail("private error saved") });
  assert.equal(result.http, 403); assert.equal(result.stopFurtherRequests, true); assert.equal(consumed, 0); assert.equal(cancelled, 1);
  const redirected = await auditRepository("public-owner/public-repo", token, { fetchImpl: async () => ({ ...errorResponse, status: 200, redirected: true }), savePublicRaw: async () => assert.fail("redirect saved") });
  assert.equal(redirected.status, "unverified"); assert.equal(consumed, 0);
});
test("secret echo, malformed JSON and timeout are not saved, retried, or exposed in diagnostics", async () => {
  let calls = 0, writes = 0;
  for (const value of [JSON.stringify(repository(undefined, { description: token })), "not JSON"]) {
    const result = await auditRepository("public-owner/public-repo", token, { fetchImpl: async () => { calls++; return new Response(value); }, savePublicRaw: async () => { writes++; } });
    assert.equal(result.rawStored, false); assert.equal(JSON.stringify(result).includes(token), false);
  }
  const timed = await auditRepository("public-owner/public-repo", token, { fetchImpl: async () => { calls++; throw new DOMException("secret details", "TimeoutError"); }, savePublicRaw: async () => { writes++; } });
  assert.equal(timed.code, "METADATA_REQUEST_TIMEOUT"); assert.equal(calls, 3); assert.equal(writes, 0);
});
test("four-wide work stops starting requests after auth/rate failure, retaining unrequested records", async () => {
  const inventory = Array.from({ length: 8 }, (_, i) => ({ caseId: "developer", evidenceId: `e${i}`, runId: "run", repo: `owner/repo${i}`, url: `https://github.com/owner/repo${i}/issues/1`, kind: "discussion" }));
  let calls = 0, active = 0, max = 0;
  const results = await auditInventory(inventory, token, { fetchImpl: async url => { calls++; active++; max = Math.max(max, active); if (url.endsWith("repo0")) { active--; return new Response("not read", { status: 429 }); } await new Promise(resolve => setTimeout(resolve, 10)); active--; return new Response(JSON.stringify(repository(url.slice("https://api.github.com/repos/".length)))); }, savePublicRaw: async () => {} });
  assert.ok(max <= 4); assert.equal(calls, 4); assert.equal(results.length, 8); assert.equal(results.filter(r => r.code === "NOT_REQUESTED_AFTER_AUTH_OR_RATE_STOP").length, 4);
  assert.equal(results.reduce((n, r) => n + r.evidence.length, 0), 8);
});
test("audit contract records fresh r4 source, complete inventory hash, actual public raw proof and non-human limitations", () => {
  const inventory = [{ caseId: "developer", evidenceId: "e1", runId: "r1", repo: "o/r", url: "https://github.com/o/r/issues/1", kind: "discussion" }], checkedAt = "2026-10-04T12:00:00.010Z";
  const repositories = [{ repo: "o/r", status: "public", http: 200, private: false, visibility: "public", checkedAt, rawFile: "raw/file.json", rawSha256: "a".repeat(64), rawStored: true, evidence: [{ caseId: "developer", evidenceId: "e1", runId: "r1" }] }];
  const audit = buildAudit(inventory, repositories, { startedAt: "2026-10-04T12:00:00.000Z", completedAt: checkedAt }, { databases: {} });
  assert.equal(audit.batch, BATCH); assert.equal(audit.sourceSha256, SOURCE_SHA256); assert.equal(audit.summary.publicConfirmed, 1); assert.equal(audit.summary.unverified, 0); assert.equal(audit.inventorySha256, sha(JSON.stringify(inventory))); assert.equal(audit.method.automaticRetries, 0); assert.equal(audit.method.issueBodiesRead, 0); assert.match(audit.resultBasis, /Fresh official GitHub/); assert.match(audit.resultBasis, /No inherited r3 verdict/); assert.equal(audit.classification, "engineering_ai_check_not_human_acceptance");
});
