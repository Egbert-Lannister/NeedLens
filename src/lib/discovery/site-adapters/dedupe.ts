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
  if (kind === "twitter_tweet") {
    return `tw:${metadata.tweet_id}`;
  }
  if (kind === "linkedin_post") {
    return `li:${url ?? metadata.path}`;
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
