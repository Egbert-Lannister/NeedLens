import type { DetectedSiteUrl, SiteAdapterComment, SiteAdapterImport } from "./types";
import { adapterFetch } from "./request-context";
import { unixToDate } from "./html-utils";

type RedditThing = {
  kind?: string;
  data?: {
    id?: string;
    name?: string;
    parent_id?: string;
    title?: string;
    selftext?: string;
    body?: string;
    author?: string;
    score?: number;
    created_utc?: number;
    permalink?: string;
    subreddit?: string;
    ups?: number;
    replies?: RedditListing | string;
    children?: RedditThing[];
  };
};

type RedditListing = {
  kind?: string;
  data?: {
    children?: RedditThing[];
  };
};

const MAX_COMMENTS = 40;

function absoluteRedditUrl(permalink: string | undefined, fallback: string) {
  if (!permalink) return fallback;
  if (permalink.startsWith("http")) return permalink;
  return `https://www.reddit.com${permalink}`;
}

function flattenComments(
  node: RedditThing | RedditListing | string | undefined,
  postId: string,
  subreddit: string | null,
  out: SiteAdapterComment[],
  depth = 0
) {
  if (!node || typeof node === "string" || out.length >= MAX_COMMENTS) return;

  const children =
    "data" in node && node.data?.children
      ? node.data.children
      : node.kind === "t1" && node.data
        ? [node]
        : [];

  for (const child of children) {
    if (out.length >= MAX_COMMENTS) break;
    if (child.kind === "more") continue;
    const data = child.data as RedditThing["data"] | undefined;
    if (child.kind !== "t1" || !data?.id) {
      if (data?.replies) {
        flattenComments(data.replies, postId, subreddit, out, depth);
      }
      continue;
    }
    const body = String(data.body ?? "").trim();
    if (!body || body === "[deleted]" || body === "[removed]") {
      if (data.replies) {
        flattenComments(data.replies, postId, subreddit, out, depth + 1);
      }
      continue;
    }
    const permalink = absoluteRedditUrl(
      data.permalink,
      `https://www.reddit.com/comments/${postId}/_/${data.id}/`
    );
    out.push({
      content: `${depth > 0 ? `(reply depth ${depth}) ` : ""}${body}`.slice(0, 6000),
      author: data.author && data.author !== "[deleted]"
        ? data.author
        : null,
      url: permalink,
      publishedAt: unixToDate(data.created_utc),
      rating: null,
      metadata: {
        kind: "reddit_comment",
        comment_id: data.id,
        parent_id: data.parent_id || postId,
        reddit_comment_id: data.id,
        depth,
        score:
          typeof data.score === "number"
            ? data.score
            : typeof data.ups === "number"
              ? data.ups
              : null,
      },
    });
    if (data.replies) {
      flattenComments(data.replies, postId, subreddit, out, depth + 1);
    }
  }
}

async function fetchRedditJson(detected: Extract<DetectedSiteUrl, { site: "reddit" }>) {
  const paths = detected.subreddit
    ? [
        `https://www.reddit.com/r/${detected.subreddit}/comments/${detected.postId}.json?raw_json=1`,
        `https://old.reddit.com/r/${detected.subreddit}/comments/${detected.postId}.json?raw_json=1`,
      ]
    : [
        `https://www.reddit.com/comments/${detected.postId}.json?raw_json=1`,
        `https://old.reddit.com/comments/${detected.postId}.json?raw_json=1`,
      ];

  const errors: string[] = [];
  for (const jsonUrl of paths) {
    try {
      const res = await adapterFetch(jsonUrl, {
        headers: {
          Accept: "application/json",
          "User-Agent":
            "Need2CodeBot/0.4 (research validation; +https://github.com/Egbert-Lannister/NeedLens)",
        },
      });
      if (!res.ok) {
        errors.push(`${jsonUrl} → HTTP ${res.status}`);
        continue;
      }
      return (await res.json()) as RedditListing[];
    } catch (error) {
      errors.push(
        `${jsonUrl} → ${error instanceof Error ? error.message : "fetch failed"}`
      );
    }
  }
  throw new Error(
    `Reddit unreachable from this host (${errors.join("; ")}). Try again later or import the thread URL manually as text.`
  );
}

export async function importReddit(
  detected: Extract<DetectedSiteUrl, { site: "reddit" }>
): Promise<SiteAdapterImport> {
  const payload = await fetchRedditJson(detected);
  const postListing = payload[0];
  const commentsListing = payload[1];
  const post = postListing?.data?.children?.[0]?.data;
  if (!post?.id) {
    throw new Error("Reddit post not found or blocked");
  }

  const subreddit = post.subreddit ?? detected.subreddit;
  const title = String(post.title ?? `Reddit post ${detected.postId}`);
  const canonicalUrl = absoluteRedditUrl(
    post.permalink,
    `https://www.reddit.com/comments/${detected.postId}/`
  );
  const selftext = String(post.selftext ?? "").trim();

  const comments: SiteAdapterComment[] = [
    {
      content: `# ${title}\n\nr/${subreddit ?? "reddit"}\n\n${selftext || "(link/image post — no self text)"}`.slice(
        0,
        6000
      ),
      author: post.author && post.author !== "[deleted]" ? post.author : null,
      url: canonicalUrl,
      publishedAt: unixToDate(post.created_utc),
      rating: null,
      metadata: {
        kind: "reddit_post",
        post_id: post.id,
        subreddit,
        score: post.score ?? null,
      },
    },
  ];

  flattenComments(commentsListing, post.id, subreddit ?? null, comments);

  return {
    site: "reddit",
    sourceType: "reddit",
    sourceName: `Reddit · r/${subreddit ?? "unknown"} · ${title}`.slice(0, 120),
    description: `Structured import from Reddit post ${post.id}`,
    title,
    canonicalUrl,
    comments,
  };
}
