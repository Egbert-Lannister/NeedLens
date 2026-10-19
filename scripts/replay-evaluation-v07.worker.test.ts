/** Opt-in real AI-semantic-review/evaluator replay. No mocks, collection, original writes or approvals. */
import { describe, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { PrismaClient } from "@prisma/client";
import type { EvidenceRecord, ResearchEvaluation, ResearchPlan, SemanticReviewSummary, UsageRecord } from "../src/lib/research/types";
import type { ResearchClaim, ResearchGap } from "../src/lib/research/v3/types";
import { root, home, owner, sha, fileHash, writeNew, assertOriginalClaims, assertCachedReviewReady, assertReplayModelPurpose, assertPartialReviewReady, assertRetainedReviewsPreserved, assertNoRetainedReviewSelected, assertLimitedReviewCompatibility, batchPath } from "./replay-evaluation-v07.mjs";

const enabled = process.env.NEED2CODE_EVALUATION_REPLAY === "1";
const directory = path.resolve(process.env.N2C_REPLAY_DIRECTORY || ".");
const snapshot = path.resolve(process.env.N2C_REPLAY_SOURCE_ROOT || ".");
const safeError = (value: unknown) => {
  let message = value instanceof Error ? value.message : String(value);
  for (const [name, secret] of Object.entries(process.env)) if (/key|token|password|secret/i.test(name) && secret && secret.length >= 6) message = message.split(secret).join("[credential]");
  return message.replace(/https?:\/\/\S+/g, "[endpoint]").replace(/(?:sk-|Bearer\s+)[\w.-]+/gi, "[credential]").slice(0, 1800);
};
type Input = {
  provenance: { runId: string; projectId: string; owner: string; revision: number; round: number };
  plan: ResearchPlan;
  evidenceRows: Array<{ id: string; data: string; contentHash: string; independentKey: string; hypothesisIds: string }>;
  claims: ResearchClaim[]; gaps: ResearchGap[]; sourceStatuses: Parameters<typeof import("../src/lib/research/v3/evaluation").evaluateResearch>[0]["sourceStatuses"];
  previous: ResearchEvaluation | null; corrections: unknown[]; dirtyHypothesisIds?: string[];
};

describe.skipIf(!enabled)("isolated real evaluation replay, not a full-chain acceptance run", () => {
  it("evaluates the immutable prior materials under the current registered protocol", async () => {
    if (path.dirname(directory).toLowerCase() !== home.toLowerCase() || snapshot !== path.join(directory, "current-source")) throw Error("Replay must stay in its isolated prepared directory");
    const preparation = JSON.parse(await readFile(path.join(directory, "preparation.json"), "utf8"));
    const execution = JSON.parse(await readFile(path.join(directory, "execution.json"), "utf8"));
    if (await fileHash(path.join(directory, "input.json")) !== preparation.inputSha256) throw Error("Input hash mismatch");
    const input = JSON.parse(await readFile(path.join(directory, "input.json"), "utf8")) as Input;
    if (input.provenance.owner !== owner) throw Error("Unexpected source owner");
    const reviewCache = preparation.reviewCache;
    if (reviewCache && (preparation.semanticReviewRequested !== true || execution.newSemanticReviewCallsPermitted !== false || JSON.stringify(reviewCache) !== JSON.stringify(execution.reviewCache))) throw Error("Cached review execution scope is invalid");
    const partialReviewCache = preparation.partialReviewCache;
    if (partialReviewCache && (reviewCache || preparation.semanticReviewRequested !== true || execution.newSemanticReviewCallsPermitted !== true || execution.retainedCompletedUnitsMustNotBeCalled !== true || JSON.stringify(partialReviewCache) !== JSON.stringify(execution.partialReviewCache))) throw Error("Partial-review execution scope is invalid");
    const reusedPartialProgress = partialReviewCache ? { batch: partialReviewCache.batch, completedBatches: partialReviewCache.completedBatches, reviewedCitationUnits: partialReviewCache.reviewedCitationUnits, initialPendingCitationUnits: partialReviewCache.pendingCitationUnits, priorCalls: partialReviewCache.usageSource.calls, priorFailedCalls: partialReviewCache.usageSource.failedCalls, notAddedToNewUsage: true } : undefined;
    const started = Date.now(), database = path.join(directory, "replay.db");
    const previousUrl = process.env.DATABASE_URL;
    process.env.DATABASE_URL = `file:${database.replaceAll("\\", "/")}`;
    const state = globalThis as unknown as { prisma?: PrismaClient }, previousDb = state.prisma;
    let db: PrismaClient | undefined, status = "failed_not_accepted", failure: string | undefined, modelLabel = "unverified";
    let evaluated: { evaluation: ResearchEvaluation; gaps: ResearchGap[]; usage: UsageRecord[] } | undefined;
    let evidence: EvidenceRecord[] = [];
    let reviewedClaims = input.claims;
    let semanticSummary: SemanticReviewSummary | undefined;
    let semanticBatches = 0;
    let phase = "initializing";
    let thrown: unknown;
    try {
      const client = await vi.importActual<{ PrismaClient: new (options: { datasourceUrl: string }) => PrismaClient }>(path.join(root, "node_modules", "@prisma", "client", "default.js"));
      db = new client.PrismaClient({ datasourceUrl: process.env.DATABASE_URL });
      await db.$executeRawUnsafe("PRAGMA user_version = 0");
      execFileSync(process.execPath, [path.join(root, "node_modules", "prisma", "build", "index.js"), "migrate", "deploy"], { cwd: snapshot, env: process.env, stdio: "pipe", timeout: 90_000, windowsHide: true });
      state.prisma = db;
      const actualDb = await vi.importActual<{ prisma: PrismaClient }>(path.join(snapshot, "src/lib/db.ts"));
      const targets = await actualDb.prisma.$queryRawUnsafe<Array<{ name: string; file: string }>>("PRAGMA database_list");
      if (path.resolve(targets.find(t => t.name === "main")!.file).toLowerCase() !== database.toLowerCase()) throw Error("Database isolation check failed");
      await db.user.create({ data: { id: owner, email: "benchmark-v07@example.invalid", passwordHash: "fixture-not-a-login" } });
      await db.project.create({ data: { id: input.provenance.projectId, userId: owner, title: "Evaluation-only replay of authorized benchmark", ideaDescription: input.plan.objective } });
      await db.validationRun.create({ data: { id: input.provenance.runId, projectId: input.provenance.projectId, objective: input.plan.objective, engineVersion: 3, serverAdvance: false, status: "running", currentStage: "evaluating", researchState: JSON.stringify({ revision: input.provenance.revision }) } });
      const provider = await vi.importActual<typeof import("../src/lib/ai/provider")>(path.join(snapshot, "src/lib/ai/provider.ts"));
      const configured = await provider.getAiClient(owner); modelLabel = configured.label;
      if (!configured.client || configured.provider === "mock" || modelLabel !== preparation.expectedModel) throw Error("The original real model configuration is required; no model switch or mock is allowed");
      const evidenceModule = await vi.importActual<typeof import("../src/lib/research/evidence")>(path.join(snapshot, "src/lib/research/evidence.ts"));
      evidence = evidenceModule.readEvidence(input.evidenceRows);
      const evaluator = await vi.importActual<typeof import("../src/lib/research/v3/evaluation")>(path.join(snapshot, "src/lib/research/v3/evaluation.ts"));
      const model = await vi.importActual<typeof import("../src/lib/research/model")>(path.join(snapshot, "src/lib/research/model.ts"));
      const credentials = await vi.importActual<typeof import("../src/lib/credential-context")>(path.join(snapshot, "src/lib/credential-context.ts"));
      // This guard runs before a model request (including repair attempts), so
      // cached replay cannot silently spend tokens re-reviewing completed work.
      const callModel = <T,>(fn: () => Promise<T>) => credentials.withCredentialUser(owner, () => model.withResearchUsage(input.provenance.runId, input.provenance.revision, () => model.withResearchModelGuard(async ({ purpose }) => {
        assertReplayModelPurpose(reviewCache, purpose);
        if (partialReviewCache && !["research_v3_semantic_review", "research_v3_evaluation"].includes(purpose)) throw Error("Partial-review recovery permits only pending semantic review and evaluation");
      }, fn)));
      if (preparation.semanticReviewRequested === true) {
        phase = reviewCache || partialReviewCache ? "validating_cached_semantic_review" : "semantic_review";
        const semantic = await vi.importActual<typeof import("../src/lib/research/v3/semantic-review")>(path.join(snapshot, "src/lib/research/v3/semantic-review.ts"));
        const batchesDirectory = path.join(directory, "semantic-batches");
        if (!reviewCache) await mkdir(batchesDirectory);
        // Preserve the original interpretations in input.json; only their review
        // annotations change here, in the fresh replay DB and per-batch artifacts.
        if (reviewCache) {
          const cacheFile = path.join(directory, "reused-reviewed-claims.json");
          if (await fileHash(cacheFile) !== reviewCache.reviewedClaimsSha256) throw Error("Copied review cache changed");
          reviewedClaims = JSON.parse(await readFile(cacheFile, "utf8")) as ResearchClaim[];
          const cachedInput = { plan: input.plan, evidence, claims: reviewedClaims, corrections: input.corrections };
          assertCachedReviewReady({ cache: reviewCache, inputSha256: preparation.inputSha256,
            moduleSha256: await fileHash(path.join(snapshot, "src/lib/research/v3/semantic-review.ts")), claims: reviewedClaims, originalClaims: input.claims,
            summary: semantic.semanticReviewSummary(cachedInput), selectedUnits: semantic.selectSemanticReviewBatch(cachedInput) });
          console.log("REPLAY_REVIEW_CACHE_VALIDATED", JSON.stringify({ batch: reviewCache.batch, reusedBatches: reviewCache.completedBatches, reusedUnits: reviewCache.reviewedCitationUnits, newReviewCallsPermitted: false }));
        }
        if (partialReviewCache) {
          const cacheFile = path.join(directory, "reused-partial-reviewed-claims.json");
          if (await fileHash(cacheFile) !== partialReviewCache.partialClaimsSha256) throw Error("Copied partial-review cache changed");
          const oldSource = await readFile(path.join(batchPath(partialReviewCache.batch), "current-source/src/lib/research/v3/semantic-review.ts"), "utf8");
          const currentSource = await readFile(path.join(snapshot, "src/lib/research/v3/semantic-review.ts"), "utf8");
          const compatibility = assertLimitedReviewCompatibility(oldSource, currentSource, partialReviewCache.compatibility.authorization);
          if (JSON.stringify(compatibility) !== JSON.stringify(partialReviewCache.compatibility)) throw Error("Partial-review implementation compatibility changed");
          const partial = JSON.parse(await readFile(cacheFile, "utf8"));
          reviewedClaims = partial.claims as ResearchClaim[];
          const cachedInput = { plan: input.plan, evidence, claims: reviewedClaims, corrections: input.corrections };
          assertPartialReviewReady({ cache: partialReviewCache, inputSha256: preparation.inputSha256, moduleSha256: sha(currentSource),
            policyRevision: semantic.SEMANTIC_POLICY_REVISION, claims: reviewedClaims, originalClaims: input.claims,
            summary: semantic.semanticReviewSummary(cachedInput), units: semantic.semanticReviewUnits(cachedInput), selectedUnits: semantic.selectSemanticReviewBatch(cachedInput) });
          console.log("REPLAY_PARTIAL_REVIEW_VALIDATED", JSON.stringify(reusedPartialProgress));
        }
        const claimIds = reviewedClaims.map((claim, index) => claim.id || `replay-claim-${index}`);
        await db.$transaction(async tx => {
          for (let index = 0; index < reviewedClaims.length; index++) {
            const claim = reviewedClaims[index];
            await tx.researchClaimV3.create({ data: {
              id: claimIds[index], runId: input.provenance.runId, revision: input.provenance.revision,
              hypothesisId: claim.hypothesisId, language: claim.language, region: claim.region,
              semanticKey: `${claim.region || ""}|${claim.semanticKey}`, statement: claim.statement, data: JSON.stringify(claim),
            } });
          }
        }, { timeout: 30_000 });
        const semanticInput = () => ({ plan: input.plan, evidence, claims: reviewedClaims, corrections: input.corrections });
        const summaryCounts = (summary: SemanticReviewSummary) => ({
          reviewer: summary.reviewer, protocolVersion: summary.protocolVersion,
          totalCitationUnits: summary.totalCitationUnits, reviewedCitationUnits: summary.reviewedCitationUnits,
          pendingCitationUnits: summary.pendingCitationUnits, limitations: summary.limitations,
        });
        semanticSummary = semantic.semanticReviewSummary(semanticInput());
        if (partialReviewCache) phase = "semantic_review";
        await writeFile(path.join(directory, "progress.json"), JSON.stringify({ phase, completedBatches: 0, reusedReview: reviewCache, reusedPartialReview: reusedPartialProgress, ...summaryCounts(semanticSummary), fullChainAcceptance: false }, null, 2) + "\n");
        while (!reviewCache) {
          const batch = semantic.selectSemanticReviewBatch(semanticInput());
          if (!batch.length) {
            if (semanticSummary.pendingCitationUnits !== 0) throw Error("Semantic review still has pending units but no executable batch");
            break;
          }
          if (partialReviewCache) assertNoRetainedReviewSelected(batch, partialReviewCache);
          const batchNumber = semanticBatches + 1;
          const label = String(batchNumber).padStart(4, "0");
          const before = semanticSummary;
          const previousUsageIds = new Set((await db.researchUsage.findMany({ where: { runId: input.provenance.runId }, select: { id: true } })).map(call => call.id));
          const batchStarted = Date.now();
          let committedToReplayDatabase = false;
          try {
            const result = await callModel(() => semantic.reviewClaimBatch({ ...semanticInput(), userId: owner }));
            assertOriginalClaims(result.claims, input.claims);
            if (partialReviewCache) assertRetainedReviewsPreserved(result.claims, partialReviewCache);
            const after = semantic.semanticReviewSummary({ ...semanticInput(), claims: result.claims });
            if (result.reviewedUnits !== batch.length || after.totalCitationUnits !== before.totalCitationUnits || after.pendingCitationUnits !== before.pendingCitationUnits - batch.length) throw Error("Semantic review did not persist exactly the selected pending units");
            // Save only reviewed annotations. No source rows, credentials or old
            // runs are updated, and each completed batch remains recoverable.
            await db.$transaction(async tx => {
              for (const index of new Set(batch.map(unit => unit.claimIndex))) await tx.researchClaimV3.update({ where: { id: claimIds[index] }, data: { data: JSON.stringify(result.claims[index]) } });
            }, { timeout: 30_000 });
            committedToReplayDatabase = true;
            reviewedClaims = result.claims;
            semanticSummary = after;
            semanticBatches = batchNumber;
            const usage = (await db.researchUsage.findMany({ where: { runId: input.provenance.runId }, orderBy: { createdAt: "asc" } })).filter(call => !previousUsageIds.has(call.id));
            await writeNew(path.join(batchesDirectory, `${label}.json`), {
              batchNumber, status: "reviewed_by_ai_not_human_acceptance", elapsedMs: Date.now() - batchStarted,
              reusedPartialReview: reusedPartialProgress,
              sourceSha256: execution.sourceSha256, inputSha256: preparation.inputSha256,
              selectedUnits: batch.map(unit => ({ claimId: claimIds[unit.claimIndex], citationIndex: unit.citationIndex, fingerprint: unit.fingerprint })),
              before: summaryCounts(before), after: summaryCounts(after), usage,
              returnedUsage: result.usage,
              reviewedClaims: [...new Set(batch.map(unit => unit.claimIndex))].map(index => reviewedClaims[index]),
            });
            await writeFile(path.join(directory, "progress.json"), JSON.stringify({ phase, completedBatches: semanticBatches, reusedPartialReview: reusedPartialProgress, ...summaryCounts(after), fullChainAcceptance: false }, null, 2) + "\n");
            console.log("REPLAY_SEMANTIC_BATCH", JSON.stringify({ batch: batchNumber, reviewedUnits: result.reviewedUnits, reviewed: after.reviewedCitationUnits, pending: after.pendingCitationUnits, calls: usage.length }));
          } catch (error) {
            const usage = (await db.researchUsage.findMany({ where: { runId: input.provenance.runId }, orderBy: { createdAt: "asc" } })).filter(call => !previousUsageIds.has(call.id));
            await writeNew(path.join(batchesDirectory, `${label}-failed.json`), { batchNumber, status: "failed_not_accepted", failure: safeError(error), elapsedMs: Date.now() - batchStarted, before: summaryCounts(before), committedToReplayDatabase, after: summaryCounts(semanticSummary), sourceSha256: execution.sourceSha256, inputSha256: preparation.inputSha256, usage, fullChainAcceptance: false });
            throw error;
          }
        }
        await writeNew(path.join(directory, "reviewed-claims.json"), reviewedClaims);
        await writeNew(path.join(directory, "semantic-review.json"), semanticSummary);
      }
      phase = "evaluating";
      await writeFile(path.join(directory, "progress.json"), JSON.stringify({ phase, semanticReviewRequested: preparation.semanticReviewRequested === true, completedSemanticBatches: semanticBatches, reusedReview: reviewCache, reusedPartialReview: reusedPartialProgress, fullChainAcceptance: false }, null, 2) + "\n");
      evaluated = await callModel(() => evaluator.evaluateResearch({
        userId: owner, plan: input.plan, evidence, claims: reviewedClaims, gaps: input.gaps, sourceStatuses: input.sourceStatuses,
        previous: input.previous, corrections: input.corrections, dirtyHypothesisIds: input.dirtyHypothesisIds,
      }));
      status = preparation.semanticReviewRequested === true ? "ai_reviewed_and_evaluated_pending_blind_review_not_full_chain" : "evaluated_pending_semantic_review_not_full_chain";
      await writeNew(path.join(directory, "evaluation.json"), evaluated);
      const artifacts = await vi.importActual<typeof import("../src/lib/research/v3/artifacts")>(path.join(snapshot, "src/lib/research/v3/artifacts.ts"));
      // Pure rendering calls the same original-reference validator, not another model.
      const report = artifacts.renderResearchReport(input.plan, evaluated.evaluation, evidence);
      const disclaimer = "> Replay of previously collected benchmark material: " + (partialReviewCache ? "explicit partial recovery retains earlier successful reviews; remaining AI review followed by evaluation. Prior failed calls are preserved separately, not a one-pass success" : reviewCache ? "previously completed AI semantic reviews reused unchanged; new evaluation only" : preparation.semanticReviewRequested ? "AI semantic review followed by evaluation" : "evaluation only") + ". No collection, planning, foreground approval or end-to-end run was performed; AI review is not human acceptance.\n\n";
      await writeFile(path.join(directory, "report.md"), disclaimer + report + "\n", { flag: "wx" });
      const blindId = sha(`${directory}:${preparation.inputSha256}`).slice(0, 12);
      await writeNew(path.join(directory, `blind-${blindId}.json`), { blindId, objective: input.plan.objective, audience: input.plan.targetUsers, report, evaluation: evaluated.evaluation, evidence, semanticReview: semanticSummary,
        reviewInstructions: "Previously collected material replay, not a full-chain benchmark. Any preceding AI semantic checks are fallible interpretations, not new sources or human approval. Independently review quotation meaning, opposition, target audience/market fit and payment unknowns. Do not label model review as human verification." });
      phase = "finished";
    } catch (error) {
      thrown = error; failure = safeError(error); status = "failed_not_accepted";
      await writeNew(path.join(directory, "failure.json"), { phase, failure, code: error && typeof error === "object" && "code" in error ? String(error.code) : null, completedSemanticBatches: semanticBatches, reusedReview: reviewCache, reusedPartialReview: reusedPartialProgress, fullChainAcceptance: false });
    } finally {
      const calls = db ? await db.researchUsage.findMany({ where: { runId: input.provenance.runId }, orderBy: { createdAt: "asc" } }).catch(() => []) : [];
      const quotes = evaluated?.evaluation.hypotheses.flatMap(h => h.citations || []) || [];
      const contextQuotes = evaluated?.evaluation.hypotheses.flatMap(h => h.contextCitations || []) || [];
      const auditQuotes = evaluated?.evaluation.semanticReviewSummary?.audits || semanticSummary?.audits || [];
      const byId = new Map(evidence.map(e => [e.id, e]));
      const citationCheck = (citations: Array<{ evidenceId: string; quote: string }>) => {
        const checks = citations.map((citation, index) => ({ index, evidenceId: citation.evidenceId, originalIdExists: byId.has(citation.evidenceId), exactOriginalQuote: Boolean(citation.quote && byId.get(citation.evidenceId)?.text.includes(citation.quote)) }));
        const missingOriginalIds = checks.filter(check => !check.originalIdExists).length;
        const nonExactOriginalQuotes = checks.filter(check => !check.exactOriginalQuote).length;
        return { total: citations.length, missingOriginalIds, nonExactOriginalQuotes, status: !citations.length ? "no_citations_not_a_pass" : missingOriginalIds || nonExactOriginalQuotes ? "failed_original_reference_check" : "exact_originals_only_semantics_not_accepted", checks };
      };
      // A failed later batch must not discard completed model work. These are
      // recovery/diagnostic files only: this harness deliberately has no resume
      // command, and its exclusive execution marker prevents implicit reruns.
      if (preparation.semanticReviewRequested === true) {
        await writeNew(path.join(directory, "partial-reviewed-claims.json"), {
          status, phase, sourceSha256: execution.sourceSha256, inputSha256: preparation.inputSha256,
          completedBatches: semanticBatches, reusedReview: reviewCache, reusedPartialReview: partialReviewCache, claims: reviewedClaims, semanticReview: semanticSummary,
          resumeSupported: false, recoveryRule: "Retain successful batches. Any future explicit resume implementation must verify identical input and source hashes and reuse stored reviews; do not rerun successful model batches to select preferred outcomes.",
        });
      }
      await writeNew(path.join(directory, "usage.json"), calls);
      await writeNew(path.join(directory, "metrics.json"), {
        kind: partialReviewCache ? "explicit_partial_semantic_recovery_and_evaluator_preflight_real_model" : reviewCache ? "cached_semantic_review_evaluator_only_preflight_real_model" : preparation.semanticReviewRequested ? "semantic_review_and_evaluator_preflight_real_model" : "one_evaluator_preflight_real_model", status, phase, failure, model: modelLabel, elapsedMs: Date.now() - started,
        input: { evidence: input.evidenceRows.length, claims: input.claims.length, gaps: input.gaps.length, provenance: input.provenance, sha256: preparation.inputSha256 },
        citationStructure: { ...citationCheck(quotes), verdict: citationCheck(quotes), context: citationCheck(contextQuotes), semanticReviewAudits: citationCheck(auditQuotes), note: "Top-level totals retain the historical verdict-only meaning. Verdict, background and AI-audit originals are checked separately; zero items in any group are not a pass. Exact originals do not establish correct interpretation or human acceptance." },
        usage: { calls: calls.length, inputTokens: calls.reduce((n, c) => n + c.inputTokens, 0), outputTokens: calls.reduce((n, c) => n + c.outputTokens, 0), totalTokens: calls.reduce((n, c) => n + c.totalTokens, 0), unpricedCalls: calls.filter(c => c.estimatedCostUsd === null).length, estimatedCostUsd: calls.length && calls.every(c => c.estimatedCostUsd !== null) ? calls.reduce((n, c) => n + (c.estimatedCostUsd || 0), 0) : null },
        semanticReview: { requested: preparation.semanticReviewRequested === true, completedBatches: semanticBatches, reusedReview: reviewCache, reusedPartialReview: partialReviewCache, newSemanticReviewCallsPermitted: !reviewCache, reviewer: "ai_not_human", totalCitationUnits: semanticSummary?.totalCitationUnits ?? null, reviewedCitationUnits: semanticSummary?.reviewedCitationUnits ?? null, pendingCitationUnits: semanticSummary?.pendingCitationUnits ?? null, reviewCalls: calls.filter(call => call.purpose === "research_v3_semantic_review").length, evaluationCalls: calls.filter(call => call.purpose === "research_v3_evaluation").length, sourceSha256: execution.sourceSha256, inputSha256: preparation.inputSha256, resumeSupported: false },
        collectionCalls: 0, humanReview: "not_performed", fullChainAcceptance: false,
        scopeLimit: "Reuses previously collected original benchmark material and exercises the application's pure report renderer when evaluation succeeds. Does not validate new collection, full workflow orchestration/report confirmation, user approvals, newly generated product artifacts or semantic correctness.",
      });
      await writeFile(path.join(directory, "progress.json"), JSON.stringify({ phase, status, failure, completedSemanticBatches: semanticBatches, reusedReview: reviewCache, reusedPartialReview: reusedPartialProgress, pendingCitationUnits: semanticSummary?.pendingCitationUnits ?? null, fullChainAcceptance: false }, null, 2) + "\n");
      if (db) await db.$disconnect(); state.prisma = previousDb;
      if (previousUrl === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = previousUrl;
      console.log("REPLAY_EVALUATION_RESULT", JSON.stringify({ status, calls: calls.length, citations: quotes.length, elapsedMs: Date.now() - started, failure }));
    }
    if (thrown) throw Error(failure);
  });
});
