/** Fixed known-regression semantic-policy comparison. Preparation is offline; never a research continuation. */
import { mkdir, readFile, readdir, copyFile, cp, stat, statfs } from "node:fs/promises";
import { constants } from "node:fs";
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { root, home, owner, sha, fileHash, sourceDigest, inspectDatabase, targetConfig, safeFailure } from "./continue-benchmark-v07.mjs";
import { writeNew } from "./replay-evaluation-v07.mjs";
import { dependencyFingerprint } from "./repair-provider-continuation-v07.mjs";
import { buildNeutralAuditPacket } from "./prepare-versioned-audit-review-v07.mjs";
import { unitProjection, POLICY as OLD_POLICY, SEMANTIC_SHA as OLD_MODULE_SHA } from "./versioned-review-audit-v07.mjs";

export { root, home, owner, sha, fileHash, writeNew, OLD_POLICY, OLD_MODULE_SHA };
export const KIND = "fixed_semantic_fidelity_policy_comparison";
export const BATCH = "semantic-fidelity-probe-20261003-r1";
export const POLICY = "2026-10-03-source-fidelity-v3";
export const TIMEOUT_MS = 300000;
export const UPPER_SEQUENCE = 185;
export const AUDIT_ID = "34e03c0eecff551963ee2c22";
export const SOURCE_BATCH = "probe-full-continuation-20261003-r1";
export const MODULE = "src/lib/research/v3/semantic-review.ts";
export const TARGET = targetConfig("https://sytokens.cn/v1", "gpt-5.5");
export const SOURCE_DIRECTORY = path.join(home, SOURCE_BATCH, "consumer-engine3");
export const OLD_MODULE_PATH = path.join(home, "provider-versioned-repair-20260929-r1", "snapshot", MODULE);
export const PACKET_PATH = path.join(home, "blind-review-20261003", `audit-${AUDIT_ID}.json`);
export const EXECUTION_SCOPE = { kind: "live_continuation", batch: SOURCE_BATCH, caseId: "consumer" };
const same = isDeepStrictEqual;
export const jsonValue = value => JSON.parse(JSON.stringify(value));
export const ensure = (value, code) => { if (!value) throw Object.assign(new Error(code), { code }); };
const parse = async file => JSON.parse(await readFile(file, "utf8"));
const HARNESS = ["semantic-fidelity-probe-v07.mjs", "semantic-fidelity-probe-v07.config.ts", "semantic-fidelity-probe-v07.worker.test.ts", "continue-benchmark-v07.mjs", "replay-evaluation-v07.mjs", "repair-provider-continuation-v07.mjs", "prepare-versioned-audit-review-v07.mjs", "versioned-review-audit-v07.mjs"];
const harnessHashes = async () => Object.fromEntries(await Promise.all(HARNESS.map(async name => [name, await fileHash(path.join(root, "scripts", name))])));
export function folderFor(batch) { ensure(batch === BATCH, "FIDELITY_BATCH_NOT_REGISTERED"); return path.join(home, batch); }
export function assertDiskCapacity(bytes) { ensure(BigInt(bytes) >= 1024n ** 3n, "FIDELITY_REQUIRES_ONE_GIB_FREE"); }
export async function diskPreflight() { const info = await statfs(root, { bigint: true }); assertDiskCapacity(info.bavail * info.bsize); return { minimumBytes: 1073741824, observedFreeBytes: Number(info.bavail * info.bsize) }; }

/** Only fixed explicit arguments; no source, cache, endpoint, policy, units or retry overrides. */
export function parseArguments(args) {
  ensure(Array.isArray(args) && new Set(args).size === args.length, "FIDELITY_DUPLICATE_ARGUMENT");
  const allowed = new Set(["--prepare", "--run", "--execute-approved", `--batch=${BATCH}`]);
  ensure(args.every(arg => allowed.has(arg)), "FIDELITY_UNKNOWN_ARGUMENT");
  ensure(args.includes("--prepare") !== args.includes("--run") && args.includes(`--batch=${BATCH}`), "FIDELITY_MODE_REQUIRED");
  ensure(args.includes("--execute-approved") === args.includes("--run"), "FIDELITY_EXPLICIT_EXECUTION_REQUIRED");
  return { mode: args.includes("--prepare") ? "prepare" : "run", batch: BATCH };
}

/** No source credentials or business database configuration are needed or inherited. */
export function executionEnvironment(env) {
  ensure(typeof env.N2C_CONTINUATION_API_KEY === "string" && env.N2C_CONTINUATION_API_KEY.length >= 8, "FIDELITY_CREDENTIAL_REQUIRED");
  const out = Object.fromEntries(Object.entries(env).filter(([key]) => /^(PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|TEMP|TMP|USERPROFILE|APPDATA|LOCALAPPDATA|PROGRAMDATA|HOMEDRIVE|HOMEPATH|NUMBER_OF_PROCESSORS|PROCESSOR_ARCHITECTURE|CI)$/i.test(key)));
  return { ...out, AI_PROVIDER: "openai", OPENAI_BASE_URL: TARGET.endpoint, OPENAI_MODEL: TARGET.gatewayDeclaredModel, OPENAI_API_KEY: env.N2C_CONTINUATION_API_KEY, RESEARCH_MODEL_TIMEOUT_MS: String(TIMEOUT_MS), RESEARCH_MODEL_PRICES_JSON: "{}", DEBUG: "false", NEED2CODE_SEMANTIC_FIDELITY: "1" };
}

export function fixedGroups(input) {
  const pending = input.claims.map((claim, claimIndex) => ({ claim, claimIndex })), groups = [];
  const region = value => (value || "").normalize("NFKC").trim().toLowerCase();
  while (pending.length) {
    const first = pending[0].claim;
    const selected = pending.filter(({ claim }) => claim.hypothesisId === first.hypothesisId && claim.language === first.language && region(claim.region) === region(first.region) && claim.citations[0].evidenceId === first.citations[0].evidenceId).slice(0, 8);
    groups.push(selected.map(x => x.claimIndex));
    for (const unit of selected) pending.splice(pending.indexOf(unit), 1);
  }
  return groups;
}

export function expectedModelInput(corpus, group, arm) {
  ensure(["old", "new"].includes(arm) && corpus.groups.some(g => same(g, group)), "FIDELITY_UNREGISTERED_GROUP");
  const first = corpus.units[group[0]].archivedProjection;
  const units = group.map((index, position) => {
    const original = structuredClone(corpus.units[index].archivedProjection.unit); original.unitRef = `u${position}`;
    if (arm === "new") {
      const claim = corpus.input.claims[index], record = corpus.input.evidence.find(e => e.id === claim.citations[0].evidenceId);
      if (record.author !== undefined) original.sourceContext.author = record.author;
    }
    return original;
  });
  // Corrections are re-bound to the same registered units as production, not copied with obsolete uN labels.
  const firstClaim = corpus.input.claims[group[0]];
  const corrections = (corpus.input.corrections || []).flatMap(c => {
    if (!c || typeof c !== "object" || c.hypothesisId !== firstClaim.hypothesisId) return [];
    const unitRefs = group.flatMap((index, position) => typeof c.evidenceId !== "string" || c.evidenceId === corpus.input.claims[index].citations[0].evidenceId ? [`u${position}`] : []);
    return unitRefs.length ? [{ unitRefs, kind: c.kind, reason: c.reason }] : [];
  });
  return jsonValue({ semanticPolicyRevision: arm === "old" ? OLD_POLICY : POLICY,
    outputLimits: { reviews: group.length, groundedStatementMaxCharacters: 1200, reasonMaxCharacters: 600, limitationsMaxItems: 4, limitationMaxCharacters: 240 },
    evidenceIsolation: "All units come from one original record. Each grounded statement uses only that unit's quote, not neighboring units or orientation context.",
    objective: first.objective, targetUsers: first.targetUsers, hypothesis: first.hypothesis, market: first.market, units, corrections });
}

export function validateModelRequest(payload, corpus, group, arm) {
  ensure(payload?.model === TARGET.gatewayDeclaredModel && payload.temperature === 0.2 && payload.response_format?.type === "json_object" && payload.messages?.length === 2 && payload.messages[0].role === "system" && typeof payload.messages[0].content === "string" && payload.messages[1].role === "user", "FIDELITY_MODEL_REQUEST_CONTRACT_CHANGED");
  let submitted; try { submitted = JSON.parse(payload.messages[1].content); } catch { ensure(false, "FIDELITY_MODEL_INPUT_NOT_JSON"); }
  const expected = expectedModelInput(corpus, group, arm), repairing = Object.hasOwn(submitted, "originalInput");
  if (repairing) {
    const permitted = new Set(["originalInput", "invalidOutput", "invalidOutputOmitted", "validation", "instruction"]);
    ensure(Object.keys(submitted).every(key => permitted.has(key)) && typeof submitted.instruction === "string" && submitted.validation && same(submitted.originalInput, expected), "FIDELITY_REPAIR_INPUT_CHANGED");
  } else ensure(same(submitted, expected), "FIDELITY_MODEL_INPUT_CHANGED");
  return { kind: repairing ? "structural_repair" : "initial_or_transport_retry", registeredInputSha256: sha(JSON.stringify(expected)), actualRequestSha256: sha(JSON.stringify(payload)), systemSha256: sha(payload.messages[0].content) };
}

/** Reconstruct all model-visible original fields from archived canonical proofs, never from audit answers. */
export function reconstructCorpus(events, packet) {
  const rebuilt = buildNeutralAuditPacket(events, AUDIT_ID, EXECUTION_SCOPE).packet;
  ensure(same(rebuilt, packet), "FIDELITY_KNOWN_PACKET_CHANGED");
  ensure(packet.audits.length === 23 && packet.evidence.length === 17, "FIDELITY_FIXED_CORPUS_SIZE_CHANGED");
  const latest = new Map();
  for (const event of events) if (event.type === "review-version" && ["new_unit_review", "authorized_append_only_rereview"].includes(event.origin) && event.execution?.kind === EXECUTION_SCOPE.kind && event.execution?.batch === SOURCE_BATCH && event.execution?.caseId === "consumer") latest.set(event.key, event);
  const selected = [...latest.values()];
  const plan = selected[0].canonicalProof.plan, corrections = selected[0].canonicalProof.corrections || [];
  const records = new Map(), units = [], claims = [];
  for (const [index, event] of selected.entries()) {
    ensure(event.semanticModuleSha256 === OLD_MODULE_SHA && event.projection.semanticPolicyRevision === OLD_POLICY, "FIDELITY_ORIGINAL_POLICY_CHANGED");
    const proof = event.canonicalProof, claim = proof.claims[0], citationIndex = event.review.citationIndex, citation = claim.citations[citationIndex];
    const record = proof.evidence.find(e => e.id === citation.evidenceId);
    ensure(same(proof.plan, plan) && same(proof.corrections || [], corrections), "FIDELITY_MIXED_CANONICAL_SCOPE");
    ensure(record && same(jsonValue(unitProjection(proof, { claim, record, citationIndex })), event.projection), "FIDELITY_CANONICAL_PROJECTION_CHANGED");
    ensure(!records.has(record.id) || same(records.get(record.id), record), "FIDELITY_CHANGED_ORIGINAL");
    records.set(record.id, structuredClone(record));
    const { semanticReview: _historicalReview, ...unreviewed } = claim; void _historicalReview;
    const derived = { ...structuredClone(unreviewed), id: `fidelity-a${index + 1}`, citations: [structuredClone(citation)] };
    claims.push(derived);
    units.push({ auditId: `a${index + 1}`, originalKey: event.key, originalCitationIndex: citationIndex, fingerprintAtArchive: event.fingerprint, canonicalProof: structuredClone(proof), archivedProjection: structuredClone(event.projection), archiveReviewHash: event.reviewHash });
  }
  const input = { plan: structuredClone(plan), corrections: structuredClone(corrections), evidence: [...records.values()], claims };
  for (const [index, claim] of claims.entries()) {
    const record = records.get(claim.citations[0].evidenceId);
    ensure(same(jsonValue(unitProjection(input, { claim, record, citationIndex: 0 })), units[index].archivedProjection), "FIDELITY_DERIVED_UNIT_LOST_CONTEXT");
  }
  const groups = fixedGroups(input);
  ensure(groups.flat().length === 23 && new Set(groups.flat()).size === 23, "FIDELITY_GROUP_COVERAGE_CHANGED");
  return { input, units, groups, scope: "Known regression set, not a holdout. Historical unit inputs are preserved; fixed regrouping is NOT bitwise replay of historical complete prompts. Both policies use identical unit order/groups and a shared model runtime. Only semantic policy/rules and author orientation differ." };
}

/** Read only the closed consumer child and fixed 1..185 slice; never hash mutable siblings. */
export async function readFixedSource() {
  const childDocument = await parse(path.join(home, SOURCE_BATCH, "child-results.json"));
  const child = childDocument.results?.find(value => value.caseId === "consumer");
  ensure(child && Number.isInteger(child.exitCode), "FIDELITY_SOURCE_CHILD_NOT_CLOSED");
  const database = path.join(SOURCE_DIRECTORY, "research.db");
  for (const suffix of ["-wal", "-journal"]) ensure(!(await stat(database + suffix).then(s => s.size > 0).catch(() => false)), "FIDELITY_SOURCE_DATABASE_ACTIVE");
  const metrics = await parse(path.join(SOURCE_DIRECTORY, "metrics.json")), checkpoint = inspectDatabase(database);
  ensure(metrics.caseId === "consumer" && metrics.auditClosure?.integrityVerified === true && metrics.finalDatabaseSha256 === await fileHash(database) && checkpoint.run.leaseToken === null && !checkpoint.run.purged && checkpoint.run.serverAdvance === 0, "FIDELITY_SOURCE_NOT_VERIFIED_CLOSED");
  const auditDirectory = path.join(SOURCE_DIRECTORY, "review-audits"), closurePath = path.resolve(SOURCE_DIRECTORY, metrics.auditClosure.file);
  ensure(path.dirname(closurePath).toLowerCase() === auditDirectory.toLowerCase() && await fileHash(closurePath) === metrics.auditClosure.sha256, "FIDELITY_SOURCE_CLOSURE_CHANGED");
  const closure = await parse(closurePath);
  ensure(closure.integrityVerified === true && closure.semanticModuleSha256 === OLD_MODULE_SHA, "FIDELITY_SOURCE_AUDIT_NOT_VERIFIED");
  const entries = Object.entries(closure.files).filter(([name]) => /^\d{5,}-[a-z-]+-[a-f0-9]{16}\.json$/.test(name) && Number(name.split("-")[0]) <= UPPER_SEQUENCE).sort(([a], [b]) => a.localeCompare(b));
  ensure(entries.length === UPPER_SEQUENCE, "FIDELITY_SOURCE_SLICE_INCOMPLETE");
  const events = [], files = {};
  for (const [index, [name, digest]] of entries.entries()) {
    ensure(Number(name.split("-")[0]) === index + 1, "FIDELITY_SOURCE_SEQUENCE_CHANGED");
    const bytes = await readFile(path.join(auditDirectory, name));
    ensure(sha(bytes) === digest && name.includes(digest.slice(0, 16)), "FIDELITY_SOURCE_ARCHIVE_CHANGED");
    const event = JSON.parse(bytes.toString("utf8")), kind = /^\d+-([a-z-]+)-[a-f0-9]+\.json$/.exec(name)?.[1];
    ensure(event.protocol === "append-only-review-audit-v1" && event.type === kind && ["review-version", "invalidation", "dispatch"].includes(kind), "FIDELITY_SOURCE_EVENT_TYPE_CHANGED");
    files[name] = digest; events.push(event);
  }
  const packet = await parse(PACKET_PATH), corpus = reconstructCorpus(events, packet);
  ensure(await fileHash(OLD_MODULE_PATH) === OLD_MODULE_SHA, "FIDELITY_OLD_MODULE_CHANGED");
  const sourceHashes = { database: metrics.finalDatabaseSha256, metrics: await fileHash(path.join(SOURCE_DIRECTORY, "metrics.json")), closedConsumerEntry: sha(JSON.stringify(child)), closure: metrics.auditClosure.sha256, packet: await fileHash(PACKET_PATH), oldModule: OLD_MODULE_SHA, archives: files };
  ensure(await fileHash(database) === sourceHashes.database, "FIDELITY_SOURCE_CHANGED_DURING_READ");
  return { corpus, sourceHashes };
}

export async function treeHashes(directory) {
  const result = {};
  const visit = async (current, prefix = "") => {
    for (const entry of (await readdir(current, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
      ensure(!entry.isSymbolicLink(), "FIDELITY_RUNTIME_LINK_FORBIDDEN");
      const name = prefix + entry.name;
      if (entry.isDirectory()) await visit(path.join(current, entry.name), name + "/");
      else if (entry.isFile()) result[name] = await fileHash(path.join(current, entry.name));
      else ensure(false, "FIDELITY_RUNTIME_ENTRY_FORBIDDEN");
    }
  };
  await visit(directory); return result;
}

export function assertRuntimePair(oldFiles, newFiles) {
  ensure(same(Object.keys(oldFiles), Object.keys(newFiles)), "FIDELITY_RUNTIME_FILE_SET_CHANGED");
  ensure(oldFiles[MODULE] === OLD_MODULE_SHA && newFiles[MODULE] !== OLD_MODULE_SHA, "FIDELITY_POLICY_MODULES_INVALID");
  ensure(Object.keys(oldFiles).every(file => file === MODULE || oldFiles[file] === newFiles[file]), "FIDELITY_SHARED_RUNTIME_DIFFERS");
}

export async function verifyPrepared(manifest) {
  const folder = folderFor(manifest.batch);
  ensure(manifest.kind === KIND && manifest.policy === POLICY && manifest.oldPolicy === OLD_POLICY && manifest.timeoutMs === TIMEOUT_MS && same(manifest.target, TARGET) && manifest.reusedReviewUnits === 0 && manifest.executionOrder?.join() === "old,new", "FIDELITY_MANIFEST_CONTRACT_CHANGED");
  ensure(same(manifest.harnessFiles, await harnessHashes()) && same(manifest.dependencies, await dependencyFingerprint()), "FIDELITY_HARNESS_OR_DEPENDENCIES_CHANGED");
  const source = await readFixedSource(); ensure(same(source.sourceHashes, manifest.sourceHashes), "FIDELITY_PARENT_CHANGED");
  ensure(await fileHash(path.join(folder, "input.json")) === manifest.inputSha256 && same(await parse(path.join(folder, "input.json")), source.corpus), "FIDELITY_PREPARED_INPUT_CHANGED");
  const files = {};
  for (const arm of ["old", "new"]) {
    files[arm] = await treeHashes(path.join(folder, "runtime", arm));
    ensure(same(files[arm], manifest.runtimeFiles[arm]), "FIDELITY_FROZEN_RUNTIME_CHANGED");
  }
  assertRuntimePair(files.old, files.new);
  return { folder, corpus: source.corpus };
}

/** A successful model invocation is not semantic acceptance. Unknown gateway price stays null. */
export function summarizeUsage(rows) {
  ensure(new Set(rows.map(row => row.id)).size === rows.length && rows.every(row => row.model === TARGET.adapterModelLabel && row.purpose === "research_v3_semantic_review"), "FIDELITY_USAGE_SCOPE_CHANGED");
  return { calls: rows.length, successfulCalls: rows.filter(row => row.status === "success").length, failedCalls: rows.filter(row => row.status === "failed").length, inputTokens: rows.reduce((n, row) => n + row.inputTokens, 0), outputTokens: rows.reduce((n, row) => n + row.outputTokens, 0), totalTokens: rows.reduce((n, row) => n + row.totalTokens, 0), estimatedCostUsd: null, costStatus: "gateway_price_unknown", inheritedCalls: 0 };
}

export function verifyArchivedFingerprints(corpus, oldSemantic) {
  ensure(oldSemantic.SEMANTIC_POLICY_REVISION === OLD_POLICY, "FIDELITY_WRONG_ARCHIVE_VALIDATOR");
  for (const unit of corpus.units) {
    const claim = unit.canonicalProof.claims[0];
    ensure(oldSemantic.semanticReviewFingerprint(unit.canonicalProof, claim) === unit.fingerprintAtArchive, "FIDELITY_ARCHIVE_FINGERPRINT_CHANGED");
    const original = oldSemantic.semanticReviewUnits(unit.canonicalProof).find(candidate => candidate.citationIndex === unit.originalCitationIndex);
    ensure(original?.review && sha(JSON.stringify(original.review)) === unit.archiveReviewHash, "FIDELITY_ARCHIVE_REVIEW_NOT_VALID_FOR_INPUT");
  }
  return { verifiedOriginalUnits: corpus.units.length, reusedAsCurrentCache: 0 };
}

/** Persist launch/preflight failures, even when a child could not start. No retries or hidden new attempts. */
export async function executeRegisteredArms(folder, { verify, disk, launch }) {
  const results = []; let failure = null, sourceAndRuntimeVerified = false;
  try {
    for (const arm of ["old", "new"]) {
      let phase = "preflight", result;
      try {
        await verify(); await disk();
        await writeNew(path.join(folder, arm, "launch.json"), { arm, startedAt: new Date().toISOString(), inputSha256: (await parse(path.join(folder, "manifest.json"))).inputSha256 });
        phase = "launch"; result = { arm, exitCode: await launch(arm), launchFailed: false };
      } catch (error) { result = { arm, exitCode: null, launchFailed: true, phase, failure: safeFailure(error) }; }
      results.push(result); await writeNew(path.join(folder, arm, "child-closed.json"), { ...result, childExitObserved: Number.isInteger(result.exitCode), closedAt: new Date().toISOString() });
      if (result.launchFailed) { failure = result.failure; break; }
    }
  } catch (error) { failure = safeFailure(error); }
  finally {
    try { await verify(); sourceAndRuntimeVerified = true; } catch (error) { failure = safeFailure(error); }
    await writeNew(path.join(folder, "execution-finished.json"), { results, failure, sourceAndRuntimeVerified, allChildrenClosed: results.length === 2 && results.every(r => Number.isInteger(r.exitCode)), semanticAcceptance: false, finishedAt: new Date().toISOString() });
  }
  return { results, failure, sourceAndRuntimeVerified };
}

export async function main(args = process.argv.slice(2)) {
  const command = parseArguments(args), folder = folderFor(command.batch);
  if (command.mode === "prepare") {
    const disk = await diskPreflight(), source = await readFixedSource(), sourceBefore = await sourceDigest(root), dependencies = await dependencyFingerprint(), harnessFiles = await harnessHashes();
    // Preparation has no SDK/model import, credential access, database writes or API calls.
    await mkdir(folder); await writeNew(path.join(folder, "input.json"), source.corpus);
    for (const arm of ["old", "new"]) {
      const runtime = path.join(folder, "runtime", arm); await mkdir(path.join(runtime, "prisma"), { recursive: true });
      await cp(path.join(root, "src"), path.join(runtime, "src"), { recursive: true, errorOnExist: true, force: false });
      await cp(path.join(root, "prisma/migrations"), path.join(runtime, "prisma/migrations"), { recursive: true, errorOnExist: true, force: false });
      for (const file of ["prisma/schema.prisma", "package.json", "package-lock.json", "tsconfig.json"]) await copyFile(path.join(root, file), path.join(runtime, file), constants.COPYFILE_EXCL);
      if (arm === "old") await copyFile(OLD_MODULE_PATH, path.join(runtime, MODULE)); // Only this newly created copy is replaced.
      await mkdir(path.join(folder, arm));
    }
    ensure(await sourceDigest(root) === sourceBefore, "FIDELITY_WORKSPACE_CHANGED_DURING_FREEZE");
    const runtimeFiles = { old: await treeHashes(path.join(folder, "runtime/old")), new: await treeHashes(path.join(folder, "runtime/new")) }; assertRuntimePair(runtimeFiles.old, runtimeFiles.new);
    ensure((await readFile(path.join(folder, "runtime/new", MODULE), "utf8")).includes(`export const SEMANTIC_POLICY_REVISION = "${POLICY}"`), "FIDELITY_NEW_POLICY_NOT_REGISTERED");
    const manifest = { batch: BATCH, kind: KIND, preparedAt: new Date().toISOString(), disk, sourceHashes: source.sourceHashes, inputSha256: await fileHash(path.join(folder, "input.json")), runtimeFiles, dependencies, harnessFiles, oldPolicy: OLD_POLICY, policy: POLICY, target: TARGET, timeoutMs: TIMEOUT_MS, reusedReviewUnits: 0, executionOrder: ["old", "new"], preparationApiCalls: 0, corpusUnits: source.corpus.units.length, groups: source.corpus.groups, scope: source.corpus.scope, semanticAcceptance: false, limitations: ["One complete pass per policy; no selecting preferred answers from repeated runs.", "The fixed 23 known regression units are not a holdout or a full research benchmark.", "Fresh isolated usage databases; historical canonical proofs are provenance only, not reusable review caches."] };
    await writeNew(path.join(folder, "manifest.json"), manifest); await verifyPrepared(manifest);
    console.log(JSON.stringify({ kind: KIND, prepared: true, units: 23, groups: source.corpus.groups.length, preparationApiCalls: 0 })); return;
  }
  const manifest = await parse(path.join(folder, "manifest.json")); await verifyPrepared(manifest); const disk = await diskPreflight(), env = executionEnvironment(process.env);
  await writeNew(path.join(folder, "execution-exclusive.json"), { startedAt: new Date().toISOString(), disk, arms: ["old", "new"], authority: "explicit --execute-approved operator launch", semanticAcceptance: false });
  const result = await executeRegisteredArms(folder, { verify: () => verifyPrepared(manifest), disk: diskPreflight, launch: arm => new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [path.join(root, "node_modules/vitest/vitest.mjs"), "run", "--config", path.join(root, "scripts/semantic-fidelity-probe-v07.config.ts")], { cwd: root, env: { ...env, N2C_FIDELITY_ARM: arm, N2C_FIDELITY_FOLDER: folder, N2C_FIDELITY_RUNTIME: path.join(folder, "runtime", arm) }, windowsHide: true, stdio: "inherit" });
      child.on("error", reject); child.on("close", resolve);
    }) });
  console.log(JSON.stringify({ kind: KIND, ...result, semanticAcceptance: false })); if (result.failure || result.results.some(r => r.exitCode !== 0)) process.exitCode = 1;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(error => { console.error("FIDELITY_PROBE_FAILED", JSON.stringify(safeFailure(error))); process.exitCode = 1; });
