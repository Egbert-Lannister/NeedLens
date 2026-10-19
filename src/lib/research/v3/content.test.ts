/** Real SQLite lifecycle checks; no external collection or model calls. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { EvidenceInput } from "../types";
import type { ResearchGap } from "./types";

const memory = vi.hoisted(() => ({ save: vi.fn() }));
vi.mock("../memory/store", () => ({ saveDocumentVersion: memory.save }));
import { retireChangedContent } from "./content";
import { evidenceIdentity } from "../evidence";

const folder = mkdtempSync(path.join(tmpdir(), "need2code-content-"));
const url = `file:${path.join(folder, "test.db").replaceAll("\\", "/")}`;
let db: PrismaClient, userId: string, projectId: string;

beforeAll(async () => {
  db = new PrismaClient({ datasourceUrl: url });
  await db.$executeRawUnsafe("PRAGMA user_version = 0");
  execFileSync(process.execPath, [path.resolve("node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url }, stdio: "pipe", timeout: 90_000,
  });
  userId = (await db.user.create({ data: { email: "content-lifecycle@example.invalid", passwordHash: "fixture" } })).id;
  projectId = (await db.project.create({ data: { userId, title: "Content fixture", ideaDescription: "fixture" } })).id;
}, 120_000);
beforeEach(() => memory.save.mockReset());
afterAll(async () => {
  await db?.$disconnect();
  if (path.resolve(folder).startsWith(path.resolve(tmpdir()) + path.sep)) rmSync(folder, { recursive: true, force: true });
});

async function fixture() {
  const createRun = () => db.validationRun.create({ data: { projectId, objective: "Fixture", engineVersion: 3, status: "running", researchState: "{}" } });
  const run = await createRun(), other = await createRun();
  const original: EvidenceInput = {
    sourceId: "web", externalId: "source-1", url: "https://example.invalid/source-1", text: "Original answer.",
    kind: "discussion", language: "en", retrievedAt: "2026-09-29T00:00:00.000Z", method: "fixture", completeness: "full",
  };
  const evidence = await db.researchEvidence.create({ data: { runId: run.id, revision: 2, ...evidenceIdentity(original),
    sourceId: original.sourceId, kind: original.kind, url: original.url, data: JSON.stringify(original), hypothesisIds: JSON.stringify(["affected", "also-affected"]),
  } });
  for (const [hypothesisId, evidenceId] of [["affected", evidence.id], ["unrelated", "unrelated-original"]]) {
    await db.researchClaimV3.create({ data: { runId: run.id, revision: 2, hypothesisId, language: "en", semanticKey: hypothesisId,
      statement: "Fixture interpretation", data: JSON.stringify({ evidenceIds: [evidenceId] }),
    } });
  }
  await db.researchProcessedEvidenceV3.create({ data: { runId: run.id, revision: 2, evidenceId: `${evidence.id}:0` } });
  const scopes = [
    { runId: run.id, revision: 2, hypothesisId: "affected" },
    { runId: run.id, revision: 2, hypothesisId: "also-affected" },
    { runId: run.id, revision: 2, hypothesisId: "unrelated" },
    { runId: run.id, revision: 1, hypothesisId: "affected" },
    { runId: other.id, revision: 2, hypothesisId: "affected" },
  ];
  const gaps = [];
  for (const scope of scopes) {
    const gap: ResearchGap = { id: `gap-${scope.hypothesisId}`, hypothesisId: scope.hypothesisId, kind: "audience", language: "en", region: "US",
      question: "Who needs it?", expectedInformation: "Relevant original users", status: "answered", limitation: "OLD_SOURCE_INTERPRETATION",
    };
    gaps.push(await db.researchGapV3.create({ data: { ...scope, gapKey: gap.id, kind: gap.kind, language: gap.language, region: gap.region, status: gap.status, data: JSON.stringify(gap) } }));
  }
  const input = { userId, projectId, runId: run.id, revision: 2, sourceId: original.sourceId, evidence: [] as EvidenceInput[], changes: [] as Parameters<typeof retireChangedContent>[1]["changes"] };
  return { original, evidence, gaps, input };
}
function changed(f: Awaited<ReturnType<typeof fixture>>, mode: "edit" | "delete") {
  return mode === "edit" ? { ...f.input, evidence: [{ ...f.original, text: "Revised original no longer answers the question." }] }
    : { ...f.input, changes: [{ externalId: f.original.externalId!, deleted: true, observedAt: "2026-09-29T01:00:00.000Z" }] };
}

describe("source retirement invalidates current gap judgments", () => {
  it.each(["edit", "delete"] as const)("reopens only affected current gaps on source %s and removes stale interpretations", async mode => {
    const f = await fixture();
    await db.$transaction(tx => retireChangedContent(tx, changed(f, mode)));
    for (const [index, before] of f.gaps.entries()) {
      const after = await db.researchGapV3.findUniqueOrThrow({ where: { id: before.id } });
      if (index < 2) {
        expect(after.status).toBe("open");
        const data = JSON.parse(before.data); delete data.limitation;
        expect(JSON.parse(after.data)).toEqual({ ...data, status: "open" });
        expect(after.data).not.toContain("OLD_SOURCE_INTERPRETATION");
      } else expect(after).toEqual(before);
    }
    const retired = JSON.parse((await db.researchEvidence.findUniqueOrThrow({ where: { id: f.evidence.id } })).data);
    expect(retired.metadata[mode === "edit" ? "superseded" : "deleted"]).toBe(true);
    expect(await db.researchClaimV3.findMany({ where: { runId: f.input.runId, revision: 2 } })).toMatchObject([{ hypothesisId: "unrelated" }]);
    expect(await db.researchProcessedEvidenceV3.count({ where: { runId: f.input.runId, revision: 2 } })).toBe(0);
    expect(memory.save).toHaveBeenCalledTimes(mode === "delete" ? 1 : 0);
  });

  it.each(["edit", "delete"] as const)("does not reopen newly answered gaps when %s retirement repeats", async mode => {
    const f = await fixture(), input = changed(f, mode);
    await db.$transaction(tx => retireChangedContent(tx, input));
    const first = f.gaps[0], data = { ...JSON.parse(first.data), limitation: "Fresh answer from a new original" };
    const answered = await db.researchGapV3.update({ where: { id: first.id }, data: { status: "answered", data: JSON.stringify(data) } });
    const retired = await db.researchEvidence.findUniqueOrThrow({ where: { id: f.evidence.id } });
    await db.researchProcessedEvidenceV3.create({ data: { runId: f.input.runId, revision: 2, evidenceId: "fresh-original:0" } });
    await db.$transaction(tx => retireChangedContent(tx, input));
    expect(await db.researchGapV3.findUniqueOrThrow({ where: { id: first.id } })).toEqual(answered);
    expect(await db.researchEvidence.findUniqueOrThrow({ where: { id: retired.id } })).toEqual(retired);
    expect(await db.researchProcessedEvidenceV3.count({ where: { runId: f.input.runId, revision: 2 } })).toBe(1);
    expect(memory.save).toHaveBeenCalledTimes(mode === "delete" ? 1 : 0);
  });

  it("keeps answers when only the retrieval timestamp changes", async () => {
    const f = await fixture();
    await db.$transaction(tx => retireChangedContent(tx, { ...f.input, evidence: [{ ...f.original, retrievedAt: "2026-09-30T00:00:00.000Z" }] }));
    for (const gap of f.gaps) expect(await db.researchGapV3.findUniqueOrThrow({ where: { id: gap.id } })).toEqual(gap);
    expect(await db.researchEvidence.findUniqueOrThrow({ where: { id: f.evidence.id } })).toEqual(f.evidence);
  });

  it("rolls back retirement and gap invalidation together if the caller transaction fails", async () => {
    const f = await fixture();
    await expect(db.$transaction(async tx => {
      await retireChangedContent(tx, changed(f, "edit"));
      throw Error("caller commit rejected");
    })).rejects.toThrow("caller commit rejected");
    expect(await db.researchEvidence.findUniqueOrThrow({ where: { id: f.evidence.id } })).toEqual(f.evidence);
    for (const gap of f.gaps) expect(await db.researchGapV3.findUniqueOrThrow({ where: { id: gap.id } })).toEqual(gap);
    expect(await db.researchClaimV3.count({ where: { runId: f.input.runId, revision: 2 } })).toBe(2);
    expect(await db.researchProcessedEvidenceV3.count({ where: { runId: f.input.runId, revision: 2 } })).toBe(1);
  });
});
