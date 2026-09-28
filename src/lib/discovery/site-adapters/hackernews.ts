import type { DetectedSiteUrl, SiteAdapterComment, SiteAdapterImport } from "./types";
import { adapterFetch } from "./request-context";
import { unixToDate } from "./html-utils";

/**
 * Hacker News via official Firebase API (no API key).
 * https://github.com/HackerNews/API
 */

type HnItem = {
  id?: number;
  type?: string;
  by?: string;
  time?: number;
  text?: string;
  title?: string;
  url?: string;
  score?: number;
  descendants?: number;
  kids?: number[];
  deleted?: boolean;
  dead?: boolean;
  parent?: number;
};

const MAX_COMMENTS = 40;
const MAX_DEPTH = 3;
const UA = "Need2CodeBot/0.5 (+https://github.com/Egbert-Lannister/NeedLens)";

function stripHnHtml(html: string) {
  return html
    .replace(/<p>/gi, "\n\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

async function fetchHnItem(id: number): Promise<HnItem | null> {
  const res = await adapterFetch(
    `https://hacker-news.firebaseio.com/v0/item/${id}.json`,
    {
      headers: { Accept: "application/json", "User-Agent": UA },
    }
  );
  if (!res.ok) {
    throw new Error(`Hacker News API failed (${res.status}) for item ${id}`);
  }
  return (await res.json()) as HnItem | null;
}

async function collectComments(
  kidIds: number[] | undefined,
  out: SiteAdapterComment[],
  depth: number,
  storyId: number
) {
  if (!kidIds?.length || depth > MAX_DEPTH || out.length >= MAX_COMMENTS) return;

  for (const kidId of kidIds) {
    if (out.length >= MAX_COMMENTS) break;
    let item: HnItem | null;
    try {
      item = await fetchHnItem(kidId);
    } catch {
      continue;
    }
    if (!item || item.deleted || item.dead) continue;

    if (item.type === "comment") {
      const text = stripHnHtml(String(item.text ?? ""));
      if (text) {
        out.push({
          content: `${depth > 0 ? `(reply depth ${depth}) ` : ""}${text}`.slice(
            0,
            6000
          ),
          author: item.by ?? null,
          url: `https://news.ycombinator.com/item?id=${item.id}`,
          publishedAt: unixToDate(item.time),
          rating: null,
          metadata: {
            kind: "hackernews_comment",
            story_id: storyId,
            comment_id: item.id,
            parent_id: item.parent ?? null,
            depth,
          },
        });
      }
      if (item.kids?.length) {
        await collectComments(item.kids, out, depth + 1, storyId);
      }
    } else if (item.kids?.length) {
      await collectComments(item.kids, out, depth, storyId);
    }
  }
}

export async function importHackerNews(
  detected: Extract<DetectedSiteUrl, { site: "hackernews" }>
): Promise<SiteAdapterImport> {
  const item = await fetchHnItem(detected.itemId);
  if (!item?.id) {
    throw new Error(`Hacker News item ${detected.itemId} not found`);
  }
  if (item.deleted || item.dead) {
    throw new Error(`Hacker News item ${detected.itemId} is deleted or dead`);
  }

  const type = item.type ?? "story";
  const title =
    item.title?.trim() ||
    (type === "comment"
      ? `HN comment ${item.id}`
      : `HN item ${item.id}`);
  const canonicalUrl = `https://news.ycombinator.com/item?id=${item.id}`;
  const comments: SiteAdapterComment[] = [];

  if (type === "comment") {
    const text = stripHnHtml(String(item.text ?? ""));
    if (!text) {
      throw new Error("Hacker News comment has no text");
    }
    comments.push({
      content: text.slice(0, 6000),
      author: item.by ?? null,
      url: canonicalUrl,
      publishedAt: unixToDate(item.time),
      rating: null,
      metadata: {
        kind: "hackernews_comment",
        story_id: item.parent ?? item.id,
        comment_id: item.id,
        parent_id: item.parent ?? null,
        depth: 0,
      },
    });
  } else {
    const bodyParts = [
      `# ${title}`,
      item.url ? `Link: ${item.url}` : null,
      item.text ? stripHnHtml(item.text) : null,
      typeof item.score === "number" ? `Score: ${item.score}` : null,
    ].filter(Boolean);
    comments.push({
      content: bodyParts.join("\n\n").slice(0, 6000),
      author: item.by ?? null,
      url: canonicalUrl,
      publishedAt: unixToDate(item.time),
      rating: null,
      metadata: {
        kind: "hackernews_story",
        story_id: item.id,
        hn_type: type,
        external_url: item.url ?? null,
        score: item.score ?? null,
        descendants: item.descendants ?? null,
      },
    });
    await collectComments(item.kids, comments, 1, item.id);
  }

  if (comments.length === 0) {
    throw new Error("Hacker News adapter returned no records");
  }

  return {
    site: "hackernews",
    sourceType: "hackernews",
    sourceName: `HN · ${title}`.slice(0, 120),
    description: "Imported from Hacker News (official Firebase API)",
    title,
    canonicalUrl,
    comments,
  };
}
