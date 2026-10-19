/** Evaluation preflight, optionally with AI semantic review first. --prepare is offline; --run is explicit. */
import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { readFile, writeFile, mkdir, readdir, cp } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const home = path.join(root, "prisma", "backups", "verification", "bench-v07");
export const owner = "benchmark-v07-isolated-owner";
export const sha = value => createHash("sha256").update(value).digest("hex");
export const fileHash = async location => sha(await readFile(location));
export const originalClaimContent = claim => {
  const { semanticReview: _review, ...original } = claim;
  void _review;
  return JSON.stringify(original);
};
export function assertOriginalClaims(claims, original) {
  if (!Array.isArray(claims) || claims.length !== original.length || claims.some((claim, index) => originalClaimContent(claim) !== originalClaimContent(original[index]))) throw Error("Review cache changes original claim content or ordering");
}
/** Cache reuse is all-or-nothing; stale/incomplete units never trigger fresh review calls. */
export function assertCachedReviewReady({ cache, inputSha256, moduleSha256, claims, originalClaims, summary, selectedUnits }) {
  assertOriginalClaims(claims, originalClaims);
  if (cache.originalInputSha256 !== inputSha256 || cache.semanticReviewModuleSha256 !== moduleSha256) throw Error("Cached review input or module fingerprint changed");
  if (summary.reviewer !== "ai" || summary.protocolVersion !== cache.protocolVersion || summary.pendingCitationUnits !== 0 || selectedUnits.length !== 0 ||
    summary.totalCitationUnits !== cache.totalCitationUnits || summary.reviewedCitationUnits !== cache.reviewedCitationUnits ||
    summary.reviewedCitationUnits !== summary.totalCitationUnits) throw Error("Cached review is incomplete or incompatible; fresh review calls are forbidden");
}
export function assertReplayModelPurpose(cache, purpose) {
  if (cache && purpose !== "research_v3_evaluation") throw Error("Cached review replay permits evaluator model calls only");
}
export const PARTIAL_REVIEW_COMPATIBILITY = "r4-source-bound-v2-grounded-statement-360-to-1200";
const PARTIAL_REVIEW_BATCH = "replay-semantic-20260929-r4";
const PARTIAL_REVIEW_POLICY = "2026-09-29-source-bound-v2";
const PARTIAL_REVIEW_MODULE = "023b0123be4835f759f7eb3a1a8d6ed0046183912ca78065889ea615e96cb365";
/** A named, deliberately narrow migration, never a generic ignore-hash switch. */
export function assertLimitedReviewCompatibility(oldSource, currentSource, authorization) {
  if (authorization !== PARTIAL_REVIEW_COMPATIBILITY) throw Error("Explicit named partial-review compatibility authorization is required");
  if (sha(oldSource) !== PARTIAL_REVIEW_MODULE) throw Error("Partial-review compatibility only permits the exact frozen r4 implementation");
  const normalize = value => value.replaceAll("\r\n", "\n");
  let permitted = normalize(oldSource);
  const changes = [
    ["groundedStatement: z.string().trim().min(1).max(360).optional()", "groundedStatement: z.string().trim().min(1).max(1200).optional()", 2],
    ["groundedStatement at most 360 characters", "groundedStatement at most 1200 characters", 1],
    ["groundedStatementMaxCharacters:360", "groundedStatementMaxCharacters:1200", 1],
  ];
  for (const [before, after, count] of changes) {
    if (permitted.split(before).length - 1 !== count) throw Error("Frozen resource-bound transformation does not match the approved exact fragments");
    permitted = permitted.replaceAll(before, after);
  }
  if (permitted !== normalize(currentSource)) throw Error("Semantic implementation differs beyond the approved resource-bound change; cache reuse is forbidden");
  return { authorization, policyRevision: PARTIAL_REVIEW_POLICY, change: "Only groundedStatement schema/prompt/outputLimits 360 to 1200; LF normalization allowed", previousModuleSha256: sha(oldSource), currentModuleSha256: sha(currentSource), normalizedPermittedModuleSha256: sha(permitted) };
}
/** Validate every retained review, including those a selector might otherwise skip. */
export function assertPartialReviewReady({ cache, inputSha256, moduleSha256, policyRevision, claims, originalClaims, summary, units, selectedUnits }) {
  assertOriginalClaims(claims, originalClaims);
  if (cache.originalInputSha256 !== inputSha256 || cache.compatibility.currentModuleSha256 !== moduleSha256 || cache.compatibility.policyRevision !== policyRevision) throw Error("Partial-review input, implementation or policy changed");
  if (summary.reviewer !== "ai" || summary.protocolVersion !== cache.protocolVersion || summary.totalCitationUnits !== cache.totalCitationUnits ||
      summary.reviewedCitationUnits !== cache.reviewedCitationUnits || summary.pendingCitationUnits !== cache.pendingCitationUnits ||
      summary.reviewedCitationUnits + summary.pendingCitationUnits !== summary.totalCitationUnits) throw Error("Partial-review eligible or reviewed unit counts changed");
  const identity = unit => `${unit.claimIndex}:${unit.citationIndex}`;
  const expected = new Map(cache.reviewedUnits.map(unit => [identity(unit), unit]));
  const reviewed = units.filter(unit => unit.review);
  const storedCount = claims.reduce((count, claim) => count + (claim.semanticReview?.citations?.length || 0), 0);
  if (expected.size !== cache.reviewedCitationUnits || reviewed.length !== expected.size || storedCount !== expected.size) throw Error("Partial-review cache contains missing, extra or invalid retained reviews");
  for (const unit of reviewed) {
    const saved = expected.get(identity(unit));
    if (!saved || saved.fingerprint !== unit.fingerprint || JSON.stringify(saved.review) !== JSON.stringify(unit.review)) throw Error("A previously successful review is no longer valid under the current policy");
  }
  if (!selectedUnits.length) throw Error("Partial-review selection cannot resume pending work");
  assertNoRetainedReviewSelected(selectedUnits, cache);
}
export function assertNoRetainedReviewSelected(selectedUnits, cache) {
  const retained = new Set((cache?.reviewedUnits || []).map(unit => `${unit.claimIndex}:${unit.citationIndex}`));
  if (selectedUnits.some(unit => unit.review || retained.has(`${unit.claimIndex}:${unit.citationIndex}`))) throw Error("Partial-review selection would rerun a completed unit");
}
export function assertRetainedReviewsPreserved(claims, cache) {
  for (const unit of cache?.reviewedUnits || []) {
    const stored = claims[unit.claimIndex]?.semanticReview;
    const review = stored?.citations.find(review => review.citationIndex === unit.citationIndex);
    if (stored?.fingerprint !== unit.fingerprint || JSON.stringify(review) !== JSON.stringify(unit.review)) throw Error("A reused successful review was modified or discarded");
  }
}
export async function writeNew(location, value) {
  await writeFile(location, JSON.stringify(value, null, 2) + "\n", { flag: "wx" });
}
export function batchPath(value) {
  if (!/^[\w-]+$/.test(value || "")) throw Error("Provide a new simple --batch identifier");
  return path.join(home, value);
}
export function sourcePath(value) {
  if (!/^[\w-]+\/[\w-]+$/.test(value || "")) throw Error("Source must be a benchmark batch/arm, never a business database path");
  return path.join(home, ...value.split("/"), "research.db");
}
export async function sourceDigest(directory) {
  const entries = [];
  async function walk(relative) {
    for (const entry of await readdir(path.join(directory, relative), { withFileTypes: true })) {
      const file = path.join(relative, entry.name);
      if (entry.isDirectory()) await walk(file);
      else entries.push([file.replaceAll("\\", "/"), await fileHash(path.join(directory, file))]);
    }
  }
  await walk("src");
  return sha(JSON.stringify(entries.sort((a, b) => a[0].localeCompare(b[0]))));
}
/** Pure reconstruction shared by the read-only cache verifier and its offline tests. */
export function reconstructSuccessfulReviewClaims({ originalClaims, seedClaims, inheritedReview, batches, inputSha256, sourceSha256 }) {
  assertOriginalClaims(seedClaims, originalClaims);
  const replayed = seedClaims.slice(), indices = new Map(originalClaims.map((claim, index) => [claim.id || `replay-claim-${index}`, index]));
  const seenUnits = new Set((inheritedReview?.reviewedUnits || []).map(unit => `${unit.claimId}:${unit.citationIndex}`));
  let units = inheritedReview?.reviewedCitationUnits || 0;
  for (const [index, batch] of batches.entries()) {
    if (batch.batchNumber !== index + 1 || batch.status !== "reviewed_by_ai_not_human_acceptance" || batch.inputSha256 !== inputSha256 || batch.sourceSha256 !== sourceSha256) throw Error("Review batch provenance is invalid");
    for (const claim of batch.reviewedClaims) {
      const claimIndex = indices.get(claim.id);
      if (claimIndex === undefined || originalClaimContent(claim) !== originalClaimContent(originalClaims[claimIndex])) throw Error("Review batch changed original claims");
      replayed[claimIndex] = claim;
    }
    for (const unit of batch.selectedUnits) {
      const key = `${unit.claimId}:${unit.citationIndex}`, claim = replayed[indices.get(unit.claimId)];
      if (!indices.has(unit.claimId) || seenUnits.has(key)) throw Error("Review batch contains an unknown or repeated citation unit");
      if (claim?.semanticReview?.fingerprint !== unit.fingerprint || !claim.semanticReview.citations.some(review => review.citationIndex === unit.citationIndex)) throw Error("Selected unit is missing its corresponding persisted review");
      seenUnits.add(key);
    }
    units += batch.selectedUnits.length;
  }
  if (inheritedReview) assertRetainedReviewsPreserved(replayed, inheritedReview);
  return { claims: replayed, units };
}
/** Read a completed cache, optionally the explicit r5 <- r4 recovery chain. No calls/writes. */
export async function readReviewCache(batch, input, inputSha256, expectedModel) {
  const directory = batchPath(batch);
  const prepared = JSON.parse(await readFile(path.join(directory, "preparation.json"), "utf8"));
  const executed = JSON.parse(await readFile(path.join(directory, "execution.json"), "utf8"));
  const finished = JSON.parse(await readFile(path.join(directory, "execution-finished.json"), "utf8"));
  const metrics = JSON.parse(await readFile(path.join(directory, "metrics.json"), "utf8"));
  const summary = JSON.parse(await readFile(path.join(directory, "semantic-review.json"), "utf8"));
  if (prepared.reviewCache) throw Error("Choose the originating successful review batch, not a replay of a review cache");
  if (prepared.semanticReviewRequested !== true || prepared.expectedModel !== expectedModel || metrics.model !== expectedModel) throw Error("Review cache must use the same explicitly approved semantic-review model");
  if (prepared.inputSha256 !== inputSha256 || executed.inputSha256 !== inputSha256 || await fileHash(path.join(directory, "input.json")) !== inputSha256) throw Error("Review cache input differs from the immutable original input");
  if (!finished.originalDatabaseUnchanged || !finished.frozenSourceUnchanged || await sourceDigest(path.join(directory, "current-source")) !== executed.sourceSha256) throw Error("Review cache source/input integrity was not preserved");
  if (summary.reviewer !== "ai" || summary.pendingCitationUnits !== 0 || summary.reviewedCitationUnits !== summary.totalCitationUnits || metrics.semanticReview?.pendingCitationUnits !== 0) throw Error("Review cache is incomplete");
  const filename = path.join(directory, "reviewed-claims.json");
  const claims = JSON.parse(await readFile(filename, "utf8"));
  assertOriginalClaims(claims, input.claims);
  let inheritedReview;
  let seedClaims = input.claims;
  if (prepared.partialReviewCache) {
    // Deliberately no arbitrary ancestry traversal or generic migration bypass.
    if (batch !== "replay-semantic-20260929-r5" || prepared.partialReviewCache.batch !== PARTIAL_REVIEW_BATCH || executed.retainedCompletedUnitsMustNotBeCalled !== true || JSON.stringify(executed.partialReviewCache) !== JSON.stringify(prepared.partialReviewCache)) throw Error("Only the explicit original r5-to-r4 partial-review chain is supported");
    const checked = await readPartialReviewCache(PARTIAL_REVIEW_BATCH, input, inputSha256, expectedModel, PARTIAL_REVIEW_COMPATIBILITY, path.join(directory, "current-source"));
    const copied = path.join(directory, "reused-partial-reviewed-claims.json");
    if (JSON.stringify(checked.metadata) !== JSON.stringify(prepared.partialReviewCache) || await fileHash(copied) !== checked.metadata.partialClaimsSha256) throw Error("The inherited r4 cache or its r5 compatibility record changed");
    seedClaims = JSON.parse(await readFile(copied, "utf8")).claims;
    assertOriginalClaims(seedClaims, input.claims);
    assertRetainedReviewsPreserved(claims, checked.metadata);
    inheritedReview = checked.metadata;
  }
  const batches = (await readdir(path.join(directory, "semantic-batches"))).filter(name => /^\d+\.json$/.test(name)).sort();
  const successfulBatches = await Promise.all(batches.map(filename => readFile(path.join(directory, "semantic-batches", filename), "utf8").then(JSON.parse)));
  const { claims: replayed, units } = reconstructSuccessfulReviewClaims({ originalClaims: input.claims, seedClaims, inheritedReview, batches: successfulBatches, inputSha256, sourceSha256: executed.sourceSha256 });
  if (batches.length !== metrics.semanticReview?.completedBatches || units !== summary.reviewedCitationUnits) throw Error("Review cache does not account for all successfully reviewed units");
  if (JSON.stringify(replayed) !== JSON.stringify(claims)) throw Error("Final review cache does not match the recorded successful batches");
  const oldUsage = JSON.parse(await readFile(path.join(directory, "usage.json"), "utf8"));
  const reviewUsage = oldUsage.filter(call => call.purpose === "research_v3_semantic_review");
  const usageSource = { batch, filename: "usage.json", sha256: await fileHash(path.join(directory, "usage.json")), purpose: "research_v3_semantic_review", reviewCalls: reviewUsage.length, reviewTokens: reviewUsage.reduce((sum, call) => sum + call.totalTokens, 0),
    calls: oldUsage.length, failedCalls: oldUsage.filter(call => call.status === "failed").length, totalTokens: oldUsage.reduce((sum, call) => sum + call.totalTokens, 0), sourceStatus: metrics.status, sourcePhase: metrics.phase, notAddedToNewUsage: true };
  return { filename, metadata: {
    batch, originalInputSha256: inputSha256, reviewedClaimsSha256: await fileHash(filename),
    semanticReviewModuleSha256: await fileHash(path.join(directory, "current-source", "src/lib/research/v3/semantic-review.ts")),
    originalSourceSha256: executed.sourceSha256, expectedModel,
    protocolVersion: summary.protocolVersion, completedBatches: batches.length + (inheritedReview?.completedBatches || 0), localCompletedBatches: batches.length, inheritedCompletedBatches: inheritedReview?.completedBatches || 0, reviewedCitationUnits: summary.reviewedCitationUnits, totalCitationUnits: summary.totalCitationUnits,
    ...(inheritedReview ? { inheritedReview: { batch: inheritedReview.batch, originalSourceSha256: inheritedReview.originalSourceSha256, partialClaimsSha256: inheritedReview.partialClaimsSha256, completedBatches: inheritedReview.completedBatches, reviewedCitationUnits: inheritedReview.reviewedCitationUnits, compatibility: inheritedReview.compatibility } } : {}),
    usageSource, usageSources: [usageSource, ...(inheritedReview ? [inheritedReview.usageSource] : [])],
  } };
}
/** The only allowed partial origin is r4; failed calls remain part of its own history. */
export async function readPartialReviewCache(batch, input, inputSha256, expectedModel, authorization, implementationRoot = root) {
  if (batch !== PARTIAL_REVIEW_BATCH) throw Error("Partial-review recovery is authorized only for the original r4 batch");
  const directory = batchPath(batch);
  const json = async name => JSON.parse(await readFile(path.join(directory, name), "utf8"));
  const prepared = await json("preparation.json"), executed = await json("execution.json"), finished = await json("execution-finished.json");
  const metrics = await json("metrics.json"), partial = await json("partial-reviewed-claims.json"), summary = partial.semanticReview;
  if (prepared.reviewCache || prepared.partialReviewCache || prepared.semanticReviewRequested !== true || prepared.expectedModel !== expectedModel || metrics.model !== expectedModel) throw Error("Invalid originating partial-review model or scope");
  if (prepared.inputSha256 !== inputSha256 || executed.inputSha256 !== inputSha256 || partial.inputSha256 !== inputSha256 || await fileHash(path.join(directory, "input.json")) !== inputSha256) throw Error("Partial-review input differs from the immutable original input");
  if (!finished.originalDatabaseUnchanged || !finished.frozenSourceUnchanged || partial.sourceSha256 !== executed.sourceSha256 || await sourceDigest(path.join(directory, "current-source")) !== executed.sourceSha256) throw Error("Partial-review source integrity was not preserved");
  if (partial.status !== "failed_not_accepted" || partial.phase !== "semantic_review" || partial.completedBatches !== 2 || metrics.semanticReview?.completedBatches !== 2 || summary?.reviewedCitationUnits !== 4 || summary?.pendingCitationUnits !== 159 || summary?.totalCitationUnits !== 163) throw Error("Partial-review recovery requires exactly the recorded two successful r4 batches / four units");
  assertOriginalClaims(partial.claims, input.claims);
  const names = (await readdir(path.join(directory, "semantic-batches"))).sort();
  if (JSON.stringify(names) !== JSON.stringify(["0001.json", "0002.json", "0003-failed.json"])) throw Error("Unexpected r4 batch history; do not select only preferred outputs");
  const failed = await json("semantic-batches/0003-failed.json");
  if (failed.committedToReplayDatabase !== false || failed.status !== "failed_not_accepted") throw Error("Failed review may have committed unaccounted claim changes");
  const replayed = input.claims.slice(), indices = new Map(input.claims.map((claim, index) => [claim.id, index]));
  const reviewedUnits = [], successfulBatchFiles = [];
  for (const [index, filename] of ["0001.json", "0002.json"].entries()) {
    const saved = await json(`semantic-batches/${filename}`);
    if (saved.batchNumber !== index + 1 || saved.status !== "reviewed_by_ai_not_human_acceptance" || saved.sourceSha256 !== executed.sourceSha256 || saved.inputSha256 !== inputSha256) throw Error("Successful partial-review batch provenance changed");
    for (const claim of saved.reviewedClaims) {
      const claimIndex = indices.get(claim.id);
      if (claimIndex === undefined || originalClaimContent(claim) !== originalClaimContent(input.claims[claimIndex])) throw Error("Successful partial review changed original claims");
      replayed[claimIndex] = claim;
    }
    for (const unit of saved.selectedUnits) {
      const claimIndex = indices.get(unit.claimId), claim = replayed[claimIndex];
      const review = claim?.semanticReview?.citations.find(review => review.citationIndex === unit.citationIndex);
      if (claimIndex === undefined || !review || claim.semanticReview.fingerprint !== unit.fingerprint || claim.semanticReview.policyRevision !== PARTIAL_REVIEW_POLICY || reviewedUnits.some(prior => prior.claimIndex === claimIndex && prior.citationIndex === unit.citationIndex)) throw Error("Successful partial-review units are missing, repeated or from a different policy");
      reviewedUnits.push({ claimIndex, claimId: unit.claimId, citationIndex: unit.citationIndex, fingerprint: unit.fingerprint, review });
    }
    successfulBatchFiles.push({ filename, sha256: await fileHash(path.join(directory, "semantic-batches", filename)) });
  }
  if (reviewedUnits.length !== 4 || JSON.stringify(replayed) !== JSON.stringify(partial.claims)) throw Error("Partial claims differ from reconstruction of the two successful batches");
  const compatibility = assertLimitedReviewCompatibility(await readFile(path.join(directory, "current-source/src/lib/research/v3/semantic-review.ts"), "utf8"), await readFile(path.join(implementationRoot, "src/lib/research/v3/semantic-review.ts"), "utf8"), authorization);
  const filename = path.join(directory, "partial-reviewed-claims.json"), usage = await json("usage.json");
  return { filename, metadata: {
    batch, originalInputSha256: inputSha256, partialClaimsSha256: await fileHash(filename), originalSourceSha256: executed.sourceSha256, expectedModel,
    compatibility, protocolVersion: summary.protocolVersion, completedBatches: 2, reviewedCitationUnits: 4, pendingCitationUnits: 159, totalCitationUnits: 163,
    reviewedUnits, successfulBatchFiles, previousModelModuleSha256: await fileHash(path.join(directory, "current-source/src/lib/research/model.ts")), currentModelModuleSha256: await fileHash(path.join(implementationRoot, "src/lib/research/model.ts")),
    usageSource: { batch, filename: "usage.json", sha256: await fileHash(path.join(directory, "usage.json")), calls: usage.length, successfulCalls: usage.filter(call => call.status === "success").length, failedCalls: usage.filter(call => call.status === "failed").length, totalTokens: usage.reduce((sum, call) => sum + call.totalTokens, 0), notAddedToNewUsage: true, retainedFailure: "r4 batch 3 and its repair both failed; this new replay is not a one-pass success" },
  } };
}
export function readReplayInput(database) {
  // Native SQLite enforces read-only at the connection, not just by convention.
  const db = new DatabaseSync(database, { readOnly: true });
  try {
    db.exec("BEGIN");
    const runs = db.prepare("SELECT id,projectId,engineVersion,status,currentStage,researchState,objective FROM ValidationRun").all();
    if (runs.length !== 1 || runs[0].engineVersion !== 3) throw Error("Expected one isolated v3 benchmark run");
    const run = runs[0], state = JSON.parse(run.researchState);
    const project = db.prepare("SELECT id,userId,title FROM Project WHERE id=?").get(run.projectId);
    if (project?.userId !== owner) throw Error("Only the explicitly authorized isolated benchmark owner may be replayed");
    if (state.purged) throw Error("Purged research must not be replayed");
    const scope = [run.id, state.revision];
    const planRow = db.prepare("SELECT data,version,approvedAt FROM ResearchPlan WHERE runId=? AND revision=? ORDER BY version DESC LIMIT 1").get(...scope);
    if (!planRow?.approvedAt) throw Error("An approved original research plan is required");
    const evidenceRows = db.prepare("SELECT id,data,contentHash,independentKey,hypothesisIds FROM ResearchEvidence WHERE runId=? AND revision=? ORDER BY createdAt,id").all(...scope);
    const claims = db.prepare("SELECT id,data FROM ResearchClaimV3 WHERE runId=? AND revision=? ORDER BY createdAt,id").all(...scope).map(row => ({ ...JSON.parse(row.data), id: row.id }));
    const gaps = db.prepare("SELECT data FROM ResearchGapV3 WHERE runId=? AND revision=? ORDER BY rowid").all(...scope).map(row => JSON.parse(row.data));
    const previous = db.prepare("SELECT data FROM ResearchEvaluation WHERE runId=? AND revision=? ORDER BY round DESC LIMIT 1").get(...scope);
    const result = {
      provenance: { runId: run.id, projectId: run.projectId, owner, revision: state.revision, round: state.round, originalStatus: run.status, originalStage: run.currentStage, planVersion: planRow.version },
      plan: JSON.parse(planRow.data), evidenceRows, claims, gaps,
      sourceStatuses: state.sourceStatuses || [], previous: previous ? JSON.parse(previous.data) : state.baseEvaluation || null,
      corrections: state.corrections || [], dirtyHypothesisIds: state.dirtyHypothesisIds,
    };
    db.exec("ROLLBACK");
    return result;
  } finally { db.close(); }
}

async function main() {
  const args = process.argv.slice(2);
  const option = name => args.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3);
  if (args.includes("--prepare") === args.includes("--run")) throw Error("Choose exactly --prepare or --run. Preparation never calls the model.");
  if (option("review-cache") && option("partial-review-cache")) throw Error("Complete and partial review caches are mutually exclusive");
  const batch = option("batch"), directory = batchPath(batch);
  if (args.includes("--prepare")) {
    const source = option("source"), database = sourcePath(source);
    const before = await fileHash(database), input = readReplayInput(database), after = await fileHash(database);
    if (before !== after) throw Error("Source changed while reading; prepare a new consistent snapshot");
    const originalMetrics = JSON.parse(await readFile(path.join(path.dirname(database), "metrics.json"), "utf8"));
    if (originalMetrics.model !== "deepseek/deepseek-chat") throw Error("Original approved model differs; do not silently switch");
    const cacheBatch = option("review-cache");
    const partialCacheBatch = option("partial-review-cache"), compatibility = option("review-compatibility");
    if ((cacheBatch || partialCacheBatch) && !args.includes("--semantic-review")) throw Error("Review caches require --semantic-review during preparation");
    if (compatibility && !partialCacheBatch) throw Error("Named compatibility is only allowed with an explicit partial-review cache");
    const inputSha256 = sha(JSON.stringify(input, null, 2) + "\n");
    const cache = cacheBatch ? await readReviewCache(cacheBatch, input, inputSha256, originalMetrics.model) : undefined;
    const partialCache = partialCacheBatch ? await readPartialReviewCache(partialCacheBatch, input, inputSha256, originalMetrics.model, compatibility) : undefined;
    await mkdir(directory); // Exclusive directory: an old attempt is never overwritten.
    await writeNew(path.join(directory, "input.json"), input);
    if (cache) await cp(cache.filename, path.join(directory, "reused-reviewed-claims.json"), { force: false, errorOnExist: true });
    if (partialCache) await cp(partialCache.filename, path.join(directory, "reused-partial-reviewed-claims.json"), { force: false, errorOnExist: true });
    await writeNew(path.join(directory, "preparation.json"), {
      kind: "evaluation_replay_prepared_no_model_calls", batch, preparedAt: new Date().toISOString(), source,
      semanticReviewRequested: args.includes("--semantic-review"),
      ...(cache ? { reviewCache: cache.metadata } : {}),
      ...(partialCache ? { partialReviewCache: partialCache.metadata } : {}),
      sourceDatabaseSha256: before, inputSha256: await fileHash(path.join(directory, "input.json")), expectedModel: originalMetrics.model,
      counts: { evidence: input.evidenceRows.length, claims: input.claims.length, gaps: input.gaps.length }, provenance: input.provenance,
      originalReadMode: "node:sqlite DatabaseSync readOnly=true, read transaction; no original record writes",
      executionPending: true, notAcceptance: "Optional AI semantic review and evaluator replay only: not a full-chain benchmark, source recollection, human review or proof of semantic validity. Prior failed records are retained.",
    });
    console.log("REPLAY_PREPARED_NO_MODEL_CALLS", batch, input.evidenceRows.length, input.claims.length, input.gaps.length);
    return;
  }
  const prepared = JSON.parse(await readFile(path.join(directory, "preparation.json"), "utf8"));
  if (prepared.batch !== batch || prepared.kind !== "evaluation_replay_prepared_no_model_calls") throw Error("Invalid prepared replay");
  if (args.includes("--semantic-review") && prepared.semanticReviewRequested !== true) throw Error("Semantic review must be selected during --prepare; create a new batch instead of changing the prepared scope");
  if (option("review-cache") && option("review-cache") !== prepared.reviewCache?.batch) throw Error("Review cache must match immutable preparation; do not switch caches at run time");
  if (option("partial-review-cache") && option("partial-review-cache") !== prepared.partialReviewCache?.batch) throw Error("Partial review cache must match immutable preparation");
  if (option("review-compatibility") && option("review-compatibility") !== prepared.partialReviewCache?.compatibility.authorization) throw Error("Named compatibility must match immutable preparation");
  if (prepared.reviewCache && prepared.partialReviewCache) throw Error("Prepared complete and partial caches are mutually exclusive");
  if (await fileHash(path.join(directory, "input.json")) !== prepared.inputSha256) throw Error("Prepared input changed");
  const database = sourcePath(prepared.source);
  if (await fileHash(database) !== prepared.sourceDatabaseSha256) throw Error("Original database changed since preparation");
  if (prepared.reviewCache) {
    if (await fileHash(path.join(directory, "reused-reviewed-claims.json")) !== prepared.reviewCache.reviewedClaimsSha256) throw Error("Copied review cache changed");
    if (await fileHash(path.join(root, "src/lib/research/v3/semantic-review.ts")) !== prepared.reviewCache.semanticReviewModuleSha256) throw Error("Semantic-review module changed; cached reviews cannot be silently re-reviewed or reused under a different implementation");
  }
  if (prepared.partialReviewCache) {
    const originalInput = JSON.parse(await readFile(path.join(directory, "input.json"), "utf8"));
    const checked = await readPartialReviewCache(prepared.partialReviewCache.batch, originalInput, prepared.inputSha256, prepared.expectedModel, prepared.partialReviewCache.compatibility.authorization);
    if (JSON.stringify(checked.metadata) !== JSON.stringify(prepared.partialReviewCache) || await fileHash(path.join(directory, "reused-partial-reviewed-claims.json")) !== checked.metadata.partialClaimsSha256) throw Error("Prepared partial-review provenance or implementation changed");
  }
  await writeNew(path.join(directory, "execution-started.json"), { startedAt: new Date().toISOString(), mode: prepared.partialReviewCache ? "explicit_partial_review_recovery_then_evaluator_no_collection" : prepared.reviewCache ? "cached_semantic_review_evaluator_only_no_collection" : prepared.semanticReviewRequested ? "semantic_review_then_evaluator_real_model_no_collection" : "single_evaluator_real_model_no_collection" });
  // Freeze current implementation only when execution is explicitly authorized.
  const snapshot = path.join(directory, "current-source");
  await mkdir(path.join(snapshot, "prisma"), { recursive: true });
  await cp(path.join(root, "src"), path.join(snapshot, "src"), { recursive: true });
  await cp(path.join(root, "prisma", "migrations"), path.join(snapshot, "prisma", "migrations"), { recursive: true });
  for (const name of ["schema.prisma"]) await cp(path.join(root, "prisma", name), path.join(snapshot, "prisma", name));
  for (const name of ["package.json", "package-lock.json", "tsconfig.json"]) await cp(path.join(root, name), path.join(snapshot, name));
  const digest = await sourceDigest(snapshot);
  if (digest !== await sourceDigest(root)) throw Error("Current source changed during freeze; use a new prepared batch");
  if (prepared.reviewCache && await fileHash(path.join(snapshot, "src/lib/research/v3/semantic-review.ts")) !== prepared.reviewCache.semanticReviewModuleSha256) throw Error("Frozen semantic-review module differs from the cached review implementation");
  if (prepared.partialReviewCache && (await fileHash(path.join(snapshot, "src/lib/research/v3/semantic-review.ts")) !== prepared.partialReviewCache.compatibility.currentModuleSha256 || await fileHash(path.join(snapshot, "src/lib/research/model.ts")) !== prepared.partialReviewCache.currentModelModuleSha256)) throw Error("Frozen review or model implementation changed after partial-cache preparation");
  const require = createRequire(path.join(root, "package.json"));
  require("@next/env").loadEnvConfig(root);
  await writeNew(path.join(directory, "execution.json"), {
    startedAt: new Date().toISOString(), sourceSha256: digest, packageLockSha256: await fileHash(path.join(snapshot, "package-lock.json")),
    node: process.version, sourceInput: prepared.source, inputSha256: prepared.inputSha256, expectedModel: prepared.expectedModel,
    semanticReviewRequested: prepared.semanticReviewRequested === true,
    ...(prepared.reviewCache ? { reviewCache: prepared.reviewCache, newSemanticReviewCallsPermitted: false } : {}),
    ...(prepared.partialReviewCache ? { partialReviewCache: prepared.partialReviewCache, newSemanticReviewCallsPermitted: true, retainedCompletedUnitsMustNotBeCalled: true } : {}),
    runtime: "Current installed workspace dependencies; copied current source/schema/migrations/lockfile. Not an independent engine-effect benchmark.",
    isolation: "Fresh SQLite, fixture owner only, no business database or source credential rows copied; original DB remains read-only",
  });
  const child = spawnSync(process.execPath, [path.join(root, "node_modules", "vitest", "vitest.mjs"), "run", "--config", path.join(root, "scripts", "replay-evaluation-v07.config.ts")], {
    cwd: root, windowsHide: true, stdio: "inherit",
    env: { ...process.env, NEED2CODE_EVALUATION_REPLAY: "1", N2C_REPLAY_CACHE_TESTS: "0", N2C_REPLAY_DIRECTORY: directory, N2C_REPLAY_SOURCE_ROOT: snapshot },
  });
  const sourceUnchanged = await fileHash(database) === prepared.sourceDatabaseSha256;
  const frozenSourceUnchanged = await sourceDigest(snapshot) === digest;
  await writeNew(path.join(directory, "execution-finished.json"), {
    finishedAt: new Date().toISOString(), childExitCode: child.status, processFailure: child.error?.code || null,
    originalDatabaseUnchanged: sourceUnchanged, frozenSourceUnchanged,
  });
  console.log("REPLAY_RECORDED", batch, "exit", child.status, "originalUnchanged", sourceUnchanged);
  if (child.status !== 0 || !sourceUnchanged || !frozenSourceUnchanged) process.exitCode = 1;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error("REPLAY_SETUP_FAILED", error instanceof Error ? error.message : "unknown"); process.exitCode = 1; });
}
