/** Compatibility boundary only. No planning, model, tool, auth or business result replacement. */
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import {RUNTIME_KIND,executionVerifier,validateManifest,sha} from './research-acceptance-runtime-contract-v07.mjs';
import {claimRuntimeWorker,verifyRuntimeWorker} from './research-acceptance-runtime-execution-v07.mjs';
export {OWNER,FIXTURES,SOURCES,objectiveFor,assertNoSecrets,assertPlanScope,ensure,safeFailure,sha,treeDigest,writeNew} from './current-agent-acceptance-v07.mjs';
const harness=path.dirname(fileURLToPath(import.meta.url)),folder=path.dirname(harness),bytes=await readFile(path.join(folder,'manifest.json'));
assert.equal(process.env.N2C_ACCEPTANCE_RUNTIME,folder,'EXPLICIT_VERSIONED_RUNTIME_REQUIRED');assert.equal(process.env.N2C_ACCEPTANCE_RUNTIME_MANIFEST_SHA256,sha(bytes),'RUNTIME_BOOTSTRAP_PIN_REQUIRED');
const manifest=JSON.parse(bytes);validateManifest(manifest,folder);
export const TARGET=Object.freeze({...manifest.target});
const verifier=executionVerifier(folder,process.env.N2C_ACCEPTANCE_RUNTIME_MANIFEST_SHA256);
let worker;
export const ROOT=manifest.workspaceRoot;
export const HOME=path.dirname(folder);
export const KIND=RUNTIME_KIND;
export async function safeFolder(batch){assert.equal(batch,manifest.batch,'RUNTIME_FIXED_BATCH_REQUIRED');return folder;}
export async function claimExecutionWorker(){assert(!worker,'RUNTIME_WORKER_ALREADY_CLAIMED');worker=await claimRuntimeWorker({folder,caseId:process.env.N2C_CURRENT_CASE,execution:process.env.N2C_CURRENT_EXECUTION});return worker;}
export async function verifyExecutionBoundary(){assert(worker,'RUNTIME_WORKER_NOT_CLAIMED');await verifyRuntimeWorker(folder,worker);const checked=await verifier.boundary();await verifyRuntimeWorker(folder,worker);return checked;}
export async function verifyPrepared(candidate){assert.deepEqual(candidate,manifest,'RUNTIME_MANIFEST_SUBSTITUTION');const verified=await verifyExecutionBoundary();return {folder:verified.folder,snapshot:verified.snapshot};}
export async function finalizeExecutionIntegrity(){assert(worker,'RUNTIME_WORKER_NOT_CLAIMED');await verifyRuntimeWorker(folder,worker);const checked=await verifier.finalize();await verifyRuntimeWorker(folder,worker);return checked;}
