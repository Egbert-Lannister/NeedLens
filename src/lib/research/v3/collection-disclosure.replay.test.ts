/** Optional CLOSED-archive, zero-API display/association regression.
 * PowerShell: $env:NEED2CODE_DISCLOSURE_REPLAY_SPARSE='1'; node node_modules/vitest/vitest.mjs run src/lib/research/v3/collection-disclosure.replay.test.ts --disableConsoleIntercept
 * Default runs skip before any archive read. No database/snapshot/report is
 * written. Rendering the fixed old evaluation is NOT a new model evaluation,
 * research version, replacement report or semantic acceptance.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { expect, it, vi } from "vitest";
import type { EvidenceRecord, ResearchEvaluation, ResearchPlan, ResearchTaskSpec, SourceStatus } from "../types";

const mocks = vi.hoisted(() => ({ model: vi.fn(() => { throw Error("MODEL_DISABLED_IN_DISCLOSURE_REPLAY"); }) }));
vi.mock("../model", () => ({ researchJson: mocks.model }));
const enabled = process.env.NEED2CODE_DISCLOSURE_REPLAY_SPARSE === "1";
const sha = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const DB_SHA = "406b3f307c4193034de37d64e36818789fab7a3126ed195c716bda7b53f9a2aa";
const MAP_SHA = "e0c4c5b20cb426e49a4951791cd10648b22030dcf6c1ef32b063da3024bdcc7b";
type State = { revision: number; round: number; planVersion: number; stopReason: string | null; sourceStatuses: SourceStatus[] };
type Task = { id: string; spec: string; status: string; attempts: number; result: string | null; startedAt: number | null };
type Checkpoint = { id: string; sourceId: string; request: string; status: string; pagesRead: number };
type EvidenceRow = { id: string; data: string; contentHash: string; independentKey: string; hypothesisIds: string };
type Snapshot = { id: string; plan: string; evidence: string; evaluation: string; report: string; artifacts: string | null };

function assertClosedFiles(dbPath: string) {
  for (const suffix of ["-wal", "-journal"]) {
    if (existsSync(dbPath + suffix) && statSync(dbPath + suffix).size !== 0) throw Error("DISCLOSURE_REPLAY_UNCLOSED_SQLITE_SIDECAR");
  }
}
// Independent reconstruction of the documented association, not a helper import.
function canonical(raw: string) {
  try {
    const u = new URL(raw);
    if (!["http:", "https:"].includes(u.protocol)) return null;
    u.hash = "";
    for (const name of [...u.searchParams.keys()]) if (/^(utm_|fbclid$|gclid$)/i.test(name)) u.searchParams.delete(name);
    u.searchParams.sort();
    return u.toString().replace(/\/$/, "");
  } catch { return null; }
}
const sorted = (ids: string[]) => [...ids].sort();
const reportRefs = (report: string) => [...report.matchAll(/\[evidence:([^\]]+)\]/g)].map(match => match[1]);
const escapedDisplay = (raw: string) => raw.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/&/g, "&amp;").replace(/[<>"'\[\]()*_`#!|\\]/g, c => `&#${c.charCodeAt(0)};`);

it.skipIf(!enabled)("discloses all closed sparse discovery leads without changing historical evaluation or citation permission", async () => {
  const dbPath = path.join(process.cwd(), "prisma/backups/verification/bench-v07/probe-full-continuation-20261003-r1/sparse-engine3/research.db");
  const mapPath = path.join(process.cwd(), "prisma/backups/verification/bench-v07/terminal-review-provenance/538a6cbc31e74d19dbd4461c.json");
  assertClosedFiles(dbPath);
  const beforeDb = sha(readFileSync(dbPath)), mappingText = readFileSync(mapPath, "utf8");
  expect(beforeDb).toBe(DB_SHA); expect(sha(mappingText)).toBe(MAP_SHA);
  const network = vi.fn(() => { throw Error("NETWORK_DISABLED_IN_DISCLOSURE_REPLAY"); });
  vi.stubGlobal("fetch", network);
  try {
    const { DatabaseSync } = await import("node:sqlite");
    const db = new DatabaseSync(dbPath, { readOnly: true });
    let state: State, plan: ResearchPlan, rows: EvidenceRow[], tasks: Task[], checkpoints: Checkpoint[], evaluationText: string, snapshot: Snapshot;
    try {
      db.exec("BEGIN");
      const runs = db.prepare("SELECT id,status,currentStage,leaseToken,leaseUntil,researchState FROM ValidationRun").all() as Array<{ id: string; status: string; currentStage: string; leaseToken: string | null; leaseUntil: number | null; researchState: string }>;
      expect(runs.length).toBe(1);
      const run = runs[0];
      // Fail before reading material when closure/lease conditions do not hold.
      expect(run.status).toBe("completed"); expect(run.currentStage).toBe("complete");
      expect(run.leaseToken).toBeNull(); expect(run.leaseUntil).toBeNull();
      state = JSON.parse(run.researchState) as State;
      expect(state.revision).toBe(1); expect(state.round).toBe(2);
      const planRow = db.prepare("SELECT data,approvedAt FROM ResearchPlan WHERE runId=? AND revision=? AND version=?").get(run.id, state.revision, state.planVersion) as { data: string; approvedAt: number | null };
      expect(!!planRow?.approvedAt).toBe(true); plan = JSON.parse(planRow.data) as ResearchPlan;
      rows = db.prepare("SELECT id,data,contentHash,independentKey,hypothesisIds FROM ResearchEvidence WHERE runId=? AND revision=?").all(run.id, state.revision) as EvidenceRow[];
      tasks = db.prepare("SELECT id,spec,status,attempts,result,startedAt FROM ResearchTask WHERE runId=? AND revision=? ORDER BY createdAt ASC").all(run.id, state.revision) as Task[];
      checkpoints = db.prepare("SELECT id,sourceId,request,status,pagesRead FROM CollectionCheckpointV3 WHERE runId=? AND revision=? ORDER BY createdAt ASC").all(run.id, state.revision) as Checkpoint[];
      evaluationText = (db.prepare("SELECT data FROM ResearchEvaluation WHERE runId=? AND revision=? ORDER BY round DESC LIMIT 1").get(run.id, state.revision) as { data: string }).data;
      snapshot = db.prepare("SELECT id,plan,evidence,evaluation,report,artifacts FROM ResearchSnapshot WHERE runId=? AND revision=?").get(run.id, state.revision) as Snapshot;
      expect(!!snapshot?.id).toBe(true);
      db.exec("ROLLBACK");
    } finally { db.close(); }
    // All subsequent work is in memory; no Prisma, model or permission rechecks
    // that could silently change this fixed historical archive.
    const { readEvidence } = await import("../evidence");
    const { isExcluded } = await import("./types");
    const { buildCollectionDisclosure, renderCollectionDisclosure } = await import("./collection-disclosure");
    const { renderResearchReport } = await import("./artifacts");
    const evaluation = JSON.parse(evaluationText) as ResearchEvaluation;
    const evidence = readEvidence(rows).filter(e => !isExcluded(e));
    expect(rows.length).toBe(164); expect(evidence.length).toBe(164);
    // No cross-project material requiring a current authorization lookup is in
    // this pinned fixture. Its own saved confirmation contains the same IDs.
    expect(evidence.filter(e => !!e.metadata?.memory).length).toBe(0);
    const savedEvidence = JSON.parse(snapshot.evidence) as EvidenceRecord[];
    expect(sorted(evidence.map(e => e.id))).toEqual(sorted(savedEvidence.map(e => e.id)));
    expect(sha(snapshot.evaluation)).toBe(sha(evaluationText));
    const inputHash = sha(JSON.stringify({ plan, evidence, evaluation, tasks, checkpoints, state }));
    const oldSnapshotHash = sha(JSON.stringify(snapshot)), oldEvaluationHash = sha(evaluationText);
    const disclosure = buildCollectionDisclosure({ plan, evidence, tasks: tasks.map(t => ({ ...t, startedAt: t.startedAt === null ? null : new Date(t.startedAt) })), checkpoints, sourceStatuses: state.sourceStatuses, stopReason: state.stopReason });
    const displayed = renderCollectionDisclosure(disclosure);
    const snippets = evidence.filter(e => e.kind === "search_snippet");
    expect(disclosure.materialCount).toBe(164);
    expect(snippets.length).toBe(75); expect(tasks.length).toBe(79); expect(tasks.filter(t => t.status === "failed").length).toBe(34);
    expect(disclosure.languageUnverifiedCount).toBe(84); expect(disclosure.regionUnverifiedCount).toBe(75);
    expect(sorted(disclosure.leads.map(l => l.materialId))).toEqual(sorted(snippets.map(e => e.id)));
    expect(sorted(disclosure.tasks.map(t => t.id))).toEqual(sorted(tasks.map(t => t.id)));
    for (const task of disclosure.tasks) expect(displayed.includes(`任务 ${escapedDisplay(task.id)}`)).toBe(true);
    expect(reportRefs(displayed).length).toBe(0);
    expect(displayed.includes("非已核验正文，不用于结论")).toBe(true);
    for (const lead of disclosure.leads) {
      const record = snippets.find(e => e.id === lead.materialId)!;
      expect(displayed.includes(lead.id)).toBe(true);
      expect(displayed.includes(escapedDisplay(lead.snippetPreview))).toBe(true);
      // With no display redaction, the preview is the saved source prefix,
      // not a generated summary. Redacted previews retain explicit metadata.
      if (!lead.previewRedacted) expect(sha(lead.snippetPreview)).toBe(sha(record.text.slice(0, 600)));
      expect(lead.originalChars).toBe(record.text.length); expect(lead.previewChars).toBe(Math.min(600, record.text.length));
      if (record.metadata?.languageVerified === false) expect(lead.languageVerified).toBe(false);
      if (record.metadata?.marketVerified === false) expect(lead.marketVerified).toBe(false);
      const key = canonical(record.canonicalUrl || record.url);
      const matchedTasks = tasks.filter(t => {
        const spec = JSON.parse(t.spec) as ResearchTaskSpec;
        return key && spec.sourceId === record.sourceId && spec.kind === "extract" && [spec.url, ...(spec.urls || [])].some(url => url && canonical(url) === key);
      });
      const matchedMaterials = evidence.filter(e => key && e.sourceId === record.sourceId && e.kind !== "search_snippet" && e.text.trim() && canonical(e.canonicalUrl || e.url) === key);
      expect(sorted(lead.taskIds)).toEqual(sorted(matchedTasks.map(t => t.id)));
      expect(sorted(lead.matchedMaterials.map(m => m.id))).toEqual(sorted(matchedMaterials.map(e => e.id)));
    }
    const available = checkpoints.filter(c => c.status === "available");
    expect(available.length).toBe(39);
    expect(sorted(disclosure.remaining.map(c => c.id))).toEqual(sorted(available.map(c => c.id)));
    for (const c of disclosure.remaining) {
      const original = available.find(row => row.id === c.id)!, spec = JSON.parse(original.request) as ResearchTaskSpec;
      expect(c.sourceId).toBe(original.sourceId); expect(c.pagesRead).toBe(original.pagesRead);
      expect(displayed.includes(`检查点 ${escapedDisplay(c.id)}`)).toBe(true);
      const urls = [...new Set([spec.url, ...(spec.urls || [])].filter((url): url is string => !!url))];
      expect(sorted(c.targets.map(t => t.identity))).toEqual(sorted(urls.map(url => sha(canonical(url) || url))));
    }
    const mapping = JSON.parse(mappingText) as { idMaps: { evidence: Record<string, string> } };
    const verdictIds = new Set(evaluation.hypotheses.flatMap(h => [...h.supportingEvidenceIds, ...h.opposingEvidenceIds, ...(h.citations || []).map(c => c.evidenceId), ...(h.contextCitations || []).map(c => c.evidenceId)]));
    const targets: Record<string, { displayedAsLead: boolean; matchingTasks: number; matchingMaterials: number; languageVerified: boolean; marketVerified: boolean }> = {};
    for (const ref of ["r24", "r41", "r13", "r43", "r125"]) {
      const id = mapping.idMaps.evidence[ref], record = snippets.find(e => e.id === id), lead = disclosure.leads.find(l => l.materialId === id);
      expect(!!record).toBe(true); expect(!!lead).toBe(true); expect(verdictIds.has(id)).toBe(false);
      expect(displayed.includes(lead!.id)).toBe(true); expect(lead!.languageVerified).toBe(false);
      expect(lead!.marketVerified).toBe(false); expect(lead!.taskIds.length).toBe(1); expect(lead!.matchedMaterials.length).toBe(0);
      targets[ref] = { displayedAsLead: true, matchingTasks: lead!.taskIds.length, matchingMaterials: lead!.matchedMaterials.length, languageVerified: lead!.languageVerified, marketVerified: lead!.marketVerified };
    }
    const baselineReport = renderResearchReport(plan, evaluation, evidence);
    const reportWithDisclosure = renderResearchReport(plan, evaluation, evidence, disclosure);
    // Only the deterministic optional report section changes in memory. Existing
    // citations and historical evaluation/summary stay byte-for-byte unchanged.
    expect(reportRefs(reportWithDisclosure)).toEqual(reportRefs(baselineReport));
    expect(reportWithDisclosure.replace(displayed + "\n\n", "") === baselineReport).toBe(true);
    expect(sha(JSON.stringify({ plan, evidence, evaluation, tasks, checkpoints, state }))).toBe(inputHash);
    expect(sha(evaluationText)).toBe(oldEvaluationHash); expect(sha(JSON.stringify(snapshot))).toBe(oldSnapshotHash);
    expect(mocks.model.mock.calls.length).toBe(0); expect(network.mock.calls.length).toBe(0);
    assertClosedFiles(dbPath); expect(sha(readFileSync(dbPath))).toBe(beforeDb); expect(sha(readFileSync(mapPath))).toBe(MAP_SHA);
    console.info(JSON.stringify({ mode: "closed-archive-read-only-collection-disclosure; not a new report or semantic acceptance", databaseSha256: beforeDb, provenanceSha256: MAP_SHA, historicalEvaluationSha256: oldEvaluationHash, historicalSnapshotSha256: oldSnapshotHash, inputSha256: inputHash, helperSha256: sha(readFileSync(path.join(process.cwd(), "src/lib/research/v3/collection-disclosure.ts"))), counts: { materials: evidence.length, discoveryLeads: snippets.length, taskRecords: tasks.length, failedTasks: tasks.filter(t => t.status === "failed").length, pendingCheckpoints: available.length, languageUnverified: disclosure.languageUnverifiedCount, regionUnverified: disclosure.regionUnverifiedCount }, targets, allLeadsDisplayed: true, originalTargetAssociationsVerified: true, citationRegistryUnchanged: true, originalEvaluationSnapshotAndDatabaseUnchanged: true, modelCalls: 0, networkCalls: 0 }, null, 2));
  } finally {
    vi.unstubAllGlobals();
    assertClosedFiles(dbPath);
    expect(sha(readFileSync(dbPath))).toBe(beforeDb);
  }
}, 30_000);
