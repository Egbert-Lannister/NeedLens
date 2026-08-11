import type { SiteAdapterComment } from "./types";

export function siteCommentDedupeKey(
  metadata: Record<string, unknown>,
  url: string | null
) {
  const kind = String(metadata.kind ?? "");
  if (kind === "stackoverflow_question") {
    return `so:q:${metadata.site}:${metadata.question_id}`;
  }
  if (kind === "stackoverflow_answer") {
    return `so:a:${metadata.site}:${metadata.answer_id}`;
  }
  if (kind === "reddit_post") {
    return `reddit:post:${metadata.post_id}`;
  }
  if (kind === "reddit_comment") {
    return `reddit:c:${metadata.comment_id}`;
  }
  if (kind === "producthunt_post") {
    return `ph:post:${metadata.slug}`;
  }
  if (kind === "producthunt_comment") {
    return `ph:c:${metadata.slug}:${metadata.comment_id}`;
  }
  if (kind === "appstore_review") {
    return `as:${metadata.app_id}:${metadata.review_id ?? url}`;
  }
  if (kind === "googleplay_review") {
    return `gp:${metadata.package_id}:${metadata.review_id ?? url}`;
  }
  if (kind === "googleplay_app_meta") {
    return `gp:meta:${metadata.package_id}`;
  }
  if (kind === "twitter_tweet") {
    return `tw:${metadata.tweet_id}`;
  }
  if (kind === "linkedin_post") {
    return `li:${url ?? metadata.path}`;
  }
  if (kind === "zhihu_answer") {
    return `zhihu:a:${metadata.question_id ?? ""}:${metadata.resource_id}`;
  }
  if (kind === "zhihu_openapi_item") {
    return `zhihu:oa:${metadata.resource_id}:${metadata.index ?? 0}`;
  }
  if (kind === "zhihu_primary" || kind === "zhihu_snippet") {
    return `zhihu:${metadata.zhihu_kind}:${metadata.resource_id}:${metadata.index ?? 0}`;
  }
  if (kind === "xhs_note" || kind === "xhs_snippet") {
    return `xhs:${metadata.note_id}:${metadata.index ?? 0}`;
  }
  if (kind === "g2_primary" || kind === "g2_review") {
    return `g2:${metadata.slug}:${metadata.index ?? url}`;
  }
  if (kind === "capterra_primary" || kind === "capterra_review") {
    return `capterra:${metadata.slug}:${metadata.index ?? url}`;
  }
  if (kind === "chromestore_primary" || kind === "chromestore_review") {
    return `cws:${metadata.extension_id}:${metadata.index ?? url}`;
  }
  if (kind === "indiehackers_primary" || kind === "indiehackers_snippet") {
    return `ih:${metadata.slug}:${metadata.index ?? url}`;
  }
  if (kind === "hackernews_story") {
    return `hn:story:${metadata.story_id}`;
  }
  if (kind === "hackernews_comment") {
    return `hn:c:${metadata.comment_id}`;
  }
  if (url) return `url:${url}`;
  return "";
}

export function filterNewSiteComments(
  existing: { metadata: Record<string, unknown>; url: string | null }[],
  incoming: SiteAdapterComment[]
) {
  const keys = new Set(
    existing
      .map((c) => siteCommentDedupeKey(c.metadata, c.url))
      .filter(Boolean)
  );
  const comments = incoming.filter((c) => {
    const key = siteCommentDedupeKey(c.metadata, c.url);
    if (!key || keys.has(key)) return false;
    keys.add(key);
    return true;
  });
  return {
    comments,
    skipped: incoming.length - comments.length,
  };
}
