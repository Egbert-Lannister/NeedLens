import { describe, expect, it } from "vitest";
import type { EvidenceInput } from "../types";
import { sourceCatalog } from "./catalog";
import { isVerifiedReply, probeSafeUrl, summarizeReplies } from "./probe-summary";

const body: EvidenceInput = { sourceId: "github", url: "https://github.com/org/repo/issues/1", text: "Issue body", kind: "discussion", retrievedAt: new Date(0).toISOString(), language: "en", method: "native_api", completeness: "full" };
describe("source probe truthfulness", () => {
  it("does not count an issue/question body as a fetched reply", () => {
    expect(isVerifiedReply(body)).toBe(false);
    const source = sourceCatalog().find((s) => s.id === "github")!;
    expect(summarizeReplies(source, { status: "partial", evidence: [body], warnings: ["Issue body retrieved; comments unavailable."] })).toMatchObject({ status: "unverified", replyEvidenceCount: 0, verified: false });
  });
  it("recognizes native child records and structured answers only", () => {
    expect(isVerifiedReply({ ...body, parentId: "parent" })).toBe(true);
    expect(isVerifiedReply({ ...body, metadata: { adapterKind: "stackoverflow_answer" } })).toBe(true);
    expect(isVerifiedReply({ ...body, kind: "article", parentId: "parent" })).toBe(false);
    expect(isVerifiedReply({ ...body, kind: "search_snippet", metadata: { adapterKind: "reddit_comment" } })).toBe(false);
  });
  it("retains missing-credential failures, not a false unsupported response", () => {
    const source = sourceCatalog().find((s) => s.id === "youtube")!;
    expect(summarizeReplies(source, { status: "needs_configuration", warnings: [] }).status).toBe("needs_configuration");
    expect(summarizeReplies(source).status).toBe("not_attempted");
  });
  it("redacts URL credentials and share signatures while preserving public IDs", () => {
    expect(probeSafeUrl("https://name:pass@example.org/watch?v=public&xsec_token=private&key=secret")).toBe("https://example.org/watch?v=public");
  });
});
