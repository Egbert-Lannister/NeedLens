import type { ZhihuOpenApiItem } from "@/lib/discovery/zhihu-openapi";
import type { DiscoveryCandidate, EvidenceInput } from "../types";
import { contentLanguage } from "./language";

/** Only the identity actually returned by official search is used. This is not
 * extraction of a different requested URL, nor proof that the whole page or its
 * comments were returned. Search ContentText is preserved, not a 500-char preview. */
export function zhihuOfficialMaterials(items: ZhihuOpenApiItem[], input: { language: string; region?: string }) {
  const candidates: DiscoveryCandidate[] = [], evidence: EvidenceInput[] = [];
  let omittedCommentExcerpts = 0;
  for (const item of items) {
    if (!item || typeof item.Url !== "string" || /[\p{Cc}\p{Cf}\p{Cs}\\]/u.test(item.Url)) continue;
    let url: URL;
    try { url = new URL(item.Url); } catch { continue; }
    if (url.protocol !== "https:" || url.username || url.password || url.port || !["www.zhihu.com", "zhihu.com", "zhuanlan.zhihu.com"].includes(url.hostname)) continue;
    const type = typeof item.ContentType === "string" ? item.ContentType.toLowerCase() : "";
    const mainSite = ["www.zhihu.com", "zhihu.com"].includes(url.hostname);
    const answer = mainSite && type === "answer" && /^\/(?:question\/\d+\/)?answer\/\d+\/?$/.test(url.pathname);
    const article = type === "article" && url.hostname === "zhuanlan.zhihu.com" && /^\/p\/\d+\/?$/.test(url.pathname);
    const question = mainSite && type === "question" && /^\/question\/\d+\/?$/.test(url.pathname);
    const text = typeof item.ContentText === "string" ? item.ContentText : "";
    const structured = (answer || article || question) && Boolean(text.trim());
    candidates.push({ sourceId: "zhihu", url: url.href, title: typeof item.Title === "string" ? item.Title : "Zhihu result", ...(structured ? {} : { snippet: text.slice(0, 500) || undefined }), language: input.language, region: input.region, discoveryMethod: "zhihu_openapi_search" });
    if (!structured) continue;
    const language = contentLanguage(text, input.language);
    const rawId = typeof item.ContentID === "string" ? item.ContentID.trim() : typeof item.ContentID === "number" && Number.isSafeInteger(item.ContentID) ? String(item.ContentID) : undefined;
    const editTime = typeof item.EditTime === "number" && Number.isFinite(item.EditTime) && item.EditTime > 0 && item.EditTime < 8_640_000_000_000 ? new Date(item.EditTime * 1000).toISOString() : undefined;
    const commentExcerpts = Array.isArray(item.CommentInfoList) ? item.CommentInfoList.length : 0;
    omittedCommentExcerpts += commentExcerpts;
    evidence.push({ sourceId: "zhihu", url: url.href, canonicalUrl: url.href, externalId: rawId ? `${type}:${rawId}` : undefined,
      title: typeof item.Title === "string" ? item.Title : undefined, text, kind: article ? "article" : "discussion",
      author: typeof item.AuthorName === "string" ? item.AuthorName : null, publishedAt: null, retrievedAt: new Date().toISOString(),
      language: language.language, method: "zhihu_openapi_search_content", completeness: "partial",
      votes: typeof item.VoteUpCount === "number" && Number.isFinite(item.VoteUpCount) ? item.VoteUpCount : undefined,
      metadata: { providerContentType: item.ContentType, rawExternalId: rawId, updatedAt: editTime,
        languageVerified: language.verified, languageDetection: language.method, marketVerified: false,
        accessScope: "official_public_content_search", originalIdentity: "provider_returned_content_url",
        requestedLanguage: input.language, requestedRegion: input.region, bodyCoverage: "partial", repliesCoverage: "unknown",
        providerCommentCount: typeof item.CommentCount === "number" && Number.isFinite(item.CommentCount) && item.CommentCount >= 0 ? item.CommentCount : undefined,
        omittedUnidentifiedCommentExcerpts: commentExcerpts,
        limitations: ["Official search ContentText may be an excerpt, not the full page.", "EditTime is an edit timestamp, not a publication date.", "Comment counts or unidentifiable comment excerpts do not establish comment collection or independent sources."] } });
  }
  return { candidates, evidence, warnings: ["Official search content is attributed only to each returned original URL; it never substitutes for another requested target. Bodies remain partial and reply coverage unknown.", ...(omittedCommentExcerpts ? [`${omittedCommentExcerpts} comment excerpts without verified native comment identity were not imported as independent replies.`] : [])] };
}
