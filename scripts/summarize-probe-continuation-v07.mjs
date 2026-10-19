/** Offline accounting only. Snapshots never attest terminal integrity or invoke a model. */
import {readFile,stat,writeFile} from "node:fs/promises";
import {DatabaseSync} from "node:sqlite";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {KIND,SOURCE_BATCH,root,home,sha,fileHash,readPassedProbe,verifyContinuationManifest,verifyImportedProvenance} from "./continue-probe-v07.mjs";
import {inspectDatabase} from "./continue-benchmark-v07.mjs";
import {assertVersionedHistory} from "./versioned-repair-continuation-v07.mjs";
import {verifyAuditLedger} from "./summarize-versioned-repair-v07.mjs";
import {TERMINAL_STATUSES,partitionUsage,usageSummary,sumUsage} from "./summarize-provider-continuation-v07.mjs";
import {writeNew} from "./replay-evaluation-v07.mjs";

const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const ensure=(condition,message)=>{if(!condition)throw Error(message);};
const parse=async file=>JSON.parse(await readFile(file,"utf8"));
const optional=async file=>{try{return await parse(file);}catch(error){if(error.code==="ENOENT")return null;throw error;}};
const digest=value=>typeof value==="string" && /^[a-f0-9]{64}$/.test(value);
const simple=value=>typeof value==="string" && /^[\w-]+$/.test(value);
const relative=file=>path.relative(root,file).replaceAll("\\","/");

export function validateChildResults(manifest,children) {
  ensure(manifest.kind===KIND && manifest.sourceBatch===SOURCE_BATCH && simple(manifest.batch),"Continuation manifest scope invalid");
  ensure(Array.isArray(manifest.arms) && manifest.arms.length>0 && new Set(manifest.arms.map(a=>a.caseId)).size===manifest.arms.length && manifest.arms.every(a=>simple(a.caseId) && a.directory===`${a.caseId}-engine3`),"Continuation arm scope invalid");
  if(children)ensure(children.kind===KIND && Array.isArray(children.results) && new Set(children.results.map(c=>c.caseId)).size===children.results.length && children.results.every(c=>manifest.arms.some(a=>a.caseId===c.caseId)),"Closed-child scope or duplicate mismatch");
}

export function snapshotArm(arm,child,metrics,progress) {
  if(metrics)ensure(metrics.kind===KIND && metrics.caseId===arm.caseId,"Snapshot metric scope mismatch");
  if(progress)ensure(progress.kind===KIND && progress.caseId===arm.caseId,"Snapshot progress scope mismatch");
  const childClosed=Number.isInteger(child?.exitCode);
  return {caseId:arm.caseId,status:childClosed?(TERMINAL_STATUSES.has(metrics?.status)?"reported_terminal_unverified":"closed_incomplete_artifacts"):"in_progress",reportedOutcome:metrics?.status || null,childClosed,childExitCode:child?.exitCode ?? null,terminal:false,stage:progress?.stage || metrics?.stage || null,round:progress?.round ?? null,counts:progress?.counts || null,reportedNewUsage:metrics?.newUsage || progress?.newUsage || null,reportedAudit:progress?.audit || metrics?.audit || null,accepted:false,integrityVerified:false};
}

/** Row-ID boundaries separate the successful probe's real call from its zero-call import. */
export function probeAccounting({parent,passed,final=null,metrics=null,probeUsage=null}) {
  const inherited=partitionUsage(parent.usage,passed.usage),fresh=final?partitionUsage(passed.usage,final.usage):null;
  const parentIds=new Set(parent.usage.map(u=>u.id)),probeRows=passed.usage.filter(u=>!parentIds.has(u.id));
  ensure(probeRows.length===1 && probeRows[0].status==="success" && probeRows[0].model==="openai/gpt-5.5","Passed-probe usage must be one retained successful call");
  if(probeUsage)ensure(same(probeRows,probeUsage),"Passed-probe immutable usage rows changed");
  if(metrics) {
    ensure(metrics.kind===KIND && fresh,"Terminal metrics require matching final usage");
    ensure(same(metrics.newUsage,fresh.new) && same(metrics.historicalUsage,fresh.historical) && same(metrics.inheritedProbeUsage,inherited.new),"Metrics differ from immutable usage-ID accounting");
  }
  return {preProbeHistorical:inherited.historical,passedProbeAdditional:inherited.new,historicalCopiedTotal:usageSummary(passed.usage),probeImportCalls:0,continuationAdditional:fresh?.new || null};
}

export function assertProbeTerminal(metrics,exitCode,final) {
  ensure(TERMINAL_STATUSES.has(metrics?.status) && Number.isInteger(exitCode),"Terminal outcome requires a closed child and registered outcome");
  if(metrics.status==="completed_pending_semantic_review")ensure(exitCode===0 && final.run.status==="completed" && !metrics.failure && !metrics.integrityFailure,"Claimed completion contradicts child, saved run, or failure");
  else ensure(exitCode!==0,"Non-completed worker outcome cannot have successful child exit");
  if(metrics.status==="requires_operator_input")ensure(["clarifying","awaiting_plan","paused","cancelled"].includes(final.run.status),"Operator-input outcome contradicts saved run");
  ensure(final.run.leaseToken===null && final.run.leaseUntil===null && !final.run.serverAdvance,"Terminal run has a live lease or server advancement");
}

export function validateMetrics({manifest,arm,metrics,final,source}) {
  ensure(metrics.kind===KIND && metrics.caseId===arm.caseId && metrics.sourceSha256===manifest.sourceSha256 && same(metrics.sourceHashes,arm.sourceHashes) && same(metrics.ledgerOrigin,arm.ledgerOrigin),"Terminal metric source or lineage mismatch");
  ensure(metrics.model===manifest.target.adapterModelLabel && metrics.gatewayDeclaredModel===manifest.target.gatewayDeclaredModel && metrics.model==="openai/gpt-5.5","Terminal model identity label mismatch");
  ensure(metrics.stage===final.run.stage && metrics.runStatus===final.run.status && final.run.id===arm.runId && same(source.checkpoint.run.id,arm.runId),"Terminal metric saved-run mismatch");
  ensure(metrics.semanticAcceptance===false && metrics.sharedDependenciesNotIndependent===true,"Terminal acceptance/dependency labels changed");
  ensure(digest(metrics.finalDatabaseSha256) && digest(metrics.probeImportSha256),"Terminal database/import digest missing");
}

export function validateBridge({manifest,arm,source,bridge}) {
  const execution={kind:"live_continuation",batch:manifest.batch,caseId:arm.caseId,model:manifest.target.adapterModelLabel,sourceProbeBatch:SOURCE_BATCH};
  ensure(bridge.kind==="historical_probe_import_not_new_execution" && bridge.probeBatch===SOURCE_BATCH && bridge.caseId===arm.caseId && bridge.apiCallsByThisImport===0,"Probe import identity or zero-call contract changed");
  ensure(same(bridge.liveExecution,execution) && same(bridge.ledgerOrigin,arm.ledgerOrigin) && same(bridge.probeHashes,source.hashes),"Probe import execution/source lineage changed");
  ensure(bridge.importedPurpose===source.inputProof.selection.purpose && bridge.successfulProbeUnits===source.inputProof.selection.selected.length && bridge.afterValidReviewCount===source.outputProof.afterValidReviews.length && same(bridge.probeUsageIds,source.newUsage.map(u=>u.id)),"Probe import selected input/output or usage changed");
}

export async function verifyFileHashes(files) {
  for(const [file,expected] of Object.entries(files))ensure(digest(expected) && await fileHash(file)===expected,`Artifact hash mismatch: ${path.basename(file)}`);
}

/** The report packet must agree with the actual persisted snapshot, not just its own label. */
function verifyReportPacket(database,final,packet,metrics) {
  ensure(packet.blindId===metrics.blindId && packet.caseId===metrics.caseId,"Blind packet identity mismatch");
  const db=new DatabaseSync(database,{readOnly:true});
  try {
    const snapshot=db.prepare("SELECT report,artifacts FROM ResearchSnapshot WHERE runId=? AND revision=?").get(final.run.id,final.run.revision);
    const report=snapshot?.artifacts?JSON.parse(snapshot.artifacts).report:snapshot?.report || "";
    ensure(packet.report===report,"Blind report differs from saved research snapshot");
    if(metrics.status==="completed_pending_semantic_review")ensure(Boolean(report?.trim()),"Completed run has no saved report");
    return {reportPresent:Boolean(report?.trim()),reportSha256:report?sha(report):null};
  }finally{db.close();}
}

export function assertWritableProbeSummary(summary) {
  ensure(summary.status==="terminal_verified_accounting" && summary.terminal && summary.integrity?.manifestVerified && summary.integrity?.runtimeAndAncestorsVerified && summary.arms.length>0 && summary.arms.every(a=>a.terminal && a.childClosed && a.sourceVerified && a.finalDatabaseVerified && a.audit?.allArchiveHashesVerified && a.audit?.lineageVerified && a.audit?.activeReviewsVerified && a.provenance?.ancestorPrefixVerified && a.provenance?.probeImportVerified && a.provenance?.importedCalls===0 && a.bridgeVerified),"Final summary requires every closed child and verified source/database/ledger/import");
}

export function renderProbeSummary(summary) {
  const lines=[`# Passed-probe continuation: ${summary.batch}`,"","Completion is not semantic acceptance. This is mixed model/provider history, not a same-configuration fair benchmark. Frozen source and shared root dependencies are verified, not independently installed.","",`Frozen source: \`${summary.runtime.sourceSha256}\`. Per-call timeout: ${summary.runtime.timeoutMs} ms. Target model label: \`${summary.gateway.adapterModelLabel}\` (gateway declaration, not independently verified identity).`,"","| Case | Outcome / stage | New calls / tokens | Report saved | Child exit |","|---|---|---:|---|---:|"];
  for(const arm of summary.arms)lines.push(`| ${arm.caseId} | ${arm.status} / ${arm.stage} | ${arm.accounting.continuationAdditional?.calls ?? "unknown"} / ${arm.accounting.continuationAdditional?.totalTokens ?? "unknown"} | ${arm.reportPresent?"yes; needs quality review":"no"} | ${arm.childExitCode ?? "not closed"} |`);
  lines.push("","| Usage layer | Calls | Tokens | Cost |","|---|---:|---:|---|");
  for(const [name,usage] of Object.entries(summary.accounting))lines.push(`| ${name} | ${usage?.calls ?? "unknown"} | ${usage?.totalTokens ?? "unknown"} | ${usage?.estimatedCostUsd == null?"unknown, not zero":usage.estimatedCostUsd} |`);
  lines.push("","The successful probe's real call is retained once in passedProbeAdditional. Its historical audit import makes **0 new API calls**; copying/importing usage rows is not new consumption. historicalCopiedTotal is the subtotal of preProbeHistorical + passedProbeAdditional, not another spend layer. New continuation usage is partitioned by immutable usage row IDs, not by model labels.","","Gateway prices remain unknown. Observable token counts, including zero tokens on a failed call, do not establish zero cost. Previous DeepSeek, gateway flash, versioned repair and probe history remain retained; prior failed attempts are not discarded or relabelled as successful.","","Every final database/checkpoint, source parent, pinned manifest/runtime/harness, usage-ID partition, audit closure/archive, probe bridge and import/live provenance was checked. The report packet, when present, matches the saved database snapshot. These are engineering integrity checks, not a review of whether conclusions or citation interpretations are correct.","","Independent semantic review and user acceptance remain required. No output mock, HTTP success, probe process exit or this accounting report is a quality pass. Report-only confirmation was performed by the isolated test operator, not by the user. This summary contains no raw source text, prompts, credentials or model response bodies.","");
  return lines.join("\n");
}

export async function buildProbeSummary(batch,{snapshot=false}={}) {
  ensure(simple(batch),"Simple batch identifier required");
  const folder=path.join(home,batch),manifestFile=path.join(folder,"manifest.json"),manifest=await parse(manifestFile);
  ensure(manifest.batch===batch,"Manifest batch mismatch");
  const childrenFile=path.join(folder,"child-results.json"),children=await optional(childrenFile);validateChildResults(manifest,children);
  if(snapshot) {
    const arms=[];
    for(const arm of manifest.arms){const directory=path.join(folder,arm.directory);arms.push(snapshotArm(arm,children?.results.find(c=>c.caseId===arm.caseId),await optional(path.join(directory,"metrics.json")),await optional(path.join(directory,"progress.json"))));}
    return {batch,kind:KIND,status:"snapshot_unverified",terminal:false,integrity:{manifestVerified:false,runtimeAndAncestorsVerified:false},scope:"Read-only reported progress; parent chains, final DBs and ledgers intentionally not reverified for polling. Missing/active usage is unknown, not zero. Run --write only after all children close for final checks.",gateway:manifest.target,arms,probeImportCalls:0,probeImportCallsStatus:"protocol_contract_not_reverified_in_snapshot",accounting:null,accepted:false};
  }
  ensure(children && manifest.arms.every(a=>Number.isInteger(children.results.find(c=>c.caseId===a.caseId)?.exitCode)),"Final accounting requires all selected children closed");
  const fixedFiles={[manifestFile]:await fileHash(manifestFile),[childrenFile]:await fileHash(childrenFile)};
  await verifyContinuationManifest(manifest);
  ensure(manifest.target.adapterModelLabel==="openai/gpt-5.5","Manifest adapter model label changed");
  const arms=[];
  for(const arm of manifest.arms) {
    const directory=path.join(folder,arm.directory),source=await readPassedProbe(arm.caseId,arm.sourceHashes),child=children.results.find(c=>c.caseId===arm.caseId);
    const artifacts={};for(const name of ["original-checkpoint.json","metrics.json","final-checkpoint.json","new-usage.json","probe-import.json","parent-audit-index.json"]){const file=path.join(directory,name);artifacts[file]=await fileHash(file);}
    const initial=await parse(path.join(directory,"original-checkpoint.json")),metrics=await parse(path.join(directory,"metrics.json")),final=await parse(path.join(directory,"final-checkpoint.json")),bridge=await parse(path.join(directory,"probe-import.json"));
    ensure(same(initial,source.checkpoint),"Copied passed-probe checkpoint changed");
    assertProbeTerminal(metrics,child.exitCode,final);validateMetrics({manifest,arm,metrics,final,source});validateBridge({manifest,arm,source,bridge});
    ensure(!metrics.integrityFailure,"Worker reported terminal integrity failure");
    const database=path.join(directory,"research.db");
    for(const suffix of ["-wal","-journal"])ensure(!await stat(database+suffix).then(s=>s.size>0).catch(error=>{if(error.code==="ENOENT")return false;throw error;}),"Final database has an active journal");
    artifacts[database]=metrics.finalDatabaseSha256;await verifyFileHashes({[database]:metrics.finalDatabaseSha256,[path.join(directory,"probe-import.json")]:metrics.probeImportSha256});
    ensure(same(inspectDatabase(database),final),"Final database differs from retained checkpoint");assertVersionedHistory(initial,final);
    const oldIds=new Set(initial.usage.map(u=>u.id)),newRows=final.usage.filter(u=>!oldIds.has(u.id));
    ensure(same(newRows,await parse(path.join(directory,"new-usage.json"))),"New usage artifact differs from final database row IDs");
    ensure(newRows.every(u=>u.model.startsWith("source/") || u.model===manifest.target.adapterModelLabel),"New continuation usage has foreign model label");
    const accounting=probeAccounting({parent:source.parent.checkpoint,passed:initial,final,metrics,probeUsage:source.newUsage});
    const audit=await verifyAuditLedger(path.join(directory,"review-audits"),{...source.parent.auditOptions,closure:metrics.auditClosure,finalReviews:final.retainedReviews,expectedSummary:metrics.audit});
    ensure(same(audit,metrics.ledgerChecks),"Worker ledger result differs from independently reconstructed closure");
    const provenance=await verifyImportedProvenance(directory,source,bridge,metrics.auditClosure);
    const indexFile=path.join(directory,"review-audits","audit-index.json"),index=await parse(indexFile);
    fixedFiles[indexFile]=metrics.auditClosure.sha256;
    for(const [name,hash] of Object.entries(index.files))fixedFiles[path.join(directory,"review-audits",name)]=hash;
    ensure(/^[a-f0-9]{12}$/.test(metrics.blindId || ""),"Invalid blind packet ID");
    const blindFile=path.join(directory,`blind-${metrics.blindId}.json`);artifacts[blindFile]=await fileHash(blindFile);
    const report=verifyReportPacket(database,final,await parse(blindFile),metrics);
    await verifyFileHashes(artifacts);Object.assign(fixedFiles,artifacts);
    arms.push({caseId:arm.caseId,status:metrics.status,stage:final.run.stage,round:final.run.round,terminal:true,childClosed:true,childExitCode:child.exitCode,sourceVerified:true,sourceDigest:sha(JSON.stringify(source.hashes)),priorFailedBatch:source.parent.batch,finalDatabaseVerified:true,finalDatabaseSha256:metrics.finalDatabaseSha256,bridgeVerified:true,bridgeSha256:metrics.probeImportSha256,audit,provenance,accounting,counts:final.counts,savedReviewUnits:final.retainedReviews.length,failure:metrics.failure,protocolDiagnostics:metrics.protocolDiagnostics,elapsedMs:metrics.elapsedMs,sufficiency:metrics.sufficiency,opportunity:metrics.opportunity,guardedCalls:metrics.guardedCalls,blindPacket:relative(blindFile),...report,artifactHashes:Object.fromEntries(Object.entries(artifacts).map(([f,h])=>[path.basename(f),h])),accepted:false,acceptanceStatus:"not_established_by_accounting_or_process_exit"});
  }
  await verifyContinuationManifest(manifest);await verifyFileHashes(fixedFiles);
  const summary={batch,kind:KIND,sourceBatch:SOURCE_BATCH,generatedAt:new Date().toISOString(),status:"terminal_verified_accounting",terminal:true,runtime:{sourceSha256:manifest.sourceSha256,semanticModuleSha256:manifest.semanticModuleSha256,timeoutMs:manifest.timeoutMs,harnessFiles:manifest.harnessFiles},gateway:manifest.target,manifestSha256:fixedFiles[manifestFile],closedChildrenSha256:fixedFiles[childrenFile],integrity:{manifestVerified:true,runtimeAndAncestorsVerified:true},fairSameConfigurationComparison:false,independentlyInstalledDependencies:false,parentExitZeroIsNotAcceptance:true,probeImportCalls:0,priorFailuresRetained:true,arms,accountingScope:"All selected closed arms; copied subtotal is not additive spend. Successful historical probe calls retained once, audit imports add zero calls.",accounting:Object.fromEntries(["preProbeHistorical","passedProbeAdditional","historicalCopiedTotal","continuationAdditional"].map(key=>[key,sumUsage(arms.map(a=>a.accounting[key]))]))};
  assertWritableProbeSummary(summary);return summary;
}

export async function main(args=process.argv.slice(2)) {
  const value=name=>args.find(a=>a.startsWith(`--${name}=`))?.slice(name.length+3),batch=value("batch"),label=value("label") || batch;
  ensure(!(args.includes("--write") && args.includes("--snapshot")),"Choose --snapshot or --write");
  const writing=args.includes("--write"),summary=await buildProbeSummary(batch,{snapshot:!writing});
  if(writing){assertWritableProbeSummary(summary);ensure(simple(label),"Simple output label required");const base=path.join(root,"docs/benchmark-v07",`${label}-summary`);await writeNew(base+".json",summary);await writeFile(base+".md",renderProbeSummary(summary),{flag:"wx"});console.log(JSON.stringify({status:"written_new_summary",json:base+".json",markdown:base+".md"}));}
  else console.log(JSON.stringify(summary));
}
if(process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url))main().catch(error=>{console.error(error.message);process.exitCode=1;});
