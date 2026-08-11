import { describe, expect, it, vi, afterEach } from "vitest";
import { importHackerNews } from "./hackernews";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("importHackerNews", () => {
  it("imports a story and bounded comments from Firebase API", async () => {
    const items: Record<number, unknown> = {
      100: {
        id: 100,
        type: "story",
        by: "pg",
        time: 1175714200,
        title: "How to start a startup",
        url: "https://example.com/start",
        score: 42,
        descendants: 2,
        kids: [101, 102],
      },
      101: {
        id: 101,
        type: "comment",
        by: "alice",
        time: 1175714300,
        text: "Great post.<p>Second paragraph.",
        parent: 100,
        kids: [103],
      },
      102: {
        id: 102,
        type: "comment",
        by: "bob",
        time: 1175714400,
        text: "Agree.",
        parent: 100,
      },
      103: {
        id: 103,
        type: "comment",
        by: "carol",
        time: 1175714500,
        text: "Nested reply",
        parent: 101,
      },
    };

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        const m = url.match(/\/item\/(\d+)\.json/);
        const id = Number(m?.[1]);
        return {
          ok: true,
          json: async () => items[id] ?? null,
        };
      })
    );

    const payload = await importHackerNews({
      site: "hackernews",
      itemId: 100,
      url: "https://news.ycombinator.com/item?id=100",
    });

    expect(payload.site).toBe("hackernews");
    expect(payload.title).toBe("How to start a startup");
    expect(payload.comments.length).toBe(4);
    expect(payload.comments[0].metadata.kind).toBe("hackernews_story");
    expect(payload.comments[1].content).toContain("Great post");
    expect(payload.comments[1].content).not.toContain("<p>");
    expect(payload.comments.some((c) => c.content.includes("Nested reply"))).toBe(
      true
    );
  });
});
