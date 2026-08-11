import { readFileSync } from "fs";
const raw = readFileSync(".env", "utf8");
for (const k of [
  "ZHIHU_ACCESS_SECRET",
  "ZHIHU_OPENAPI_SECRET",
  "ZHIHU_API_KEY",
  "ZHIHU_COOKIE",
]) {
  const m = raw.match(new RegExp(`^${k}=(.*)$`, "m"));
  const v = (m?.[1] || "").trim().replace(/^["']|["']$/g, "");
  console.log(
    JSON.stringify({ key: k, set: Boolean(v), len: v.length })
  );
}
