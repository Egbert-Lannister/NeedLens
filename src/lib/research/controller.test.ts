import { beforeEach, describe, expect, it, vi } from "vitest";
import { advanceResearchRun, approveResearchConclusion, approveResearchPlan, controlResearch, createResearchRun, getResearchRun, researchStopReason } from "./controller";
import { planResearch, researchTaskKey } from "./planner";
import { evaluateResearch, replanResearch } from "./evaluator";
import { generateResearchArtifacts } from "./artifacts";
import { discoverSource, extractSource, getSourceReadiness } from "./connectors";
import { evidenceIdentity } from "./evidence";
import type { EvidenceInput, ResearchEvaluation, ResearchPlan } from "./types";

/**
 * Stateful Prisma-shaped test double. The real controller, lease acquisition / release,
 * task identity, schema validators, and evidence persistence helpers run unchanged.
 * External models and connectors are replaced; no real database or paid API is used.
 * This covers controller interleavings, not SQLite isolation or cross-process locking.
 */
const memory = vi.hoisted(() => {
  type Row = Record<string, unknown>;
  type Args = { where?: Row; data?: Row; create?: Row; update?: Row; orderBy?: Row | Row[]; _max?: Row };
  const tables: Record<string, Row[]> = {};
  let sequence = 0;
  function equal(actual: unknown, expected: unknown): boolean {
    if (expected === null || typeof expected !== "object" || expected instanceof Date) return actual instanceof Date && expected instanceof Date ? actual.getTime() === expected.getTime() : actual === expected;
    const condition = expected as Row;
    if ("in" in condition) return (condition.in as unknown[]).includes(actual);
    if ("notIn" in condition) return !(condition.notIn as unknown[]).includes(actual);
    if ("gt" in condition) return actual instanceof Date && actual.getTime() > (condition.gt as Date).getTime();
    if ("lt" in condition) return actual instanceof Date && actual.getTime() < (condition.lt as Date).getTime();
    return Boolean(actual && typeof actual === "object" && matches(actual as Row, condition));
  }
  function matches(row: Row, where: Row = {}): boolean {
    return Object.entries(where).every(([key, expected]) => {
      if (key === "OR") return (expected as Row[]).some((condition) => matches(row, condition));
      if (key === "AND") return (expected as Row[]).every((condition) => matches(row, condition));
      if (key.startsWith("runId_") && !Object.hasOwn(row, key)) return matches(row, expected as Row);
      return equal(row[key], expected);
    });
  }
  function rows(name: string, args: Args = {}) {
    let found = (tables[name] ?? []).filter((row) => matches(row, args.where));
    const order = Array.isArray(args.orderBy) ? args.orderBy : args.orderBy ? [args.orderBy] : [];
    if (order.length) found = [...found].sort((a, b) => {
      for (const item of order) for (const [field, direction] of Object.entries(item)) {
        const left = a[field] instanceof Date ? (a[field] as Date).getTime() : a[field] as number | string;
        const right = b[field] instanceof Date ? (b[field] as Date).getTime() : b[field] as number | string;
        if (left !== right) return (left < right ? -1 : 1) * (direction === "desc" ? -1 : 1);
      }
      return 0;
    });
    return found;
  }
  function update(row: Row, data: Row = {}) {
    for (const [key, value] of Object.entries(data)) row[key] = value && typeof value === "object" && "increment" in value ? Number(row[key] ?? 0) + Number((value as Row).increment) : value;
    row.updatedAt = new Date();
    return structuredClone(row);
  }
  const project = { id: "p1", userId: "u1", title: "Maintainer triage", ideaDescription: "Understand issue triage", targetUsers: "maintainers", problemStatement: null, keyQuestions: null };
  function delegate(name: string) {
    const create = async ({ data = {} }: Args) => {
      const row: Row = { id: `${name}-${++sequence}`, createdAt: new Date(), updatedAt: new Date(), approvedAt: null, ...data };
      if (name === "validationRun") Object.assign(row, { approvalStatus: "not_requested", leaseToken: null, leaseUntil: null, error: null, startedAt: null, completedAt: null, project, ...data });
      if (name === "researchTask") Object.assign(row, { status: "pending", attempts: 0, result: null, error: null, nextAttemptAt: null, ...data });
      if (name === "researchUsage") Object.assign(row, { inputTokens: 0, outputTokens: 0, totalTokens: 0, estimatedCostUsd: null, ...data });
      (tables[name] ??= []).push(row);
      return structuredClone(row);
    };
    return {
      findMany: vi.fn(async (args: Args = {}) => structuredClone(rows(name, args))),
      findFirst: vi.fn(async (args: Args = {}) => structuredClone(rows(name, args)[0] ?? null)),
      findUnique: vi.fn(async (args: Args = {}) => structuredClone(rows(name, args)[0] ?? null)),
      findFirstOrThrow: vi.fn(async (args: Args = {}) => { const row = rows(name, args)[0]; if (!row) throw new Error(`${name} not found`); return structuredClone(row); }),
      findUniqueOrThrow: vi.fn(async (args: Args = {}) => { const row = rows(name, args)[0]; if (!row) throw new Error(`${name} not found`); return structuredClone(row); }),
      create: vi.fn(create),
      update: vi.fn(async (args: Args) => { const row = rows(name, args)[0]; if (!row) throw new Error(`${name} not found for update`); return update(row, args.data); }),
      updateMany: vi.fn(async (args: Args) => { const found = rows(name, args); found.forEach((row) => update(row, args.data)); return { count: found.length }; }),
      upsert: vi.fn(async (args: Args) => { const row = rows(name, args)[0]; return row ? update(row, args.update) : create({ data: args.create }); }),
      aggregate: vi.fn(async (args: Args) => ({ _max: { sequence: Math.max(0, ...rows(name, args).map((row) => Number(row.sequence))) } })),
    };
  }
  const db = {
    validationRun: delegate("validationRun"), researchPlan: delegate("researchPlan"), researchTask: delegate("researchTask"),
    researchEvidence: delegate("researchEvidence"), researchEvaluation: delegate("researchEvaluation"), researchSnapshot: delegate("researchSnapshot"),
    researchUsage: delegate("researchUsage"), agentStep: delegate("agentStep"), agentDecision: delegate("agentDecision"), aiOutput: delegate("aiOutput"),
    publicComment: delegate("publicComment"), extractedContent: delegate("extractedContent"), surveyResponse: delegate("surveyResponse"),
    $transaction: vi.fn(async <T>(callback: (tx: unknown) => Promise<T>): Promise<T> => {
      const snapshot = structuredClone(tables);
      try { return await callback(db); }
      catch (error) { for (const key of Object.keys(tables)) delete tables[key]; Object.assign(tables, snapshot); throw error; }
    }),
  };
  return { db, tables, project, reset() { for (const key of Object.keys(tables)) delete tables[key]; sequence = 0; } };
});

vi.mock("@/lib/db", () => ({ prisma: memory.db }));
vi.mock("@/lib/credential-context", () => ({ withCredentialUser: (_userId: string, callback: () => unknown) => callback() }));
vi.mock("./model", () => ({ researchJson: vi.fn(), withResearchUsage: (_runId: string, _revision: number, callback: () => unknown) => callback() }));
vi.mock("./planner", async (importOriginal) => ({ ...await importOriginal<typeof import("./planner")>(), planResearch: vi.fn() }));
vi.mock("./evaluator", async (importOriginal) => ({ ...await importOriginal<typeof import("./evaluator")>(), evaluateResearch: vi.fn(), replanResearch: vi.fn() }));
vi.mock("./artifacts", () => ({ generateResearchArtifacts: vi.fn() }));
vi.mock("./connectors", async () => ({ ...await import("./connectors/catalog"), getSourceReadiness: vi.fn(), discoverSource: vi.fn(), extractSource: vi.fn() }));

const plan: ResearchPlan = {
  objective: "What slows down issue triage?", targetUsers: "maintainers", markets: [{ language: "en", priority: 1 }], sourceIds: ["github"], assumptions: [],
  hypotheses: [{ id: "h1", question: "Does triage consume significant time?", importance: "core", requiresDirectFeedback: true }],
  tasks: [{ id: "discover-1", kind: "discover", sourceId: "github", query: "issue triage pain", language: "en", hypothesisIds: ["h1"], rationale: "Find original maintainer reports" }],
};
const emptyEvaluation: ResearchEvaluation = {
  hypotheses: [{ hypothesisId: "h1", status: "insufficient", supportingEvidenceIds: [], opposingEvidenceIds: [], rationale: "No usable evidence", gaps: ["Original user feedback"] }],
  sufficiency: "insufficient", opportunity: "uncertain", summary: "The result is inconclusive", marketFindings: [], conflicts: [], unknowns: ["Willingness to pay"],
  nextActions: ["Collect user feedback"], needsUserEvidence: true, suggestedTasks: [],
};
const newState = () => ({ revision: 1, inputKind: "question", markets: plan.markets, sourceIds: plan.sourceIds, answers: {}, messages: [{ role: "user", content: plan.objective }], questions: [], planVersion: 1, round: 1, noProgressRounds: 0, lastEvidenceCount: 0, stopReason: null, sourceStatuses: [] });
const rawRun = () => memory.tables.validationRun[0];
const rawState = () => JSON.parse(rawRun().researchState as string) as ReturnType<typeof newState>;
async function seedRun(overrides: Record<string, unknown> = {}, state: Record<string, unknown> = {}) {
  await memory.db.validationRun.create({ data: { id: "r1", projectId: "p1", objective: plan.objective, engineVersion: 2, status: "running", currentStage: "planning", researchState: JSON.stringify({ ...newState(), ...state }), ...overrides } });
}
async function seedPlan(approved = true, revision = 1, data = plan) {
  return memory.db.researchPlan.create({ data: { id: `plan-${revision}`, runId: "r1", revision, version: 1, data: JSON.stringify(data), approvedAt: approved ? new Date() : null } });
}
async function seedEvaluation(revision = 1) {
  await memory.db.researchEvaluation.create({ data: { runId: "r1", revision, round: 1, data: JSON.stringify(emptyEvaluation), newEvidenceCount: 0 } });
}
async function seedSnapshot(revision = 1) {
  return memory.db.researchSnapshot.create({ data: { id: `snapshot-${revision}`, runId: "r1", revision, plan: JSON.stringify(plan), evidence: "[]", evaluation: JSON.stringify(emptyEvaluation), report: "# Inconclusive report", artifacts: JSON.stringify({ report: "# Inconclusive report", actionPlan: "Ask relevant users", mode: "report" }) } });
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}
beforeEach(() => {
  memory.reset(); vi.clearAllMocks();
  vi.mocked(planResearch).mockReset().mockResolvedValue({ questions: [], plan: structuredClone(plan), usage: [] });
  vi.mocked(evaluateResearch).mockReset().mockResolvedValue({ evaluation: structuredClone(emptyEvaluation), usage: [] });
  vi.mocked(replanResearch).mockReset().mockResolvedValue({ tasks: [], usage: [] });
  vi.mocked(generateResearchArtifacts).mockReset().mockResolvedValue({ report: "# Inconclusive report", actionPlan: "Ask relevant users", usage: [] });
  vi.mocked(getSourceReadiness).mockReset().mockResolvedValue([]);
  vi.mocked(discoverSource).mockReset().mockResolvedValue({ status: "empty", candidates: [], warnings: [] });
});

describe("research stop policy", () => {
  it("separates evidence sufficiency from whether an opportunity looks positive", () => {
    expect(researchStopReason({ ...emptyEvaluation, sufficiency: "sufficient", opportunity: "unpromising" }, 0)).toBe("questions_answered");
    expect(researchStopReason({ ...emptyEvaluation, opportunity: "promising", needsUserEvidence: false }, 0)).toBeNull();
  });
  it("requires user evidence only when no useful public-source task remains", () => {
    expect(researchStopReason(emptyEvaluation, 0)).toBe("user_evidence_required");
    expect(researchStopReason({ ...emptyEvaluation, suggestedTasks: plan.tasks }, 0)).toBeNull();
  });
  it("stops after two no-progress rounds rather than a fixed total round count", () => {
    expect(researchStopReason({ ...emptyEvaluation, needsUserEvidence: false }, 1)).toBeNull();
    expect(researchStopReason({ ...emptyEvaluation, needsUserEvidence: false }, 2)).toBe("no_new_evidence");
  });
});

describe("research control and lease fencing", () => {
  it.each(["pause", "cancel"] as const)("discards a late planning result after %s", async (action) => {
    await seedRun();
    const entered = deferred<void>();
    const result = deferred<Awaited<ReturnType<typeof planResearch>>>();
    vi.mocked(planResearch).mockImplementationOnce(() => { entered.resolve(); return result.promise; });
    const advancing = advanceResearchRun("r1");
    await entered.promise;
    const stopped = await controlResearch("r1", action);
    expect(stopped.status).toBe(action === "pause" ? "paused" : "cancelled");
    result.resolve({ questions: [], plan, usage: [] });
    const view = await advancing;
    expect(view.status).toBe(action === "pause" ? "paused" : "cancelled");
    expect(memory.tables.researchPlan ?? []).toHaveLength(0);
    expect(rawRun().leaseToken).toBeNull();
  });

  it("rejects simultaneous tab advances and does not invoke the planner twice", async () => {
    await seedRun();
    const entered = deferred<void>();
    const result = deferred<Awaited<ReturnType<typeof planResearch>>>();
    vi.mocked(planResearch).mockImplementationOnce(() => { entered.resolve(); return result.promise; });
    const first = advanceResearchRun("r1");
    await entered.promise;
    await expect(advanceResearchRun("r1")).rejects.toMatchObject({ code: "LEASE_BUSY" });
    result.resolve({ questions: [], plan, usage: [] });
    expect((await first).status).toBe("awaiting_plan");
    expect(planResearch).toHaveBeenCalledTimes(1);
    expect(memory.tables.researchPlan).toHaveLength(1);
    expect(rawRun().leaseToken).toBeNull();
  });

  it("does not let the old worker overwrite a resumed run or release a newer lease", async () => {
    await seedRun();
    const oldEntered = deferred<void>();
    const oldResult = deferred<Awaited<ReturnType<typeof planResearch>>>();
    const newEntered = deferred<void>();
    const newResult = deferred<Awaited<ReturnType<typeof planResearch>>>();
    vi.mocked(planResearch)
      .mockImplementationOnce(() => { oldEntered.resolve(); return oldResult.promise; })
      .mockImplementationOnce(() => { newEntered.resolve(); return newResult.promise; });
    const oldAdvance = advanceResearchRun("r1");
    await oldEntered.promise;
    await controlResearch("r1", "pause");
    await controlResearch("r1", "resume");
    const freshAdvance = advanceResearchRun("r1");
    await newEntered.promise;
    const newToken = rawRun().leaseToken;
    oldResult.resolve({ questions: [], plan: { ...plan, targetUsers: "stale audience" }, usage: [] });
    await oldAdvance;
    expect(rawRun().leaseToken).toBe(newToken);
    expect(memory.tables.researchPlan ?? []).toHaveLength(0);
    newResult.resolve({ questions: [], plan, usage: [] });
    const latest = await freshAdvance;
    expect(latest.research.plan?.targetUsers).toBe("maintainers");
    expect(memory.tables.researchPlan).toHaveLength(1);
  });

  it("discards results after an unrenewed lease expires", async () => {
    await seedRun();
    const entered = deferred<void>();
    const result = deferred<Awaited<ReturnType<typeof planResearch>>>();
    vi.mocked(planResearch).mockImplementationOnce(() => { entered.resolve(); return result.promise; });
    const advancing = advanceResearchRun("r1");
    await entered.promise;
    rawRun().leaseUntil = new Date(Date.now() - 1);
    result.resolve({ questions: [], plan, usage: [] });
    await advancing;
    expect(memory.tables.researchPlan ?? []).toHaveLength(0);
  });

  it("keeps paused state if the external planner fails after pause", async () => {
    await seedRun();
    const entered = deferred<void>();
    const result = deferred<Awaited<ReturnType<typeof planResearch>>>();
    vi.mocked(planResearch).mockImplementationOnce(() => { entered.resolve(); return result.promise; });
    const advancing = advanceResearchRun("r1");
    await entered.promise;
    await controlResearch("r1", "pause");
    result.reject(new Error("upstream timed out after pause"));
    await expect(advancing).resolves.toMatchObject({ status: "paused" });
    expect(rawRun().error).toBeNull();
  });

  it("does not duplicate a source task when two browser tabs advance together", async () => {
    await seedRun({ status: "awaiting_plan" }); await seedPlan(false);
    await approveResearchPlan("r1", 1);
    const entered = deferred<void>();
    const result = deferred<Awaited<ReturnType<typeof discoverSource>>>();
    vi.mocked(discoverSource).mockImplementationOnce(() => { entered.resolve(); return result.promise; });
    const first = advanceResearchRun("r1");
    await entered.promise;
    await expect(advanceResearchRun("r1")).rejects.toMatchObject({ code: "LEASE_BUSY" });
    result.resolve({ status: "empty", candidates: [], warnings: [] });
    await first;
    expect(discoverSource).toHaveBeenCalledTimes(1);
    expect(memory.tables.researchTask[0].attempts).toBe(1);
    expect(memory.tables.researchTask[0].status).toBe("completed");
  });

  it.each(["pause", "cancel"] as const)("fences late source evidence after %s while still accounting for the actual call", async (action) => {
    await seedRun({ status: "awaiting_plan" }); await seedPlan(false); await approveResearchPlan("r1", 1);
    const entered = deferred<void>();
    const result = deferred<Awaited<ReturnType<typeof discoverSource>>>();
    vi.mocked(discoverSource).mockImplementationOnce(() => { entered.resolve(); return result.promise; });
    const advancing = advanceResearchRun("r1");
    await entered.promise;
    await controlResearch("r1", action);
    result.resolve({ status: "available", evidence: [{ sourceId: "github", url: "https://github.com/example/project/issues/1", text: "Original user statement returned late", kind: "discussion", language: "en", method: "api", retrievedAt: new Date().toISOString(), completeness: "full" }], warnings: [] });
    const stopped = await advancing;
    expect(stopped.status).toBe(action === "pause" ? "paused" : "cancelled");
    expect(stopped.research.evidence).toEqual([]);
    expect(stopped.research.usage).toMatchObject({ toolCalls: 1, modelCalls: 0 });
    expect(memory.tables.agentStep[0].status).toBe("interrupted");
  });
});

describe("research resume and version checks", () => {
  it("links already extracted content to another hypothesis without fetching the same URL again", async () => {
    const multi = { ...structuredClone(plan), hypotheses: [...plan.hypotheses, { ...plan.hypotheses[0], id: "h2", question: "What alternative triage workflows are used?" }] };
    await seedRun({ status: "awaiting_plan" }); await seedPlan(false, 1, multi); await approveResearchPlan("r1", 1);
    const url = "https://github.com/example/project/issues/123";
    vi.mocked(discoverSource).mockResolvedValue({ status: "available", candidates: [{ sourceId: "github", url, title: "User workflow", language: "en", discoveryMethod: "api" }], warnings: [] });
    vi.mocked(extractSource).mockResolvedValue({ status: "available", evidence: [{ sourceId: "github", url, externalId: "issue-123", text: "Daily triage costs an hour; I currently use label filters.", kind: "user_statement", language: "en", retrievedAt: new Date().toISOString(), method: "api", completeness: "full" }], warnings: [] });
    await advanceResearchRun("r1");
    const firstExtraction = await advanceResearchRun("r1");
    expect(firstExtraction.research.evidence).toHaveLength(1);
    expect(firstExtraction.research.evidence[0].hypothesisIds).toEqual(["h1"]);
    const secondTask = { ...plan.tasks[0], id: "find-alternatives", hypothesisIds: ["h2"], query: "maintainer alternative triage workflows" };
    await memory.db.researchTask.create({ data: { runId: "r1", revision: 1, taskKey: researchTaskKey(secondTask), spec: JSON.stringify(secondTask), round: 2 } });
    const merged = await advanceResearchRun("r1");
    expect(merged.research.evidence).toHaveLength(1);
    expect(merged.research.evidence[0].hypothesisIds).toEqual(["h1", "h2"]);
    expect(merged.research.tasks.filter((task) => task.kind === "extract")).toHaveLength(1);
    expect(merged.research.tasks.find((task) => task.kind === "extract")?.hypothesisIds).toEqual(["h1", "h2"]);
    expect(extractSource).toHaveBeenCalledTimes(1);
  });

  it("records a real failure, releases its lease, and resumes the same revision", async () => {
    await seedRun();
    vi.mocked(planResearch).mockRejectedValueOnce(new Error("Model unavailable"));
    const failed = await advanceResearchRun("r1");
    expect(failed).toMatchObject({ status: "failed", error: "Model unavailable", current_stage: "planning" });
    expect(rawRun().leaseToken).toBeNull();
    expect(memory.tables.agentStep[0].status).toBe("failed");
    const resumed = await controlResearch("r1", "resume");
    expect(resumed.status).toBe("running");
    expect(resumed.error).toBeNull();
    expect(resumed.research.revision).toBe(1);
    expect((await advanceResearchRun("r1")).status).toBe("awaiting_plan");
  });

  it("resets interrupted running tasks to pending when resuming", async () => {
    await seedRun({ status: "paused", currentStage: "executing" }); await seedPlan();
    await memory.db.researchTask.create({ data: { runId: "r1", revision: 1, status: "running", attempts: 1, taskKey: "key", spec: JSON.stringify(plan.tasks[0]), round: 1 } });
    const resumed = await controlResearch("r1", "resume");
    expect(resumed.status).toBe("running");
    expect(resumed.research.tasks[0]).toMatchObject({ status: "pending", attempts: 1 });
  });

  it("honors source retry backoff and explicit retry of an exhausted task", async () => {
    await seedRun({ status: "awaiting_plan" }); await seedPlan(false); await approveResearchPlan("r1", 1);
    vi.mocked(discoverSource).mockResolvedValue({ status: "rate_limited", error: "Try later", retryAfterMs: 60_000, warnings: [] });
    const limited = await advanceResearchRun("r1");
    expect(limited.research.tasks[0]).toMatchObject({ status: "pending", attempts: 1 });
    expect(new Date(limited.research.tasks[0].nextAttemptAt!).getTime()).toBeGreaterThan(Date.now());
    await advanceResearchRun("r1");
    expect(discoverSource).toHaveBeenCalledTimes(1);
    for (let attempt = 0; attempt < 2; attempt++) {
      memory.tables.researchTask[0].nextAttemptAt = new Date(0);
      await advanceResearchRun("r1");
    }
    expect(memory.tables.researchTask[0]).toMatchObject({ status: "failed", attempts: 3 });
    await controlResearch("r1", "pause");
    const resumed = await controlResearch("r1", "resume", { retry_failed: true });
    expect(resumed).toMatchObject({ status: "running", current_stage: "executing" });
    expect(resumed.research.tasks[0]).toMatchObject({ status: "pending", attempts: 0, nextAttemptAt: null, error: null });
  });

  it("retries from a confirmed evidence snapshot only in a new revision", async () => {
    await seedRun({ status: "awaiting_approval", currentStage: "reporting", approvalStatus: "requested" }, { snapshotId: "snapshot-1" });
    await seedPlan(); const original = await seedSnapshot();
    const result = await controlResearch("r1", "resume", { retry_failed: true });
    expect(result).toMatchObject({ status: "running", current_stage: "planning", approval_status: "not_requested" });
    expect(result.research).toMatchObject({ revision: 2, snapshotId: null, plan: null });
    expect(memory.tables.researchSnapshot[0]).toEqual(original);
  });

  it.each([
    { stage: "planning", questions: [{ id: "q1", question: "Who uses this?" }], approval: "not_requested", expected: "clarifying", withPlan: false },
    { stage: "planning", questions: [], approval: "not_requested", expected: "awaiting_plan", withPlan: true },
    { stage: "reporting", questions: [], approval: "requested", expected: "awaiting_approval", withPlan: true },
  ])("restores the $expected checkpoint after pause", async (item) => {
    await seedRun({ status: "paused", currentStage: item.stage, approvalStatus: item.approval }, { questions: item.questions });
    if (item.withPlan) await seedPlan(item.stage === "reporting");
    expect((await controlResearch("r1", "resume")).status).toBe(item.expected);
  });

  it("rejects stale plan approval and repeated approval without adding tasks", async () => {
    await seedRun({ status: "awaiting_plan" }); await seedPlan(false);
    await expect(approveResearchPlan("r1", 0)).rejects.toMatchObject({ code: "STALE_PLAN" });
    expect(memory.tables.researchTask ?? []).toHaveLength(0);
    await approveResearchPlan("r1", 1);
    await expect(approveResearchPlan("r1", 1)).rejects.toMatchObject({ code: "STATE_CONFLICT" });
    expect(memory.tables.researchTask).toHaveLength(1);
  });

  it("never resurrects a cancelled run via resume or a new revision", async () => {
    await seedRun({ status: "cancelled" });
    await expect(controlResearch("r1", "resume")).rejects.toMatchObject({ code: "LEASE_BUSY" });
    await expect(controlResearch("r1", "resume", { research_again: true })).rejects.toMatchObject({ code: "LEASE_BUSY" });
    expect(rawRun().status).toBe("cancelled");
  });

  it("creates a new revision while preserving the old snapshot and evidence", async () => {
    await seedRun({ status: "completed", currentStage: "complete", approvalStatus: "approved" }); await seedPlan();
    const snapshot = await seedSnapshot();
    const before = structuredClone(snapshot);
    const evidence: EvidenceInput = { sourceId: "github", url: "https://github.com/example/project/issues/1", text: "Daily triage takes hours", kind: "discussion", language: "en", retrievedAt: new Date().toISOString(), method: "api", completeness: "full" };
    await memory.db.researchEvidence.create({ data: { runId: "r1", revision: 1, ...evidenceIdentity(evidence), sourceId: evidence.sourceId, kind: evidence.kind, url: evidence.url, data: JSON.stringify(evidence), hypothesisIds: '["h1"]' } });
    const revised = await controlResearch("r1", "resume", { supplement: "Investigate a narrower maintainer audience" });
    expect(revised).toMatchObject({ status: "running", current_stage: "planning", approval_status: "not_requested" });
    expect(revised.research).toMatchObject({ revision: 2, plan: null, evaluation: null, snapshotId: null, artifacts: null });
    expect(revised.research.evidence).toHaveLength(2);
    expect(revised.research.history).toHaveLength(1);
    expect(memory.tables.researchSnapshot[0]).toEqual(before);
    expect(memory.tables.researchEvidence.filter((row) => row.revision === 1)).toHaveLength(1);
    expect(revised.research.evidence.every((item) => item.hypothesisIds.length === 0)).toBe(true);
    expect(rawState().messages.at(-1)?.content).toContain("narrower");
  });

  it("makes retained and supplemented evidence usable under the newly approved hypotheses", async () => {
    await seedRun({ status: "completed", currentStage: "complete" }); await seedPlan(); await seedSnapshot();
    await controlResearch("r1", "resume", { supplement: "I spend hours each day on triage" });
    await advanceResearchRun("r1");
    const approved = await approveResearchPlan("r1", 1);
    expect(approved.research.revision).toBe(2);
    expect(approved.research.evidence[0].hypothesisIds).toContain("h1");
  });

  it.each([false, true])("preserves an explicit first-hand supplement attestation: %s", async (confirmed) => {
    await seedRun({ status: "completed", currentStage: "complete" }); await seedPlan(); await seedSnapshot();
    const revised = await controlResearch("r1", "resume", { supplement: "Interview on 2026-09-28: maintainer said triage takes two hours daily.", direct_feedback_confirmed: confirmed });
    expect(revised.research.evidence[0].metadata).toMatchObject({ directFeedbackVerified: confirmed, provenance: confirmed ? "user_attested_firsthand" : "unverified_user_context", paymentVerified: false });
    if (confirmed) expect(revised.research.evidence[0].metadata?.attestedBy).toBeTruthy();
    else expect(revised.research.evidence[0].metadata?.attestedBy).toBeUndefined();
    expect(revised.research.evidence[0].kind).toBe("manual");
  });

  it("does not accept a first-hand attestation without original material", async () => {
    await seedRun({ status: "completed", currentStage: "complete" });
    await expect(controlResearch("r1", "resume", { supplement: " ", direct_feedback_confirmed: true })).rejects.toThrow("original first-hand feedback");
    expect(rawState().revision).toBe(1);
  });
});

describe("empty-evidence conclusion and explicit approval", () => {
  it("retains completed artifacts when final step bookkeeping fails and upserts on a replay", async () => {
    await seedRun({ status: "awaiting_approval", currentStage: "reporting", approvalStatus: "requested" }); await seedPlan(); await seedSnapshot();
    await approveResearchConclusion("r1", { snapshotId: "snapshot-1", mode: "report", approved: true });
    memory.db.agentStep.update.mockRejectedValueOnce(new Error("Synthetic bookkeeping write failure"));
    const completed = await advanceResearchRun("r1");
    expect(completed.status).toBe("completed");
    expect(memory.tables.aiOutput).toHaveLength(2);
    expect(memory.tables.aiOutput.map((row) => row.id).sort()).toEqual(["research-snapshot-1-action_plan", "research-snapshot-1-research_report"]);
    expect(memory.tables.agentStep[0].status).toBe("failed");
    // Explicitly simulate restoring the same committed artifact node from an old
    // operational checkpoint. Stable business IDs must still prevent duplicates.
    rawRun().status = "running"; rawRun().currentStage = "artifacts";
    expect((await advanceResearchRun("r1")).status).toBe("completed");
    expect(memory.tables.aiOutput).toHaveLength(2);
    expect(memory.db.aiOutput.upsert).toHaveBeenCalledTimes(4);
  });

  it("goes from empty evaluation to report, confirmation and report-only completion", async () => {
    await seedRun({ currentStage: "evaluating" }); await seedPlan();
    const evaluated = await advanceResearchRun("r1");
    expect(evaluated).toMatchObject({ status: "running", current_stage: "reporting" });
    expect(evaluated.research.stopReason).toBe("user_evidence_required");
    expect(evaluated.research.evaluation).toMatchObject({ sufficiency: "insufficient", opportunity: "uncertain" });
    const reported = await advanceResearchRun("r1");
    expect(reported).toMatchObject({ status: "awaiting_approval", approval_status: "requested" });
    expect(reported.research.artifacts).toMatchObject({ report: "# Inconclusive report", actionPlan: "Ask relevant users", mode: "report" });
    expect(memory.tables.aiOutput ?? []).toHaveLength(0);
    await expect(approveResearchConclusion("r1", { snapshotId: "old-snapshot", mode: "report", approved: true })).rejects.toMatchObject({ code: "STALE_SNAPSHOT" });
    await expect(approveResearchConclusion("r1", { snapshotId: reported.research.snapshotId!, mode: "mvp", approved: true })).rejects.toMatchObject({ code: "EVIDENCE_GATE" });
    await approveResearchConclusion("r1", { snapshotId: reported.research.snapshotId!, mode: "report", approved: true });
    const completed = await advanceResearchRun("r1");
    expect(completed).toMatchObject({ status: "completed", current_stage: "complete" });
    expect(completed.research.artifacts?.prd).toBeUndefined();
    expect(memory.tables.aiOutput.map((row) => row.type).sort()).toEqual(["action_plan", "research_report"]);
    expect(generateResearchArtifacts).toHaveBeenCalledTimes(1);
    await expect(advanceResearchRun("r1")).rejects.toMatchObject({ code: "STATE_CONFLICT" });
    expect(memory.tables.aiOutput).toHaveLength(2);
  });

  it("requires an explicit experiment choice before generating low-evidence development material", async () => {
    await seedRun({ status: "awaiting_approval", currentStage: "reporting", approvalStatus: "requested" }); await seedPlan(); await seedSnapshot();
    vi.mocked(generateResearchArtifacts).mockResolvedValueOnce({ report: "new report should not replace snapshot", actionPlan: "Test the assumption", prd: "Unvalidated experiment", prompt: "Implement only the learning test", usage: [] });
    await approveResearchConclusion("r1", { snapshotId: "snapshot-1", mode: "experiment", approved: true });
    const completed = await advanceResearchRun("r1");
    expect(generateResearchArtifacts).toHaveBeenCalledWith(expect.objectContaining({ mode: "experiment", evidence: [], evaluation: emptyEvaluation }));
    expect(completed.research.artifacts).toMatchObject({ mode: "experiment", report: "# Inconclusive report", prd: "Unvalidated experiment" });
  });

  it("pauses a rejected conclusion without creating development outputs", async () => {
    await seedRun({ status: "awaiting_approval", currentStage: "reporting", approvalStatus: "requested" }); await seedPlan(); await seedSnapshot();
    const result = await approveResearchConclusion("r1", { snapshotId: "snapshot-1", mode: "mvp", approved: false });
    expect(result.status).toBe("paused");
    expect(generateResearchArtifacts).not.toHaveBeenCalled();
    expect(memory.tables.aiOutput ?? []).toHaveLength(0);
  });

  it("records exhausted useful sources instead of looping without actionable tasks", async () => {
    await seedRun({ currentStage: "replanning" }); await seedPlan(); await seedEvaluation();
    const result = await advanceResearchRun("r1");
    expect(result.current_stage).toBe("reporting");
    expect(result.research.stopReason).toBe("actionable_sources_exhausted");
    expect(result.research.round).toBe(2);
  });
});

describe("research run creation and retrieval", () => {
  it("blocks another unfinished run in the same project", async () => {
    await seedRun({ status: "paused" });
    await expect(createResearchRun({ projectId: "p1", objective: "New question" })).rejects.toMatchObject({ code: "ACTIVE_RUN" });
    expect(memory.tables.validationRun).toHaveLength(1);
  });
  it("starts a question with bilingual defaults and does not auto-approve it", async () => {
    const created = await createResearchRun({ projectId: "p1", objective: "  Why is triage hard?  ", inputKind: "question", sourceIds: ["github"] });
    expect(created).toMatchObject({ objective: "Why is triage hard?", status: "running", current_stage: "planning", server_advance: false, approval_status: "not_requested" });
    expect(created.research).toMatchObject({ inputKind: "question", planApproved: false, revision: 1 });
    expect(rawState().markets.map((market) => market.language)).toEqual(["zh", "en"]);
  });
  it("keeps unknown model pricing unknown in the usage summary", async () => {
    await seedRun();
    await memory.db.researchUsage.create({ data: { runId: "r1", revision: 1, purpose: "research_planning", model: "test-model", status: "success", inputTokens: 10, outputTokens: 5, totalTokens: 15, durationMs: 100, estimatedCostUsd: null } });
    expect((await getResearchRun("r1")).research.usage).toMatchObject({ calls: 1, totalTokens: 15, estimatedCostUsd: null, unpricedCalls: 1 });
  });
});

describe("URL-scoped research discovery", () => {
  it.each(["rss", "discourse"] as const)("%s passes the approved concrete URL into discovery and then reads its candidate", async (sourceId) => {
    const inputUrl = sourceId === "rss" ? "https://example.org/feed.xml" : "https://forum.example.org/";
    const candidateUrl = sourceId === "rss" ? "https://example.org/article" : "https://forum.example.org/t/123";
    const scopedPlan: ResearchPlan = { ...plan, sourceIds: [sourceId], tasks: [{ ...plan.tasks[0], sourceId, urls: [inputUrl], ...(sourceId === "rss" ? { query: undefined } : {}) }] };
    await seedRun({ status: "awaiting_plan" }, { sourceIds: [sourceId] });
    await seedPlan(false, 1, scopedPlan);
    await approveResearchPlan("r1", 1);
    vi.mocked(discoverSource).mockResolvedValueOnce({ status: "available", candidates: [{ sourceId, url: candidateUrl, title: "Relevant original page", language: "en", discoveryMethod: sourceId === "rss" ? "rss_feed" : "native_api" }], warnings: [] });
    await advanceResearchRun("r1");
    expect(discoverSource).toHaveBeenCalledWith(sourceId, expect.objectContaining({ urls: [inputUrl], query: sourceId === "rss" ? "" : scopedPlan.tasks[0].query }), expect.objectContaining({ userId: "u1" }));
    vi.mocked(extractSource).mockResolvedValueOnce({ status: "partial", evidence: [{ sourceId, url: candidateUrl, text: "A source passage that answers the question", kind: sourceId === "rss" ? "article" : "discussion", language: "en", retrievedAt: new Date().toISOString(), method: "test_fixture", completeness: "partial" }], warnings: [] });
    const result = await advanceResearchRun("r1");
    expect(extractSource).toHaveBeenCalledWith(sourceId, expect.objectContaining({ url: candidateUrl }), expect.anything());
    expect(result.research.evidence[0]).toMatchObject({ sourceId, url: candidateUrl });
  });
});

describe("four-case foreground longitudinal regression (mocked model and source responses)", () => {
  it.each([
    { name: "consumer", sourceId: "appstore", objective: "Research household meal-planning problems", finalSufficiency: "partial", mode: "report" },
    { name: "developer", sourceId: "github", objective: "Research recurring issue-triage problems", finalSufficiency: "sufficient", mode: "mvp" },
    { name: "question", sourceId: "stackoverflow", objective: "Which issue-triage techniques are documented?", finalSufficiency: "sufficient", mode: "report" },
    { name: "sparse", sourceId: "web", objective: "Research submarine gardening demand", finalSufficiency: "insufficient", mode: "experiment" },
  ] as const)("$name: plan approval → collect → missing market → supplement → final approval → selected artifact", async (fixture) => {
    const scopedPlan: ResearchPlan = {
      ...structuredClone(plan), objective: fixture.objective, sourceIds: [fixture.sourceId], markets: [{ language: "zh", priority: 1 }, { language: "en", priority: 1 }],
      tasks: [{ ...plan.tasks[0], sourceId: fixture.sourceId, query: `${fixture.objective} 中文用户的问题`, language: "zh" }],
    };
    const nextTask = { ...scopedPlan.tasks[0], id: "supplement-en", query: `${fixture.objective} English user problems`, language: "en" as const, rationale: "Fill the missing English-language market evidence gap for h1" };
    vi.mocked(planResearch).mockResolvedValue({ questions: [], plan: scopedPlan, usage: [] });
    vi.mocked(replanResearch).mockResolvedValueOnce({ tasks: [nextTask], usage: [] });
    vi.mocked(evaluateResearch)
      .mockResolvedValueOnce({ evaluation: { ...structuredClone(emptyEvaluation), needsUserEvidence: false, suggestedTasks: [nextTask], unknowns: ["English market coverage"] }, usage: [] })
      .mockResolvedValueOnce({ evaluation: { ...structuredClone(emptyEvaluation), sufficiency: fixture.finalSufficiency, opportunity: fixture.name === "developer" ? "promising" : "uncertain", needsUserEvidence: fixture.finalSufficiency !== "sufficient" }, usage: [] });
    const sourceUrl = fixture.sourceId === "github" ? "https://github.com/example/triage/issues/1" : fixture.sourceId === "appstore" ? "https://apps.apple.com/us/app/example/id1234" : fixture.sourceId === "stackoverflow" ? "https://stackoverflow.com/questions/1234/example" : "https://example.org/discussion";
    vi.mocked(discoverSource).mockImplementation(async (_sourceId, input) => fixture.name === "sparse" ? { status: "empty", candidates: [], warnings: [] } : { status: "available", candidates: [{ sourceId: fixture.sourceId, url: `${sourceUrl}?language=${input.language}`, title: "Synthetic source", language: input.language, discoveryMethod: "synthetic_fixture" }], warnings: [] });
    vi.mocked(extractSource).mockImplementation(async (_sourceId, input) => ({ status: "available", evidence: [{ sourceId: fixture.sourceId, url: input.url, text: input.language === "zh" ? "这是中文用户的一条原始问题表达。" : "This is an original English user problem statement.", kind: "user_statement", language: input.language, retrievedAt: new Date().toISOString(), method: "synthetic_fixture", completeness: "full" }], warnings: [] }));
    vi.mocked(generateResearchArtifacts).mockImplementation(async (input) => ({ report: "# Synthetic fixture report", actionPlan: "Collect the next relevant evidence", ...(input.mode === "report" ? {} : { prd: input.mode === "experiment" ? "UNVALIDATED fixture experiment" : "Fixture MVP", prompt: "Fixture development instructions" }), usage: [] }));
    const created = await createResearchRun({ projectId: "p1", objective: fixture.objective, inputKind: fixture.name === "question" ? "question" : "idea", sourceIds: [fixture.sourceId] });
    const runId = created.id;
    expect((await advanceResearchRun(runId)).status).toBe("awaiting_plan");
    expect(discoverSource).not.toHaveBeenCalled();
    await approveResearchPlan(runId, 1);
    let current = await getResearchRun(runId);
    // A bounded test harness drives the otherwise foreground-only user requests.
    for (let request = 0; request < 20 && current.status === "running"; request++) current = await advanceResearchRun(runId);
    expect(current.status).toBe("awaiting_approval");
    expect(current.research.round).toBe(2);
    expect(replanResearch).toHaveBeenCalledTimes(1);
    expect(current.research.tasks.filter((task) => task.kind === "discover").map((task) => task.language)).toEqual(["zh", "en"]);
    expect(current.research.tasks.some((task) => task.rationale.includes("missing English-language"))).toBe(true);
    expect(memory.tables.aiOutput ?? []).toHaveLength(0);
    const snapshotId = current.research.snapshotId!;
    await approveResearchConclusion(runId, { snapshotId, approved: true, mode: fixture.mode });
    const completed = await advanceResearchRun(runId);
    expect(completed.status).toBe("completed");
    expect(completed.research.artifacts?.mode).toBe(fixture.mode);
    expect(memory.tables.agentDecision.filter((decision) => ["PLAN_APPROVED", "APPROVED"].includes(String(decision.decision)))).toHaveLength(2);
    expect(new Set(completed.research.evidence.map((evidence) => evidence.language)).size).toBe(fixture.name === "sparse" ? 0 : 2);
    expect(memory.tables.researchSnapshot).toHaveLength(1);
    expect(memory.tables.aiOutput).toHaveLength(fixture.mode === "report" ? 2 : 4);
    expect(completed.research.usage.estimatedCostUsd).toBeNull();
  });
});
