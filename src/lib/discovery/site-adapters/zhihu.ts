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

/**
 * Low-frequency Zhihu fallback (user-triggered single URL).
 * Prefer cookie + answers API; HTML is secondary (often “荒原” shell).
 */
export async function importZhihu(
  detected: Extract<DetectedSiteUrl, { site: "zhihu" }>
): Promise<SiteAdapterImport> {
  const cookie = process.env.ZHIHU_COOKIE?.trim();
  const comments: SiteAdapterComment[] = [];
  let title = `Zhihu ${detected.kind} ${detected.resourceId}`;
  let via = "html_fallback";

  if (detected.kind === "question" || detected.kind === "answer") {
    // For answer URLs resourceId is answer id; recover question id from the path.
    const qFromUrl = detected.url.match(/\/question\/(\d+)/i)?.[1];
    const targetQuestionId =
      detected.kind === "question" ? detected.resourceId : qFromUrl;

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
            const body = plainText(ans.content || ans.excerpt || "");
            if (body.length < 20) continue;
            comments.push({
              content: body.slice(0, 6000),
              author: ans.author?.name || null,
              url: `https://www.zhihu.com/question/${targetQuestionId}/answer/${ans.id ?? ""}`,
              publishedAt: unixToDate(ans.created_time),
              rating:
                typeof ans.voteup_count === "number" ? ans.voteup_count : null,
              metadata: {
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
                "Low-frequency Zhihu import via answers API (cookie recommended)",
              title,
              canonicalUrl: detected.url,
              comments,
            };
          }
        } else if (error && !cookie) {
          // keep going to HTML; cookie-less often fails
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
        "Cookie may be valid but this URL needs answers API / anti-bot headers. " +
        "Retry with a live question URL, refresh ZHIHU_COOKIE, or paste Markdown manually."
    );
  }

  const ogDesc = extractMetaContent(page.html, "og:description");
  title =
    extractTitle(page.html) ||
    ogDesc.slice(0, 120) ||
    title;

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
        "Set/refresh ZHIHU_COOKIE or use manual paste."
    );
  }

  return {
    site: "zhihu",
    sourceType: "zhihu",
    sourceName: `Zhihu · ${title}`.slice(0, 120),
    description:
      "Low-frequency Zhihu import (user-triggered HTML/API fallback; cookie optional)",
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
