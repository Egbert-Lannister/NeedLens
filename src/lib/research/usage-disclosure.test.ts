import { describe, expect, it } from "vitest";
import { usageDisclosure } from "./usage-disclosure";

describe("persisted token disclosure", () => {
  it("does not count source requests as unknown model usage", () => {
    expect(usageDisclosure([{ model: "source/v2ex", inputTokens: 0, outputTokens: 0, totalTokens: 0 }]))
      .toEqual({ tokenTotalsAreRecordedOnly: true, zeroRecordedTokenModelCalls: 0 });
  });
  it("exposes zero-valued model rows without claiming they were free or definitely unreported", () => {
    expect(usageDisclosure([
      { model: "gateway/model", inputTokens: 0, outputTokens: 0, totalTokens: 0 },
      { model: "gateway/model", inputTokens: 10, outputTokens: 5, totalTokens: 15 },
      { model: "gateway/model", inputTokens: 0, outputTokens: 0, totalTokens: 20 },
    ]).zeroRecordedTokenModelCalls).toBe(1);
  });
  it("never infers complete billing coverage even when every recorded row is nonzero", () => {
    expect(usageDisclosure([]).tokenTotalsAreRecordedOnly).toBe(true);
  });
});
