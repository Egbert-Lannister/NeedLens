import { extractDocument } from "./document-extraction";
import { assertSafePublicHttpUrl } from "./url-safety";

export type BuiltinScrapeResult = {
  title: string;
  url: string;
  content: string;
  format: "markdown" | "text";
  provider: "builtin";
};

const DEFAULT_UA =
  "Need2CodeBot/0.4 (+https://github.com/Egbert-Lannister/NeedLens; research validation)";

export async function scrapeUrlBuiltin(url: string, extractor: (html: string, signal: AbortSignal) => Promise<{ title: string; content: string }> = async html => extractDocument(html)): Promise<BuiltinScrapeResult> {
  const safe = assertSafePublicHttpUrl(url);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);

  try {
    const res = await fetch(safe.toString(), {
      method: "GET",
      redirect: "follow",
      signal: controller.signal,
      headers: {
        Accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8",
        "User-Agent": DEFAULT_UA,
      },
    });

    if (!res.ok) {
      throw new Error(`Builtin scrape failed (${res.status}) for ${safe.hostname}`);
    }

    const contentType = res.headers.get("content-type") ?? "";
    if (
      contentType &&
      !/text\/html|application\/xhtml\+xml|text\/plain/i.test(contentType)
    ) {
      throw new Error(`Unsupported content-type for scrape: ${contentType}`);
    }

    const finalUrl = res.url || safe.toString();
    assertSafePublicHttpUrl(finalUrl);

    const raw = await res.text();
    if (!raw.trim()) {
      throw new Error("Builtin scrape returned empty body");
    }

    const { title, content } = await extractor(raw, controller.signal);
    const cleaned = content.trim();
    if (cleaned.length < 40) {
      throw new Error("Builtin scrape could not extract enough main content");
    }

    return {
      title: title || safe.hostname,
      url: finalUrl,
      content: cleaned.slice(0, 24000),
      format: "markdown",
      provider: "builtin",
    };
  } finally {
    clearTimeout(timer);
  }
}
