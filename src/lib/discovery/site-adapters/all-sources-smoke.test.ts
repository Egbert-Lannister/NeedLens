import { mkdirSync, writeFileSync } from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import { fetchSiteAdapterPayload } from "./index";

const enabled = process.env.LIVE_SITE_ADAPTER_SMOKE === "1";

type SmokeRow = {
  name: string;
  url: string;
  ok: boolean;
  ms: number;
  comments?: number;
  title?: string;
  error?: string;
};

const cases: { name: string; url: string }[] = [
  {
    name: "stackoverflow",
    url: "https://stackoverflow.com/questions/11227809/why-is-processing-a-sorted-array-faster-than-processing-an-unsorted-array",
  },
  {
    name: "reddit",
    url: "https://www.reddit.com/r/programming/comments/1h0zqzq/",
  },
  {
    name: "producthunt",
    url: "https://www.producthunt.com/posts/cursor",
  },
  {
    name: "appstore",
    url: "https://apps.apple.com/us/app/whatsapp-messenger/id310633997",
  },
  {
    name: "googleplay",
    url: "https://play.google.com/store/apps/details?id=com.whatsapp&hl=en&gl=us",
  },
  {
    // Public-ish tweet id; may fail without cookies / syndication
    name: "twitter",
    url: "https://x.com/GitHub/status/20",
  },
  {
    name: "linkedin",
    url: "https://www.linkedin.com/posts/linkedin_activity-7000000000000000000-abcd",
  },
  {
    name: "zhihu",
    url: "https://www.zhihu.com/question/19550225",
  },
  {
    name: "xiaohongshu",
    url: "https://www.xiaohongshu.com/explore/000000000000000000000000",
  },
  {
    name: "g2",
    url: "https://www.g2.com/products/notion/reviews",
  },
  {
    name: "capterra",
    url: "https://www.capterra.com/p/143833/Notion/",
  },
  {
    name: "chromestore",
    url: "https://chromewebstore.google.com/detail/ublock-origin/cjpalhdlnbpafiamejdnhcphjbkeiagm",
  },
  {
    name: "indiehackers",
    url: "https://www.indiehackers.com/post/how-i-got-my-first-100-customers",
  },
  {
    name: "hackernews",
    url: "https://news.ycombinator.com/item?id=8863",
  },
];

describe.runIf(enabled)("all site adapters live smoke + artifact", () => {
  it(
    "probes every adapter and writes docs/artifacts/data-source-smoke-latest.json",
    async () => {
      const rows: SmokeRow[] = [];

      for (const item of cases) {
        const t0 = Date.now();
        try {
          const payload = await fetchSiteAdapterPayload(item.url);
          if (!payload) {
            rows.push({
              name: item.name,
              url: item.url,
              ok: false,
              ms: Date.now() - t0,
              error: "URL not detected by adapter",
            });
            continue;
          }
          rows.push({
            name: item.name,
            url: item.url,
            ok: true,
            ms: Date.now() - t0,
            comments: payload.comments.length,
            title: payload.title.slice(0, 120),
          });
        } catch (error) {
          rows.push({
            name: item.name,
            url: item.url,
            ok: false,
            ms: Date.now() - t0,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }

      const artifactDir = path.join(process.cwd(), "docs", "artifacts");
      mkdirSync(artifactDir, { recursive: true });
      const artifact = {
        generated_at: new Date().toISOString(),
        host: process.env.COMPUTERNAME || process.env.HOSTNAME || "unknown",
        summary: {
          total: rows.length,
          ok: rows.filter((r) => r.ok).length,
          failed: rows.filter((r) => !r.ok).length,
        },
        results: rows,
        notes: [
          "App Store / Play are preferred free-trial candidates when ok.",
          "Twitter: syndication / fxtwitter mirrors / optional cookies — high risk.",
          "LinkedIn / Xiaohongshu / G2 / Capterra often fail locally (login or Cloudflare).",
          "Zhihu / Indie Hackers / Chrome Web Store are low-frequency HTML fallbacks.",
          "Do not schedule bulk crawls for fallback adapters.",
          "See docs/WORKLOG_DATA_SOURCES.md for history.",
        ],
      };
      writeFileSync(
        path.join(artifactDir, "data-source-smoke-latest.json"),
        JSON.stringify(artifact, null, 2),
        "utf8"
      );

      // Soft assertions: document reality; App Store should usually work.
      expect(rows.length).toBe(cases.length);
      const appstore = rows.find((r) => r.name === "appstore");
      expect(appstore).toBeTruthy();
    },
    180_000
  );
});
