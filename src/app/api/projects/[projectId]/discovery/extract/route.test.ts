import { beforeEach, expect, it, vi } from "vitest";
import { credentialUserId } from "@/lib/credential-context";
import { POST } from "./route";
const mocks = vi.hoisted(() => ({ session: vi.fn(), owner: vi.fn(), extract: vi.fn() }));
vi.mock("next-auth", () => ({ getServerSession: mocks.session }));
vi.mock("@/lib/auth-options", () => ({ authOptions: {} }));
vi.mock("@/lib/project-access", () => ({ assertProjectOwner: mocks.owner }));
vi.mock("@/lib/discovery/url-extractor", () => ({ extractDiscoveredSources: mocks.extract }));
vi.mock("@/lib/discovery/web-scrape-provider", () => ({ isWebScrapeConfigured: async () => true, WebScrapeConfigError: class extends Error {} }));
vi.mock("@/lib/signals/public-analysis", () => ({ analyzeEvidenceSource: vi.fn() }));
const request = () => new Request("http://localhost/api/projects/fixture/discovery/extract", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ source_ids: ["source"], userId: "attacker-controlled" }) });
beforeEach(() => {
  vi.resetAllMocks(); mocks.session.mockResolvedValue({ user: { id: "authenticated-owner" } }); mocks.owner.mockResolvedValue({ id: "fixture", userId: "authenticated-owner" });
  mocks.extract.mockImplementation(async () => { expect(credentialUserId()).toBe("authenticated-owner"); return { extracted: 0, skipped: 0, failed: [], evidence_source_id: null, should_analyze: false, analyze_source_ids: [], site_adapter_hits: [] }; });
});
it("manual extraction uses the authenticated project owner, not caller identity", async () => {
  const response = await POST(request(), { params: Promise.resolve({ projectId: "fixture" }) });
  expect(response.status).toBe(200); expect(mocks.owner).toHaveBeenCalledWith("fixture", "authenticated-owner"); expect(mocks.extract).toHaveBeenCalledWith("fixture", ["source"]); expect(credentialUserId()).toBeUndefined();
});
it("an unauthorized project never enters credential-bearing extraction", async () => {
  mocks.owner.mockRejectedValue(new Error("Not found"));
  expect((await POST(request(), { params: Promise.resolve({ projectId: "fixture" }) })).status).toBe(404); expect(mocks.extract).not.toHaveBeenCalled(); expect(credentialUserId()).toBeUndefined();
});
