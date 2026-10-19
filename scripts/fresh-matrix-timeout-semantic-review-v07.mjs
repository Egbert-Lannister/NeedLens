/** Independent timeout-history semantic ingress. No network, credentials, DB access or writes. */
import { readFile,realpath,lstat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readTerminal,summarizeTerminal } from "./fresh-matrix-timeout-terminal-v07.mjs";
import { inspectArguments as previousArguments,readRecoveryProvenance,verifyPublicProvenance } from "./fresh-matrix-semantic-review-v07.mjs";
import { nativePacket,buildFreshReviewUnits,digest } from "./fresh-matrix-semantic-contract-v07.mjs";
import { assertNoSecrets } from "./current-agent-acceptance-v07.mjs";
import { TIMEOUT_KIND } from "./fresh-matrix-timeout-policy-v07.mjs";
const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),".."),HOME="prisma/backups/verification/bench-v07";
const ensure=(ok,code)=>{if(!ok)throw Error(code);};
export const INSPECTION_PROTOCOL="fresh_timeout_native_inspection_v1";
export function inspectArguments(args){
  const o=previousArguments(args);
  ensure(o.batch==="fresh-comparison-20261004-r2"&&o.engine===3&&/^resume-failure-[\w-]+$/.test(o.execution),"TIMEOUT_REVIEW_EXPLICIT_SCOPE_REQUIRED");
  return o;
}
export function assertTimeoutSemanticSource(snapshot){
  ensure(snapshot.options.batch==="fresh-comparison-20261004-r2"&&snapshot.options.engine===3&&["consumer","developer","specific","sparse"].includes(snapshot.options.caseId)&&/^resume-failure-[\w-]+$/.test(snapshot.options.execution)&&snapshot.execution.failureProtocol===TIMEOUT_KIND&&snapshot.failureHistory?.protocol===TIMEOUT_KIND&&snapshot.failureHistory.continuationDepth>=4,"TIMEOUT_REVIEW_EXPLICIT_HISTORY_REQUIRED");
  ensure(snapshot.result.exitCode===0&&snapshot.result.signal===null&&!snapshot.result.spawnFailure&&snapshot.metrics.status==="completed_pending_independent_review"&&snapshot.saved.run?.status==="completed","TIMEOUT_REVIEW_NATURAL_COMPLETION_REQUIRED");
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
export async function inspectFreshReview(options, { root = ROOT, alive } = {}) {
  ensure(/^[a-f0-9]{64}$/.test(options.terminalSha256 || ""), "FRESH_REVIEW_REVIEWED_TERMINAL_PIN_REQUIRED");
  const snapshot = await readTerminal(options, { root, ...(alive ? { alive } : {}) });
  assertTimeoutSemanticSource(snapshot);
  const access = summarizeTerminal(snapshot); // Validates actual response bytes/event pairing/usage.
  const helpers = await verifyHelpers(snapshot, root), packet = nativePacket(snapshot);
  assertNoSecrets(Buffer.from(JSON.stringify(packet)), []);
  const recovery = await readRecoveryProvenance(snapshot, root), provenance = verifyPublicProvenance(snapshot, packet, recovery.calls), built = buildFreshReviewUnits(packet);
  const result = { protocol: INSPECTION_PROTOCOL, status: "inspected_no_network_no_write_no_database", identity: packet.localIdentity, unitManifest: built.manifest, provenance, helpers: [...helpers, ...recovery.helpers], terminalInputs: snapshot.inventory, artifactIndex: packet.artifacts.map(a => ({ id: a.id, sha256: a.sha256, characters: a.content.length, origins: a.origins })), nativeInternalIndex: packet.localIndexes, units: built.units.map(u => ({ id: u.id, kind: u.context.kind, bytes: u.bytes.length, sha256: u.sha256, passageCount: Object.keys(u.registry).length })), usage: access.usage, ...(snapshot.failureHistory ? { failureHistory: snapshot.failureHistory } : {}), limitations: packet.limitations, qualityAcceptance: false, prepareImplemented: false, runImplemented: false };
  // Re-read the same closed terminal after potentially expensive partitioning.
  await readTerminal(options, { root, ...(alive ? { alive } : {}) }); await verifyHelpers(snapshot, root); await readRecoveryProvenance(snapshot, root);
  return result;
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{console.log(JSON.stringify(await inspectFreshReview(inspectArguments(process.argv.slice(2))),null,2));}
  catch(error){console.error(JSON.stringify({error:/^[A-Z][A-Z0-9_]+$/.test(error?.message||"")?error.message:"TIMEOUT_REVIEW_INSPECTION_FAILED"}));process.exitCode=1;}
}
