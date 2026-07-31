import type { DetectedSiteUrl, SiteAdapterComment, SiteAdapterImport } from "./types";
import { htmlToPlain } from "./html-utils";

type PhComment = {
  id?: string | number;
  body?: string;
  text?: string;
  createdAt?: string;
  user?: { name?: string; username?: string };
  votesCount?: number;
};

type PhGraphqlPost = {
  id?: string;
  name?: string;
  tagline?: string;
  description?: string;
  url?: string;
  website?: string;
  votesCount?: number;
  comments?: {
    edges?: Array<{
      node?: {
        id?: string;
        body?: string;
        createdAt?: string;
        votesCount?: number;
        user?: { name?: string; username?: string } | null;
      };
    }>;
  };
};

function productHuntToken() {
  return (
    process.env.PRODUCTHUNT_TOKEN?.trim() ||
    process.env.PRODUCTHUNT_API_TOKEN?.trim() ||
    process.env.PRODUCT_HUNT_TOKEN?.trim() ||
    null
  );
}

async function importViaGraphql(
  detected: Extract<DetectedSiteUrl, { site: "producthunt" }>,
  token: string
): Promise<SiteAdapterImport> {
  const query = `
    query PostBySlug($slug: String!) {
      post(slug: $slug) {
        id
        name
        tagline
        description
        url
        website
        votesCount
        comments(first: 40) {
          edges {
            node {
              id
              body
              createdAt
              votesCount
              user {
                name
                username
              }
            }
          }
        }
      }
    }
  `;

  const res = await fetch("https://api.producthunt.com/v2/api/graphql", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      Authorization: `Bearer ${token}`,
      "User-Agent": "Need2CodeBot/0.4 (+https://github.com/Egbert-Lannister/NeedLens)",
    },
    body: JSON.stringify({
      query,
      variables: { slug: detected.slug },
    }),
  });

  const raw = await res.text();
  if (!res.ok) {
    throw new Error(
      `Product Hunt GraphQL failed (${res.status}): ${raw.slice(0, 240)}`
    );
  }

  let json: {
    data?: { post?: PhGraphqlPost | null };
    errors?: Array<{ message?: string }>;
  };
  try {
    json = JSON.parse(raw) as typeof json;
  } catch {
    throw new Error(`Product Hunt GraphQL returned non-JSON: ${raw.slice(0, 200)}`);
  }

  if (json.errors?.length) {
    throw new Error(
      `Product Hunt GraphQL error: ${json.errors.map((e) => e.message).join("; ")}`
    );
  }

  const post = json.data?.post;
  if (!post?.id) {
    throw new Error(
      `Product Hunt API found no post for slug="${detected.slug}". Use a /posts/{slug} launch URL.`
    );
  }

  const title = String(post.name ?? detected.slug);
  const description = String(post.description ?? post.tagline ?? "").trim();
  const canonicalUrl =
    post.url ||
    detected.url ||
    `https://www.producthunt.com/posts/${detected.slug}`;

  const comments: SiteAdapterComment[] = [
    {
      content: `# ${title}\n\n${description || post.tagline || ""}`.trim(),
      author: null,
      url: canonicalUrl,
      publishedAt: null,
      rating: typeof post.votesCount === "number" ? post.votesCount : null,
      metadata: {
        kind: "producthunt_post",
        slug: detected.slug,
        ph_kind: detected.kind,
        ph_id: post.id,
        via: "graphql",
      },
    },
  ];

  for (const edge of post.comments?.edges ?? []) {
    const node = edge?.node;
    if (!node?.id || !node.body?.trim()) continue;
    comments.push({
      content: node.body.trim().slice(0, 6000),
      author: node.user?.name || node.user?.username || null,
      url: canonicalUrl,
      publishedAt: node.createdAt ? new Date(node.createdAt) : null,
      rating: typeof node.votesCount === "number" ? node.votesCount : null,
      metadata: {
        kind: "producthunt_comment",
        slug: detected.slug,
        comment_id: node.id,
        votes: node.votesCount ?? null,
        via: "graphql",
      },
    });
  }

  return {
    site: "producthunt",
    sourceType: "producthunt",
    sourceName: `Product Hunt · ${title}`.slice(0, 120),
    description: `Structured import via Product Hunt GraphQL API (${detected.kind}/${detected.slug})`,
    title,
    canonicalUrl,
    comments,
  };
}

function collectComments(node: unknown, out: PhComment[], depth = 0) {
  if (!node || out.length >= 50) return;
  if (Array.isArray(node)) {
    for (const item of node) collectComments(item, out, depth);
    return;
  }
  if (typeof node !== "object") return;
  const obj = node as Record<string, unknown>;

  const body = obj.body ?? obj.text ?? obj.content;
  const id = obj.id ?? obj.commentId;
  if (typeof body === "string" && body.trim() && id != null) {
    out.push({
      id: id as string | number,
      body: body as string,
      createdAt: typeof obj.createdAt === "string" ? obj.createdAt : undefined,
      votesCount:
        typeof obj.votesCount === "number"
          ? obj.votesCount
          : typeof obj.votes_count === "number"
            ? (obj.votes_count as number)
            : undefined,
      user:
        typeof obj.user === "object" && obj.user
          ? (obj.user as PhComment["user"])
          : typeof obj.author === "object" && obj.author
            ? (obj.author as PhComment["user"])
            : undefined,
    });
  }

  for (const value of Object.values(obj)) {
    if (value && typeof value === "object") {
      collectComments(value, out, depth + 1);
    }
  }
}

function extractNextData(html: string): unknown | null {
  const match = html.match(
    /<script[^>]+id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i
  );
  if (!match?.[1]) return null;
  try {
    return JSON.parse(match[1]);
  } catch {
    return null;
  }
}

function pickTitle(nextData: unknown, slug: string) {
  const raw = JSON.stringify(nextData);
  const nameMatch = raw.match(/"name"\s*:\s*"([^"]{3,120})"/);
  if (nameMatch) return nameMatch[1];
  const titleMatch = raw.match(/"title"\s*:\s*"([^"]{3,120})"/);
  if (titleMatch) return titleMatch[1];
  return slug.replace(/-/g, " ");
}

function pickDescription(nextData: unknown) {
  const raw = JSON.stringify(nextData);
  const tagline = raw.match(/"tagline"\s*:\s*"([^"]{10,300})"/);
  if (tagline) return tagline[1];
  const desc = raw.match(/"description"\s*:\s*"([^"]{10,500})"/);
  if (desc) return desc[1];
  return "";
}

async function importViaHtml(
  detected: Extract<DetectedSiteUrl, { site: "producthunt" }>
): Promise<SiteAdapterImport> {
  const canonicalUrl =
    detected.kind === "posts"
      ? `https://www.producthunt.com/posts/${detected.slug}`
      : `https://www.producthunt.com/products/${detected.slug}`;

  const res = await fetch(canonicalUrl, {
    headers: {
      Accept: "text/html,application/xhtml+xml",
      "User-Agent":
        "Mozilla/5.0 (compatible; Need2CodeBot/0.4; +https://github.com/Egbert-Lannister/NeedLens)",
    },
    redirect: "follow",
  });

  const html = await res.text();
  if (!res.ok || /Just a moment|cf-browser-verification|cloudflare/i.test(html)) {
    throw new Error(
      `Product Hunt HTML blocked (${res.status}). Set PRODUCTHUNT_TOKEN in .env for GraphQL API.`
    );
  }

  const nextData = extractNextData(html);
  if (!nextData) {
    throw new Error(
      "Product Hunt page had no structured __NEXT_DATA__. Set PRODUCTHUNT_TOKEN instead."
    );
  }

  const title = pickTitle(nextData, detected.slug);
  const description = pickDescription(nextData);
  const found: PhComment[] = [];
  collectComments(nextData, found);

  const seen = new Set<string>();
  const unique = found.filter((c) => {
    const key = String(c.id);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  const comments: SiteAdapterComment[] = [
    {
      content: `# ${title}\n\n${description || htmlToPlain(description)}`.trim(),
      author: null,
      url: canonicalUrl,
      publishedAt: null,
      rating: null,
      metadata: {
        kind: "producthunt_post",
        slug: detected.slug,
        ph_kind: detected.kind,
        via: "html",
      },
    },
  ];

  for (const item of unique.slice(0, 40)) {
    const body = String(item.body ?? item.text ?? "").trim();
    if (!body) continue;
    comments.push({
      content: body.slice(0, 6000),
      author: item.user?.name || item.user?.username || null,
      url: canonicalUrl,
      publishedAt: item.createdAt ? new Date(item.createdAt) : null,
      rating: typeof item.votesCount === "number" ? item.votesCount : null,
      metadata: {
        kind: "producthunt_comment",
        slug: detected.slug,
        comment_id: item.id,
        votes: item.votesCount ?? null,
        via: "html",
      },
    });
  }

  if (comments.length <= 1 && !description) {
    throw new Error("Product Hunt structured parse found no comments or description");
  }

  return {
    site: "producthunt",
    sourceType: "producthunt",
    sourceName: `Product Hunt · ${title}`.slice(0, 120),
    description: `Structured import from Product Hunt HTML (${detected.kind}/${detected.slug})`,
    title,
    canonicalUrl,
    comments,
  };
}

export async function importProductHunt(
  detected: Extract<DetectedSiteUrl, { site: "producthunt" }>
): Promise<SiteAdapterImport> {
  const token = productHuntToken();
  if (token) {
    return importViaGraphql(detected, token);
  }
  return importViaHtml(detected);
}
