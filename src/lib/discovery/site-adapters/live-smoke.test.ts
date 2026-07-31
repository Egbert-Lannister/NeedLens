import { describe, expect, it } from "vitest";
import { detectSiteUrl } from "./detect";
import { importProductHunt } from "./producthunt";
import { importReddit } from "./reddit";
import { importStackOverflow } from "./stackoverflow";

const live = process.env.LIVE_SITE_ADAPTER_SMOKE === "1";

describe.runIf(live)("site adapters live smoke", () => {
  it(
    "imports a known Stack Overflow question",
    async () => {
      const detected = detectSiteUrl(
        "https://stackoverflow.com/questions/11227809/why-is-processing-a-sorted-array-faster-than-processing-an-unsorted-array"
      );
      expect(detected?.site).toBe("stackoverflow");
      const result = await importStackOverflow(detected!);
      expect(result.comments.length).toBeGreaterThan(1);
      expect(result.title.toLowerCase()).toMatch(/sorted|array/);
      expect(result.comments[0].metadata.kind).toBe("stackoverflow_question");
    },
    30_000
  );

  it(
    "imports a Reddit programming thread",
    async () => {
      // Stable-ish public post; if Reddit blocks CI, this asserts the failure clearly.
      const detected = detectSiteUrl(
        "https://www.reddit.com/r/programming/comments/1h0zqzq/"
      );
      expect(detected?.site).toBe("reddit");
      const result = await importReddit(detected!);
      expect(result.comments.length).toBeGreaterThan(0);
      expect(result.comments[0].metadata.kind).toBe("reddit_post");
    },
    30_000
  );

  it(
    "imports a Product Hunt post page",
    async () => {
      const detected = detectSiteUrl(
        "https://www.producthunt.com/posts/cursor"
      );
      expect(detected?.site).toBe("producthunt");
      const result = await importProductHunt(detected!);
      expect(result.comments.length).toBeGreaterThan(0);
      expect(result.title.length).toBeGreaterThan(2);
    },
    30_000
  );
});
