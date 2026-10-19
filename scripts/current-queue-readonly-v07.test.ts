/** Read-only current-production queue inspection. No model, no secrets, no writes to any DB. */
import { test, expect, vi } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { ROOT, OWNER, verifyPrepared } from "./current-agent-acceptance-v07.mjs";

test("bind queue counters to the actual frozen production selectors", async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw Error("READONLY_QUEUE_NETWORK_FORBIDDEN"); };
  try {
    const targets = [["current-production-20261004-r9", "specific"], ["current-production-20261004-r10", "consumer"], ["current-production-20261004-r11", "sparse"], ...["consumer", "developer", "specific", "sparse"].map(caseId => ["current-production-20261015-r14", caseId])];
    for (const [batch, caseId] of targets) {
      const folder = path.join(ROOT, "prisma/backups/verification/bench-v07", batch);
      const manifest = JSON.parse(await readFile(path.join(folder, "manifest.json"), "utf8"));
      const { snapshot } = await verifyPrepared(manifest);
      vi.doMock(path.join(snapshot, "src/lib/research/model.ts"), () => ({
        researchJson: () => { throw Error("READONLY_QUEUE_MODEL_FORBIDDEN"); },
      }));
      const moduleAt = (name: string) => vi.importActual<any>(path.join(snapshot, `src/lib/research/${name}.ts`));
      const [originals, identity, types, analysis, semantic, fidelity, failures, selectFidelity] = await Promise.all([
        moduleAt("evidence"), moduleAt("v3/claims"), moduleAt("v3/types"), moduleAt("v3/analysis-scope"),
        moduleAt("v3/semantic-review"), moduleAt("v3/quote-fidelity-policy"), moduleAt("v3/quote-fidelity-failure"), moduleAt("v3/quote-fidelity"),
      ]);
      const db = new DatabaseSync(path.join(folder, `${caseId}-engine3/research.db`), { readOnly: true });
      let saved: any;
      try {
        db.exec("BEGIN");
        const run = db.prepare("SELECT r.*, p.userId FROM ValidationRun r JOIN Project p ON p.id = r.projectId").get() as any;
        expect(run.userId).toBe(OWNER);
        const state = JSON.parse(run.researchState);
        const query = (table: string, order = "") => db.prepare(`SELECT * FROM ${table} WHERE runId=? AND revision=? ${order}`).all(run.id, state.revision) as any[];
        saved = { sampledAt: new Date().toISOString(), run, state,
          plan: query("ResearchPlan", "ORDER BY version DESC")[0], evidence: query("ResearchEvidence"),
          claims: query("ResearchClaimV3", "ORDER BY createdAt ASC"), processed: query("ResearchProcessedEvidenceV3"), tasks: query("ResearchTask"),
          usage: query("ResearchUsage", "ORDER BY createdAt DESC LIMIT 12").map(row => ({purpose:row.purpose,status:row.status,createdAt:row.createdAt})),
          evaluationCount: query("ResearchEvaluation").length, snapshotCount: query("ResearchSnapshot").length };
        db.exec("COMMIT");
      } finally { db.close(); }
      if(!saved.plan?.approvedAt){
        process.stdout.write("CURRENT_QUEUE_READONLY " + JSON.stringify({sampledAt:saved.sampledAt,batch,caseId,sourceSha256:manifest.sourceSha256,status:saved.run.status,stage:saved.run.currentStage,revision:saved.state.revision,round:saved.state.round,planApproved:false,evidenceRecords:saved.evidence.length,rawClaims:saved.claims.length,queueCounters:"not_applicable_until_approved_plan",tasks:saved.tasks.length,latestUsage:saved.usage,semanticAcceptance:false}) + "\n");
        await verifyPrepared(manifest);continue;
      }
      const plan = JSON.parse(saved.plan.data);
      const evidence = originals.readEvidence(saved.evidence).filter((record: any) => !types.isExcluded(record));
      const claims = saved.claims.map((row: any) => ({ ...JSON.parse(row.data), id: row.id })).filter(identity.hasCurrentClaimIdentity);
      const input = { plan, evidence, claims, corrections: saved.state.corrections,
        reviewScope: { runId: saved.run.id, revision: saved.state.revision } };
      const done = new Set<string>(saved.processed.map((row: any) => row.evidenceId));
      const enumerated = new Set<string>();
      const analysisInput = { userId: OWNER, runId: saved.run.id, revision: saved.state.revision,
        plan, evidence, corrections: saved.state.corrections, hypothesisIds: saved.state.dirtyHypothesisIds, processedKeys: enumerated };
      let remainingAnalysisUnits = 0, currentCompletedAnalysisUnits = 0;
      for (;;) {
        const next = analysis.selectAnalysisBatch(analysisInput);
        if (!next.length) break;
        for (const unit of next) { expect(enumerated.has(unit.key)).toBe(false); enumerated.add(unit.key); if(done.has(unit.key))currentCompletedAnalysisUnits++;else remainingAnalysisUnits++; }
        expect(enumerated.size).toBeLessThan(1_000_000);
      }
      const units = semantic.semanticReviewUnits(input);
      const phaseOne = units.filter((unit: any) => Boolean(unit.review));
      const pending = units.filter((unit: any) => !unit.review);
      const checks = phaseOne.map((unit: any) => fidelity.currentQuoteFidelity(unit));
      const terminalFailures = phaseOne.map((unit: any) => failures.currentQuoteFidelityFailure(unit, input.reviewScope));
      const eligiblePending = phaseOne.filter((_unit: any, i: number) => !checks[i] && !terminalFailures[i]);
      const nextOne = semantic.selectSemanticReviewBatch(input), nextTwo = selectFidelity.selectQuoteFidelityBatch(input);
      expect(pending.length === 0).toBe(nextOne.length === 0);
      expect(eligiblePending.length === 0).toBe(nextTwo.length === 0);
      expect(checks.filter(Boolean).length + terminalFailures.filter(Boolean).length + eligiblePending.length).toBe(phaseOne.length);
      process.stdout.write("CURRENT_QUEUE_READONLY " + JSON.stringify({
        sampledAt: saved.sampledAt, batch, caseId, sourceSha256: manifest.sourceSha256,
        status: saved.run.status, stage: saved.run.currentStage, revision: saved.state.revision, round: saved.state.round,
        evidenceRecords: evidence.length, currentIdentityClaims: claims.length, rawClaims: saved.claims.length,
        currentCompletedAnalysisUnits, remainingAnalysisUnits, totalCurrentAnalysisUnits:enumerated.size, eligibleCitationUnits: units.length, phaseOneCurrent: phaseOne.length,
        phaseOnePending: pending.length, nextPhaseOneBatchSize: nextOne.length,
        phaseTwoCurrent: checks.filter(Boolean).length,
        phaseTwoVerdicts: Object.fromEntries(["passed", "rejected", "uncertain"].map(verdict => [verdict, checks.filter((check: any) => check?.verdict === verdict).length])),
        phaseTwoTechnicalFailures: terminalFailures.filter(Boolean).length,
        phaseTwoPendingForCurrentPhaseOne: eligiblePending.length, nextPhaseTwoBatchSize: nextTwo.length,
        evaluations: saved.evaluationCount, snapshots: saved.snapshotCount,
        tasksByStatus: Object.fromEntries([...new Set(saved.tasks.map((row:any)=>row.status))].map(status=>[String(status),saved.tasks.filter((row:any)=>row.status===status).length])),
        processedRows:saved.processed.length,latestUsage:saved.usage,
        countersAreNotProgressPercentages: true, semanticAcceptance: false,
      }) + "\n");
      await verifyPrepared(manifest);
    }
  } finally { globalThis.fetch = realFetch; }
});
