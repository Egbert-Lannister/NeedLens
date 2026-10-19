import { afterEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ find: vi.fn(), v2Get: vi.fn(), v3Get: vi.fn(), v2Create: vi.fn(), v3Create: vi.fn() }));
vi.mock("@/lib/db", () => ({ prisma: { validationRun: { findUniqueOrThrow: mocks.find } } }));
vi.mock("../controller", () => ({ getResearchRun: mocks.v2Get, createResearchRun: mocks.v2Create, ResearchError: class extends Error {} }));
vi.mock("./controller", () => ({ getResearchRun: mocks.v3Get, createResearchRun: mocks.v3Create }));
import { createResearchRun, defaultResearchEngine, getResearchRun } from "../dispatch";
afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks(); });
describe("v3/v2/legacy dispatch compatibility (engineering fixture)", () => {
  it("defaults new runs to v3 and provides explicit v2/legacy creation switches", () => {
    vi.stubEnv("RESEARCH_AGENT_ENGINE", undefined); expect(defaultResearchEngine()).toBe(3);
    vi.stubEnv("RESEARCH_AGENT_ENGINE", "v2"); expect(defaultResearchEngine()).toBe(2);
    vi.stubEnv("RESEARCH_AGENT_ENGINE", "legacy"); expect(defaultResearchEngine()).toBe(1);
  });
  it("preserves existing v2/v3 routing regardless of the new-run default", async () => {
    vi.stubEnv("RESEARCH_AGENT_ENGINE", "legacy");
    mocks.find.mockResolvedValueOnce({ engineVersion: 3 }).mockResolvedValueOnce({ engineVersion: 2 });
    mocks.v3Get.mockResolvedValue({ engine_version: 3 }); mocks.v2Get.mockResolvedValue({ engine_version: 2 });
    expect(await getResearchRun("v3-existing")).toEqual({ engine_version: 3 });
    expect(await getResearchRun("v2-existing")).toEqual({ engine_version: 2 });
    expect(mocks.v3Get).toHaveBeenCalledWith("v3-existing"); expect(mocks.v2Get).toHaveBeenCalledWith("v2-existing");
  });
  it("routes a new research run to v2 only when explicitly selected", async () => {
    const input = { projectId: "fixture", userId: "fixture", objective: "Question" } as Parameters<typeof createResearchRun>[0];
    vi.stubEnv("RESEARCH_AGENT_ENGINE", "v2"); mocks.v2Create.mockResolvedValue({ id: "v2" });
    expect(await createResearchRun(input)).toEqual({ id: "v2" }); expect(mocks.v3Create).not.toHaveBeenCalled();
  });
  it("does not route old legacy records through a research controller", async () => {
    mocks.find.mockResolvedValue({ engineVersion: 1 });
    await expect(getResearchRun("legacy")).rejects.toThrow(/legacy run interface/i);
    expect(mocks.v2Get).not.toHaveBeenCalled(); expect(mocks.v3Get).not.toHaveBeenCalled();
  });
});
