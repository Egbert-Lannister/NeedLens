/** Local-only engineering sample: register a real homepage anchor, then collect that exact note.
 * Never a fallback for a requested URL or research evidence. No model calls or database writes.
 */
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { parseEnv } from "node:util";
import { createHash, randomUUID } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sha = value => createHash("sha256").update(value).digest("hex");
const canonical = value => { const url = new URL(value); url.search = ""; url.hash = ""; return url.href; };
try {
  if (process.argv.length !== 3 || process.argv[2] !== "--execute-authorized") throw Error("EXPLICIT_LOCAL_PROBE_REQUIRED");
  const env = parseEnv(await readFile(path.join(root, ".env.local"), "utf8"));
  if (env.BROWSER_SIDECAR_URL !== "http://127.0.0.1:8765" || env.BROWSER_SIDECAR_TOKEN?.length < 24 || !env.BROWSER_COOKIE_OWNER_ID) throw Error("LOCAL_OWNER_CONFIGURATION_REQUIRED");
  const base = env.BROWSER_SIDECAR_URL, identity = { sourceId: "xiaohongshu", userId: env.BROWSER_COOKIE_OWNER_ID };
  const request = async (endpoint, body) => {
    const res = await fetch(new URL(endpoint, base), { method: "POST", headers: { Authorization: `Bearer ${env.BROWSER_SIDECAR_TOKEN}`, "Content-Type": "application/json" }, body: JSON.stringify({ ...identity, ...body }), signal: AbortSignal.timeout(45_000) });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      console.log(JSON.stringify({ endpoint, httpStatus: res.status, localServiceReason: typeof data.error === "string" ? data.error : "Operation rejected", credentialsLogged: false }));
      throw Error("LOCAL_COLLECTION_OPERATION_REJECTED");
    }
    return data;
  };
  const startedAt = new Date().toISOString();
  const folder = path.join(root, "prisma/backups/verification/source-access-v07", `xhs-collection-${startedAt.replace(/[:.]/g, "-")}-${randomUUID().slice(0, 8)}`);
  await mkdir(folder, { recursive: true });
  const save = (name, data) => writeFile(path.join(folder, name), JSON.stringify(data, null, 2) + "\n", { flag: "wx" });
  const page = await request("/fetch", { url: "https://www.xiaohongshu.com/explore", waitMs: 5000 });
  // Only actual DOM anchors, not embedded API state, fabricated IDs or a feed fallback.
  const html = String(page.html || "").replace(/<(script|style|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "").replace(/<!--[\s\S]*?-->/g, "");
  const candidates = [];
  for (const anchor of html.matchAll(/<a\b[^>]*\bhref\s*=\s*(["'])(.*?)\1[^>]*>/gi)) {
    try {
      const url = new URL(anchor[2].replace(/&amp;/g, "&"), "https://www.xiaohongshu.com");
      if (url.protocol === "https:" && url.hostname === "www.xiaohongshu.com" && /^\/explore\/[a-f0-9]{24}$/i.test(url.pathname) && !candidates.includes(url.href)) candidates.push(url.href);
    } catch { /* Ignore malformed anchors. */ }
  }
  // A real share parameter belongs to its observed link. Never invent it or
  // switch to another note after /collect rejects this registered identity.
  const target = candidates.find(value => new URL(value).searchParams.has("xsec_token")) || candidates[0];
  const registration = { startedAt, source: "authenticated_homepage_dom_anchor", candidates: candidates.length,
    target: target ? canonical(target) : null, originalUrlSha256: target ? sha(target) : null, shareParameterPresent: Boolean(target && new URL(target).searchParams.has("xsec_token")),
    scope: "Explicit engineering sample only, unrelated to benchmark questions; private-by-default, no sharing or model egress.",
    discovery: "homepage_anchor_sample_not_keyword_search", homepageHtmlSaved: false, shareQuerySaved: false };
  await save("target-registration.json", registration);
  if (!target) throw Error("NO_REGISTERABLE_NOTE_ANCHOR");
  const noteId = new URL(target).pathname.split("/").at(-1), summaries = [], seen = new Set(); let cursor;
  for (let batch = 1; batch <= 6; batch++) {
    const result = await request("/collect", { url: target, kind: batch === 1 ? "extract" : "replies", ...(cursor ? { cursor } : {}) });
    const evidence = (result.evidence || []).map(item => ({ ...item,
      url: item.url ? canonical(item.url) : undefined, canonicalUrl: item.canonicalUrl ? canonical(item.canonicalUrl) : undefined,
      metadata: { ...item.metadata, ...(item.metadata?.requestedUrl ? { requestedUrl: canonical(item.metadata.requestedUrl) } : {}), acceptanceOnly: true, sharingAuthorized: false } }));
    if (result.url && !new URL(result.url).pathname.includes(noteId)) throw Error("REGISTERED_NOTE_IDENTITY_CHANGED");
    let newRecords = 0;
    for (const item of evidence) { if (!seen.has(item.externalId)) newRecords++; seen.add(item.externalId); }
    const safe = { batch, checkedAt: new Date().toISOString(), status: result.status, url: result.url ? canonical(result.url) : null, evidence,
      coverage: result.coverage, scrollGeometry: result.scrollGeometry || null, consumedCursor: cursor || null, continuation: result.continuation || null, privateByDefault: true, modelCalls: 0 };
    await save(`batch-${batch}.json`, safe);
    summaries.push({ batch, status: result.status, records: evidence.length, newRecords, bodies: evidence.filter(x => !x.parentId).length,
      replies: evidence.filter(x => x.parentId).length, coverage: result.coverage, scrollGeometry: result.scrollGeometry || null, consumedRegisteredCursor: Boolean(cursor), hasContinuation: Boolean(result.continuation) });
    if (["blocked", "needs_login", "access_denied"].includes(result.status)) break;
    cursor = result.continuation;
    if (!cursor) break;
  }
  const result = { ...registration, finishedAt: new Date().toISOString(), summaries, modelCalls: 0, databaseWrites: 0,
    accepted: false, acceptanceNote: "Counts are actual local observations, not full-source or semantic acceptance.", artifact: path.relative(root, folder) };
  await save("summary.json", result); console.log(JSON.stringify(result));
} catch (error) {
  console.error(JSON.stringify({ ok: false, code: /^[A-Z_]+$/.test(error.message || "") ? error.message : "LOCAL_COLLECTION_PROBE_FAILED" })); process.exitCode = 1;
}
