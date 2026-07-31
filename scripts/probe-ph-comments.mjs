/**
 * Probe whether Product Hunt developer tokens can read comments.
 */
import { readFileSync, existsSync } from "fs";
import path from "path";

function loadDotEnv() {
  const envPath = path.join(process.cwd(), ".env");
  if (!existsSync(envPath)) return;
  for (const line of readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    const i = t.indexOf("=");
    if (i <= 0) continue;
    const k = t.slice(0, i).trim();
    let v = t.slice(i + 1).trim();
    if (
      (v.startsWith('"') && v.endsWith('"')) ||
      (v.startsWith("'") && v.endsWith("'"))
    ) {
      v = v.slice(1, -1);
    }
    if (!process.env[k]) process.env[k] = v;
  }
}

loadDotEnv();

const token = process.env.PRODUCTHUNT_TOKEN?.trim();
if (!token) {
  console.error("PRODUCTHUNT_TOKEN missing");
  process.exit(1);
}

async function gql(query, variables) {
  const res = await fetch("https://api.producthunt.com/v2/api/graphql", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
      "User-Agent": "Need2CodeProbe/0.4",
    },
    body: JSON.stringify({ query, variables }),
  });
  const json = await res.json();
  return { status: res.status, json };
}

// 1) Recent featured posts with comment counts
const featured = await gql(
  `query {
    posts(first: 10, order: RANKING) {
      edges {
        node {
          id
          slug
          name
          commentsCount
          votesCount
        }
      }
    }
  }`
);

const posts =
  featured.json?.data?.posts?.edges?.map((e) => e.node).filter(Boolean) ?? [];

// Prefer posts that claim commentsCount > 0; also keep a few zeros for contrast
const withComments = posts.filter((p) => (p.commentsCount ?? 0) > 0).slice(0, 3);
const targets = withComments.length
  ? withComments
  : posts.slice(0, 3);

const commentQuery = `query($id: ID, $slug: String) {
  post(id: $id, slug: $slug) {
    id
    slug
    name
    commentsCount
    comments(first: 5) {
      totalCount
      edges {
        node {
          id
          body
          createdAt
          votesCount
          user { id name username }
        }
      }
    }
  }
}`;

const details = [];
for (const p of targets) {
  const bySlug = await gql(commentQuery, { slug: p.slug, id: null });
  const byId = await gql(commentQuery, { id: p.id, slug: null });
  details.push({
    target: {
      id: p.id,
      slug: p.slug,
      name: p.name,
      listed_commentsCount: p.commentsCount,
    },
    bySlug: {
      status: bySlug.status,
      errors: bySlug.json?.errors ?? null,
      commentsCount: bySlug.json?.data?.post?.commentsCount,
      totalCount: bySlug.json?.data?.post?.comments?.totalCount,
      edges: bySlug.json?.data?.post?.comments?.edges?.length ?? 0,
      firstBody:
        bySlug.json?.data?.post?.comments?.edges?.[0]?.node?.body?.slice(0, 120) ??
        null,
      firstUser:
        bySlug.json?.data?.post?.comments?.edges?.[0]?.node?.user ?? null,
    },
    byId: {
      status: byId.status,
      errors: byId.json?.errors ?? null,
      commentsCount: byId.json?.data?.post?.commentsCount,
      totalCount: byId.json?.data?.post?.comments?.totalCount,
      edges: byId.json?.data?.post?.comments?.edges?.length ?? 0,
      firstBody:
        byId.json?.data?.post?.comments?.edges?.[0]?.node?.body?.slice(0, 120) ??
        null,
      firstUser: byId.json?.data?.post?.comments?.edges?.[0]?.node?.user ?? null,
    },
  });
}

// Also re-check the original "cursor" slug
const cursor = await gql(commentQuery, { slug: "cursor", id: null });

console.log(
  JSON.stringify(
    {
      featured_list_errors: featured.json?.errors ?? null,
      featured_sample: posts.slice(0, 5).map((p) => ({
        slug: p.slug,
        name: p.name,
        commentsCount: p.commentsCount,
        votesCount: p.votesCount,
      })),
      posts_with_comments_in_list: posts.filter((p) => (p.commentsCount ?? 0) > 0)
        .length,
      detail_probes: details,
      cursor_slug: {
        errors: cursor.json?.errors ?? null,
        commentsCount: cursor.json?.data?.post?.commentsCount,
        totalCount: cursor.json?.data?.post?.comments?.totalCount,
        edges: cursor.json?.data?.post?.comments?.edges?.length ?? 0,
        name: cursor.json?.data?.post?.name,
        id: cursor.json?.data?.post?.id,
      },
    },
    null,
    2
  )
);
