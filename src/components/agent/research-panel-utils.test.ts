import { afterEach, describe, expect, it, vi } from "vitest";
import { consumeCancellationIntent, isEditablePlan, isLeaseConflict, retryDelay, waitForNext, type CancellationIntent } from "./research-panel-utils";
import en from "@/i18n/en";
import zh from "@/i18n/zh";

describe("research foreground controls", () => {
  afterEach(() => vi.useRealTimers());
  it("retries explicit lease conflicts, never stale plans or generic conflicts", () => {
    expect(isLeaseConflict(409, { code: "LEASE_BUSY" })).toBe(true);
    expect(isLeaseConflict(409, { code: "STALE_PLAN" })).toBe(false);
    expect(isLeaseConflict(409, { code: "STATE_CONFLICT", error: "Not a lease held" })).toBe(false);
    expect(isLeaseConflict(409, { error: "Approval required" })).toBe(false);
    expect(isLeaseConflict(403, { code: "LEASE_BUSY" })).toBe(false);
  });
  it("honors Retry-After seconds and dates and backs off when unspecified", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-27T12:00:00Z"));
    expect(retryDelay(new Response(null, { headers: { "Retry-After": "90" } }), 0)).toBe(90000);
    expect(retryDelay(new Response(null, { headers: { "Retry-After": "Sun, 27 Sep 2026 12:01:00 GMT" } }), 0)).toBe(60000);
    expect(retryDelay(new Response(null), 0)).toBe(1500);
    expect(retryDelay(new Response(null), 100)).toBe(30000);
  });
  it("stops pending waits immediately on unmount/visibility cancellation", async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const pending = waitForNext(60000, controller.signal);
    controller.abort();
    await pending;
    expect(vi.getTimerCount()).toBe(0);
    await waitForNext(60000, controller.signal);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("research cancellation confirmation", () => {
  const run = { id: "run-1", status: "running" as const, research: { revision: 1 }, updated_at: "v1" };
  it("consumes a matching confirmation once and returns the exact pinned request snapshot", () => {
    const displayed = { runId: run.id, revision: 1 };
    const pending: { current: CancellationIntent | null } = { current: displayed };
    expect(consumeCancellationIntent(pending, displayed, run)).toBe(run);
    expect(pending.current).toBeNull();
    expect(consumeCancellationIntent(pending, displayed, run)).toBeNull();
  });
  it("rejects a current-run revision update before the old rendered button is removed", () => {
    const displayed = { runId: run.id, revision: 1 };
    const pending = { current: displayed };
    expect(consumeCancellationIntent(pending, displayed, { ...run, research: { revision: 2 } })).toBeNull();
    expect(pending.current).toBeNull();
  });
  it("rejects switched runs, terminal states and missing state", () => {
    const displayed = { runId: run.id, revision: 1 };
    for (const current of [{ ...run, id: "other" }, { ...run, status: "completed" as const }, { ...run, status: "cancelled" as const }, null]) {
      expect(consumeCancellationIntent({ current: displayed }, displayed, current)).toBeNull();
    }
  });
  it("rejects a dismissed confirmation and a stale button after a same-revision reopen", () => {
    const displayed = { runId: run.id, revision: 1 };
    expect(consumeCancellationIntent({ current: null }, displayed, run)).toBeNull();
    expect(consumeCancellationIntent({ current: { ...displayed } }, displayed, run)).toBeNull();
    expect(consumeCancellationIntent({ current: displayed }, null, run)).toBeNull();
  });
});

describe("research plan editor", () => {
  const plan = {
    objective: "Research", targetUsers: "Developers", markets: [{ language: "en", priority: 1 }],
    sourceIds: ["github"], assumptions: [],
    hypotheses: [{ id: "h1", question: "Is there demand?", importance: "core", requiresDirectFeedback: true }],
    tasks: [{ id: "t1", kind: "discover", sourceId: "github", language: "en", query: "pain", hypothesisIds: ["h1"], rationale: "Find users" }],
  };
  it("accepts structurally complete plans", () => expect(isEditablePlan(plan)).toBe(true));
  it("rejects malformed nested JSON before the editor renders it", () => {
    expect(isEditablePlan({ ...plan, tasks: [null] })).toBe(false);
    expect(isEditablePlan({ ...plan, hypotheses: ["not an object"] })).toBe(false);
    expect(isEditablePlan({ ...plan, markets: [{ language: "xx", priority: 1 }] })).toBe(false);
    expect(isEditablePlan({ ...plan, assumptions: [1] })).toBe(false);
    expect(isEditablePlan(null)).toBe(false);
  });
});

function keys(value: object, prefix = ""): string[] {
  return Object.entries(value).flatMap(([key, item]) => typeof item === "string" ? [`${prefix}${key}`] : keys(item, `${prefix}${key}.`));
}
it("provides matching Chinese and English research strings", () => {
  expect(keys(en.research).sort()).toEqual(keys(zh.research).sort());
});
