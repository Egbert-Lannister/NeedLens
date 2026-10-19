/** Isolated one-logical-unit model-change probe. Never retries an entire research run. */
import {mkdir,readFile,writeFile,copyFile,cp,readdir} from "node:fs/promises";
import {constants} from "node:fs";
import {spawn} from "node:child_process";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {root,home,owner,sha,fileHash,inspectDatabase,targetConfig,childEnvironment,safeFailure} from "./continue-benchmark-v07.mjs";
import {verifyVersionedRuntime} from "./versioned-repair-continuation-v07.mjs";
import {buildVersionedSummary,verifyAuditLedger} from "./summarize-versioned-repair-v07.mjs";
import {batchPath,writeNew} from "./replay-evaluation-v07.mjs";
export {root,home,owner,sha,fileHash};
export const PROBE_KIND="model_changed_failed_logical_unit_probe";
export const PROBE_SOURCE_SHA="9a3dbe66622d2f7649990a4d8fa81858719318f8afec2e6b53eede68a528e4e6";
export const PROBE_CASES={consumer:{batch:"provider-versioned-repair-20260929-r1",purpose:"research_claims"},specific:{batch:"provider-versioned-repair-20260929-specific-r1",purpose:"research_v3_semantic_review"},sparse:{batch:"provider-versioned-repair-20260929-r1",purpose:"research_v3_semantic_review"}};
const parse=async file=>JSON.parse(await readFile(file,"utf8"));
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const scripts=["probe-failed-unit-v07.mjs","probe-failed-unit-v07.worker.test.ts","probe-failed-unit-v07.config.ts","summarize-versioned-repair-v07.mjs"];
const harnessHashes=async()=>Object.fromEntries(await Promise.all(scripts.map(async file=>[file,await fileHash(path.join(root,"scripts",file))])));
export function lastFailedModelUsage(rows,purpose) {
  const time=value=>typeof value==="number"?value:/^\d+$/.test(value)?Number(value):Date.parse(value);
  const latest=rows.filter(r=>!r.model.startsWith("source/")).sort((a,b)=>time(b.createdAt)-time(a.createdAt)||b.id.localeCompare(a.id))[0];
  if(!latest || latest.status!=="failed" || latest.purpose!==purpose)throw Error("LAST_FAILURE_PURPOSE_MISMATCH");
  return {id:latest.id,purpose:latest.purpose,model:latest.model,status:latest.status,totalTokens:latest.totalTokens,rowHash:sha(JSON.stringify(latest))};
}
export function probeReviewRetention({purpose,beforeRaw,afterRaw,beforeValid,afterValid,selected}) {
  const key=r=>r.key || `${r.claimId}:${r.citationIndex}`,current=new Map(afterRaw.map(r=>[key(r),r.hash])),valid=new Map(afterValid.map(r=>[key(r),r.hash]));
  for(const old of purpose==="research_claims"?beforeRaw:beforeValid)if(current.get(key(old))!==old.hash)throw Error("VALID_OLD_REVIEW_CHANGED");
  const invalidated=beforeValid.filter(r=>valid.get(key(r))!==r.hash).map(r=>({key:key(r),reviewHash:r.hash,reason:"append_only_claim_input_changed_cache_fingerprint",historicalRawReviewPreserved:true}));
  if(purpose==="research_v3_semantic_review") {
    if(invalidated.length)throw Error("SEMANTIC_STEP_INVALIDATED_VALID_CACHE");
    const old=new Map(beforeRaw.map(r=>[key(r),r.hash])),keys=new Set(selected.map(r=>r.key)),claimIds=new Set(selected.map(r=>r.key.slice(0,r.key.lastIndexOf(":"))));
    if(afterRaw.some(r=>current.get(key(r))!==old.get(key(r)) && !keys.has(key(r))))throw Error("UNSELECTED_REVIEW_CHANGED");
    if(beforeRaw.some(r=>!current.has(key(r)) && !claimIds.has(key(r).slice(0,key(r).lastIndexOf(":")))))throw Error("UNSELECTED_CLAIM_REVIEW_REMOVED");
  }
  return {unchangedValidInputUnits:beforeValid.length-invalidated.length,invalidatedButRawAuditPreserved:invalidated,inheritedArchivesRequired:true};
}
export async function readProbeSource(caseId,expectedHashes) {
  const spec=PROBE_CASES[caseId];if(!spec)throw Error("UNREGISTERED_PROBE_CASE");
  const folder=path.join(home,spec.batch),directory=path.join(folder,`${caseId}-engine3`),manifest=await parse(path.join(folder,"manifest.json"));
  const summary=await buildVersionedSummary(spec.batch),arm=summary.arms.find(a=>a.caseId===caseId);
  if(!arm?.terminal || !arm.childClosed || arm.childExitCode!==1 || arm.status!=="failed_not_accepted" || !arm.finalDatabaseVerified || !arm.audit?.allArchiveHashesVerified || manifest.sourceSha256!==PROBE_SOURCE_SHA)throw Error("SOURCE_NOT_VERIFIED_CLOSED_FAILURE");
  const checkpoint=inspectDatabase(path.join(directory,"research.db"));
  if(checkpoint.run.status!=="failed" || checkpoint.run.stage!=="analyzing" || checkpoint.run.revision!==1 || checkpoint.run.leaseToken!==null || checkpoint.run.leaseUntil!==null || checkpoint.taskStatuses.pending || checkpoint.taskStatuses.running)throw Error("PROBE_SOURCE_NOT_QUIESCENT");
  const latestFailedUsage=lastFailedModelUsage(checkpoint.usage,spec.purpose),metrics=await parse(path.join(directory,"metrics.json")),initial=await parse(path.join(directory,"original-checkpoint.json"));
  const sourceArm=manifest.arms.find(a=>a.caseId===caseId),auditFiles=await readdir(path.join(directory,"review-audits"));
  const hashes={database:arm.finalDatabaseSha256,metrics:await fileHash(path.join(directory,"metrics.json")),checkpoint:await fileHash(path.join(directory,"final-checkpoint.json")),manifest:await fileHash(path.join(folder,"manifest.json")),auditClosure:metrics.auditClosure.sha256,archives:Object.fromEntries(await Promise.all(auditFiles.map(async f=>[f,await fileHash(path.join(directory,"review-audits",f))])))};
  if(expectedHashes && !same(hashes,expectedHashes))throw Error("PROBE_SOURCE_CHANGED");
  return {caseId,...spec,directory,sourceRoot:manifest.snapshotRoot,checkpoint,hashes,latestFailedUsage,previousTarget:manifest.target,auditOptions:{lineage:{batch:spec.batch,caseId,sourceHashes:sourceArm.sourceHashes},closure:metrics.auditClosure,initialReviews:initial.retainedReviews,finalReviews:checkpoint.retainedReviews,expectedSummary:metrics.audit}};
}
export function assertProbeSelection(expected,actual) {
  if(!same(expected,actual))throw Object.assign(Error("PROBE_LOGICAL_INPUT_CHANGED"),{code:"PROBE_LOGICAL_INPUT_CHANGED"});
  if(actual.purpose!=="research_claims" && actual.purpose!=="research_v3_semantic_review")throw Error("PROBE_PURPOSE_NOT_ALLOWED");
  if(!actual.selected.length || actual.selected.some(u=>u.reviewAlreadyValid))throw Object.assign(Error("PROBE_CANNOT_REPEAT_VALID_REVIEW"),{code:"PROBE_CANNOT_REPEAT_VALID_REVIEW"});
}
export function protocolDiagnostics(message) {
  const marker="Diagnostics: ";if(typeof message!=="string" || !message.includes(marker))return null;
  try {const input=JSON.parse(message.slice(message.indexOf(marker)+marker.length));return {attempts:(Array.isArray(input.attempts)?input.attempts:[]).slice(0,6).map(a=>({finishReason:["stop","length","unknown","tool_calls","content_filter"].includes(a.finishReason)?a.finishReason:"unclassified",failureKind:["schema","truncated","empty","json_parse","provider_finish"].includes(a.failureKind)?a.failureKind:"unclassified",outputTokens:Number.isFinite(a.outputTokens)?a.outputTokens:null,outputCharacters:Number.isFinite(a.outputCharacters)?a.outputCharacters:null,issues:(Array.isArray(a.issues)?a.issues:[]).slice(0,12).map(i=>({code:["too_big","too_small","unrecognized_keys","invalid_type","invalid_enum_value","custom"].includes(i.code)?i.code:"unclassified",path:(Array.isArray(i.path)?i.path:[]).map(p=>Number.isInteger(p)?p:["claims","statement","semanticKey","limitations","relation","reviews","reason","groundedStatement"].includes(p)?p:"unclassified"),...(Number.isFinite(i.constraints?.maximum)?{maximum:i.constraints.maximum}:{})}))}))};}catch{return null;}
}
export async function verifyProbeManifest(manifest) {
  if(manifest.kind!==PROBE_KIND || manifest.timeoutMs!==300000 || manifest.target.endpoint!=="https://sytokens.cn/v1" || manifest.target.gatewayDeclaredModel!=="gpt-5.5" || manifest.logicalAdvances!==1 || !same(manifest.harnessFiles,await harnessHashes()))throw Error("PROBE_MANIFEST_CHANGED");
  if(!manifest.arms.length || new Set(manifest.arms.map(a=>a.caseId)).size!==manifest.arms.length)throw Error("PROBE_ARM_SCOPE_INVALID");
  for(const arm of manifest.arms){const source=await readProbeSource(arm.caseId,arm.sourceHashes);if(arm.sourceRoot!==source.sourceRoot || arm.directory!==`${arm.caseId}-engine3` || arm.runId!==source.checkpoint.run.id || arm.expectedPurpose!==source.purpose || !same(arm.latestFailedUsage,source.latestFailedUsage) || !same(arm.previousTarget,source.previousTarget))throw Error("PROBE_RUNTIME_CHANGED");await verifyVersionedRuntime(await parse(path.join(home,source.batch,"manifest.json")));}
}
export async function verifyInheritedAudit(output,arm,source) {
  for(const [file,hash] of Object.entries(arm.sourceHashes.archives))if(await fileHash(path.join(output,"inherited-review-audits",file))!==hash)throw Error("INHERITED_AUDIT_CHANGED");
  return verifyAuditLedger(path.join(output,"inherited-review-audits"),source.auditOptions);
}
export async function main(args=process.argv.slice(2)) {
  const value=name=>args.find(a=>a.startsWith(`--${name}=`))?.slice(name.length+3);
  if(args.includes("--prepare")===args.includes("--run") || value("timeout-ms")!=="300000")throw Error("EXPLICIT_PROBE_MODE_AND_TIMEOUT_REQUIRED");
  const batch=value("batch"),folder=batchPath(batch),target=targetConfig(value("endpoint"),value("model"));if(target.gatewayDeclaredModel!=="gpt-5.5")throw Error("ONLY_REGISTERED_GPT55_PROBE_AUTHORIZED");
  if(args.includes("--prepare")) {
    const cases=(value("cases") || "").split(",");if(!cases.length || new Set(cases).size!==cases.length || cases.some(c=>!PROBE_CASES[c]))throw Error("EXPLICIT_PROBE_CASES_REQUIRED");
    const sources=await Promise.all(cases.map(caseId=>readProbeSource(caseId)));await mkdir(folder);const arms=[];
    for(const source of sources){const directory=`${source.caseId}-engine3`,output=path.join(folder,directory);await mkdir(output);await copyFile(path.join(source.directory,"research.db"),path.join(output,"research.db"),constants.COPYFILE_EXCL);await cp(path.join(source.directory,"review-audits"),path.join(output,"inherited-review-audits"),{recursive:true,errorOnExist:true,force:false});
      if(await fileHash(path.join(output,"research.db"))!==source.hashes.database)throw Error("PROBE_CLONE_MISMATCH");await writeNew(path.join(output,"original-checkpoint.json"),source.checkpoint);
      const arm={caseId:source.caseId,directory,runId:source.checkpoint.run.id,sourceBatch:source.batch,sourceRoot:source.sourceRoot,sourceHashes:source.hashes,latestFailedUsage:source.latestFailedUsage,expectedPurpose:source.purpose,previousTarget:source.previousTarget};await verifyInheritedAudit(output,arm,source);arms.push(arm);}
    const manifest={batch,kind:PROBE_KIND,preparedAt:new Date().toISOString(),sourceSha256:PROBE_SOURCE_SHA,target,arms,harnessFiles:await harnessHashes(),timeoutMs:300000,logicalAdvances:1,resumeBody:{},retryFailedTasks:false,modelChanged:true,userSelectedModel:false,selectionAuthority:"assistant_selected_diagnostic_model_with_user_provider_authorization",scope:"Exactly one previously failed logical unit under unchanged frozen code. Inherited valid reviews cannot be selected. Model change and mixed history prevent a same-configuration comparison. Protocol pass is not semantic acceptance; no automatic full-run continuation.",costs:"Unknown gateway price; only new usage IDs count as new consumption"};await writeNew(path.join(folder,"manifest.json"),manifest);await verifyProbeManifest(manifest);console.log(JSON.stringify({status:"prepared_no_api_calls",batch,cases,sourceSha256:PROBE_SOURCE_SHA}));return;
  }
  const manifest=await parse(path.join(folder,"manifest.json"));if(!same(manifest.target,target))throw Error("PROBE_TARGET_CHANGED");await verifyProbeManifest(manifest);const env={...childEnvironment(process.env,target),RESEARCH_MODEL_TIMEOUT_MS:"300000"};
  await writeNew(path.join(folder,"execution-exclusive.json"),{startedAt:new Date().toISOString(),pid:process.pid});const results=[];
  for(const arm of manifest.arms){const output=path.join(folder,arm.directory);if(await fileHash(path.join(output,"research.db"))!==arm.sourceHashes.database)throw Error("PREPARED_PROBE_CHANGED");const exitCode=await new Promise((resolve,reject)=>{const child=spawn(process.execPath,[path.join(root,"node_modules/vitest/vitest.mjs"),"run","--config",path.join(root,"scripts/probe-failed-unit-v07.config.ts")],{cwd:root,env:{...env,NEED2CODE_UNIT_PROBE:"1",N2C_UNIT_PROBE_ROOT:arm.sourceRoot,N2C_UNIT_PROBE_OUTPUT:output},windowsHide:true,stdio:"inherit"});child.on("error",reject);child.on("close",resolve);});results.push({caseId:arm.caseId,exitCode});await writeFile(path.join(folder,"child-results.json"),JSON.stringify({kind:PROBE_KIND,results,protocolPassIsNotSemanticAcceptance:true},null,2));await verifyProbeManifest(manifest);const metrics=await parse(path.join(output,"metrics.json")).catch(()=>null);if(metrics?.failure?.httpStatus===402)break;}
  console.log(JSON.stringify({status:"all_probe_children_closed",results}));
}
if(process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url))main().catch(error=>{console.error(JSON.stringify(safeFailure(error)));process.exitCode=1;});
