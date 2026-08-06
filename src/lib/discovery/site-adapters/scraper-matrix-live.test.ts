import { mkdirSync, readFileSync, writeFileSync } from "fs";
import path from "path";
import { describe, it } from "vitest";
import { fetchSiteAdapterPayload } from "./index";

function loadEnv() {
  try {
    const raw = readFileSync(path.join(process.cwd(), ".env"), "utf8");
    for (const line of raw.split(/\r?\n/)) {
      if (!line || line.trim().startsWith("#")) continue;
      const m = line.match(/^([A-Za-z0-9_]+)\s*=\s*(.*)$/);
      if (!m) continue;
      let v = m[2].trim();
      if (
        (v.startsWith('"') && v.endsWith('"')) ||
        (v.startsWith("'") && v.endsWith("'"))
      ) {
        v = v.slice(1, -1);
      }
      if (process.env[m[1]] === undefined) process.env[m[1]] = v;
    }
  } catch {
    // ignore
  }
  if (!process.env.GOOGLE_PLAY_PROXY && !process.env.HTTPS_PROXY) {
    process.env.GOOGLE_PLAY_PROXY = "http://127.0.0.1:7890";
  }
}

const cases: { name: string; url: string; github_hint: string }[] = [
  {
    name: "reddit",
    url: "https://www.reddit.com/r/programming/comments/1h0zqzq/",
    github_hint: "praw-dev/praw (official API) preferred over .json",
  },
  {
    name: "twitter",
    url: "https://x.com/GitHub/status/20",
    github_hint: "fxtwitter mirror / twscrape / twikit",
  },
  {
    name: "linkedin",
    url: "https://www.linkedin.com/posts/linkedin_activity-7000000000000000000-abcd",
    github_hint: "tomquirk/linkedin-api; high ToS risk",
  },
  {
    name: "zhihu",
    url: "https://www.zhihu.com/question/19550225",
    github_hint: "cookie + answers API (Need2Code path)",
  },
  {
    name: "xiaohongshu",
    url: "https://www.xiaohongshu.com/explore/64f1f0a5000000001e02c0a1",
    github_hint: "MediaCrawler / ReaJason/xhs sidecar",
  },
  {
    name: "g2",
    url: "https://www.g2.com/products/notion/reviews",
    github_hint: "Playwright/Apify; Cloudflare",
  },
  {
    name: "capterra",
    url: "https://www.capterra.com/p/143833/Notion/",
    github_hint: "Playwright DIY; Cloudflare",
  },
  {
    name: "chromestore",
    url: "https://chromewebstore.google.com/detail/ublock-origin/cjpalhdlnbpafiamejdnhcphjbkeiagm",
    github_hint: "chrome webstore scrapers; may need Google reachability",
  },
  {
    name: "indiehackers",
    url: "https://www.indiehackers.com/post/how-i-got-my-first-100-customers",
    github_hint: "HTML scrape; relatively open",
  },
  {
    name: "googleplay",
    url: "https://play.google.com/store/apps/details?id=com.whatsapp&hl=en&gl=us",
    github_hint: "@mradex77 + GOOGLE_PLAY_PROXY",
  },
];

const enabled = process.env.LIVE_SCRAPER_MATRIX === "1";

describe.runIf(enabled)("scraper matrix live probe", () => {
  it(
    "probes experimental adapters and writes scraper-matrix-latest.json",
    async () => {
      loadEnv();
      const rows: Record<string, unknown>[] = [];
      for (const item of cases) {
        const t0 = Date.now();
        try {
          const payload = await fetchSiteAdapterPayload(item.url);
          rows.push({
            name: item.name,
            url: item.url,
            ok: Boolean(payload && payload.comments?.length),
            ms: Date.now() - t0,
            comments: payload?.comments?.length ?? 0,
            title: payload?.title?.slice(0, 120),
            via: payload?.comments?.[0]?.metadata?.via ?? null,
            github_hint: item.github_hint,
          });
        } catch (error) {
          rows.push({
            name: item.name,
            url: item.url,
            ok: false,
            ms: Date.now() - t0,
            error: error instanceof Error ? error.message : String(error),
            github_hint: item.github_hint,
          });
        }
      }

      const env: Record<string, { set: boolean; len: number }> = {};
      for (const k of [
        "ZHIHU_COOKIE",
        "XHS_COOKIE",
        "TWITTER_AUTH_TOKEN",
        "TWITTER_CT0",
        "LINKEDIN_COOKIE",
        "GOOGLE_PLAY_PROXY",
        "HTTPS_PROXY",
      ]) {
        const v = process.env[k]?.trim() || "";
        env[k] = { set: Boolean(v), len: v.length };
      }

      const artifact = {
        generated_at: new Date().toISOString(),
        host: process.env.COMPUTERNAME || process.env.HOSTNAME || "unknown",
        env,
        summary: {
          total: rows.length,
          ok: rows.filter((r) => r.ok).length,
          failed: rows.filter((r) => !r.ok).length,
        },
        results: rows,
        conclusions: [
          "Need2Code: user-triggered single-URL adapters only — not bulk crawlers.",
          "Reddit: .json blocked here → need Data API/PRAW after approval.",
          "X: fxtwitter mirror worked; twscrape/twikit for deeper threads.",
          "LinkedIn/XHS/G2/Capterra: walls; MediaCrawler/Apify/proxy experiment only.",
          "Zhihu: ZHIHU_COOKIE + answers API works on this host.",
          "Indie Hackers HTML fallback can work.",
          "Google Play: @mradex77 + local proxy works.",
          "Do not vendor MediaCrawler into the Next.js process.",
        ],
      };

      const artifactDir = path.join(process.cwd(), "docs", "artifacts");
      mkdirSync(artifactDir, { recursive: true });
      writeFileSync(
        path.join(artifactDir, "scraper-matrix-latest.json"),
        JSON.stringify(artifact, null, 2),
        "utf8"
      );

      // eslint-disable-next-line no-console
      console.log(JSON.stringify(artifact.summary, null, 2));
      for (const r of rows) {
        // eslint-disable-next-line no-console
        console.log(
          r.ok ? "OK " : "FAIL",
          r.name,
          `${r.ms}ms`,
          r.ok
            ? `${r.comments} comments`
            : String(r.error || "").slice(0, 120)
        );
      }
    },
    300_000
  );
});
