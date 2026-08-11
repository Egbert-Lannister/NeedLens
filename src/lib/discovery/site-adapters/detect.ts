import type { DetectedSiteUrl } from "./types";

function hostnameOf(url: string) {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

/** Map hostname → Stack Exchange `site` query param. */
export function stackExchangeSiteFromHost(host: string): string | null {
  const h = host.replace(/^www\./, "");
  if (h === "stackoverflow.com") return "stackoverflow";
  if (h === "superuser.com") return "superuser";
  if (h === "serverfault.com") return "serverfault";
  if (h === "askubuntu.com") return "askubuntu";
  if (h === "mathoverflow.net") return "mathoverflow";
  if (h === "stackapps.com") return "stackapps";
  const m = h.match(/^([a-z0-9-]+)\.stackexchange\.com$/);
  if (m) return m[1];
  return null;
}

export function detectSiteUrl(rawUrl: string): DetectedSiteUrl | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;

  const host = hostnameOf(rawUrl);
  const path = parsed.pathname;

  const seSite = stackExchangeSiteFromHost(host);
  if (seSite) {
    const question = path.match(/\/questions\/(\d+)/i) || path.match(/\/q\/(\d+)/i);
    if (question) {
      return {
        site: "stackoverflow",
        questionId: Number(question[1]),
        seSite,
        url: parsed.toString(),
      };
    }
    const answer = path.match(/\/a\/(\d+)/i);
    if (answer) {
      return {
        site: "stackoverflow",
        questionId: Number(answer[1]),
        seSite,
        url: parsed.toString(),
        isAnswerUrl: true,
      };
    }
    return null;
  }

  if (host === "reddit.com" || host === "old.reddit.com" || host === "new.reddit.com") {
    const withSub = path.match(/\/r\/([^/]+)\/comments\/([a-z0-9]+)/i);
    if (withSub) {
      return {
        site: "reddit",
        subreddit: withSub[1],
        postId: withSub[2],
        url: parsed.toString(),
      };
    }
    const bare = path.match(/\/comments\/([a-z0-9]+)/i);
    if (bare) {
      return {
        site: "reddit",
        subreddit: null,
        postId: bare[1],
        url: parsed.toString(),
      };
    }
    return null;
  }

  if (host === "producthunt.com") {
    const posts = path.match(/^\/posts\/([^/]+)\/?/i);
    if (posts) {
      return {
        site: "producthunt",
        slug: decodeURIComponent(posts[1]),
        kind: "posts",
        url: parsed.toString(),
      };
    }
    const products = path.match(/^\/products\/([^/]+)\/?/i);
    if (products) {
      return {
        site: "producthunt",
        slug: decodeURIComponent(products[1]),
        kind: "products",
        url: parsed.toString(),
      };
    }
  }

  if (
    host === "apps.apple.com" ||
    host === "itunes.apple.com" ||
    host.endsWith(".apps.apple.com")
  ) {
    const idMatch =
      path.match(/\/id(\d+)/i) ||
      parsed.searchParams.get("id")?.match(/^(\d+)$/);
    const appId = Array.isArray(idMatch) ? idMatch[1] : idMatch?.[1];
    if (appId) {
      const country = path.match(/^\/([a-z]{2})\//i)?.[1]?.toLowerCase() || "us";
      return {
        site: "appstore",
        appId,
        country,
        url: parsed.toString(),
      };
    }
  }

  if (host === "play.google.com") {
    const packageId = parsed.searchParams.get("id");
    if (packageId) {
      return {
        site: "googleplay",
        packageId,
        country: parsed.searchParams.get("gl") || "us",
        lang: parsed.searchParams.get("hl") || "en",
        url: parsed.toString(),
      };
    }
  }

  if (host === "twitter.com" || host === "x.com" || host === "mobile.twitter.com") {
    const tweet = path.match(/\/status\/(\d+)/i);
    if (tweet) {
      return {
        site: "twitter",
        tweetId: tweet[1],
        url: `https://x.com/i/status/${tweet[1]}`,
      };
    }
  }

  if (host === "linkedin.com" || host.endsWith(".linkedin.com")) {
    if (
      /\/posts\//i.test(path) ||
      /\/feed\/update\//i.test(path) ||
      /\/pulse\//i.test(path)
    ) {
      return {
        site: "linkedin",
        pathHint: path,
        url: parsed.toString(),
      };
    }
  }

  if (host === "zhihu.com" || host.endsWith(".zhihu.com")) {
    const question = path.match(/\/question\/(\d+)/i);
    if (question) {
      const answer = path.match(/\/answer\/(\d+)/i);
      if (answer) {
        return {
          site: "zhihu",
          kind: "answer",
          resourceId: answer[1],
          url: parsed.toString(),
        };
      }
      return {
        site: "zhihu",
        kind: "question",
        resourceId: question[1],
        url: parsed.toString(),
      };
    }
    const zhuanlan = path.match(/\/p\/(\d+)/i);
    if (zhuanlan && (host === "zhuanlan.zhihu.com" || path.includes("/p/"))) {
      return {
        site: "zhihu",
        kind: "zhuanlan",
        resourceId: zhuanlan[1],
        url: parsed.toString(),
      };
    }
    const pin = path.match(/\/pin\/(\d+)/i);
    if (pin) {
      return {
        site: "zhihu",
        kind: "pin",
        resourceId: pin[1],
        url: parsed.toString(),
      };
    }
  }

  if (
    host === "xiaohongshu.com" ||
    host === "www.xiaohongshu.com" ||
    host === "xhslink.com"
  ) {
    const note =
      path.match(/\/explore\/([a-z0-9]+)/i) ||
      path.match(/\/discovery\/item\/([a-z0-9]+)/i) ||
      path.match(/\/item\/([a-z0-9]+)/i);
    if (note) {
      return {
        site: "xiaohongshu",
        noteId: note[1],
        url: parsed.toString(),
      };
    }
  }

  if (host === "g2.com" || host.endsWith(".g2.com")) {
    const product = path.match(/\/products\/([^/]+)/i);
    if (product) {
      return {
        site: "g2",
        slug: decodeURIComponent(product[1]),
        url: parsed.toString(),
      };
    }
  }

  if (host === "capterra.com" || host.endsWith(".capterra.com")) {
    const product =
      path.match(/\/p\/(\d+)\/([^/]+)/i) ||
      path.match(/\/reviews\/([^/]+)/i) ||
      path.match(/\/software\/([^/]+)/i);
    if (product) {
      const slug = decodeURIComponent(product[product.length - 1]);
      return {
        site: "capterra",
        slug,
        url: parsed.toString(),
      };
    }
  }

  if (
    host === "chromewebstore.google.com" ||
    host === "chrome.google.com"
  ) {
    const detail =
      path.match(/\/detail\/[^/]+\/([a-z]{32})/i) ||
      path.match(/\/detail\/([a-z]{32})/i) ||
      path.match(/\/webstore\/detail\/[^/]+\/([a-z]{32})/i);
    if (detail) {
      return {
        site: "chromestore",
        extensionId: detail[1],
        url: parsed.toString(),
      };
    }
  }

  if (host === "news.ycombinator.com") {
    const itemId = parsed.searchParams.get("id");
    if (itemId && /^\d+$/.test(itemId) && /\/item\/?/i.test(path)) {
      return {
        site: "hackernews",
        itemId: Number(itemId),
        url: `https://news.ycombinator.com/item?id=${itemId}`,
      };
    }
    return null;
  }

  if (host === "indiehackers.com" || host.endsWith(".indiehackers.com")) {
    const post = path.match(/\/post\/([^/]+)/i);
    if (post) {
      return {
        site: "indiehackers",
        kind: "post",
        slug: decodeURIComponent(post[1]),
        url: parsed.toString(),
      };
    }
    const product = path.match(/\/product\/([^/]+)/i);
    if (product) {
      return {
        site: "indiehackers",
        kind: "product",
        slug: decodeURIComponent(product[1]),
        url: parsed.toString(),
      };
    }
    const interview = path.match(/\/interview\/([^/]+)/i);
    if (interview) {
      return {
        site: "indiehackers",
        kind: "interview",
        slug: decodeURIComponent(interview[1]),
        url: parsed.toString(),
      };
    }
    if (path.length > 1) {
      return {
        site: "indiehackers",
        kind: "other",
        slug: path.replace(/^\//, "").slice(0, 80),
        url: parsed.toString(),
      };
    }
  }

  return null;
}
