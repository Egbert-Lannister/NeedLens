/** A fresh repaired-runtime continuation of terminal r5 copies. No dotenv; no implicit freeze/run. */
import { DatabaseSync } from "node:sqlite";
import { mkdir, readFile, writeFile, copyFile, cp, stat } from "node:fs/promises";
import { constants } from "node:fs";
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { root, home, owner, FROZEN_ROOT, SOURCES, sha, fileHash, sourceDigest, inspectDatabase, assertRetained, targetConfig, childEnvironment, safeFailure } from "./continue-benchmark-v07.mjs";
import { batchPath, writeNew } from "./replay-evaluation-v07.mjs";
export { root, home, owner, sha, fileHash, sourceDigest };
export const REPAIR_SOURCE = "provider-continuation-20260929-r5";
export const SEMANTIC_MODULE = "src/lib/research/v3/semantic-review.ts";
const parse = async file => JSON.parse(await readFile(file, "utf8"));
export function assertRepairSource({ caseId, metrics, expectedFinal, actual, childExitCode }) {
  if (!SOURCES[caseId] || metrics.caseId !== caseId || metrics.kind !== "provider_changed_continuation" || metrics.status !== "failed_not_accepted" || childExitCode !== 1) throw Error("Only closed failed r5 arms can be repaired");
  const r = actual.run;
  if (r.status !== "failed" || r.engineVersion !== 3 || r.serverAdvance !== 0 || r.revision !== 1 || r.leaseToken !== null || r.leaseUntil !== null || r.purged || actual.taskStatuses.pending || actual.taskStatuses.running || !actual.approvedPlans || !["analyzing", "evaluating", "planning", "executing"].includes(r.stage)) throw Error("Repair checkpoint is not quiescent");
  if (metrics.stage !== r.stage || r.objectiveHash !== SOURCES[caseId].objectiveHash || JSON.stringify(actual) !== JSON.stringify(expectedFinal)) throw Error("Terminal artifacts do not match the saved database checkpoint");
}
export function assertSavedReviewCache(before, units, selected) {
  const expected = new Map(before.retainedReviews.map(r => [`${r.claimId}:${r.citationIndex}`, r.hash]));
  const current = new Map(units.filter(u => u.review).map(u => [`${u.claim.id}:${u.citationIndex}`, sha(JSON.stringify(u.review))]));
  if (before.retainedReviews.length !== expected.size || [...expected].some(([key, hash]) => current.get(key) !== hash)) throw Error("Previously saved semantic reviews are invalid or changed; automatic re-review forbidden");
  if (selected.some(u => u.review || expected.has(`${u.claim.id}:${u.citationIndex}`))) throw Error("Selector attempted to repeat saved semantic review");
  return { retainedValidUnits: expected.size, validUnits: current.size, eligibleUnits: units.length, pendingUnits: units.filter(u => !u.review).length };
}
export async function readRepairSource(caseId, expectedHashes) {
  if (!SOURCES[caseId]) throw Error("Unknown repair case");
  const folder = path.join(home, REPAIR_SOURCE), dir = path.join(folder, `${caseId}-engine3`), database = path.join(dir, "research.db");
  for (const suffix of ["-wal", "-journal"]) if (await stat(database + suffix).then(s => s.size > 0).catch(() => false)) throw Error("Source journal must be closed");
  const manifest = await parse(path.join(folder, "manifest.json"));
  if (manifest.batch !== REPAIR_SOURCE || manifest.kind !== "provider_changed_continuation") throw Error("Wrong repair lineage");
  const [metrics, expectedFinal, childResults] = await Promise.all([parse(path.join(dir, "metrics.json")), parse(path.join(dir, "final-checkpoint.json")), parse(path.join(folder, "child-results.json"))]);
  const initialHash = await fileHash(database), checkpoint = inspectDatabase(database);
  assertRepairSource({ caseId, metrics, expectedFinal, actual: checkpoint, childExitCode: childResults.results.find(a => a.caseId === caseId)?.exitCode });
  const hashes = { database: initialHash, metrics: await fileHash(path.join(dir, "metrics.json")), finalCheckpoint: await fileHash(path.join(dir, "final-checkpoint.json")), sourceManifest: await fileHash(path.join(folder, "manifest.json")) };
  if (await fileHash(database) !== initialHash || expectedHashes && JSON.stringify(expectedHashes) !== JSON.stringify(hashes)) throw Error("Source artifacts changed");
  return { database, checkpoint, hashes, sourceTarget: manifest.target, sourceFailure: metrics.failure, sourceNewUsage: metrics.newUsage };
}
export function readReviewInput(database) {
  const db = new DatabaseSync(database, { readOnly: true });
  try {
    const run = db.prepare("SELECT id,researchState FROM ValidationRun").get(), state = JSON.parse(run.researchState);
    const plan = JSON.parse(db.prepare("SELECT data FROM ResearchPlan WHERE runId=? AND revision=? ORDER BY version DESC LIMIT 1").get(run.id, state.revision).data);
    const evidenceRows = db.prepare("SELECT * FROM ResearchEvidence WHERE runId=? AND revision=? ORDER BY createdAt,id").all(run.id, state.revision);
    const claims = db.prepare("SELECT id,data FROM ResearchClaimV3 WHERE runId=? AND revision=? ORDER BY createdAt,id").all(run.id, state.revision).map(row => ({ ...JSON.parse(row.data), id: row.id }));
    return { plan, evidenceRows, claims, corrections: state.corrections };
  } finally { db.close(); }
}
export async function dependencyFingerprint() {
  const files = ["package.json", "package-lock.json", "node_modules/.package-lock.json", "node_modules/@prisma/client/package.json", "node_modules/openai/package.json", "node_modules/undici/package.json", "node_modules/vitest/package.json"];
  return { independentInstall: false, path: path.join(root, "node_modules"), nodeVersion: process.version, files: Object.fromEntries(await Promise.all(files.map(async file => [file, await fileHash(path.join(root, file))]))) };
}
export async function verifyRepairRuntime(manifest) {
  const snapshot = path.join(batchPath(manifest.batch), "snapshot");
  if (snapshot !== manifest.snapshotRoot || await sourceDigest(snapshot) !== manifest.sourceSha256 || await fileHash(path.join(snapshot, SEMANTIC_MODULE)) !== manifest.semanticModuleSha256) throw Error("Repair runtime changed");
  for (const [file, hash] of Object.entries(manifest.snapshotFiles)) if (await fileHash(path.join(snapshot, file)) !== hash) throw Error("Frozen schema/package/lock changed");
  if (JSON.stringify(await dependencyFingerprint()) !== JSON.stringify(manifest.dependencies)) throw Error("Shared root dependencies changed");
  return snapshot;
}
export async function main(args = process.argv.slice(2)) {
  const value = name => args.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3);
  if (value("source") !== REPAIR_SOURCE) throw Error("Explicit --source=provider-continuation-20260929-r5 required");
  if (args.includes("--prepare") === args.includes("--run")) throw Error("Choose --prepare or --run");
  const batch = value("batch"), folder = batchPath(batch), target = targetConfig(value("endpoint"), value("model"));
  if (args.includes("--prepare")) {
    const cases = (value("cases") || "").split(",");
    if (!cases.length || new Set(cases).size !== cases.length || cases.some(c => !SOURCES[c])) throw Error("Explicit unique repair cases required");
    const sources = await Promise.all(cases.map(async caseId => ({ caseId, ...await readRepairSource(caseId) })));
    if (sources.some(s => JSON.stringify(s.sourceTarget) !== JSON.stringify(target))) throw Error("Repair must preserve r5 gateway and model");
    const sourceSha256 = await sourceDigest(root), semanticModuleSha256 = await fileHash(path.join(root, SEMANTIC_MODULE));
    if (semanticModuleSha256 !== await fileHash(path.join(FROZEN_ROOT, SEMANTIC_MODULE))) throw Error("Semantic review implementation changed; saved reviews cannot be silently reprocessed");
    const dependencies = await dependencyFingerprint();
    await mkdir(folder); const snapshotRoot = path.join(folder, "snapshot"); await mkdir(snapshotRoot); await mkdir(path.join(snapshotRoot, "prisma"));
    await cp(path.join(root, "src"), path.join(snapshotRoot, "src"), { recursive: true, errorOnExist: true, force: false });
    const snapshotFiles = {};
    for (const file of ["prisma/schema.prisma", "package.json", "package-lock.json", "tsconfig.json"]) {
      snapshotFiles[file] = await fileHash(path.join(root, file));
      await copyFile(path.join(root, file), path.join(snapshotRoot, file), constants.COPYFILE_EXCL);
    }
    if (await sourceDigest(root) !== sourceSha256 || await sourceDigest(snapshotRoot) !== sourceSha256) throw Error("Source changed during freeze");
    const arms = [];
    for (const source of sources) {
      const directory = `${source.caseId}-engine3`, output = path.join(folder, directory); await mkdir(output);
      await copyFile(source.database, path.join(output, "research.db"), constants.COPYFILE_EXCL);
      if (await fileHash(path.join(output, "research.db")) !== source.hashes.database) throw Error("Repair clone mismatch");
      await readRepairSource(source.caseId, source.hashes); await writeNew(path.join(output, "original-checkpoint.json"), source.checkpoint);
      arms.push({ caseId: source.caseId, directory, runId: source.checkpoint.run.id, stage: source.checkpoint.run.stage, sourceHashes: source.hashes, retainedReviewUnits: source.checkpoint.retainedReviews.length, previousFailure: source.sourceFailure, previousNewUsage: source.sourceNewUsage });
    }
    const manifest = { batch, kind: "repaired_runtime_provider_changed_continuation", sourceBatch: REPAIR_SOURCE, preparedAt: new Date().toISOString(), snapshotRoot, sourceSha256, semanticModuleSha256, snapshotFiles, dependencies, target, arms,
      resumeBody: {}, retryFailedTasks: false, fairSameConfigurationComparison: false, scope: "Mixed model/provider history plus repaired source; root dependencies reused without npm ci. Not an independent frozen-engine comparison.", historyPolicy: "All previous failed and successful usage retained; successful semantic reviews are checked and never selected again", costs: "Unknown gateway price; new usage separate from all copied history" };
    await writeNew(path.join(folder, "manifest.json"), manifest); await verifyRepairRuntime(manifest);
    console.log(JSON.stringify({ status: "prepared_no_api_calls", batch, cases, sourceSha256, retainedReviewUnits: arms.map(a => ({ caseId: a.caseId, units: a.retainedReviewUnits })), dependenciesIndependentlyInstalled: false })); return;
  }
  const manifest = await parse(path.join(folder, "manifest.json"));
  if (manifest.kind !== "repaired_runtime_provider_changed_continuation" || manifest.sourceBatch !== REPAIR_SOURCE || JSON.stringify(manifest.target) !== JSON.stringify(target)) throw Error("Repair manifest mismatch");
  const snapshot = await verifyRepairRuntime(manifest), env = childEnvironment(process.env, target);
  await writeNew(path.join(folder, "execution-exclusive.json"), { startedAt: new Date().toISOString(), pid: process.pid });
  const results = [];
  for (const arm of manifest.arms) {
    await readRepairSource(arm.caseId, arm.sourceHashes); const output = path.join(folder, arm.directory);
    if (await fileHash(path.join(output, "research.db")) !== arm.sourceHashes.database) throw Error("Prepared repair copy changed");
    const exitCode = await new Promise((resolve, reject) => { const child = spawn(process.execPath, [path.join(root, "node_modules/vitest/vitest.mjs"), "run", "--config", path.join(root, "scripts/repair-provider-continuation-v07.config.ts")], { cwd: root, env: { ...env, NEED2CODE_REPAIR_CONTINUATION: "1", N2C_REPAIR_ROOT: snapshot, N2C_REPAIR_OUTPUT: output }, windowsHide: true, stdio: "inherit" }); child.on("error", reject); child.on("close", code => resolve(code)); });
    await readRepairSource(arm.caseId, arm.sourceHashes); await verifyRepairRuntime(manifest);
    results.push({ caseId: arm.caseId, exitCode }); await writeFile(path.join(folder, "child-results.json"), JSON.stringify({ kind: manifest.kind, results, parentExitZeroIsNotAcceptance: true }, null, 2));
    const metrics = await parse(path.join(output, "metrics.json")).catch(() => null); if (metrics?.failure?.httpStatus === 402) break;
  }
  console.log(JSON.stringify({ status: "all_dispatched_children_closed_not_acceptance", results }));
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(error => { console.error(JSON.stringify(safeFailure(error))); process.exitCode = 1; });
