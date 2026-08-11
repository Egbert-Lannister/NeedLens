import { describe, expect, it } from "vitest";
import { detectSiteUrl, stackExchangeSiteFromHost } from "./detect";

describe("detectSiteUrl", () => {
  it("detects Stack Overflow question URLs", () => {
    const d = detectSiteUrl(
      "https://stackoverflow.com/questions/12345/how-to-foo"
    );
    expect(d).toMatchObject({
      site: "stackoverflow",
      questionId: 12345,
      seSite: "stackoverflow",
    });
  });

  it("detects Stack Exchange answer short links", () => {
    const d = detectSiteUrl("https://superuser.com/a/99");
    expect(d).toMatchObject({
      site: "stackoverflow",
      questionId: 99,
      seSite: "superuser",
      isAnswerUrl: true,
    });
  });

  it("detects Reddit comment threads", () => {
    const d = detectSiteUrl(
      "https://www.reddit.com/r/devops/comments/abc123/title_here/"
    );
    expect(d).toMatchObject({
      site: "reddit",
      subreddit: "devops",
      postId: "abc123",
    });
  });

  it("detects Product Hunt posts", () => {
    const d = detectSiteUrl("https://www.producthunt.com/posts/need2code");
    expect(d).toMatchObject({
      site: "producthunt",
      slug: "need2code",
      kind: "posts",
    });
  });

  it("detects App Store and Google Play URLs", () => {
    expect(
      detectSiteUrl("https://apps.apple.com/us/app/whatsapp-messenger/id310633997")
    ).toMatchObject({ site: "appstore", appId: "310633997", country: "us" });
    expect(
      detectSiteUrl(
        "https://play.google.com/store/apps/details?id=com.whatsapp&hl=en&gl=us"
      )
    ).toMatchObject({ site: "googleplay", packageId: "com.whatsapp" });
  });

  it("detects X/Twitter and LinkedIn URLs", () => {
    expect(
      detectSiteUrl("https://x.com/OpenAI/status/1234567890123456789")
    ).toMatchObject({ site: "twitter", tweetId: "1234567890123456789" });
    expect(
      detectSiteUrl(
        "https://www.linkedin.com/posts/someone_activity-1234567890-abcd"
      )
    ).toMatchObject({ site: "linkedin" });
  });

  it("detects low-frequency fallback sites", () => {
    expect(
      detectSiteUrl("https://www.zhihu.com/question/123456789")
    ).toMatchObject({ site: "zhihu", kind: "question", resourceId: "123456789" });
    expect(
      detectSiteUrl("https://www.xiaohongshu.com/explore/64abcdef0123456789abcdef")
    ).toMatchObject({ site: "xiaohongshu", noteId: "64abcdef0123456789abcdef" });
    expect(
      detectSiteUrl("https://www.g2.com/products/notion/reviews")
    ).toMatchObject({ site: "g2", slug: "notion" });
    expect(
      detectSiteUrl("https://www.capterra.com/p/12345/Notion/")
    ).toMatchObject({ site: "capterra", slug: "Notion" });
    expect(
      detectSiteUrl(
        "https://chromewebstore.google.com/detail/ublock-origin/cjpalhdlnbpafiamejdnhcphjbkeiagm"
      )
    ).toMatchObject({
      site: "chromestore",
      extensionId: "cjpalhdlnbpafiamejdnhcphjbkeiagm",
    });
    expect(
      detectSiteUrl("https://www.indiehackers.com/post/how-i-built-x")
    ).toMatchObject({ site: "indiehackers", kind: "post", slug: "how-i-built-x" });
    expect(
      detectSiteUrl("https://news.ycombinator.com/item?id=8863")
    ).toMatchObject({ site: "hackernews", itemId: 8863 });
  });

  it("returns null for generic URLs", () => {
    expect(detectSiteUrl("https://example.com/blog")).toBeNull();
  });
});

describe("stackExchangeSiteFromHost", () => {
  it("maps common hosts", () => {
    expect(stackExchangeSiteFromHost("stackoverflow.com")).toBe(
      "stackoverflow"
    );
    expect(stackExchangeSiteFromHost("unix.stackexchange.com")).toBe("unix");
  });
});
