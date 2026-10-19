import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { argumentsForCorrection, validateCorrectionInput, assertCorrectionScope, isPublicCorrectionEvidence, preservedHistory, assertHistoryPreserved, evidenceMapping, assertCorrectionWorker, bindCorrectionTransport, freezeCorrectionSource, PARENT, SOURCE_SHA256 } from "./correction-revision-acceptance-v07.mjs";
import { objectiveFor, SOURCES, treeDigest, fileHash } from "./current-agent-acceptance-v07.mjs";

const source = { caseId: "consumer", runId: "synthetic-run", projectId: "synthetic-project", revision: 1, snapshotId: "synthetic-snapshot", plan: { objective: "Synthetic unit test objective", targetUsers: "Synthetic audience", markets: [{ language: "zh", priority: 1 }, { language: "en", priority: 1 }], hypotheses: [{ id: "h1", question: "Synthetic question?", importance: "core", requiresDirectFeedback: true }], sourceIds: SOURCES, tasks: [], assumptions: [] }, evidence: [{ id: "e1", hypothesisIds: ["h1"] }] };
const correction = () => ({ schemaVersion: 1, caseId: source.caseId, runId: source.runId, projectId: source.projectId, expectedRevision: 1, sourceSnapshotId: source.snapshotId, provenance: { kind: "engineering_ai_review_not_user_testimony", reviewer: "Synthetic offline fixture", basis: "Synthetic contract check only; never used in actual acceptance", observedAt: "2026-10-04T12:00:00.000Z", originalContextReviewed: true, containsPrivateMaterial: false }, items: [{ kind: "interpretation", hypothesisId: "h1", evidenceId: "e1", reason: "Synthetic correction reason, not a real finding" }] });
const view = () => ({ id: source.runId, project_id: source.projectId, engine_version: 3, server_advance: false, objective: objectiveFor(source.caseId), research: { revision: 2, plan: structuredClone(source.plan), tasks: [] } });

test("fork worker must be a direct child of the registered live Vitest CLI under its live executor lock", () => {
  const lock = { execution: "test", pid: 100 }, child = { pid: 200 }, ids = { pid: 300, ppid: 200, isAlive: p => [100, 200].includes(p) };
  assert.equal(assertCorrectionWorker(lock, child, "test", ids).relationship, "registered_cli_direct_fork");
  for (const args of [[lock, child, "other", ids], [lock, child, "test", { ...ids, ppid: 400 }], [lock, child, "test", { ...ids, pid: 200 }], [lock, child, "test", { ...ids, isAlive: p => p === 200 }], [lock, child, "test", { ...ids, isAlive: p => p === 100 }]]) assert.throws(() => assertCorrectionWorker(...args), /NOT_REGISTERED/);
});

test("observed model transport preserves production HTTP retry gates and provider error body", async () => {
  const target = { endpoint: "https://sytokens.cn/v1", gatewayDeclaredModel: "gpt-6-luna", adapterModelLabel: "openai/gpt-6-luna" };
  const config = () => ({ provider: "openai", model: "gpt-6-luna", label: "openai/gpt-6-luna", client: { baseURL: target.endpoint } });
  const body = JSON.stringify({ model: "gpt-6-luna", messages: [] });
  for (const status of [429, 503, 401]) {
    const response = new Response(JSON.stringify({ error: { code: "insufficient_quota", message: "Synthetic provider failure" } }), { status, headers: { "Retry-After": "120", "x-should-retry": "false", "content-type": "application/json" } });
    let forwarded;
    const bound = bindCorrectionTransport(config(), target, async (_url, init) => { forwarded = init; return response; });
    const actual = await bound.client.fetch(`${target.endpoint}/chat/completions`, { body, headers: { "content-length": String(Buffer.byteLength(body)) } });
    assert.equal(actual, response); assert.equal(actual.headers.get("retry-after"), "120"); assert.equal(actual.headers.get("x-should-retry"), "false"); assert.equal((await actual.json()).error.code, "insufficient_quota");
    assert.equal(forwarded.redirect, "error"); assert.equal(forwarded.headers.has("content-length"), false); assert.equal(forwarded.body, body);
  }
  const original = Object.assign(new Error("Synthetic abort"), { name: "AbortError" }), bound = bindCorrectionTransport(config(), target, async () => { throw original; });
  await assert.rejects(bound.client.fetch(`${target.endpoint}/chat/completions`, { body }), error => error === original);
  await assert.rejects(bound.client.fetch("https://other.example/v1/chat/completions", { body }), /GATEWAY_URL_MISMATCH/);
  await assert.rejects(bound.client.fetch(`${target.endpoint}/chat/completions`, { body: JSON.stringify({ model: "other" }) }), /GATEWAY_MODEL_MISMATCH/);
});

test("prepare and execution are separate explicit scopes; CLI never invents correction inputs", () => {
  const base = ["--prepare-correction", "--prepare-authorized", "--batch=current-production-20261004-r6001", "--case=consumer", "--parent-execution=completed-parent", "--correction-file=real-review.json", `--expected-correction-sha256=${"a".repeat(64)}`];
  assert.equal(argumentsForCorrection(base).mode, "prepare-correction");
  assert.equal(argumentsForCorrection([...base, `--source-sha256=${"b".repeat(64)}`]).sourceSha256, "b".repeat(64));
  assert.equal(argumentsForCorrection(["--run", "--execute-authorized", "--batch=current-production-20261004-r6001"]).mode, "run");
  for (const bad of [base.filter(a => a !== "--prepare-authorized"), [...base, "--execute-authorized"], base.filter(a => !a.startsWith("--correction-file=")), base.map(a => a.startsWith("--batch=") ? `--batch=${PARENT}` : a), ["--run", "--batch=current-production-20261004-r6001"], ["--resume", "--execute-authorized", "--batch=current-production-20261004-r6001", "--case=consumer"], [...base, "--model=other"], [...base, "--source=private"]]) assert.throws(() => argumentsForCorrection(bad));
  assert.throws(() => argumentsForCorrection([...base, "--source-sha256=latest"]), /SOURCE_PIN/);
  assert.throws(() => argumentsForCorrection(["--run", "--execute-authorized", "--batch=current-production-20261004-r6001", `--source-sha256=${"b".repeat(64)}`]), /FROZEN_AT_PREPARE/);
});

test("explicit source-only correction freeze retains immutable parent and rejects changed config or migrations", async () => {
  const temporaryRoot = await mkdtemp(path.join(os.tmpdir(), "n2c-correction-source-test-"));
  try {
    const root = path.join(temporaryRoot, "workspace"), parent = path.join(temporaryRoot, "parent"), destination = path.join(temporaryRoot, "snapshot");
    await mkdir(path.join(root, "src"), { recursive: true }); await mkdir(path.join(root, "prisma/migrations/001"), { recursive: true }); await mkdir(parent);
    await writeFile(path.join(root, "src/fixture.ts"), "// Synthetic source-only repair fixture\n");
    await writeFile(path.join(root, "prisma/migrations/001/migration.sql"), "-- Synthetic migration\n");
    await writeFile(path.join(parent, "retained-record.json"), "synthetic immutable parent\n");
    const snapshotFiles = {};
    for (const file of ["package.json", "package-lock.json", "tsconfig.json", "prisma/schema.prisma"]) { await writeFile(path.join(root, file), "synthetic unchanged config\n"); snapshotFiles[file] = await fileHash(path.join(root, file)); }
    const sourceSha256 = await treeDigest(root), parentManifest = { sourceSha256: SOURCE_SHA256, migrationsSha256: await treeDigest(root, "prisma/migrations"), snapshotFiles };
    const input = { parentFolder: parent, destination, parentManifest, sourceSha256, workspaceRoot: root };
    const result = await freezeCorrectionSource(input);
    assert.deepEqual(result, { mode: "explicit_current_workspace_source_freeze", parentSourceSha256: SOURCE_SHA256, sourceSha256, databaseMigrationsApplied: 0 });
    assert.equal(await treeDigest(destination), sourceSha256);
    assert.equal(await readFile(path.join(parent, "retained-record.json"), "utf8"), "synthetic immutable parent\n");
    await assert.rejects(freezeCorrectionSource({ ...input, destination: path.join(temporaryRoot, "wrong-source"), sourceSha256: "a".repeat(64) }), /REVIEWED_SOURCE_CHANGED/);
    await writeFile(path.join(root, "package.json"), "changed dependency configuration\n");
    await assert.rejects(freezeCorrectionSource({ ...input, destination: path.join(temporaryRoot, "wrong-config") }), /CONFIG_UPGRADE_NOT_AUTHORIZED/);
    await writeFile(path.join(root, "package.json"), "synthetic unchanged config\n");
    await writeFile(path.join(root, "prisma/migrations/001/migration.sql"), "-- changed schema\n");
    await assert.rejects(freezeCorrectionSource({ ...input, destination: path.join(temporaryRoot, "wrong-schema") }), /SCHEMA_UPGRADE_NOT_AUTHORIZED/);
  } finally {
    const relative = path.relative(os.tmpdir(), temporaryRoot);
    assert.ok(relative.startsWith("n2c-correction-source-test-") && !relative.includes(path.sep) && !path.isAbsolute(relative));
    await rm(temporaryRoot, { recursive: true, force: true });
  }
});
test("real review provenance, exact base snapshot and evidence/hypothesis relationship are mandatory", () => {
  assert.equal(validateCorrectionInput(correction(), source).items.length, 1);
  for (const change of [c => { c.expectedRevision = 2; }, c => { c.sourceSnapshotId = "other"; }, c => { c.runId = "other"; }, c => { c.provenance.kind = "user_testimony"; }, c => { c.provenance.containsPrivateMaterial = true; }, c => { c.provenance.originalContextReviewed = false; }, c => { c.items = []; }, c => { c.items[0].evidenceId = "foreign"; }, c => { c.items[0].hypothesisId = "foreign"; }, c => { c.items[0].reason = " "; }, c => { c.items[0].newFact = "invented"; }]) { const c = correction(); change(c); assert.throws(() => validateCorrectionInput(c, source)); }
});
test("approved public source/market task continuation is allowed but new goal, users, hypotheses or scope is blocked", () => {
  const valid = view(); valid.research.tasks = [{ sourceId: "github", language: "en" }, { sourceId: "zhihu", language: "zh" }]; assert.doesNotThrow(() => assertCorrectionScope(valid, source));
  for (const change of [r => { r.objective = "new goal"; }, r => { r.research.plan.objective = "new plan goal"; }, r => { r.research.plan.targetUsers = "new people"; }, r => { r.research.plan.sourceIds.push("new-platform"); }, r => { r.research.plan.hypotheses[0].question = "new question"; }, r => { r.research.plan.markets[0].region = "CN"; }, r => { r.research.tasks = [{ sourceId: "github", language: "id" }]; }, r => { r.research.tasks = [{ sourceId: "youtube", language: "en" }]; }, r => { r.research.revision = 3; }, r => { r.server_advance = true; }]) { const r = view(); change(r); assert.throws(() => assertCorrectionScope(r, source)); }
});
test("public material guard refuses imports, surveys, local private sessions and shared memory before gateway dispatch", () => {
  assert.equal(isPublicCorrectionEvidence({ sourceId: "github", kind: "discussion", metadata: { publicRepositoryVerification: { private: false, visibility: "public" } } }), true);
  for (const e of [{ sourceId: "manual", kind: "manual" }, { sourceId: "github", kind: "survey" }, { sourceId: "unknown", kind: "article" }, { sourceId: "web", kind: "article", metadata: { private: true } }, { sourceId: "web", kind: "article", metadata: { memory: { versionId: "private" } } }, { sourceId: "zhihu", kind: "discussion", metadata: { requiresPrivateAuthorization: true } }, { sourceId: "web", kind: "article", metadata: { userAttested: true } }]) assert.equal(isPublicCorrectionEvidence(e), false);
});
test("history hashing normalizes database numeric dates without altering original JSON/text and rejects changed/deleted old rows", () => {
  const before = preservedHistory({ Evidence: [{ id: "e1", createdAt: 1000, revision: 1, data: '{"text":"original"}' }] });
  const same = preservedHistory({ Evidence: [{ data: '{"text":"original"}', revision: 1n, createdAt: new Date(1000), id: "e1" }, { id: "new", data: "new revision" }] }); assert.doesNotThrow(() => assertHistoryPreserved(before, same));
  assert.throws(() => assertHistoryPreserved(before, preservedHistory({ Evidence: [{ id: "e1", createdAt: 1000, revision: 1, data: '{"text":"rewritten"}' }] })), /HISTORY_CHANGED/);
  assert.throws(() => assertHistoryPreserved(before, { Evidence: [] }), /HISTORY_CHANGED/);
});
test("new IDs map by exact original identity and content, not quote similarity; correction metadata remains separate", () => {
  const old = { id: "old", sourceId: "github", url: "https://github.com/o/r/issues/1", contentHash: "content", dedupeKey: "dedupe", data: JSON.stringify({ text: "Exact original", language: "en", metadata: { excluded: false } }) }, next = { ...old, id: "new", data: JSON.stringify({ text: "Exact original", language: "en", metadata: { excluded: true, exclusionReason: "Engineering opinion" } }) };
  assert.deepEqual(evidenceMapping([old], [next]).map(r => [r.fromEvidenceId, r.toEvidenceId]), [["old", "new"]]);
  for (const invalid of [[{ ...next, id: old.id }], [next, { ...next, id: "duplicate" }], [{ ...next, url: "https://github.com/other/r/issues/1" }], [{ ...next, data: JSON.stringify({ text: "Changed original", language: "en" }) }]]) assert.throws(() => evidenceMapping([old], invalid));
});
