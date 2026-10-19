/** Independent schema-5 timeout-history experiment entry. Old acceptance/worker/contracts stay unchanged. */
import { constants, lstatSync, realpathSync } from "node:fs";
import { copyFile, mkdir, readFile, realpath, stat } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual as same } from "node:util";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { ROOT, TARGET, safeFolder, fileHash, treeDigest, ensure, writeNew, safeFailure, assertNoSecrets, executionEnvironment, claimArm } from "./current-agent-acceptance-v07.mjs";
import { parseCredentials } from "./gateway-report-review-v07.mjs";
import { phaseTwoSourceContract, HISTORY_TABLES as BASE_HISTORY, assertCorrectionScope, isPublicCorrectionEvidence } from "./correction-phase2-acceptance-v07.mjs";
import { PROTOCOL, validateSyntheticMaterial, validateSyntheticAuthorization, assertSyntheticEvidence } from "./experiment-result-contract-v07.mjs";
import { TIMEOUT_EXPERIMENT_PARENT_KIND, validateTimeoutExperimentParent as validateFreshExperimentParent, sealedTimeoutExperimentParent as sealedFreshExperimentParent } from "./experiment-result-timeout-parent-v07.mjs";
export const PARENT_ADAPTER_PROTOCOL="timeout_history_experiment_parent_schema5_v1";
export { PROTOCOL, MARKER, syntheticMaterial, validateSyntheticMaterial, validateSyntheticAuthorization, assertSyntheticEvidence, auditSyntheticConclusion } from "./experiment-result-contract-v07.mjs";
export { preservedHistory, assertHistoryPreserved, evidenceMapping, assertCorrectionWorker as assertExperimentWorker, bindCorrectionTransport as bindExperimentTransport } from "./correction-phase2-acceptance-v07.mjs";
export { auditPhaseTwo, assertPhaseTwoComplete, modelRequestHypotheses } from "./correction-phase2-contract-v07.mjs";
import { preservedHistory } from "./correction-phase2-acceptance-v07.mjs";
export const HISTORY_TABLES = [...BASE_HISTORY, "ResearchExperimentV3", "ResearchExperimentVersionV3", "ResearchExperimentResultV3"];
const json = async file => JSON.parse(await readFile(file, "utf8"));
const exact = async file => { ensure((await realpath(file)).toLowerCase() === path.resolve(file).toLowerCase(), "EXPERIMENT_PATH_ALIAS_FORBIDDEN"); return file; };
const isHash = s => typeof s === "string" && /^[a-f0-9]{64}$/.test(s);

export function experimentArguments(args) {
  const options = {}, flags = new Set(), keys = new Set();
  for (const arg of args) { const m = /^--([a-z][a-z-]*)(?:=(.+))?$/.exec(arg); ensure(m && !keys.has(m[1]), "EXPERIMENT_UNKNOWN_OR_DUPLICATE_ARGUMENT"); keys.add(m[1]); if (["prepare", "check", "run", "resume", "prepare-authorized", "execute-authorized"].includes(m[1])) { ensure(!m[2], "EXPERIMENT_UNEXPECTED_FLAG_VALUE"); flags.add(m[1]); } else { ensure(["batch", "parent-contract", "expected-parent-contract-sha", "input", "expected-input-sha", "source-sha", "expected-manifest-sha", "synthetic-authorization", "expected-authorization-sha"].includes(m[1]) && m[2], "EXPERIMENT_UNKNOWN_ARGUMENT"); options[m[1]] = m[2]; } }
  const modes = ["prepare", "check", "run", "resume"].filter(k => flags.has(k)); ensure(modes.length === 1 && /^current-production-[0-9]{8}-r[1-9][0-9]*$/.test(options.batch || ""), "EXPERIMENT_EXPLICIT_MODE_AND_BATCH_REQUIRED");
  const mode = modes[0], prepareKeys = ["parent-contract", "expected-parent-contract-sha", "input", "expected-input-sha", "source-sha"], executionKeys = ["synthetic-authorization", "expected-authorization-sha"];
  ensure(mode === "prepare" ? flags.has("prepare-authorized") && !flags.has("execute-authorized") && prepareKeys.every(k => options[k]) && !options["expected-manifest-sha"] && executionKeys.every(k => !options[k]) : !flags.has("prepare-authorized") && prepareKeys.every(k => !options[k]) && isHash(options["expected-manifest-sha"]), "EXPERIMENT_MODE_INPUT_SCOPE");
  if (["run", "resume"].includes(mode)) ensure(flags.has("execute-authorized") && executionKeys.every(k => options[k]) && isHash(options["expected-authorization-sha"]), "EXPERIMENT_SEPARATE_AUTHORIZATION_REQUIRED");
  else ensure(!flags.has("execute-authorized") && executionKeys.every(k => !options[k]), "EXPERIMENT_PREPARE_CHECK_NO_EGRESS");
  if (mode === "prepare") ensure(["expected-parent-contract-sha", "expected-input-sha", "source-sha"].every(k => isHash(options[k])), "EXPERIMENT_EXPLICIT_HASHES_REQUIRED");
  return { mode, ...options };
}

/** Freeze local import closure, including worker/config; production source is separately pinned. */
export async function experimentHelperPins(root = ROOT) {
  const files = new Map();
  async function visit(relative) {
    const file = path.resolve(root, relative); ensure(file.startsWith(path.join(root, "scripts") + path.sep), "EXPERIMENT_HELPER_ESCAPES_SCRIPTS");
    if (files.has(relative)) return; const text = await readFile(await exact(file), "utf8"); files.set(relative, await fileHash(file));
    for (const match of text.matchAll(/(?:from\s*|import\s*\(?\s*)["'](\.\/[^"']+\.(?:mjs|cjs))["']/g)) await visit(path.relative(root, path.resolve(path.dirname(file), match[1])).replaceAll("\\", "/"));
  }
  for (const file of ["experiment-result-timeout-acceptance-v07.mjs", "experiment-result-timeout-acceptance-v07.worker.test.ts", "experiment-result-timeout-acceptance-v07.config.ts", "experiment-result-network-v07.cjs"]) await visit(`scripts/${file}`);
  return Object.fromEntries([...files.entries()].sort(([a], [b]) => a.localeCompare(b)));
}

export async function freezeExperimentHarness(folder) {
  const harness = path.join(folder, "harness"); await mkdir(harness);
  for (const file of ["experiment-result-timeout-acceptance-v07.worker.test.ts", "experiment-result-timeout-acceptance-v07.config.ts", "experiment-result-network-v07.cjs"]) await copyFile(path.join(ROOT, "scripts", file), path.join(harness, file), constants.COPYFILE_EXCL);
  // Bridges preserve the helpers' workspace ROOT; their entire live import closure is pinned.
  for (const file of ["current-agent-acceptance-v07.mjs", "experiment-result-timeout-acceptance-v07.mjs", "continue-benchmark-v07.mjs"]) {
    const text = `export * from ${JSON.stringify(pathToFileURL(path.join(ROOT, "scripts", file)).href)};\n`;
    const { writeFile } = await import("node:fs/promises"); await writeFile(path.join(harness, file), text, { flag: "wx" });
  }
  return treeDigest(folder, "harness");
}

function fullHistory(database, source) { const db = new DatabaseSync(database, { readOnly: true }); try { return preservedHistory(Object.fromEntries(HISTORY_TABLES.map(t => [t, db.prepare(`SELECT * FROM "${t}" WHERE runId=? AND revision<=? ORDER BY id`).all(source.runId, source.revision)]))); } finally { db.close(); } }
export function assertExperimentScope(run, source) { assertCorrectionScope(run, source); ensure(source.caseId === "sparse", "EXPERIMENT_SPARSE_ONLY"); }
export function assertExperimentEvidence(evidence, input, binding) {
  const privateRows = evidence.filter(e => !isPublicCorrectionEvidence(e));
  if (!binding) { ensure(privateRows.length === 0, "EXPERIMENT_UNREGISTERED_PRIVATE_INPUT"); return null; }
  ensure(privateRows.length === 1, "EXPERIMENT_EXACTLY_ONE_REGISTERED_PRIVATE_RESULT");
  return assertSyntheticEvidence(privateRows[0], input, binding);
}

/** No root .env load or source credential forwarding, even when configured. */
export function experimentEnvironment(systemEnv, credentials) {
  ensure(process.platform === "win32", "EXPERIMENT_REVIEWED_WINDOWS_HOST_REQUIRED");
  const windows=path.resolve("C:/Windows"),system32=path.join(windows,"System32"),node=path.resolve(process.execPath),nodeDir=path.dirname(node),cmd=path.join(system32,"cmd.exe");
  for(const file of [windows,system32,nodeDir,node,cmd]) { const stat=lstatSync(file); ensure(!stat.isSymbolicLink() && realpathSync(file).toLowerCase()===file.toLowerCase() && ([node,cmd].includes(file)?stat.isFile():stat.isDirectory()),"EXPERIMENT_STANDARD_EXECUTABLE_PATH_REQUIRED"); }
  ensure(path.basename(node).toLowerCase()==="node.exe","EXPERIMENT_NODE_EXECUTABLE_REQUIRED");
  const env=executionEnvironment(systemEnv, {}, credentials, {searchProvider:"auto"});
  for(const key of Object.keys(env))if(/^(PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC)$/i.test(key))delete env[key];
  return { ...env,PATH:[nodeDir,system32].join(path.delimiter),PATHEXT:".COM;.EXE;.BAT;.CMD",SYSTEMROOT:windows,WINDIR:windows,COMSPEC:cmd,NODE_TLS_REJECT_UNAUTHORIZED:"1",WEB_SCRAPE_PROVIDER:"auto", REDDIT_API_ACCESS_APPROVED:"false" };
}
export async function experimentCredentialEnvironment() {
  return experimentEnvironment(process.env, parseCredentials(await readFile(path.join(ROOT,".env.research-resume.local"))));
}

export async function prepareExperiment(options) {
  const contractFile = await exact(path.resolve(ROOT, options["parent-contract"])), inputFile = await exact(path.resolve(ROOT, options.input));
  ensure(await fileHash(contractFile) === options["expected-parent-contract-sha"] && await fileHash(inputFile) === options["expected-input-sha"], "EXPERIMENT_INPUT_PINS_CHANGED");
  const registration = validateFreshExperimentParent(await json(contractFile)), parent = await sealedFreshExperimentParent(registration);
  ensure(options.batch !== registration.batch, "EXPERIMENT_PARENT_OVERWRITE_FORBIDDEN");
  const source = { ...parent.source, history: fullHistory(parent.database, parent.source) }, input = validateSyntheticMaterial(await json(inputFile), source); assertNoSecrets(Buffer.from(JSON.stringify(input)), []);
  ensure(options["source-sha"] === registration.sourceSha256, "EXPERIMENT_FRESH_SOURCE_UPGRADE_NOT_AUTHORIZED");
  const folder = await safeFolder(options.batch); await mkdir(folder);
  const runtime = { mode: "reuse_read_only_verified_fresh_runtime", root: parent.runtimeRoot, sourceSha256: registration.sourceSha256, runtimeManifestSha256: registration.runtimeManifestSha256, verificationSealSha256: registration.verificationSealSha256, newRuntimeRegressionPerformed: false };
  const arm = path.join(folder, "sparse-engine3"); await mkdir(arm); await copyFile(parent.database, path.join(arm, "research.db"), constants.COPYFILE_EXCL);
  ensure(await fileHash(path.join(arm, "research.db")) === parent.databaseSha256, "EXPERIMENT_PARENT_CLONE_MISMATCH");
  await writeNew(path.join(folder, "parent-contract.json"), registration); await writeNew(path.join(folder, "synthetic-input.json"), input); await writeNew(path.join(folder, "base-revision.json"), source);
  await writeNew(path.join(arm, "identity.json"), { ...parent.identity, sourceSha256: runtime.sourceSha256, researchOrigin: PROTOCOL });
  const manifest = { parentAdapterProtocol:PARENT_ADAPTER_PROTOCOL, batch: options.batch, preparedAt: new Date().toISOString(), sourceSha256: runtime.sourceSha256, runtime, arms: [{caseId:"sparse",directory:"sparse-engine3"}], sourceConfiguration:{searchProvider:"auto",sourceEgressAllowed:false,credentialKeys:[]}, networkPolicy:"model_only_v1", researchOrigin: PROTOCOL, experimentProtocol: PROTOCOL, freshResearch: false, automaticResume: false, qualityAcceptance: false, humanReview: "not_performed", preparationNetworkCalls: 0, preparationDatabaseRowEdits: 0, egressAuthorized: false, authorizationNote: "Preparation does not grant synthetic-material egress. A separate exact human authorization contract must be supplied at execution.", parentContractSha256: await fileHash(path.join(folder, "parent-contract.json")), inputSha256: await fileHash(path.join(folder, "synthetic-input.json")), baseRevisionSha256: await fileHash(path.join(folder, "base-revision.json")), parentArmTreeSha256: parent.parentArmTreeSha256, parentDatabaseSha256: parent.databaseSha256, parentPublicProof: parent.publicProof, phase2: await phaseTwoSourceContract(parent.runtimeRoot), experimentHelpers: await experimentHelperPins(), harnessSha256: await freezeExperimentHarness(folder), scope: "Only the fixed sparse public parent plus one exact synthetic self_report. The application's private flag stays true; no real participant, payment, source egress, scope expansion or external action is authorized." };
  ensure(await treeDigest(parent.folder, "sparse-engine3") === parent.parentArmTreeSha256, "EXPERIMENT_PARENT_CHANGED_DURING_PREPARATION");
  await writeNew(path.join(folder, "manifest.json"), manifest); return manifest;
}

export async function verifyExperiment(batch, expectedManifestSha) {
  const folder = await safeFolder(batch); ensure(isHash(expectedManifestSha) && await fileHash(path.join(folder, "manifest.json")) === expectedManifestSha, "EXPERIMENT_MANIFEST_PIN_CHANGED");
  const manifest = await json(path.join(folder, "manifest.json")); ensure(manifest.experimentProtocol === PROTOCOL && manifest.researchOrigin === PROTOCOL && manifest.egressAuthorized === false && manifest.qualityAcceptance === false && manifest.arms.length === 1 && manifest.arms[0].caseId === "sparse" && manifest.networkPolicy === "model_only_v1" && same(manifest.sourceConfiguration,{searchProvider:"auto",sourceEgressAllowed:false,credentialKeys:[]}), "EXPERIMENT_MANIFEST_INVALID");
  for (const [file, key] of [["parent-contract.json", "parentContractSha256"], ["synthetic-input.json", "inputSha256"], ["base-revision.json", "baseRevisionSha256"]]) ensure(await fileHash(path.join(folder, file)) === manifest[key], "EXPERIMENT_FROZEN_INPUT_CHANGED");
  ensure(same(await experimentHelperPins(), manifest.experimentHelpers) && await treeDigest(folder,"harness") === manifest.harnessSha256 && same(await phaseTwoSourceContract(manifest.runtime.root), manifest.phase2), "EXPERIMENT_FROZEN_HELPER_OR_POLICY_CHANGED");
  ensure(manifest.parentAdapterProtocol===PARENT_ADAPTER_PROTOCOL,"EXPERIMENT_TIMEOUT_ADAPTER_REQUIRED");
  const contract = validateFreshExperimentParent(await json(path.join(folder, "parent-contract.json"))), parent = await sealedFreshExperimentParent(contract), source = await json(path.join(folder, "base-revision.json")), input = validateSyntheticMaterial(await json(path.join(folder, "synthetic-input.json")), source);
  ensure(manifest.runtime.mode === "reuse_read_only_verified_fresh_runtime" && manifest.runtime.root === parent.runtimeRoot && manifest.sourceSha256 === contract.sourceSha256 && manifest.runtime.sourceSha256 === contract.sourceSha256 && manifest.runtime.runtimeManifestSha256 === contract.runtimeManifestSha256 && manifest.runtime.verificationSealSha256 === contract.verificationSealSha256 && same(parent.publicProof,manifest.parentPublicProof),"EXPERIMENT_FRESH_RUNTIME_OR_PUBLIC_PROOF_CHANGED");
  ensure(parent.databaseSha256 === manifest.parentDatabaseSha256 && parent.parentArmTreeSha256 === manifest.parentArmTreeSha256 && same(fullHistory(parent.database, parent.source), source.history) && source.runId === parent.source.runId && source.snapshotId === parent.source.snapshotId && source.revision === parent.source.revision && same(source.plan, parent.source.plan), "EXPERIMENT_PARENT_CHANGED");
  return { folder, manifest, source, input };
}

export async function readExperimentAuthorization(file, expectedSha, manifest, manifestSha) {
  const exactFile = await exact(path.resolve(ROOT, file)); ensure(isHash(expectedSha) && await fileHash(exactFile) === expectedSha, "EXPERIMENT_AUTHORIZATION_FILE_CHANGED");
  return validateSyntheticAuthorization(await json(exactFile), { batch: manifest.batch, manifestSha256: manifestSha, parentContractSha256: manifest.parentContractSha256, inputSha256: manifest.inputSha256 });
}

export async function main(args = process.argv.slice(2)) {
  const options = experimentArguments(args);
  if (options.mode === "prepare") { const manifest = await prepareExperiment(options); console.log(JSON.stringify({ status: "prepared_offline_synthetic_egress_not_authorized", batch: manifest.batch })); return; }
  const { folder, manifest } = await verifyExperiment(options.batch, options["expected-manifest-sha"]);
  if (options.mode === "check") { console.log(JSON.stringify({ status: "checked_offline_no_egress_authority", batch: options.batch })); return; }
  const authorization = await readExperimentAuthorization(options["synthetic-authorization"], options["expected-authorization-sha"], manifest, options["expected-manifest-sha"]);
  const arm = path.join(folder, "sparse-engine3"), execution = `${new Date().toISOString().replace(/[:.]/g, "-")}-${randomUUID().slice(0, 8)}`, output = path.join(arm, execution);
  const lock = await claimArm(arm, execution, options.mode === "resume");
  try {
    if (options.mode === "run") ensure(await fileHash(path.join(arm, "research.db")) === manifest.parentDatabaseSha256, "EXPERIMENT_MODIFIED_DATABASE_REQUIRES_EXPLICIT_RESUME");
    await mkdir(output); await writeNew(path.join(output, "authorization.json"), authorization);
    await writeNew(path.join(output, "execution.json"), { mode: options.mode, manifestSha256: options["expected-manifest-sha"], authorizationFileSha256: options["expected-authorization-sha"], target: TARGET, startedAt: new Date().toISOString(), sourceEgressAllowed: false });
    const env = await experimentCredentialEnvironment();
    const workerEnv = { ...env, NODE_OPTIONS:`--require ${JSON.stringify(path.join(folder,"harness/experiment-result-network-v07.cjs"))}`, N2C_EXPERIMENT_NETWORK_POLICY:manifest.networkPolicy, N2C_EXPERIMENT_NETWORK_LOG:path.join(output,"network-receipts.jsonl"), N2C_EXPERIMENT_AUTHORIZED: "1", N2C_EXPERIMENT_BATCH: options.batch, N2C_EXPERIMENT_EXECUTION: execution, N2C_EXPERIMENT_SNAPSHOT: manifest.runtime.root, N2C_EXPERIMENT_MANIFEST_SHA: options["expected-manifest-sha"], N2C_EXPERIMENT_AUTH_FILE: path.resolve(ROOT, options["synthetic-authorization"]), N2C_EXPERIMENT_AUTH_SHA: options["expected-authorization-sha"], N2C_EXPERIMENT_RESUME: options.mode === "resume" ? "1" : "0" };
    const result = await new Promise(resolve => { const child = spawn(process.execPath, [path.join(manifest.runtime.root, "node_modules/vitest/vitest.mjs"), "run", "--config", path.join(folder, "harness/experiment-result-timeout-acceptance-v07.config.ts")], { cwd: arm, env: workerEnv, windowsHide: true, stdio: "inherit" }); let failure; const marker = child.pid ? lock.child(child.pid).catch(e => { failure = safeFailure(e); child.kill(); }) : Promise.resolve(); child.on("error", e => { failure = safeFailure(e); }); child.on("close", async (exitCode, signal) => { await marker; resolve({ exitCode, signal, ...(failure ? { spawnFailure: failure } : {}) }); }); });
    await verifyExperiment(options.batch, options["expected-manifest-sha"]); await writeNew(path.join(output, "process-result.json"), { ...result, closedAt: new Date().toISOString(), qualityAcceptance: false }); if (result.exitCode !== 0) process.exitCode = 1;
  } finally { await lock.release(path.join(output, "released-executor-lock")); }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(error => { console.error(JSON.stringify(safeFailure(error))); process.exitCode = 1; });
