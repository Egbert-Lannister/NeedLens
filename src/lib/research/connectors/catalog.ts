import type { SourceDefinition } from "../types";

const nativeReplies = new Set(["github", "stackoverflow", "hackernews", "appstore", "youtube", "v2ex", "discourse"]);
const partialReplies = new Set(["reddit", "producthunt", "googleplay", "zhihu"]);
const source = (id: string, name: string, domains: string[], discover: SourceDefinition["discover"], extractKinds: SourceDefinition["extractKinds"], auth: SourceDefinition["auth"] = "none", limitations: string[] = []): SourceDefinition => ({ id, name, domains, discover, extractKinds, auth, limitations, replies: nativeReplies.has(id) ? "native" : partialReplies.has(id) ? "partial" : "unsupported" });

const CATALOG: SourceDefinition[] = [
  source("web", "Public web pages", [], "site_search", ["article", "product_description", "search_snippet"], "none", ["General web search and public page text. No direct-feedback or comment structure is inferred."]),
  source("github", "GitHub", ["github.com"], "native", ["discussion", "product_description"], "optional_key", ["API quotas apply; repository descriptions are not customer feedback."]),
  source("stackoverflow", "Stack Overflow / Stack Exchange", ["stackoverflow.com", "stackexchange.com", "superuser.com", "serverfault.com", "askubuntu.com"], "native", ["discussion"], "optional_key", ["Search defaults to Stack Overflow; questions and answers are not product ratings."]),
  source("reddit", "Reddit", ["reddit.com"], "site_search", ["discussion"], "approval", ["Public JSON access may be denied. Search snippets do not establish access to comments."]),
  source("producthunt", "Product Hunt", ["producthunt.com"], "site_search", ["product_description", "discussion"], "optional_key", ["HTML extraction may contain descriptions only; comments require structured records."]),
  source("appstore", "Apple App Store", ["apps.apple.com", "itunes.apple.com"], "native", ["review"], "none", ["Reviews are storefront-specific and bounded to the returned RSS page."]),
  source("googleplay", "Google Play", ["play.google.com"], "site_search", ["review", "product_description"], "none", ["Unofficial review adapter; regional availability and blocking vary."]),
  source("twitter", "X / Twitter", ["x.com", "twitter.com"], "site_search", ["article", "search_snippet"], "browser", ["Public page text only; no promised thread/reply coverage."]),
  source("linkedin", "LinkedIn", ["linkedin.com"], "site_search", ["article", "search_snippet"], "browser", ["Login or access restrictions are reported; no automatic private-profile access."]),
  source("zhihu", "知乎", ["zhihu.com"], "site_search", ["discussion", "article", "search_snippet"], "browser", ["Optional official search key supplies partial original content at each returned URL. Browser login is separate for page completion/replies; unrelated search hits never substitute for a requested target."]),
  source("xiaohongshu", "小红书", ["xiaohongshu.com", "xhslink.com"], "site_search", ["article", "search_snippet"], "browser", ["A valid original note/share URL may be required. Missing tokens never select another note."]),
  source("g2", "G2", ["g2.com"], "site_search", ["product_description"], "none", ["Public HTML only; structured reviews are not implemented. Anti-bot restrictions are common."]),
  source("capterra", "Capterra", ["capterra.com"], "site_search", ["product_description"], "none", ["Public HTML only; structured reviews are not implemented. Page summaries are not reviews."]),
  source("chromestore", "Chrome Web Store", ["chromewebstore.google.com", "chrome.google.com"], "site_search", ["product_description"], "none", ["Public product page only; this connector does not implement structured review retrieval."]),
  source("indiehackers", "Indie Hackers", ["indiehackers.com"], "site_search", ["article"], "none", ["Public HTML text only; structured discussion/reply extraction is not implemented."]),
  source("hackernews", "Hacker News", ["news.ycombinator.com"], "native", ["discussion"], "none", ["Algolia provides discovery; Firebase provides detail. Replies are bounded."]),
  source("youtube", "YouTube", ["youtube.com", "youtu.be"], "native", ["product_description", "discussion"], "api_key", ["YOUTUBE_API_KEY required. Comments can be disabled; API returns only a bounded page."]),
  source("v2ex", "V2EX", ["v2ex.com"], "site_search", ["discussion"], "optional_key", ["No official keyword-search API; discovery uses site search. V2EX_TOKEN enables v2 detail API."]),
  source("discourse", "Discourse forums", [], "native", ["discussion"], "none", ["Supply a public forum base URL in urls, or DISCOURSE_BASE_URL. Private forums are not accessed."]),
  source("rss", "RSS / Atom", [], "url_only", ["article"], "none", ["Supply public RSS/Atom feed URLs. Feed summaries are partial articles, never comments."]),
  source("bilibili", "哔哩哔哩", ["bilibili.com", "b23.tv"], "site_search", ["article", "search_snippet"], "browser", ["Public page extraction only; no claim of video transcription, danmaku or comment coverage."]),
  source("weibo", "微博", ["weibo.com", "weibo.cn"], "site_search", ["article", "search_snippet"], "browser", ["Public post text only; login or anti-bot pages are reported."]),
  source("douban", "豆瓣", ["douban.com"], "site_search", ["article", "search_snippet"], "browser", ["Public page text only; review/comment structure is not inferred."]),
  source("tieba", "百度贴吧", ["tieba.baidu.com"], "site_search", ["article", "search_snippet"], "browser", ["Public page text only; replies may be incomplete."]),
  source("juejin", "掘金", ["juejin.cn"], "site_search", ["article"], "none", ["Article text is secondary evidence, not customer review data."]),
  source("csdn", "CSDN", ["csdn.net"], "site_search", ["article"], "none", ["Article text is secondary evidence; paywalls/login gates are not bypassed."]),
  source("wechat", "微信公众号公开文章", ["mp.weixin.qq.com"], "site_search", ["article", "search_snippet"], "none", ["Only publicly reachable article URLs; no account-wide search or private content."]),
];

export function sourceCatalog(): SourceDefinition[] {
  return CATALOG.map((s) => ({ ...s, domains: [...s.domains], extractKinds: [...s.extractKinds], limitations: [...s.limitations] }));
}

export function sourceAcceptsUrl(sourceId: string, raw: string): boolean {
  const source = CATALOG.find((s) => s.id === sourceId);
  if (!source) return false;
  try {
    const url = new URL(raw);
    if (!/^https?:$/.test(url.protocol)) return false;
    return !source.domains.length || source.domains.some((domain) => url.hostname === domain || url.hostname.endsWith(`.${domain}`));
  } catch { return false; }
}

/** Redirects must preserve explicit content identity, not merely the platform. */
export function matchesRequestedResource(sourceId: string, requested: string, actual: string): boolean {
  if (!sourceAcceptsUrl(sourceId, actual)) return false;
  const before = new URL(requested);
  const after = new URL(actual);
  if (sourceId === "zhihu") {
    for (const pattern of [/\/answer\/(\d+)/, /\/question\/(\d+)/, /\/p\/(\d+)/]) {
      const expected = before.pathname.match(pattern)?.[1];
      if (expected && after.pathname.match(pattern)?.[1] !== expected) return false;
    }
  }
  if (sourceId === "xiaohongshu") {
    const pattern = /\/(?:explore|discovery\/item)\/([a-f0-9]{24})/i;
    const expected = before.pathname.match(pattern)?.[1];
    const resolved = after.pathname.match(pattern)?.[1];
    // A short share URL can resolve to a note, but no feed/homepage is a note.
    return Boolean(resolved && (expected ? resolved.toLowerCase() === expected.toLowerCase() : before.hostname === "xhslink.com" || before.hostname.endsWith(".xhslink.com")));
  }
  return true;
}
