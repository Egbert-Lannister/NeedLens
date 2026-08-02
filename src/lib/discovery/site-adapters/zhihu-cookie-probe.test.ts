import { readFileSync } from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import { fetchSiteAdapterPayload } from "./index";

function loadZhihuCookieFromEnvFile() {
  try {
    const raw = readFileSync(path.join(process.cwd(), ".env"), "utf8");
    for (const line of raw.split(/\r?\n/)) {
      const m = line.match(/^ZHIHU_COOKIE\s*=\s*(.*)$/);
      if (!m) continue;
      let v = m[1].trim();
      if (
        (v.startsWith('"') && v.endsWith('"')) ||
        (v.startsWith("'") && v.endsWith("'"))
      ) {
        v = v.slice(1, -1);
      }
      return v;
    }
  } catch {
    return "";
  }
  return "";
}

const cookie = process.env.ZHIHU_COOKIE?.trim() || loadZhihuCookieFromEnvFile();
/** Opt-in: LIVE_ZHIHU_PROBE=1 npm test -- zhihu-cookie-probe */
const enabled = process.env.LIVE_ZHIHU_PROBE === "1" && Boolean(cookie);

describe.runIf(enabled)("ZHIHU_COOKIE live probe", () => {
  it(
    "imports a public Zhihu question with cookie",
    async () => {
      process.env.ZHIHU_COOKIE = cookie;
      const url = "https://www.zhihu.com/question/19550225";
      const t0 = Date.now();
      try {
        const payload = await fetchSiteAdapterPayload(url);
        // eslint-disable-next-line no-console
        console.log(
          JSON.stringify(
            {
              ok: true,
              ms: Date.now() - t0,
              cookie_len: cookie.length,
              has_zc0: /z_c0=/.test(cookie),
              title: payload?.title?.slice(0, 120),
              comments: payload?.comments?.length,
              sample: payload?.comments?.[0]?.content?.slice(0, 160),
              via: payload?.comments?.[0]?.metadata?.via,
            },
            null,
            2
          )
        );
        expect(payload?.site).toBe("zhihu");
        expect((payload?.comments?.length ?? 0) > 0).toBe(true);
      } catch (error) {
        // eslint-disable-next-line no-console
        console.log(
          JSON.stringify(
            {
              ok: false,
              ms: Date.now() - t0,
              cookie_len: cookie.length,
              has_zc0: /z_c0=/.test(cookie),
              error: error instanceof Error ? error.message : String(error),
            },
            null,
            2
          )
        );
        throw error;
      }
    },
    60_000
  );
});
