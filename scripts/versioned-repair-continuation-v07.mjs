/** Explicit new snapshot and isolated continuation; original parents remain read-only. */
import {mkdir,readFile,writeFile,copyFile,cp,stat} from "node:fs/promises";
import {constants} from "node:fs";
import {spawn} from "node:child_process";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {root,home,owner,SOURCES,sha,fileHash,sourceDigest,inspectDatabase,targetConfig,childEnvironment,safeFailure} from "./continue-benchmark-v07.mjs";
import {readRepairSource,readReviewInput,dependencyFingerprint,verifyRepairRuntime,SEMANTIC_MODULE} from "./repair-provider-continuation-v07.mjs";
import {batchPath,writeNew} from "./replay-evaluation-v07.mjs";
import {SEMANTIC_SHA} from "./versioned-review-audit-v07.mjs";
export {root,home,owner,sha,fileHash,sourceDigest,readReviewInput};
export const VERSIONED_SOURCE="provider-repair-20260929-r1";
export const KIND="versioned_repaired_runtime_provider_changed_continuation";
export const TIMEOUT_MS=300000;
const HARNESS_FILES=["scripts/versioned-review-audit-v07.mjs","scripts/versioned-repair-continuation-v07.mjs","scripts/versioned-repair-continuation-v07.config.ts","scripts/versioned-repair-continuation-v07.worker.test.ts","scripts/continue-benchmark-v07.mjs","scripts/repair-provider-continuation-v07.mjs","scripts/replay-evaluation-v07.mjs"];
const harnessFingerprint=async()=>Object.fromEntries(await Promise.all(HARNESS_FILES.map(async file=>[file,await fileHash(path.join(root,file))])));
const parse=async file=>JSON.parse(await readFile(file,"utf8"));
export function assertVersionedSource({caseId,metrics,expectedFinal,actual,child}) {
  const r=actual.run;
  if(!SOURCES[caseId] || metrics.caseId!==caseId || metrics.kind!=="repaired_runtime_provider_changed_continuation" || metrics.status!=="failed_not_accepted" || child?.caseId!==caseId || child.exitCode!==1) throw Error("SOURCE_NOT_CLOSED_FAILED_ARM");
  if(r.status!=="failed" || r.engineVersion!==3 || r.serverAdvance!==0 || r.revision!==1 || r.leaseToken!==null || r.leaseUntil!==null || r.purged || actual.taskStatuses.pending || actual.taskStatuses.running || !actual.approvedPlans || r.objectiveHash!==SOURCES[caseId].objectiveHash) throw Error("SOURCE_NOT_QUIESCENT_REVISION_ONE");
  if(metrics.stage!==r.stage || JSON.stringify(actual)!==JSON.stringify(expectedFinal)) throw Error("SOURCE_CHECKPOINT_MISMATCH");
}
export async function readVersionedSource(caseId,expected) {
  if(!SOURCES[caseId]) throw Error("UNKNOWN_CASE");
  const folder=path.join(home,VERSIONED_SOURCE),dir=path.join(folder,`${caseId}-engine3`),database=path.join(dir,"research.db");
  for(const suffix of ["-wal","-journal"]) if(await stat(database+suffix).then(s=>s.size>0).catch(()=>false)) throw Error("SOURCE_JOURNAL_NOT_CLOSED");
  const manifest=await parse(path.join(folder,"manifest.json")),metrics=await parse(path.join(dir,"metrics.json")),final=await parse(path.join(dir,"final-checkpoint.json"));
  const child=(await parse(path.join(folder,"child-results.json"))).results.find(c=>c.caseId===caseId);
  if(manifest.batch!==VERSIONED_SOURCE || manifest.kind!=="repaired_runtime_provider_changed_continuation" || manifest.semanticModuleSha256!==SEMANTIC_SHA) throw Error("SOURCE_LINEAGE_MISMATCH");
  const hash=await fileHash(database),checkpoint=inspectDatabase(database);assertVersionedSource({caseId,metrics,expectedFinal:final,actual:checkpoint,child});
  const ancestor=await readRepairSource(caseId,manifest.arms.find(a=>a.caseId===caseId)?.sourceHashes);
  const hashes={database:hash,metrics:await fileHash(path.join(dir,"metrics.json")),finalCheckpoint:await fileHash(path.join(dir,"final-checkpoint.json")),sourceManifest:await fileHash(path.join(folder,"manifest.json")),closedChildEntry:sha(JSON.stringify(child)),ancestorDatabase:ancestor.hashes.database};
  if(await fileHash(database)!==hash || expected && JSON.stringify(expected)!==JSON.stringify(hashes)) throw Error("SOURCE_ARTIFACTS_CHANGED");
  return {database,checkpoint,hashes,target:manifest.target,previousFailure:metrics.failure,ancestorDatabase:ancestor.database};
}
/** All non-review history stays immutable. Reviews have their own stronger write-once version ledger. */
export function assertVersionedHistory(before,after) {
  if(before.run.id!==after.run.id || before.run.projectId!==after.run.projectId || after.run.revision!==1 || after.run.engineVersion!==3) throw Error("HISTORY_SCOPE_CHANGED");
  for(const table of ["ResearchUsage","ResearchPlan","ResearchEvidence","ResearchProcessedEvidenceV3","ResearchSnapshot"]) {
    const current=new Map(after.hashes[table].map(r=>[r.id,r.hash]));
    if(before.hashes[table].some(r=>current.get(r.id)!==r.hash)) throw Error(`IMMUTABLE_HISTORY_CHANGED_${table}`);
  }
}
export async function verifyVersionedRuntime(manifest) {
  if(manifest.kind!==KIND || manifest.sourceBatch!==VERSIONED_SOURCE || manifest.timeoutMs!==TIMEOUT_MS || manifest.semanticModuleSha256!==SEMANTIC_SHA) throw Error("VERSIONED_RUNTIME_CONTRACT_MISMATCH");
  if(JSON.stringify(manifest.harnessFiles)!==JSON.stringify(await harnessFingerprint()))throw Error("VERSIONED_HARNESS_CHANGED");
  return verifyRepairRuntime(manifest);
}
export async function main(args=process.argv.slice(2)) {
  const value=name=>args.find(a=>a.startsWith(`--${name}=`))?.slice(name.length+3);
  if(value("source")!==VERSIONED_SOURCE || value("timeout-ms")!==String(TIMEOUT_MS) || args.includes("--prepare")===args.includes("--run")) throw Error("EXPLICIT_SOURCE_TIMEOUT_AND_MODE_REQUIRED");
  const batch=value("batch"),folder=batchPath(batch),target=targetConfig(value("endpoint"),value("model"));
  if(args.includes("--prepare")) {
    const cases=(value("cases") || "").split(",");if(!cases.length || new Set(cases).size!==cases.length || cases.some(c=>!SOURCES[c])) throw Error("EXPLICIT_UNIQUE_CASES_REQUIRED");
    const sources=await Promise.all(cases.map(async caseId=>({caseId,...await readVersionedSource(caseId)})));
    if(sources.some(s=>JSON.stringify(s.target)!==JSON.stringify(target))) throw Error("TARGET_CHANGED");
    const sourceSha256=await sourceDigest(root),semanticModuleSha256=await fileHash(path.join(root,SEMANTIC_MODULE));if(semanticModuleSha256!==SEMANTIC_SHA) throw Error("SEMANTIC_MODULE_CHANGED");
    const dependencies=await dependencyFingerprint(),harnessFiles=await harnessFingerprint();await mkdir(folder);const snapshotRoot=path.join(folder,"snapshot");await mkdir(snapshotRoot);await mkdir(path.join(snapshotRoot,"prisma"));
    await cp(path.join(root,"src"),path.join(snapshotRoot,"src"),{recursive:true,errorOnExist:true,force:false});
    const snapshotFiles={};for(const file of ["prisma/schema.prisma","package.json","package-lock.json","tsconfig.json"]) { snapshotFiles[file]=await fileHash(path.join(root,file));await copyFile(path.join(root,file),path.join(snapshotRoot,file),constants.COPYFILE_EXCL); }
    if(await sourceDigest(root)!==sourceSha256 || await sourceDigest(snapshotRoot)!==sourceSha256) throw Error("SOURCE_CHANGED_DURING_FREEZE");
    const arms=[];for(const source of sources) {
      const directory=`${source.caseId}-engine3`,output=path.join(folder,directory);await mkdir(output);await copyFile(source.database,path.join(output,"research.db"),constants.COPYFILE_EXCL);
      if(await fileHash(path.join(output,"research.db"))!==source.hashes.database) throw Error("CLONE_MISMATCH");await readVersionedSource(source.caseId,source.hashes);await writeNew(path.join(output,"original-checkpoint.json"),source.checkpoint);
      arms.push({caseId:source.caseId,directory,runId:source.checkpoint.run.id,stage:source.checkpoint.run.stage,sourceHashes:source.hashes,previousFailure:source.previousFailure,ancestorDatabase:source.ancestorDatabase});
    }
    const manifest={batch,kind:KIND,sourceBatch:VERSIONED_SOURCE,preparedAt:new Date().toISOString(),snapshotRoot,sourceSha256,semanticModuleSha256,snapshotFiles,dependencies,harnessFiles,target,arms,timeoutMs:TIMEOUT_MS,resumeBody:{},retryFailedTasks:false,
      historyPolicy:"Append-only claims; every old and new successful audit is write-once archived. Changed limitations require actual re-review. Citation-only coarse fingerprint invalidation permits explicitly logged redundant re-review, never silent fingerprint migration or new evidence accounting. Still-valid cached units cannot repeat. Nonappend changes and source retirement fail closed.",
      fairSameConfigurationComparison:false,scope:"Mixed provider history and repaired production runtime; shared installed root dependencies, no independent npm ci. Report completion is not semantic acceptance.",costs:"Gateway prices unknown; copied parent usage and new calls reported separately"};
    await writeNew(path.join(folder,"manifest.json"),manifest);await verifyVersionedRuntime(manifest);console.log(JSON.stringify({status:"prepared_no_api_calls",batch,cases,sourceSha256,timeoutMs:TIMEOUT_MS}));return;
  }
  const manifest=await parse(path.join(folder,"manifest.json"));if(JSON.stringify(manifest.target)!==JSON.stringify(target)) throw Error("TARGET_CHANGED");
  const snapshot=await verifyVersionedRuntime(manifest),env={...childEnvironment(process.env,target),RESEARCH_MODEL_TIMEOUT_MS:String(TIMEOUT_MS)};
  await writeNew(path.join(folder,"execution-exclusive.json"),{startedAt:new Date().toISOString(),pid:process.pid});const results=[];
  for(const arm of manifest.arms) {
    await readVersionedSource(arm.caseId,arm.sourceHashes);const output=path.join(folder,arm.directory);if(await fileHash(path.join(output,"research.db"))!==arm.sourceHashes.database) throw Error("PREPARED_COPY_CHANGED");
    const exitCode=await new Promise((resolve,reject)=>{const child=spawn(process.execPath,[path.join(root,"node_modules/vitest/vitest.mjs"),"run","--config",path.join(root,"scripts/versioned-repair-continuation-v07.config.ts")],{cwd:root,env:{...env,NEED2CODE_VERSIONED_CONTINUATION:"1",N2C_VERSIONED_ROOT:snapshot,N2C_VERSIONED_OUTPUT:output},windowsHide:true,stdio:"inherit"});child.on("error",reject);child.on("close",resolve);});
    await readVersionedSource(arm.caseId,arm.sourceHashes);await verifyVersionedRuntime(manifest);results.push({caseId:arm.caseId,exitCode});await writeFile(path.join(folder,"child-results.json"),JSON.stringify({kind:KIND,results,parentExitZeroIsNotAcceptance:true},null,2));
    const metrics=await parse(path.join(output,"metrics.json")).catch(()=>null);if(metrics?.failure?.httpStatus===402)break;
  }
  console.log(JSON.stringify({status:"all_dispatched_children_closed_not_acceptance",results}));
}
if(process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url))main().catch(error=>{console.error(JSON.stringify(safeFailure(error)));process.exitCode=1;});
