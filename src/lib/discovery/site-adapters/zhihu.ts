import type { DetectedSiteUrl, SiteAdapterComment, SiteAdapterImport } from "./types";
import {
  collectStringsByKeys,
  extractAssignedJson,
  extractMetaContent,
  extractTitle,
  fetchHtmlPage,
  looksBlocked,
  uniqueTexts,
} from "./scrape-fallback";
import { unixToDate } from "./html-utils";
import {
  isZhihuOpenApiConfigured,
  searchZhihuOpenApi,
  type ZhihuOpenApiItem,
} from "@/lib/discovery/zhihu-openapi";

type ZhihuAnswer = {
  id?: number;
  content?: string;
  excerpt?: string;
  voteup_count?: number;
  author?: { name?: string };
  created_time?: number;
};

function plainText(htmlOrText: string) {
  return htmlOrText
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

async function fetchZhihuAnswers(
  questionId: string,
  cookie: string | undefined,
  referer: string
) {
  const apiUrl = `https://www.zhihu.com/api/v4/questions/${questionId}/answers?include=data[*].is_normal,content,voteup_count,created_time,author&limit=10&offset=0&sort_by=default`;
  const api = await fetchHtmlPage(apiUrl, {
    cookie,
    referer,
    acceptLanguage: "zh-CN,zh;q=0.9",
    userAgent:
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
  });
  if (api.status >= 400 || !api.html.trim().startsWith("{")) {
    return { answers: [] as ZhihuAnswer[], error: `HTTP ${api.status}` };
  }
  const json = JSON.parse(api.html) as {
    data?: ZhihuAnswer[];
    error?: { message?: string };
  };
  if (json.error?.message) {
    return { answers: [] as ZhihuAnswer[], error: json.error.message };
  }
  return { answers: json.data ?? [], error: null as string | null };
}

function questionIdFromDetected(
  detected: Extract<DetectedSiteUrl, { site: "zhihu" }>
) {
  if (detected.kind === "question") return detected.resourceId;
  return detected.url.match(/\/question\/(\d+)/i)?.[1] || null;
}

async function resolveOpenApiQuery(
  detected: Extract<DetectedSiteUrl, { site: "zhihu" }>
) {
  // Prefer page title so zhihu_search returns on-topic Items
  try {
    const page = await fetchHtmlPage(detected.url, {
      referer: "https://www.zhihu.com/",
      acceptLanguage: "zh-CN,zh;q=0.9",
      timeoutMs: 10_000,
    });
    const raw =
      extractMetaContent(page.html, "og:title") ||
      extractTitle(page.html) ||
      "";
    const cleaned = raw
      .replace(/\s*[-|–]\s*知乎.*$/u, "")
      .replace(/\s+/g, " ")
      .trim();
    if (
      cleaned.length >= 2 &&
      !/荒原|验证|安全|404|不见了|登录/i.test(cleaned)
    ) {
      return cleaned.slice(0, 100);
    }
  } catch {
    // ignore
  }

  if (detected.kind === "zhuanlan") {
    return `知乎专栏 ${detected.resourceId}`;
  }
  if (detected.kind === "pin") {
    return `知乎想法 ${detected.resourceId}`;
  }
  const qid = questionIdFromDetected(detected);
  return qid ? `知乎 ${qid}` : `知乎 ${detected.resourceId}`;
}

export function itemMatchesUrl(item: ZhihuOpenApiItem, detectedUrl: string, qid: string | null) {
  try {
    const actual = new URL(item.Url || "");
    const requested = new URL(detectedUrl);
    if (!/(^|\.)zhihu\.com$/i.test(actual.hostname)) return false;
    const path = actual.pathname.replace(/\/$/, "");
    const target = requested.pathname.replace(/\/$/, "");
    if (path === target) return true;
    // A question may include its answers; an individual answer must never
    // silently resolve to another answer under the same question.
    return Boolean(qid && /^\/question\/\d+$/.test(target) &&
      new RegExp(`^/question/${qid}(?:/answer/\\d+)?$`).test(path));
  } catch { return false; }
}

function commentsFromOpenApiItems(
  items: ZhihuOpenApiItem[],
  detectedUrl: string
): SiteAdapterComment[] {
  const comments: SiteAdapterComment[] = [];
  for (const item of items) {
    const title = (item.Title || "").trim();
    const body = plainText(item.ContentText || "");
    const content = [title, body].filter(Boolean).join("\n\n").trim();
    if (content.length < 12) continue;
    comments.push({
      content: content.slice(0, 6000),
      author: item.AuthorName || null,
      url: item.Url || detectedUrl,
      publishedAt: unixToDate(item.EditTime),
      rating: null,
      metadata: {
        votes: item.VoteUpCount ?? null,
        kind: "zhihu_openapi_item",
        resource_id: item.Url || detectedUrl,
        zhihu_kind: item.ContentType || "unknown",
        via: "openapi_zhihu_search",
        content_type: item.ContentType || null,
        comment_count: item.CommentCount ?? null,
        index: comments.length,
      },
    });
  }
  return comments;
}

async function tryOpenApiImport(
  detected: Extract<DetectedSiteUrl, { site: "zhihu" }>
): Promise<SiteAdapterImport | null> {
  if (!isZhihuOpenApiConfigured()) return null;

  const query = await resolveOpenApiQuery(detected);
  const { items } = await searchZhihuOpenApi(query, 10);
  if (items.length === 0) return null;

  const qid = questionIdFromDetected(detected);
  const matched = items.filter((it) => itemMatchesUrl(it, detected.url, qid));
  // Search hits are discovery candidates, never substitute evidence for a URL.
  const chosen = matched;
  const comments = commentsFromOpenApiItems(chosen, detected.url);
  if (comments.length === 0) return null;

  const title =
    chosen[0]?.Title ||
    query ||
    `Zhihu ${detected.kind} ${detected.resourceId}`;

  return {
    site: "zhihu",
    sourceType: "zhihu",
    sourceName: `Zhihu · ${title}`.slice(0, 120),
    description:
      "Zhihu import via official Open Platform zhihu_search (ZHIHU_ACCESS_SECRET)",
    title,
    canonicalUrl: detected.url,
    comments,
  };
}

/**
 * Zhihu import priority:
 * 1) Official Open Platform search (ZHIHU_ACCESS_SECRET) — developer.zhihu.com
 * 2) Legacy www.zhihu.com answers API (+ optional ZHIHU_COOKIE)
 * 3) HTML fallback
 */
export async function importZhihu(
  detected: Extract<DetectedSiteUrl, { site: "zhihu" }>
): Promise<SiteAdapterImport> {
  let openApiError: string | null = null;
  try {
    const open = await tryOpenApiImport(detected);
    if (open) return open;
  } catch (error) {
    openApiError = error instanceof Error ? error.message : String(error);
  }

  const cookie = process.env.ZHIHU_COOKIE?.trim();
  const comments: SiteAdapterComment[] = [];
  let title = `Zhihu ${detected.kind} ${detected.resourceId}`;
  let via = "html_fallback";

  if (detected.kind === "question" || detected.kind === "answer") {
    const targetQuestionId = questionIdFromDetected(detected);

    if (targetQuestionId) {
      try {
        const { answers, error } = await fetchZhihuAnswers(
          targetQuestionId,
          cookie,
          detected.url
        );
        if (answers.length > 0) {
          via = cookie ? "api_v4_cookie" : "api_v4";
          for (const ans of answers) {
            if (detected.kind === "answer" && String(ans.id) !== detected.resourceId) continue;
            const body = plainText(ans.content || ans.excerpt || "");
            if (body.length < 20) continue;
            comments.push({
              content: body.slice(0, 6000),
              author: ans.author?.name || null,
              url: `https://www.zhihu.com/question/${targetQuestionId}/answer/${ans.id ?? ""}`,
              publishedAt: unixToDate(ans.created_time),
              rating: null,
              metadata: {
                votes: ans.voteup_count ?? null,
                kind: "zhihu_answer",
                resource_id: String(ans.id ?? targetQuestionId),
                question_id: targetQuestionId,
                zhihu_kind: "answer",
                via,
                index: comments.length,
              },
            });
          }
          if (comments.length > 0) {
            title = `知乎问题 ${targetQuestionId}`;
            return {
              site: "zhihu",
              sourceType: "zhihu",
              sourceName: `Zhihu · ${title}`.slice(0, 120),
              description:
                "Zhihu import via legacy answers API (cookie recommended when OpenAPI secret unset)",
              title,
              canonicalUrl: detected.url,
              comments,
            };
          }
        } else if (error && !cookie) {
          // keep going to HTML
        }
      } catch {
        // fall through to HTML
      }
    }
  }

  const page = await fetchHtmlPage(detected.url, {
    cookie,
    referer: "https://www.zhihu.com/",
    acceptLanguage: "zh-CN,zh;q=0.9,en;q=0.8",
  });

  const wasteland = /没有知识存在的荒原/.test(page.html);
  if (looksBlocked(page.html, page.status) || wasteland) {
    throw new Error(
      `Zhihu blocked fetch (${page.status}${cookie ? ", cookie set" : ", no ZHIHU_COOKIE"}${wasteland ? ", wasteland page" : ""}). ` +
        "Prefer ZHIHU_ACCESS_SECRET from https://developer.zhihu.com/personal (official zhihu_search), " +
        "or refresh ZHIHU_COOKIE / paste Markdown manually." +
        (openApiError ? ` OpenAPI: ${openApiError}` : "")
    );
  }

  const ogDesc = extractMetaContent(page.html, "og:description");
  title = extractTitle(page.html) || ogDesc.slice(0, 120) || title;

  const texts: string[] = [];
  if (ogDesc) texts.push(ogDesc);

  const state =
    extractAssignedJson(page.html, "__INITIAL_STATE__") ||
    extractAssignedJson(page.html, "initialState");
  if (state) {
    const found: { key: string; text: string }[] = [];
    collectStringsByKeys(
      state,
      new Set(["content", "excerpt", "title", "question", "answer", "text"]),
      found
    );
    for (const item of found) {
      const plain = plainText(item.text);
      if (plain.length >= 20) texts.push(plain);
    }
  }

  const unique = uniqueTexts(texts, 30);
  if (unique.length === 0) {
    throw new Error(
      "Zhihu page loaded but no usable answer/question text was found. " +
        "Set ZHIHU_ACCESS_SECRET (official API) or ZHIHU_COOKIE, or use manual paste." +
        (openApiError ? ` OpenAPI: ${openApiError}` : "")
    );
  }

  return {
    site: "zhihu",
    sourceType: "zhihu",
    sourceName: `Zhihu · ${title}`.slice(0, 120),
    description:
      "Low-frequency Zhihu HTML fallback (prefer official ZHIHU_ACCESS_SECRET)",
    title,
    canonicalUrl: detected.url,
    comments: unique.map((content, index) => ({
      content,
      author: null,
      url: detected.url,
      publishedAt: null,
      rating: null,
      metadata: {
        kind: index === 0 ? "zhihu_primary" : "zhihu_snippet",
        resource_id: detected.resourceId,
        zhihu_kind: detected.kind,
        via: "html_fallback",
        index,
      },
    })),
  };
}
