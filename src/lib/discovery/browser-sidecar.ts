/**
 * Optional browser scrape via external Playwright sidecar (preferred)
 * or in-process Playwright when BROWSER_SCRAPE_INPROCESS=1.
 *
 * Env:
 *   BROWSER_SIDECAR_URL=http://127.0.0.1:8765
 *   BROWSER_PROXY / HTTPS_PROXY / GOOGLE_PLAY_PROXY
 *   BROWSER_SCRAPE_INPROCESS=1  (optional; needs playwright installed)
 */

export type BrowserFetchResult = {
  url: string;
  status: number;
  html: string;
  title?: string;
  via: "sidecar" | "inprocess";
};

function resolveProxy() {
  return (
    process.env.BROWSER_PROXY?.trim() ||
    process.env.GOOGLE_PLAY_PROXY?.trim() ||
    process.env.HTTPS_PROXY?.trim() ||
    process.env.HTTP_PROXY?.trim() ||
    process.env.ALL_PROXY?.trim() ||
    ""
  );
}

export function browserScrapeConfigured() {
  return Boolean(
    process.env.BROWSER_SIDECAR_URL?.trim() ||
      process.env.BROWSER_SCRAPE_INPROCESS === "1"
  );
}

export async function fetchHtmlViaBrowser(
  url: string,
  opts?: {
    cookie?: string;
    referer?: string;
    waitMs?: number;
    timeoutMs?: number;
  }
): Promise<BrowserFetchResult> {
  const sidecar = process.env.BROWSER_SIDECAR_URL?.trim();
  if (sidecar) {
    const endpoint = `${sidecar.replace(/\/$/, "")}/fetch`;
    const controller = new AbortController();
    const timer = setTimeout(
      () => controller.abort(),
      opts?.timeoutMs ?? 60_000
    );
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(process.env.BROWSER_SIDECAR_TOKEN ? { Authorization: `Bearer ${process.env.BROWSER_SIDECAR_TOKEN}` } : {}) },
        signal: controller.signal,
        body: JSON.stringify({
          url,
          cookie: opts?.cookie || "",
          referer: opts?.referer || "",
          waitMs: opts?.waitMs ?? 2500,
          proxy: resolveProxy() || undefined,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        url?: string;
        status?: number;
        html?: string;
        title?: string;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.html) {
        throw new Error(
          data.error || `Browser sidecar failed (${res.status}) for ${url}`
        );
      }
      return {
        url: data.url || url,
        status: data.status ?? 200,
        html: data.html,
        title: data.title,
        via: "sidecar",
      };
    } finally {
      clearTimeout(timer);
    }
  }

  if (process.env.BROWSER_SCRAPE_INPROCESS === "1") {
    return fetchHtmlInProcess(url, opts);
  }

  throw new Error(
    "Browser scrape not configured. Start sidecars/browser-scrape and set BROWSER_SIDECAR_URL, " +
      "or set BROWSER_SCRAPE_INPROCESS=1 with playwright installed."
  );
}

async function fetchHtmlInProcess(
  url: string,
  opts?: {
    cookie?: string;
    referer?: string;
    waitMs?: number;
    timeoutMs?: number;
  }
): Promise<BrowserFetchResult> {
  // Optional peer: avoid `import("playwright")` type resolution so lean hosts can build
  // without installing Playwright. Prefer BROWSER_SIDECAR_URL in production.
  type PlaywrightLike = {
    chromium: {
      launch: (options?: {
        headless?: boolean;
        proxy?: { server: string };
      }) => Promise<{
        newContext: (options?: {
          userAgent?: string;
          locale?: string;
          extraHTTPHeaders?: Record<string, string>;
        }) => Promise<{
          setExtraHTTPHeaders: (headers: Record<string, string>) => Promise<void>;
          newPage: () => Promise<{
            goto: (
              target: string,
              options?: { waitUntil?: "domcontentloaded"; timeout?: number }
            ) => Promise<{ status: () => number } | null>;
            waitForTimeout: (ms: number) => Promise<void>;
            content: () => Promise<string>;
            title: () => Promise<string>;
            url: () => string;
          }>;
        }>;
        close: () => Promise<void>;
      }>;
    };
  };

  let playwright: PlaywrightLike;
  try {
    const moduleName = "playwright";
    playwright = (await import(moduleName)) as PlaywrightLike;
  } catch {
    throw new Error(
      "playwright is not installed for in-process browser scrape. " +
        "Prefer sidecars/browser-scrape, or: npm i -D playwright && npx playwright install chromium"
    );
  }

  const proxy = resolveProxy();
  const browser = await playwright.chromium.launch({
    headless: true,
    proxy: proxy ? { server: proxy } : undefined,
  });
  try {
    const context = await browser.newContext({
      userAgent:
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
      locale: "en-US",
      extraHTTPHeaders: opts?.referer ? { Referer: opts.referer } : undefined,
    });
    if (opts?.cookie) {
      // Best-effort: set cookie header via route or addCookies needs domain — use header instead
      await context.setExtraHTTPHeaders({
        Cookie: opts.cookie,
        ...(opts.referer ? { Referer: opts.referer } : {}),
      });
    }
    const page = await context.newPage();
    const response = await page.goto(url, {
      waitUntil: "domcontentloaded",
      timeout: opts?.timeoutMs ?? 60_000,
    });
    await page.waitForTimeout(opts?.waitMs ?? 2500);
    const html = await page.content();
    const title = await page.title();
    return {
      url: page.url(),
      status: response?.status() ?? 200,
      html,
      title,
      via: "inprocess",
    };
  } finally {
    await browser.close();
  }
}
