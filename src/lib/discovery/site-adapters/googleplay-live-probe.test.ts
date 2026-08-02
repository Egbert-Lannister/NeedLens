import { describe, expect, it } from "vitest";
import { fetchSiteAdapterPayload } from "./index";

const enabled = process.env.LIVE_GOOGLE_PLAY_PROBE === "1";

describe.runIf(enabled)("Google Play live probe", () => {
  it(
    "imports WhatsApp reviews or metadata fallback",
    async () => {
      const url =
        "https://play.google.com/store/apps/details?id=com.whatsapp&hl=en&gl=us";
      const t0 = Date.now();
      try {
        const payload = await fetchSiteAdapterPayload(url);
        // eslint-disable-next-line no-console
        console.log(
          JSON.stringify(
            {
              ok: true,
              ms: Date.now() - t0,
              comments: payload?.comments.length,
              kind: payload?.comments[0]?.metadata?.kind,
              via: payload?.comments[0]?.metadata?.via,
              proxy: payload?.comments[0]?.metadata?.proxy,
              locale: payload?.comments[0]?.metadata?.locale,
              sample: payload?.comments[0]?.content?.slice(0, 120),
            },
            null,
            2
          )
        );
        expect(payload?.site).toBe("googleplay");
        expect((payload?.comments.length ?? 0) > 0).toBe(true);
      } catch (error) {
        // eslint-disable-next-line no-console
        console.log(
          JSON.stringify(
            {
              ok: false,
              ms: Date.now() - t0,
              proxy_env: Boolean(
                process.env.GOOGLE_PLAY_PROXY ||
                  process.env.HTTPS_PROXY ||
                  process.env.HTTP_PROXY
              ),
              error: error instanceof Error ? error.message : String(error),
            },
            null,
            2
          )
        );
        throw error;
      }
    },
    120_000
  );
});
