import { describe, expect, it } from "vitest";
import { filterNewSiteComments, siteCommentDedupeKey } from "./dedupe";

describe("site adapter dedupe", () => {
  it("builds stable keys", () => {
    expect(
      siteCommentDedupeKey(
        { kind: "stackoverflow_answer", site: "stackoverflow", answer_id: 9 },
        null
      )
    ).toBe("so:a:stackoverflow:9");
    expect(
      siteCommentDedupeKey({ kind: "reddit_comment", comment_id: "xyz" }, null)
    ).toBe("reddit:c:xyz");
    expect(
      siteCommentDedupeKey({ kind: "hackernews_story", story_id: 100 }, null)
    ).toBe("hn:story:100");
    expect(
      siteCommentDedupeKey({ kind: "hackernews_comment", comment_id: 101 }, null)
    ).toBe("hn:c:101");
  });

  it("filters already-imported records", () => {
    const result = filterNewSiteComments(
      [
        {
          metadata: {
            kind: "reddit_post",
            post_id: "abc",
          },
          url: "https://reddit.com/x",
        },
      ],
      [
        {
          content: "post",
          author: "a",
          url: "https://reddit.com/x",
          publishedAt: null,
          metadata: { kind: "reddit_post", post_id: "abc" },
        },
        {
          content: "new comment",
          author: "b",
          url: "https://reddit.com/y",
          publishedAt: null,
          metadata: { kind: "reddit_comment", comment_id: "c1" },
        },
      ]
    );
    expect(result.skipped).toBe(1);
    expect(result.comments).toHaveLength(1);
    expect(result.comments[0].metadata.comment_id).toBe("c1");
  });
});
