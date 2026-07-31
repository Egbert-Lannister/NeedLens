import { readFileSync, existsSync } from "fs";
import path from "path";

const envPath = path.join(process.cwd(), ".env");
if (existsSync(envPath)) {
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

const token = process.env.PRODUCTHUNT_TOKEN?.trim();
const res = await fetch("https://api.producthunt.com/v2/api/graphql", {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    Authorization: `Bearer ${token}`,
  },
  body: JSON.stringify({
    query: `query($slug:String!){
      post(slug:$slug){
        id name commentsCount
        comments(first:10){ totalCount edges{ node{ id body } } }
      }
    }`,
    variables: { slug: "cursor" },
  }),
});
const j = await res.json();
console.log(
  JSON.stringify(
    {
      status: res.status,
      commentsCount: j.data?.post?.commentsCount,
      totalCount: j.data?.post?.comments?.totalCount,
      edges: j.data?.post?.comments?.edges?.length ?? 0,
      errors: j.errors ?? null,
      sample: j.data?.post?.comments?.edges?.[0]?.node?.body?.slice(0, 100) ?? null,
    },
    null,
    2
  )
);
