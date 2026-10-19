import { afterEach, describe, expect, it, vi } from "vitest";

describe("zhihu-openapi searchZhihuOpenApi", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.ZHIHU_ACCESS_SECRET;
    delete process.env.ZHIHU_OPENAPI_BASE_URL;
  });

  it("calls official zhihu_search with Bearer + timestamp", async () => {
    process.env.ZHIHU_ACCESS_SECRET = "test-secret";
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      expect(url).toContain("/api/v1/content/zhihu_search");
      expect(url).toContain("Query=RAG");
      expect(url).toContain("Count=5");
      return new Response(
        JSON.stringify({
          Code: 0,
          Message: "ok",
          Data: {
            HasMore: false,
            Items: [
              {
                Title: "RAG 评测",
                ContentType: "Article",
                Url: "https://zhuanlan.zhihu.com/p/1",
                ContentText: "本文介绍了评测方法",
                AuthorName: "张三",
                VoteUpCount: 12,
              },
            ],
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    const { searchZhihuOpenApi } = await import("./zhihu-openapi");
    const result = await searchZhihuOpenApi("RAG", 5);

    expect(result.items).toHaveLength(1);
    expect(result.items[0].Title).toBe("RAG 评测");
    const headers = fetchMock.mock.calls[0]?.[1]?.headers as Record<
      string,
      string
    >;
    expect(headers.Authorization).toBe("Bearer test-secret");
    expect(headers["X-Request-Timestamp"]).toMatch(/^\d+$/);
    expect(fetchMock.mock.calls[0]?.[1]?.redirect).toBe("error");
  });

  it("surfaces business Code errors", async () => {
    process.env.ZHIHU_ACCESS_SECRET = "test-secret";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({ Code: 30002, Message: "quota exceeded", Data: {} }),
          { status: 200 }
        )
      )
    );
    const { searchZhihuOpenApi } = await import("./zhihu-openapi");
    await expect(searchZhihuOpenApi("RAG")).rejects.toThrow(/30002/);
  });

  it("honors an already cancelled caller without accepting a redirect with credentials", async () => {
    process.env.ZHIHU_ACCESS_SECRET = "test-secret";
    const cancelled = new AbortController(); cancelled.abort();
    const mock = vi.fn(async (_url: unknown, init: RequestInit) => { expect(init.redirect).toBe("error"); init.signal!.throwIfAborted(); return new Response("{}"); });
    vi.stubGlobal("fetch", mock);
    const { searchZhihuOpenApi } = await import("./zhihu-openapi");
    await expect(searchZhihuOpenApi("收藏", 1, { signal: cancelled.signal })).rejects.toThrow();
  });
});
