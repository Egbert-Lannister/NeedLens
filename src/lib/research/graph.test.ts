import { describe, expect, it, vi } from "vitest";
import { invokeResearchNode, researchGraphCommand } from "./graph";
import { initialMarkets } from "./markets";

describe("foreground LangGraph execution", () => {
  it("executes the authorized node once then yields instead of auto-advancing", async () => {
    const planning = vi.fn(async () => undefined);
    const executing = vi.fn(async () => undefined);
    const result = await invokeResearchNode("run-1", "planning", { planning, executing });
    expect(result.executed).toBe(true);
    expect(planning).toHaveBeenCalledTimes(1);
    expect(executing).not.toHaveBeenCalled();
  });
  it("reconstructs the next invocation from the committed application checkpoint", async () => {
    const events: string[] = [];
    await researchGraphCommand("run-1", "plan_confirmation", async () => { events.push("approved-v1"); });
    await researchGraphCommand("run-1", "executing", async () => { events.push("task-1"); });
    expect(events).toEqual(["approved-v1", "task-1"]);
  });
  it("does not perform hidden framework retries or invoke an absent tool", async () => {
    const execute = vi.fn(async () => { throw new Error("explicit retry required"); });
    await expect(invokeResearchNode("run-1", "executing", { executing: execute })).rejects.toThrow("explicit retry required");
    expect(execute).toHaveBeenCalledTimes(1);
    await expect(invokeResearchNode("run-1", "artifacts", {})).rejects.toThrow("No authorized handler");
  });
});

describe("market intake", () => {
  it("defaults to equal bilingual coverage without inventing geography", () => {
    expect(initialMarkets("帮助独立开发者验证需求")).toEqual([{ language: "zh", priority: 1 }, { language: "en", priority: 1 }]);
  });
  it("honors explicit single-language scope and priority", () => {
    expect(initialMarkets("这次只研究中文市场")).toEqual([{ language: "zh", priority: 1 }]);
    expect(initialMarkets("Research only English-speaking users")).toEqual([{ language: "en", priority: 1 }]);
    expect(initialMarkets("中英文都调研，优先中文市场")[0].priority).toBe(2);
    expect(initialMarkets("优先英语用户")[1].priority).toBe(2);
  });
});
