/** Explicitly gated public-source acceptance. No model calls, no production DB. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const BASE = path.join(ROOT, "prisma/backups/verification/source-depth-v07");
export const TARGETS = [
  { id: "appstore-notion", sourceId: "appstore", url: "https://apps.apple.com/us/app/notion-notes-tasks-ai/id1232780281", language: "en", region: "us", basis: "docs/source-probes-v07/latest.json; last review feed empty, not a capability pass" },
  { id: "appstore-instapaper", sourceId: "appstore", url: "https://apps.apple.com/us/app/instapaper/id288545208", language: "en", region: "us", basis: "R5 consumer saved public product description; review pagination unverified" },
  { id: "appstore-cubox", sourceId: "appstore", url: "https://apps.apple.com/us/app/cubox-ai-read-it-later-app/id1113361350", language: "en", region: "us", basis: "R5 consumer saved public product description; review pagination unverified" },
  { id: "hn-body", sourceId: "hackernews", url: "https://news.ycombinator.com/item?id=41648918", language: "en", basis: "R5 specific saved HN original body; reply traversal unverified for this target" },
  { id: "v2ex-replies", sourceId: "v2ex", url: "https://www.v2ex.com/t/1106847", language: "zh", basis: "Prior real public probe returned 137 replies in one batch; multiple nonempty reply pages still unverified" },
  { id: "github-edit-observation", sourceId: "github", url: "https://github.com/microsoft/TypeScript/issues/9998", language: "en", basis: "Prior real public body/comment probe; repeated read does not guarantee a natural content edit" },
];
export const sha = value => createHash("sha256").update(value).digest("hex");
export function batchPath(batch) {
  assert(/^[a-z0-9][a-z0-9-]{0,100}$/.test(batch || ""), "INVALID_BATCH");
  const folder = path.join(BASE, batch);
  if (existsSync(folder)) assert.equal(realpathSync(folder).toLowerCase(), folder.toLowerCase(), "PATH_ALIAS_FORBIDDEN");
  return folder;
}
export function codeHash() {
  const files = [];
  const walk = directory => { for (const entry of readdirSync(path.join(ROOT, directory), { withFileTypes: true })) { const name = path.posix.join(directory, entry.name); if (entry.isSymbolicLink()) throw Error("SOURCE_SYMLINK_FORBIDDEN"); if (entry.isDirectory()) walk(name); else files.push(name); } };
  walk("src"); walk("prisma/migrations");
  files.push("prisma/schema.prisma", "package-lock.json");
  for (const name of readdirSync(path.join(ROOT, "scripts"))) if (name.startsWith("source-depth-acceptance-v07.")) files.push(`scripts/${name}`);
  return sha(JSON.stringify(files.sort().map(name => [name, sha(readFileSync(path.join(ROOT, name)))])));
}
export function publicRequestAllowed(raw, method = "GET") {
  const u = new URL(raw);
  if (method.toUpperCase() !== "GET" || u.protocol !== "https:" || u.username || u.password) return false;
  if (u.hostname === "itunes.apple.com") {
    const appIds = TARGETS.filter(t => t.sourceId === "appstore").map(t => new URL(t.url).pathname.match(/id(\d+)/)[1]);
    if (u.pathname === "/lookup") return appIds.includes(u.searchParams.get("id")) && u.searchParams.get("country") === "us";
    return /^\/us\/rss\/customerreviews\//.test(u.pathname) && appIds.some(id => u.pathname.includes(`id=${id}/`));
  }
  if (u.hostname === "hacker-news.firebaseio.com") return /^\/v0\/item\/\d+\.json$/.test(u.pathname);
  if (u.hostname === "www.v2ex.com") {
    if (/^\/api\/v2\/topics\/1106847(?:\/replies)?$/.test(u.pathname)) return true;
    if (u.pathname === "/api/topics/show.json") return u.searchParams.get("id") === "1106847";
    return u.pathname === "/api/replies/show.json" && u.searchParams.get("topic_id") === "1106847";
  }
  if (u.hostname === "api.github.com") return /^\/(?:repos\/microsoft\/TypeScript|repositories\/\d+)(?:\/issues\/9998(?:\/comments)?)?$/.test(u.pathname);
  return false;
}
export function summarizePages(pages, previous = []) {
  const all = [...previous, ...pages], successes = all.filter(p => ["available", "partial", "empty"].includes(p.status));
  const bodies = new Set(), replies = new Set(), replyBatches = [];
  for (const p of successes) { let newlySeen = 0; for (const item of p.items || []) { const target = item.parentId || item.kind === "review" ? replies : bodies; if (!target.has(item.externalId) && target === replies) newlySeen++; target.add(item.externalId); } if (newlySeen) replyBatches.push(p); }
  const hashes = new Map(); for (const p of successes) for (const item of p.items || []) { const set = hashes.get(item.externalId) || new Set(); set.add(item.contentHash); hashes.set(item.externalId, set); }
  return { bodyObserved: bodies.size > 0, replyObserved: replies.size > 0, distinctBodies: bodies.size, distinctReplies: replies.size,
    multiPageRepliesObserved: replyBatches.some(p => Boolean(p.consumedCheckpointId) && replyBatches.some(earlier => earlier !== p && earlier.createdCheckpointId === p.consumedCheckpointId)),
    naturalSameIdContentChangeObserved: [...hashes.values()].some(values => values.size > 1),
    metadataObserved: successes.some(p => p.items?.some(item => item.updatedAt)),
    processRestartCheckpointObserved: successes.some(p => p.consumedCheckpointId && typeof p.checkpointCreatedByExecution === "string" && p.checkpointCreatedByExecution.length > 0 && p.checkpointCreatedByExecution !== p.executionId),
    lastCoverage: all.at(-1)?.coverage || null, remainingCheckpoint: all.at(-1)?.remainingCheckpoint || false,
    limits: ["Engineering source collection only; no demand conclusions or model review", "Metadata timestamps alone do not prove an observed edit", "No user login/session or API qualification lifecycle is verified", "No content edit is fabricated; no remote source is modified"] };
}
export function readManifest(batch) {
  const folder = batchPath(batch), manifest = JSON.parse(readFileSync(path.join(folder, "manifest.json"), "utf8"));
  assert.equal(manifest.batch, batch); assert.equal(manifest.kind, "source-depth-acceptance-v07");
  assert.equal(manifest.sourceSha256, codeHash(), "SOURCE_CHANGED_PREPARE_A_NEW_BATCH");
  assert.equal(JSON.stringify(manifest.targets), JSON.stringify(TARGETS), "TARGET_SCOPE_CHANGED");
  return { folder, manifest };
}
function main() {
  const args = process.argv.slice(2), value = name => args.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3);
  assert(args.every(a => /^--(?:prepare|step|refresh|inspect|execute-authorized)$/.test(a) || /^--(?:batch|target)=[\w-]+$/.test(a)), "UNKNOWN_ARGUMENT");
  const modes = args.filter(a => ["--prepare", "--step", "--refresh", "--inspect"].includes(a)); assert.equal(modes.length, 1, "CHOOSE_ONE_MODE");
  const mode = modes[0].slice(2), batch = value("batch"), folder = batchPath(batch);
  if (mode === "prepare") {
    assert(!existsSync(folder), "BATCH_EXISTS"); mkdirSync(folder, { recursive: true });
    writeFileSync(path.join(folder, "manifest.json"), JSON.stringify({ kind: "source-depth-acceptance-v07", batch, createdAt: new Date().toISOString(), sourceSha256: codeHash(), targets: TARGETS, authority: "Preparation only, zero network; each live step requires --execute-authorized. Targets are existing public-material URLs, not guaranteed accessible or paginated." }, null, 2) + "\n", { flag: "wx" });
  }
  const { manifest } = readManifest(batch);
  if (mode === "inspect") { console.log(JSON.stringify({ ...manifest, observations: existsSync(path.join(folder, "observations")) ? readdirSync(path.join(folder, "observations")) : [] }, null, 2)); return; }
  const target = value("target");
  if (mode !== "prepare") { assert(args.includes("--execute-authorized"), "EXPLICIT_PUBLIC_SOURCE_EXECUTION_AUTHORIZATION_REQUIRED"); assert(TARGETS.some(t => t.id === target), "REGISTERED_TARGET_REQUIRED"); }
  const result = spawnSync(process.execPath, [path.join(ROOT, "node_modules/vitest/vitest.mjs"), "run", "--config", "scripts/source-depth-acceptance-v07.config.ts"], { cwd: ROOT, stdio: "inherit", windowsHide: true, env: { ...process.env, N2C_SOURCE_DEPTH_BATCH: batch, N2C_SOURCE_DEPTH_MODE: mode, N2C_SOURCE_DEPTH_TARGET: target || "", N2C_SOURCE_DEPTH_AUTHORIZED: mode === "prepare" ? "0" : "1" } });
  if (result.error) throw result.error; process.exitCode = result.status ?? 1;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
