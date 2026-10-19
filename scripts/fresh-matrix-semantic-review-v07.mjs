/** Inspect only for now. Does not prepare, load credentials, call a model or open a DB. */
import { readFile, realpath, lstat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readTerminal, summarizeTerminal, summaryArguments } from "./fresh-matrix-terminal-summary-v07.mjs";
import { nativePacket, buildFreshReviewUnits, digest } from "./fresh-matrix-semantic-contract-v07.mjs";
import { assertNoSecrets } from "./current-agent-acceptance-v07.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), HOME = "prisma/backups/verification/bench-v07";
const ensure = (condition, code) => { if (!condition) throw Error(code); };
export function inspectArguments(args) {
  ensure(args.includes("--inspect-review") && !args.some(a => /--(run|prepare|resume|execute)/.test(a)), "FRESH_REVIEW_INSPECT_ONLY");
  const mapped = args.map(a => a === "--inspect-review" ? "--summarize-terminal" : a);
  return summaryArguments(mapped); // Both explicit arm and reviewed terminal inventory pins required.
}
async function verifyHelpers(snapshot, root) {
  const entries = Object.entries(snapshot.manifest.helperHashes || {});
  ensure(["baseline-public-fetch-v07.mjs", "baseline-public-transport-v07.mjs", "baseline-arm-runner-v07.worker.test.ts"].every(name => entries.some(([file]) => file === name)), "FRESH_REVIEW_PUBLIC_TRANSPORT_NOT_PINNED");
  const base = path.join(root, HOME, snapshot.options.batch, `${snapshot.options.caseId}-engine${snapshot.options.engine}`, "harness"), verified = [];
  for (const [name, hash] of entries) {
    ensure(/^[\w.-]+$/.test(name) && !name.includes("..") && /^[a-f0-9]{64}$/.test(hash), "FRESH_REVIEW_HELPER_PIN_INVALID");
    const file = path.join(base, name);
    ensure(!(await lstat(file)).isSymbolicLink() && (await realpath(file)).toLowerCase() === path.resolve(file).toLowerCase(), "FRESH_REVIEW_HELPER_ALIAS");
    ensure(digest(await readFile(file)) === hash, "FRESH_REVIEW_HELPER_CHANGED"); verified.push({ name, sha256: hash });
  }
  return verified;
}
export function verifyPublicProvenance(snapshot, packet, inheritedCalls = []) {
  const current = snapshot.calls.map(c => ({ ...c, receiptExecution: snapshot.options.execution }));
  const calls = [...inheritedCalls, ...current], starts = calls.filter(c => c.type === "started"), ends = calls.filter(c => c.type === "finished");
  const eventKeys = new Set();
  for (const call of calls) {
    ensure(typeof call.receiptExecution === "string" && call.receiptExecution.length > 0 && Number.isSafeInteger(call.number) && call.number > 0 && ["started","finished","failed"].includes(call.type), "FRESH_REVIEW_PROVENANCE_IDENTITY_INVALID");
    const key = JSON.stringify([call.receiptExecution,call.number,call.type]);
    ensure(!eventKeys.has(key), "FRESH_REVIEW_DUPLICATE_PROVENANCE_EVENT"); eventKeys.add(key);
  }
  const sameRequest = (a,b) => a.receiptExecution === b.receiptExecution && a.number === b.number;
  for (const start of starts) ensure(calls.filter(c=>sameRequest(c,start)&&c.type!=="started").length<=1,"FRESH_REVIEW_AMBIGUOUS_PROVENANCE_OUTCOME");
  ensure(calls.every(c=>c.type==="started"||starts.some(s=>sameRequest(s,c))),"FRESH_REVIEW_ORPHAN_PROVENANCE_OUTCOME");
  ensure(starts.every(c => c.policy === "baseline_guarded_public_fetch_v1" && c.publicRequest?.credentialFieldsRemoved === true && Array.isArray(c.checkedAddresses) && c.checkedAddresses.length), "FRESH_REVIEW_UNGUARDED_SOURCE_RECEIPT");
  const repositories = new Map();
  for (const event of ends.filter(e => e.service === "github_metadata" && e.httpStatus === 200)) {
    const bytes = event.rawResponseEncoding === "utf8" ? Buffer.from(event.rawResponse) : Buffer.from(event.rawResponseBase64, "base64");
    ensure(digest(bytes) === event.responseSha256, "FRESH_REVIEW_GITHUB_RESPONSE_CHANGED");
    const value = JSON.parse(bytes), start = starts.find(s => s.number === event.number && s.receiptExecution === event.receiptExecution);
    ensure(start?.origin === "https://api.github.com" && /^\/repos\/[^/]+\/[^/]+$/.test(start.path) && value?.private === false && value.visibility === "public" && value.full_name?.toLowerCase() === start.path.slice(7).toLowerCase() && value.html_url?.toLowerCase() === `https://github.com/${value.full_name.toLowerCase()}`, "FRESH_REVIEW_GITHUB_PUBLIC_IDENTITY_UNPROVEN");
    repositories.set(value.full_name.toLowerCase(), { execution: event.receiptExecution, request: event.number, responseSha256: event.responseSha256 });
  }
  const github = [];
  for (const material of packet.materials) {
    const url = new URL(material.url);
    if (url.hostname !== "github.com") continue;
    const parts = url.pathname.split("/").filter(Boolean), repo = parts.slice(0, 2).join("/").toLowerCase();
    ensure(parts.length >= 2 && repositories.has(repo), "FRESH_REVIEW_GITHUB_MATERIAL_NOT_PUBLICLY_ATTESTED");
    github.push({ originalId: material.id, repository: repo, ...repositories.get(repo) });
  }
  ensure(!packet.materials.length || starts.some(s => s.service !== "model") && ends.some(e => e.service !== "model" && e.httpStatus >= 200 && e.httpStatus < 300), "FRESH_REVIEW_PUBLIC_MATERIAL_WITHOUT_SOURCE_RECEIPT");
  return { basis: "Fresh-origin native arm with explicitly retained continuation history, immutable public-only transport and exact original response receipts. Interrupted or naturally failed ancestors retain actual outcomes; unknown starts are never treated as successes. No new network probe or invented original. This is access provenance, not text authenticity or completeness.", github, publicSourceReceipts: ends.filter(e => e.service !== "model").length, inheritedRequestStarts: inheritedCalls.filter(c => c.type === "started").length, inheritedFinishedReceipts: inheritedCalls.filter(c => c.type === "finished").length, inheritedUnknownStarts: inheritedCalls.filter(c => c.type === "started" && !inheritedCalls.some(e => sameRequest(e,c) && ["finished", "failed"].includes(e.type))).length, receiptJoin: "execution_and_request_number", perOriginalResponseJoin: "not_inferred_from_timestamps_or_text", sidecarOrPrivateMaterialsAllowed: false };
}
/** Additional lineage was already pinned by readTerminal; verify the derived
 * executable bytes too, and admit only actual paired old response receipts. */
export async function readRecoveryProvenance(snapshot, root) {
  if (snapshot.failureHistory) {
    const original = snapshot.failureOriginal;
    ensure(original && original.options.execution === snapshot.failureHistory.sourceExecution && original.terminalSha256 === snapshot.failureHistory.originalTerminalSha256 && original.result.exitCode === 1 && original.saved.run?.status === "failed" && Array.isArray(snapshot.failureHelpers), "FRESH_REVIEW_FAILURE_LINEAGE_REQUIRED");
    const arm = path.join(root, HOME, snapshot.options.batch, `${snapshot.options.caseId}-engine${snapshot.options.engine}`), relative = snapshot.execution.failureReview;
    ensure(/^failure-reviews\/recovery-[\w-]+\/review\.json$/.test(relative||""),"FRESH_REVIEW_FAILURE_PATH");
    for (const helper of snapshot.failureHelpers) {
      const name = path.posix.dirname(relative)+"/harness/"+helper.name, item = snapshot.inventory.find(i=>i.file===name), file = path.join(arm,name);
      ensure(item?.sha256===helper.sha256 && !(await lstat(file)).isSymbolicLink() && (await realpath(file)).toLowerCase()===path.resolve(file).toLowerCase() && digest(await readFile(file))===helper.sha256,"FRESH_REVIEW_FAILURE_HELPER_CHANGED");
    }
    const older = await readRecoveryProvenance(original,root);
    return { helpers:[...older.helpers,...snapshot.failureHelpers], calls:[...older.calls,...original.calls.map(c=>({...c,receiptExecution:original.options.execution}))] };
  }
  if (!snapshot.interruptionHistory) return { helpers: [], calls: [] };
  const arm = path.join(root, HOME, snapshot.options.batch, `${snapshot.options.caseId}-engine${snapshot.options.engine}`);
  const relative = snapshot.execution.interruptionReview;
  ensure(/^interruption-reviews\/recovery-[\w-]+\/review\.json$/.test(relative || ""), "FRESH_REVIEW_RECOVERY_PATH");
  const readPinned = async name => {
    const item = snapshot.inventory.find(i => i.file === name); ensure(item, "FRESH_REVIEW_RECOVERY_RECORD_NOT_PINNED");
    const file = path.join(arm, name); ensure(!(await lstat(file)).isSymbolicLink() && (await realpath(file)).toLowerCase() === path.resolve(file).toLowerCase(), "FRESH_REVIEW_RECOVERY_ALIAS");
    const bytes = await readFile(file); ensure(bytes.length === item.bytes && digest(bytes) === item.sha256, "FRESH_REVIEW_RECOVERY_RECORD_CHANGED"); return JSON.parse(bytes);
  };
  const review = await readPinned(relative), entries = Object.entries(review.recoveryHarnessHashes || {});
  const required = ["interrupted-arm-v07.worker.test.ts", "interrupted-arm-v07.config.mjs", "fresh-matrix-interruption-v07.mjs", ...Object.keys(snapshot.manifest.helperHashes)];
  ensure(required.every(name => entries.some(([file]) => file === name)) && entries.length === new Set(required).size, "FRESH_REVIEW_RECOVERY_HELPERS_INCOMPLETE");
  ensure(review.recoveryHarnessHashes["interrupted-arm-v07.worker.test.ts"] === review.workerDelta?.derivedSha256 && review.workerDelta?.nativeSourceChanged === false, "FRESH_REVIEW_RECOVERY_DERIVATION_CHANGED");
  const helpers = [];
  for (const [name, hash] of entries) {
    ensure(/^[\w.-]+$/.test(name) && !name.includes("..") && /^[a-f0-9]{64}$/.test(hash), "FRESH_REVIEW_RECOVERY_HELPER_PIN_INVALID");
    if (Object.hasOwn(snapshot.manifest.helperHashes, name)) ensure(snapshot.manifest.helperHashes[name] === hash, "FRESH_REVIEW_RECOVERY_ORIGINAL_HELPER_CHANGED");
    const file = path.join(arm, path.posix.dirname(relative), "harness", name);
    ensure(!(await lstat(file)).isSymbolicLink() && (await realpath(file)).toLowerCase() === path.resolve(file).toLowerCase() && digest(await readFile(file)) === hash, "FRESH_REVIEW_RECOVERY_HELPER_CHANGED");
    helpers.push({ name, sha256: hash, scope: "interruption_recovery" });
  }
  const calls = [];
  for (const item of snapshot.inventory.filter(i => /^execution\/calls\/\d{6,}\.(started|finished|failed)\.json$/.test(i.file))) {
    const value = await readPinned(item.file), parts = path.posix.basename(item.file).split(".");
    ensure(value.number === Number(parts[0]) && value.type === parts[1] && value.caseId === snapshot.options.caseId, "FRESH_REVIEW_RECOVERY_CALL_IDENTITY"); calls.push({ ...value, receiptExecution: "execution" });
  }
  const starts = calls.filter(c => c.type === "started").sort((a, b) => a.number - b.number);
  ensure(starts.length === review.physicalRequestStarts && calls.filter(c => c.type === "finished").length === review.finishedReceipts && calls.filter(c => c.type === "failed").length === review.failedReceipts, "FRESH_REVIEW_RECOVERY_CALL_COUNTS");
  for (const [i, start] of starts.entries()) {
    ensure(start.number === i + 1 && Number.isFinite(Date.parse(start.startedAt)), "FRESH_REVIEW_RECOVERY_START_INVALID");
    const ends = calls.filter(c => c.number === start.number && c.type !== "started"); ensure(ends.length <= 1, "FRESH_REVIEW_RECOVERY_DOUBLE_TERMINAL");
    for (const end of ends) {
      ensure(["service", "origin", "path", "method", "startedAt"].every(k => end[k] === start[k]) && Date.parse(end.endedAt) >= Date.parse(start.startedAt), "FRESH_REVIEW_RECOVERY_CALL_PAIR");
      if (end.type === "finished") {
        const bytes = end.rawResponseEncoding === "utf8" && typeof end.rawResponse === "string" ? Buffer.from(end.rawResponse) : end.rawResponseEncoding === "base64" && typeof end.rawResponseBase64 === "string" ? Buffer.from(end.rawResponseBase64, "base64") : null;
        ensure(bytes && bytes.length === end.responseBytes && digest(bytes) === end.responseSha256 && Number.isInteger(end.httpStatus) && end.httpStatus >= 100 && end.httpStatus <= 599, "FRESH_REVIEW_RECOVERY_RAW_RESPONSE_INVALID");
      }
    }
  }
  ensure(calls.every(c => starts.some(s => s.number === c.number)), "FRESH_REVIEW_RECOVERY_ORPHAN_TERMINAL");
  return { helpers, calls };
}
export async function inspectFreshReview(options, { root = ROOT, alive } = {}) {
  ensure(/^[a-f0-9]{64}$/.test(options.terminalSha256 || ""), "FRESH_REVIEW_REVIEWED_TERMINAL_PIN_REQUIRED");
  const snapshot = await readTerminal(options, { root, ...(alive ? { alive } : {}) });
  const access = summarizeTerminal(snapshot); // Validates actual response bytes/event pairing/usage.
  const helpers = await verifyHelpers(snapshot, root), packet = nativePacket(snapshot);
  assertNoSecrets(Buffer.from(JSON.stringify(packet)), []);
  const recovery = await readRecoveryProvenance(snapshot, root), provenance = verifyPublicProvenance(snapshot, packet, recovery.calls), built = buildFreshReviewUnits(packet);
  const result = { status: "inspected_no_network_no_write_no_database", identity: packet.localIdentity, unitManifest: built.manifest, provenance, helpers: [...helpers, ...recovery.helpers], terminalInputs: snapshot.inventory, artifactIndex: packet.artifacts.map(a => ({ id: a.id, sha256: a.sha256, characters: a.content.length, origins: a.origins })), nativeInternalIndex: packet.localIndexes, units: built.units.map(u => ({ id: u.id, kind: u.context.kind, bytes: u.bytes.length, sha256: u.sha256, passageCount: Object.keys(u.registry).length })), usage: access.usage, ...(snapshot.failureHistory ? { failureHistory: snapshot.failureHistory } : {}), limitations: packet.limitations, qualityAcceptance: false, prepareImplemented: false, runImplemented: false };
  // Re-read the same closed terminal after potentially expensive partitioning.
  await readTerminal(options, { root, ...(alive ? { alive } : {}) }); await verifyHelpers(snapshot, root); await readRecoveryProvenance(snapshot, root);
  return result;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { console.log(JSON.stringify(await inspectFreshReview(inspectArguments(process.argv.slice(2))), null, 2)); }
  catch (error) { console.error(JSON.stringify({ error: /^[A-Z][A-Z0-9_]+$/.test(error?.message || "") ? error.message : "FRESH_REVIEW_INSPECTION_FAILED" })); process.exitCode = 1; }
}
