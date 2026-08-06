import { readFileSync, writeFileSync } from "fs";

const path = ".env";
let t = readFileSync(path, "utf8");
const before = t;
t = t.replace(/^(XHS_COOKIE)=(.*)$/m, (_m, k, raw) => {
  let v = String(raw).trim();
  if (
    (v.startsWith('"') && v.endsWith('"')) ||
    (v.startsWith("'") && v.endsWith("'"))
  ) {
    v = v.slice(1, -1);
  }
  // common paste artifact: leading quote before gid=
  while (v.startsWith('"') || v.startsWith("'")) v = v.slice(1);
  while (v.endsWith('"') || v.endsWith("'")) v = v.slice(0, -1);
  return `${k}=${v}`;
});
if (t !== before) writeFileSync(path, t, "utf8");

const line = t.split(/\r?\n/).find((l) => l.startsWith("XHS_COOKIE=")) || "";
const c = line.slice("XHS_COOKIE=".length);
const names = c
  .split(";")
  .map((x) => x.trim().split("=")[0])
  .filter(Boolean);
console.log(
  JSON.stringify({
    changed: t !== before,
    cookieLen: c.length,
    firstName: names[0] || null,
    hasWebSession: names.includes("web_session"),
    count: names.length,
  })
);
