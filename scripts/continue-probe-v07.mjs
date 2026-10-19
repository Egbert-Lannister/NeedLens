/** Fixed three passed probes only. No credentials are read from files. */
import {mkdir,readFile,writeFile,copyFile,readdir} from "node:fs/promises";
import {constants} from "node:fs";
import {DatabaseSync} from "node:sqlite";
import {spawn} from "node:child_process";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {root,home,owner,sha,fileHash,inspectDatabase,targetConfig,childEnvironment,safeFailure} from "./continue-benchmark-v07.mjs";
import {PROBE_SOURCE_SHA,PROBE_CASES,readProbeSource,verifyProbeManifest,verifyInheritedAudit,assertProbeSelection,probeReviewRetention} from "./probe-failed-unit-v07.mjs";
import {assertVersionedHistory} from "./versioned-repair-continuation-v07.mjs";
import {unitProjection,assertAppendOnly,SEMANTIC_SHA} from "./versioned-review-audit-v07.mjs";
import {partitionUsage,usageSummary} from "./summarize-provider-continuation-v07.mjs";
import {batchPath,writeNew} from "./replay-evaluation-v07.mjs";
export {root,home,owner,sha,fileHash};
export const SOURCE_BATCH="model-unit-probe-20260929-gpt55-r1",KIND="passed_probe_full_continuation",TIMEOUT_MS=300000;
const parse=async f=>JSON.parse(await readFile(f,"utf8")),same=(a,b)=>JSON.stringify(a)===JSON.stringify(b),requireThat=(v,c)=>{if(!v)throw Object.assign(Error(c),{code:c});};
const files=["continue-probe-v07.mjs","continue-probe-v07.worker.test.ts","continue-probe-v07.config.ts","inherit-probe-audit-v07.mjs"];
const harnessHashes=async()=>Object.fromEntries(await Promise.all(files.map(async f=>[f,await fileHash(path.join(root,"scripts",f))])));
export async function readPassedProbe(caseId,expectedHashes) {
  requireThat(Boolean(PROBE_CASES[caseId]),"UNREGISTERED_PASSED_PROBE");
  const folder=path.join(home,SOURCE_BATCH),directory=path.join(folder,`${caseId}-engine3`),manifest=await parse(path.join(folder,"manifest.json"));await verifyProbeManifest(manifest);
  const arm=manifest.arms.find(a=>a.caseId===caseId),results=(await parse(path.join(folder,"child-results.json"))).results,child=results.filter(r=>r.caseId===caseId);
  requireThat(arm && child.length===1 && child[0].exitCode===0,"PROBE_CHILD_NOT_CLOSED_SUCCESS");
  const parent=await readProbeSource(caseId,arm.sourceHashes);await verifyInheritedAudit(directory,arm,parent);
  const metrics=await parse(path.join(directory,"metrics.json")),checkpoint=inspectDatabase(path.join(directory,"research.db")),saved=await parse(path.join(directory,"final-checkpoint.json"));
  requireThat(same(checkpoint,saved),"PASSED_PROBE_DATABASE_CHANGED");
  requireThat(metrics.status==="protocol_step_passed_not_semantic_acceptance" && !metrics.failure && !metrics.integrityFailure && metrics.logicalAdvances===1 && metrics.guardedCalls===1 && metrics.newModel==="openai/gpt-5.5" && metrics.sourceSha256===PROBE_SOURCE_SHA,"PROBE_NOT_VERIFIED_PROTOCOL_PASS");
  requireThat(checkpoint.run.status==="running" && checkpoint.run.stage==="analyzing" && checkpoint.run.engineVersion===3 && checkpoint.run.revision===1 && !checkpoint.run.serverAdvance && checkpoint.run.leaseToken===null && checkpoint.run.leaseUntil===null && !checkpoint.taskStatuses.pending && !checkpoint.taskStatuses.running,"PASSED_PROBE_NOT_QUIESCENT");
  assertVersionedHistory(parent.checkpoint,checkpoint);
  const usage=partitionUsage(parent.checkpoint.usage,checkpoint.usage),oldIds=new Set(parent.checkpoint.usage.map(u=>u.id)),newUsage=checkpoint.usage.filter(u=>!oldIds.has(u.id));
  requireThat(same(usage.new,metrics.newUsage) && same(usage.historical,metrics.historicalUsage) && same(newUsage,await parse(path.join(directory,"new-usage.json"))) && newUsage.length===1 && newUsage[0].status==="success" && newUsage[0].model==="openai/gpt-5.5" && newUsage[0].purpose===arm.expectedPurpose,"PASSED_PROBE_USAGE_CHANGED");
  const inputProof=await parse(path.join(directory,"logical-input-proof.json")),outputProof=await parse(path.join(directory,"logical-output-proof.json"));
  const dispatchNames=(await readdir(directory)).filter(f=>/^dispatch-\d+\.json$/.test(f)).sort();requireThat(dispatchNames.length===1,"PASSED_PROBE_DISPATCH_COUNT");
  const dispatches=await Promise.all(dispatchNames.map(f=>parse(path.join(directory,f))));
  requireThat(outputProof.status===metrics.status && same(inputProof.sourceHashes,arm.sourceHashes) && same(inputProof.selection,outputProof.beforeSelection) && dispatches.every(d=>same(d.selection,inputProof.selection) && same(d.target,manifest.target)),"PASSED_PROBE_PROOFS_CHANGED");
  const artifactNames=["research.db","metrics.json","final-checkpoint.json","original-checkpoint.json","logical-input-proof.json","logical-output-proof.json","new-usage.json",...dispatchNames];
  const hashes={database:await fileHash(path.join(directory,"research.db")),manifest:await fileHash(path.join(folder,"manifest.json")),closedChild:sha(JSON.stringify(child[0])),artifacts:Object.fromEntries(await Promise.all(artifactNames.map(async f=>[f,await fileHash(path.join(directory,f))]))),parent:parent.hashes};
  if(expectedHashes)requireThat(same(hashes,expectedHashes),"PASSED_PROBE_SOURCE_CHANGED");
  return {caseId,directory,sourceRoot:arm.sourceRoot,checkpoint,hashes,parent,arm,inputProof,outputProof,dispatches,newUsage};
}
/** Same SQL ordering as the frozen probe/controller, including createdAt ties. */
export function captureStored(database,modules) {
  const db=new DatabaseSync(database,{readOnly:true});try {
    const run=db.prepare("SELECT id,researchState FROM ValidationRun").get(),state=JSON.parse(run.researchState),revision=state.revision;
    const plan=JSON.parse(db.prepare("SELECT data FROM ResearchPlan WHERE runId=? AND revision=? ORDER BY version DESC LIMIT 1").get(run.id,revision).data);
    const rows=db.prepare("SELECT * FROM ResearchEvidence WHERE runId=? AND revision=?").all(run.id,revision),evidence=modules.evidence.readEvidence(rows).filter(e=>!modules.types.isExcluded(e));
    const claims=db.prepare("SELECT id,data FROM ResearchClaimV3 WHERE runId=? AND revision=? ORDER BY createdAt ASC").all(run.id,revision).map(r=>({...JSON.parse(r.data),id:r.id}));
    const processed=db.prepare("SELECT evidenceId FROM ResearchProcessedEvidenceV3 WHERE runId=? AND revision=?").all(run.id,revision).map(r=>r.evidenceId),done=new Set(processed);
    const scoped=state.dirtyHypothesisIds?.length?{...plan,hypotheses:plan.hypotheses.filter(h=>state.dirtyHypothesisIds.includes(h.id))}:plan,input={plan,evidence,claims,corrections:state.corrections};
    const chunks=modules.claims.selectClaimBatch(modules.claims.evidenceChunks(evidence).filter(c=>!done.has(c.key)),scoped),units=modules.semantic.semanticReviewUnits(input);
    const selected=chunks.length?chunks.map(c=>({key:c.key,evidenceId:c.evidenceId,textHash:sha(c.text),recordHash:sha(JSON.stringify(c.record)),reviewAlreadyValid:false})):modules.semantic.selectSemanticReviewBatch(input).map(u=>({key:`${u.claim.id}:${u.citationIndex}`,fingerprint:u.fingerprint,projectionHash:sha(JSON.stringify(unitProjection(input,u))),reviewAlreadyValid:Boolean(u.review)}));
    return {input,units,processed,selection:{purpose:chunks.length?"research_claims":"research_v3_semantic_review",contextHash:sha(JSON.stringify({input,processed,scoped})),selected},validReviews:units.filter(u=>u.review).map(u=>({key:`${u.claim.id}:${u.citationIndex}`,hash:sha(JSON.stringify(u.review))}))};
  }finally{db.close();}
}
export function verifyProbeTransition(source,before,after) {
  assertProbeSelection(source.inputProof.selection,before.selection);requireThat(same(after.selection,source.outputProof.afterSelection) && same(before.validReviews,source.inputProof.validReviews) && same(after.validReviews,source.outputProof.afterValidReviews),"PROBE_CAPTURE_PROOF_MISMATCH");
  const changed=after.input.claims.filter(c=>!same(c,before.input.claims.find(old=>old.id===c.id)));requireThat(same(changed,source.outputProof.newOrChangedClaims),"PROBE_CLAIM_OUTPUT_MISMATCH");
  const retention=probeReviewRetention({purpose:before.selection.purpose,beforeRaw:source.parent.checkpoint.retainedReviews,afterRaw:source.checkpoint.retainedReviews,beforeValid:before.validReviews,afterValid:after.validReviews,selected:before.selection.selected});requireThat(same(retention,source.outputProof.retention),"PROBE_RETENTION_PROOF_MISMATCH");
  if(before.selection.purpose==="research_claims") {for(const claim of before.input.claims)assertAppendOnly(before.input,after.input,claim.id);const added=after.processed.filter(id=>!before.processed.includes(id));requireThat(same(added.slice().sort(),before.selection.selected.map(s=>s.key).sort()),"PROBE_PROCESSED_CHUNK_MISMATCH");}
  else requireThat(same(before.processed,after.processed),"SEMANTIC_PROBE_CHANGED_PROCESSED_CHUNKS");
}
export async function verifyContinuationManifest(manifest) {
  requireThat(manifest.kind===KIND && manifest.sourceBatch===SOURCE_BATCH && manifest.sourceSha256===PROBE_SOURCE_SHA && manifest.semanticModuleSha256===SEMANTIC_SHA && manifest.timeoutMs===TIMEOUT_MS && manifest.target.gatewayDeclaredModel==="gpt-5.5" && manifest.target.endpoint==="https://sytokens.cn/v1" && same(manifest.harnessFiles,await harnessHashes()),"PROBE_CONTINUATION_MANIFEST_CHANGED");
  requireThat(manifest.arms.length>0 && new Set(manifest.arms.map(a=>a.caseId)).size===manifest.arms.length,"CONTINUATION_ARMS_INVALID");
  for(const arm of manifest.arms){const source=await readPassedProbe(arm.caseId,arm.sourceHashes);requireThat(arm.sourceRoot===source.sourceRoot && arm.runId===source.checkpoint.run.id && arm.directory===`${arm.caseId}-engine3` && same(arm.ledgerOrigin,source.parent.auditOptions.lineage),"CONTINUATION_RUNTIME_CHANGED");}
}
export async function verifyImportedProvenance(output,source,bridge,closure) {
  const parentIndex=await parse(path.join(output,"parent-audit-index.json"));requireThat(await fileHash(path.join(output,"parent-audit-index.json"))===source.parent.auditOptions.closure.sha256,"ANCESTOR_CLOSURE_CHANGED");
  requireThat(same(bridge.probeHashes,source.hashes) && bridge.probeBatch===SOURCE_BATCH && bridge.caseId===source.caseId && bridge.apiCallsByThisImport===0 && same(bridge.probeUsageIds,source.newUsage.map(u=>u.id)),"PROBE_BRIDGE_CHANGED");
  const index=await parse(path.join(output,"review-audits","audit-index.json"));requireThat(await fileHash(path.join(output,"review-audits","audit-index.json"))===closure.sha256,"DESCENDANT_CLOSURE_CHANGED");
  for(const [file,hash] of Object.entries(parentIndex.files))requireThat(index.files[file]===hash && await fileHash(path.join(output,"review-audits",file))===hash,"ANCESTOR_PREFIX_CHANGED");
  requireThat(bridge.events.first===Object.keys(parentIndex.files).length+1 && bridge.events.last>=bridge.events.first-1,"PROBE_IMPORT_RANGE_INVALID");
  for(const [file,hash] of Object.entries(index.files)){if(parentIndex.files[file])continue;requireThat(await fileHash(path.join(output,"review-audits",file))===hash,"DESCENDANT_EVENT_CHANGED");const event=await parse(path.join(output,"review-audits",file)),seq=Number(file.split("-")[0]);if(seq<=bridge.events.last)requireThat(event.execution?.kind==="historical_probe_import" && event.execution.apiCallsByThisImport===0 && same(event.execution.probeHashes,source.hashes),"PROBE_IMPORT_PROVENANCE_INVALID");else requireThat(same(event.execution,bridge.liveExecution),"LIVE_EXECUTION_PROVENANCE_INVALID");}
  return {ancestorPrefixVerified:true,probeImportVerified:true,importedCalls:0};
}
export async function main(args=process.argv.slice(2)) {
  const value=n=>args.find(a=>a.startsWith(`--${n}=`))?.slice(n.length+3);requireThat(args.includes("--prepare")!==args.includes("--run") && value("timeout-ms")==="300000" && value("source")===SOURCE_BATCH,"EXPLICIT_CONTINUATION_SCOPE_REQUIRED");
  const batch=value("batch"),folder=batchPath(batch),target=targetConfig(value("endpoint"),value("model"));requireThat(target.gatewayDeclaredModel==="gpt-5.5","REGISTERED_GPT55_REQUIRED");
  if(args.includes("--prepare")){const cases=(value("cases")||"").split(",");requireThat(cases.length>0 && new Set(cases).size===cases.length && cases.every(c=>PROBE_CASES[c]),"EXPLICIT_CONTINUATION_CASES_REQUIRED");const sources=await Promise.all(cases.map(c=>readPassedProbe(c)));await mkdir(folder);const arms=[];
    for(const source of sources){const directory=`${source.caseId}-engine3`,output=path.join(folder,directory);await mkdir(output);await copyFile(path.join(source.directory,"research.db"),path.join(output,"research.db"),constants.COPYFILE_EXCL);requireThat(await fileHash(path.join(output,"research.db"))===source.hashes.database,"PASSED_PROBE_CLONE_CHANGED");await writeNew(path.join(output,"original-checkpoint.json"),source.checkpoint);arms.push({caseId:source.caseId,directory,runId:source.checkpoint.run.id,sourceRoot:source.sourceRoot,sourceHashes:source.hashes,ledgerOrigin:source.parent.auditOptions.lineage});}
    const manifest={batch,kind:KIND,preparedAt:new Date().toISOString(),sourceBatch:SOURCE_BATCH,sourceSha256:PROBE_SOURCE_SHA,semanticModuleSha256:SEMANTIC_SHA,target,timeoutMs:TIMEOUT_MS,arms,harnessFiles:await harnessHashes(),entry:"Already-running, quiescent, closed passed-probe copy; no resume/reset/retry_failed; advance next step",scope:"Foreground full continuation from successful one-step probes; retained source scope and engine stop rules, no overall time/round/cost limit",ledger:"Original ledger lineage remains origin; historical probe imports and new execution explicitly labelled; valid review reuse, append-only invalidation with immutable audit history",costs:"Gateway prices unknown; previous usage retained by ID, not billed again as new consumption",comparison:"Mixed providers and shared dependencies; not a fair same-configuration benchmark or semantic acceptance"};await writeNew(path.join(folder,"manifest.json"),manifest);await verifyContinuationManifest(manifest);console.log(JSON.stringify({status:"prepared_no_api_calls",batch,cases}));return;}
  const manifest=await parse(path.join(folder,"manifest.json"));requireThat(same(target,manifest.target),"CONTINUATION_TARGET_CHANGED");await verifyContinuationManifest(manifest);const env={...childEnvironment(process.env,target),RESEARCH_MODEL_TIMEOUT_MS:"300000"};await writeNew(path.join(folder,"execution-exclusive.json"),{startedAt:new Date().toISOString(),pid:process.pid});const results=[];
  for(const arm of manifest.arms){const output=path.join(folder,arm.directory);requireThat(await fileHash(path.join(output,"research.db"))===arm.sourceHashes.database,"CONTINUATION_CLONE_CHANGED");const exitCode=await new Promise((resolve,reject)=>{const child=spawn(process.execPath,[path.join(root,"node_modules/vitest/vitest.mjs"),"run","--config",path.join(root,"scripts/continue-probe-v07.config.ts")],{cwd:root,env:{...env,NEED2CODE_PROBE_CONTINUATION:"1",N2C_PROBE_CONTINUATION_ROOT:arm.sourceRoot,N2C_PROBE_CONTINUATION_OUTPUT:output},windowsHide:true,stdio:"inherit"});child.on("error",reject);child.on("close",resolve);});results.push({caseId:arm.caseId,exitCode});await writeFile(path.join(folder,"child-results.json"),JSON.stringify({kind:KIND,results,completedIsNotAccepted:true},null,2));await verifyContinuationManifest(manifest);const m=await parse(path.join(output,"metrics.json")).catch(()=>null);if(m?.failure?.httpStatus===402)break;}console.log(JSON.stringify({status:"all_started_children_closed",results}));
}
if(process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url))main().catch(e=>{console.error(JSON.stringify(safeFailure(e)));process.exitCode=1;});
