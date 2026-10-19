/** Read-only versioned-continuation accounting. No resume, model, or research writes. */
import {readFile,readdir,writeFile,stat} from "node:fs/promises";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {root,home,KIND,VERSIONED_SOURCE,readVersionedSource,verifyVersionedRuntime,assertVersionedHistory} from "./versioned-repair-continuation-v07.mjs";
import {readRepairSource} from "./repair-provider-continuation-v07.mjs";
import {sha,fileHash,inspectDatabase,verifyOriginal} from "./continue-benchmark-v07.mjs";
import {SEMANTIC_SHA,unitProjection,assertAppendOnly} from "./versioned-review-audit-v07.mjs";
import {partitionUsage,usageSummary,sumUsage,TERMINAL_STATUSES} from "./summarize-provider-continuation-v07.mjs";
import {writeNew} from "./replay-evaluation-v07.mjs";
const json=value=>JSON.stringify(value),equal=(a,b)=>json(a)===json(b);
const parse=async file=>JSON.parse(await readFile(file,"utf8"));
const optional=async(file,mayBeWriting=false)=>{try{return await parse(file);}catch(error){if(error.code==="ENOENT" || mayBeWriting && error instanceof SyntaxError)return null;throw error;}};
const requireThat=(condition,message)=>{if(!condition)throw Error(message);};
const digest=value=>typeof value==="string" && /^[a-f0-9]{64}$/.test(value);
const sorted=entries=>[...entries].sort(([a],[b])=>a.localeCompare(b));
function projectionFromProof(proof,key) {
  const separator=key.lastIndexOf(":"),id=key.slice(0,separator),citationIndex=Number(key.slice(separator+1)),claim=proof.claims.find(c=>c.id===id);
  requireThat(claim && Number.isInteger(citationIndex) && citationIndex>=0,"Audit canonical claim identity invalid");
  const citation=claim.citations[citationIndex],record=proof.evidence.find(e=>e.id===citation?.evidenceId);
  requireThat(record,"Audit canonical original missing");return unitProjection(proof,{claim,citationIndex,record});
}
/** Validates every immutable event, its lineage, and the final ledger reconstruction. */
export async function verifyAuditLedger(directory,{lineage,closure,initialReviews,finalReviews,expectedSummary}) {
  requireThat(closure?.file==="review-audits/audit-index.json" && closure.integrityVerified===true && digest(closure.sha256),"Verified audit closure required");
  const indexFile=path.join(directory,"audit-index.json");requireThat(await fileHash(indexFile)===closure.sha256,"Audit index hash mismatch");
  const index=await parse(indexFile);
  requireThat(index.protocol==="append-only-review-audit-v1" && index.semanticModuleSha256===SEMANTIC_SHA && equal(index.lineage,lineage) && index.integrityVerified===true,"Audit index lineage mismatch");
  const names=Object.keys(index.files || {}).sort((a,b)=>Number(a.split("-")[0])-Number(b.split("-")[0]));
  requireThat(equal((await readdir(directory)).sort(),[...names,"audit-index.json"].sort()),"Audit directory contains missing or unlisted files");
  const events=new Map(),latest=new Map(),pending=new Map(),dispatched=new Map(),versions=new Map();let invalidations=0,redundantInvalidations=0,dispatches=0;
  function ref(reference,type) {
    requireThat(reference && events.has(reference.file) && index.files[reference.file]===reference.sha256,"Audit reference is not a verified earlier archive");
    const event=events.get(reference.file);requireThat(!type || event.type===type,"Audit reference type mismatch");return event;
  }
  for(let n=0;n<names.length;n++) {
    const name=names[n],match=name.match(/^(\d{5,})-(review-version|invalidation|dispatch)-[a-f0-9]{16}\.json$/);requireThat(match && Number(match[1])===n+1,"Audit file order/name invalid");
    const hash=await fileHash(path.join(directory,name));requireThat(hash===index.files[name] && name.endsWith(`${hash.slice(0,16)}.json`),"Audit archive hash mismatch");
    const event=await parse(path.join(directory,name)),reference={file:name,sha256:hash};
    requireThat(event.protocol===index.protocol && event.semanticModuleSha256===SEMANTIC_SHA && equal(event.lineage,lineage),"Audit archive lineage mismatch");
    if(event.type==="review-version") {
      requireThat(digest(event.fingerprint) && sha(json(event.review))===event.reviewHash && sha(json(event.projection))===event.projectionHash && equal(projectionFromProof(event.canonicalProof,event.key),event.projection),"Audit review canonical content mismatch");
      const prior=latest.get(event.key),grant=dispatched.get(event.key);
      if(prior) {
        requireThat(equal(event.previousArchive,prior.archive) && pending.has(event.key),"Review replacement lacks prior archive or invalidation");ref(event.previousArchive,"review-version");
        requireThat(grant?.fingerprint===event.fingerprint && grant?.projectionHash===event.projectionHash,"Review replacement lacks matching dispatch");
        requireThat(event.origin==="authorized_append_only_rereview","Review replacement origin invalid");
      } else if(event.origin==="new_unit_review") requireThat(grant?.fingerprint===event.fingerprint && grant?.projectionHash===event.projectionHash,"New unit review lacks matching dispatch");
      else requireThat(["source-current-valid","r5-original-valid-proof"].includes(event.origin) && dispatches===0,"Initial review origin/order invalid");
      latest.set(event.key,{archive:reference,reviewHash:event.reviewHash,projectionHash:event.projectionHash,fingerprint:event.fingerprint});pending.delete(event.key);dispatched.delete(event.key);
      const hashes=versions.get(event.key) || new Set();hashes.add(event.reviewHash);versions.set(event.key,hashes);
    } else if(event.type==="invalidation") {
      const prior=latest.get(event.key),old=ref(event.previousArchive,"review-version"),previous=pending.get(event.key);
      requireThat(prior && equal(prior.archive,event.previousArchive) && old.key===event.key && old.reviewHash===event.oldReviewHash && equal(old.review,event.oldReview) && old.fingerprint===event.oldFingerprint && old.projectionHash===event.oldProjectionHash,"Invalidation old audit mismatch");
      requireThat(!dispatched.has(event.key),"Input changed after a review dispatch");
      if(previous) {requireThat(equal(previous.archive,event.previousInvalidation),"Invalidation predecessor mismatch");const priorInvalidation=ref(event.previousInvalidation,"invalidation");assertAppendOnly(priorInvalidation.newCanonicalProof,event.newCanonicalProof,event.key.slice(0,event.key.lastIndexOf(":")));}
      else requireThat(!event.previousInvalidation,"Unexpected invalidation predecessor");
      assertAppendOnly(old.canonicalProof,event.newCanonicalProof,event.key.slice(0,event.key.lastIndexOf(":")));
      const projectionHash=sha(json(projectionFromProof(event.newCanonicalProof,event.key))),changed=projectionHash!==old.projectionHash;
      requireThat(projectionHash===event.newProjectionHash && digest(event.newFingerprint) && event.actualUnitInputChanged===changed && event.redundantReReview===!changed && event.auditEventIsNotEvidence===true && event.reviewItselfAddsNoOriginalMaterial===true,"Invalidation input or interpretation labels mismatch");
      requireThat(event.reason===(changed?"append_only_limitations_changed_actual_unit_input":"coarse_claim_fingerprint_invalidated_by_citation_append"),"Invalidation reason mismatch");
      pending.set(event.key,{archive:reference,projectionHash:event.newProjectionHash,fingerprint:event.newFingerprint});invalidations++;if(event.redundantReReview)redundantInvalidations++;
    } else if(event.type==="dispatch") {
      requireThat(Array.isArray(event.units) && event.units.length>0 && new Set(event.units.map(u=>u.key)).size===event.units.length,"Dispatch units invalid");
      for(const unit of event.units) {
        requireThat(digest(unit.projectionHash) && digest(unit.fingerprint),"Dispatch hash invalid");
        const prior=latest.get(unit.key),grant=pending.get(unit.key),previous=dispatched.get(unit.key);
        if(prior) requireThat(unit.reason==="authorized_append_only_rereview" && grant?.projectionHash===unit.projectionHash && grant?.fingerprint===unit.fingerprint,"Cached review dispatched without invalidation");
        else requireThat(unit.reason==="new_unit","New dispatch reason invalid");
        requireThat(!previous || equal(previous,{projectionHash:unit.projectionHash,fingerprint:unit.fingerprint}),"Retry changed its dispatched input");
        dispatched.set(unit.key,{projectionHash:unit.projectionHash,fingerprint:unit.fingerprint});
      }dispatches++;
    } else throw Error("Unknown audit event");
    events.set(name,event);
  }
  requireThat(equal(sorted(index.latest.map(({key,...value})=>[key,value])),sorted(latest)),"Final latest-audit index mismatch");
  requireThat(equal(sorted(index.pending.map(({key,...value})=>[key,value])),sorted(pending)),"Final pending-audit index mismatch");
  requireThat(equal(sorted(Object.entries(index.dispatched)),sorted(dispatched)),"Final dispatched-audit index mismatch");
  for(const review of initialReviews)requireThat(versions.get(`${review.claimId}:${review.citationIndex}`)?.has(review.hash),"Copied historical review is absent from immutable archives");
  const finalKeys=new Set();for(const review of finalReviews){const key=`${review.claimId}:${review.citationIndex}`;requireThat(latest.get(key)?.reviewHash===review.hash,"Active database review does not match its latest archive");finalKeys.add(key);}
  for(const key of latest.keys())requireThat(finalKeys.has(key) || pending.has(key),"Successful audit disappeared without an archived invalidation");
  const summary={archivedReviewUnits:latest.size,pendingInvalidations:pending.size,writeOnceAuditFiles:names.length};requireThat(equal(summary,expectedSummary),"Audit metrics counts mismatch");
  return {...summary,reviewVersions:names.length-invalidations-dispatches,invalidationEvents:invalidations,redundantInvalidations,dispatchEvents:dispatches,closureSha256:closure.sha256,allArchiveHashesVerified:true,lineageVerified:true,activeReviewsVerified:true,activeReviewCheckScope:"Stored database review hashes match archives; current cache fingerprints and semantic judgments are not re-evaluated by this accounting tool"};
}
export function versionedAccounting({original,r5,r1,final,metrics}) {
  const p5=partitionUsage(original.usage,r5.usage),p1=partitionUsage(r5.usage,r1.usage),fresh=final?partitionUsage(r1.usage,final.usage):null;
  if(metrics) {
    requireThat(metrics.kind===KIND && fresh,"Terminal metrics missing matching checkpoint");
    for(const [name,expected] of [["newUsage",fresh.new],["historicalUsage",fresh.historical]])for(const key of ["calls","modelCalls","toolCalls","inputTokens","outputTokens","totalTokens"])requireThat(metrics[name]?.[key]===expected[key],"Metric usage differs from immutable row-ID partition");
  }
  return {originalDeepSeek:p5.historical,r5Additional:p5.new,r1Additional:p1.new,historicalCopiedTotal:usageSummary(r1.usage),versionedAdditional:fresh?.new || null};
}
export function assertWritableVersioned(summary) {
  requireThat(summary.status==="terminal" && summary.terminal && summary.integrity.runtimeVerified && summary.integrity.harnessVerified && summary.arms.length>0 && summary.arms.every(a=>a.terminal && a.childClosed && a.sourceVerified && a.finalDatabaseVerified && a.audit?.allArchiveHashesVerified && a.audit?.lineageVerified && a.audit?.activeReviewsVerified),"Final report requires all children closed and all database/source/runtime/audit checks passed");
}
export function assertTerminalOutcome(metrics,childExitCode,runStatus) {
  requireThat(TERMINAL_STATUSES.has(metrics?.status) && Number.isInteger(childExitCode),"Terminal outcome lacks a closed child or registered status");
  if(metrics.status==="completed_pending_semantic_review")requireThat(childExitCode===0 && runStatus==="completed","Claimed completion conflicts with child or saved run state");
}
export function renderVersionedSummary(summary) {
  const lines=[`# Versioned repair continuation: ${summary.batch}`,"","Completion is not semantic acceptance. This is mixed model/provider history with repaired source and shared root dependencies, not an independently installed or same-configuration fair benchmark.","",`Frozen source: \`${summary.runtime.sourceSha256}\`. Semantic module: \`${summary.runtime.semanticModuleSha256}\`. Per-call timeout: ${summary.runtime.timeoutMs} ms.`,"","| Case | Outcome / stage | New calls / tokens | Review versions / invalidations | Child exit |","|---|---|---:|---:|---:|"];
  for(const arm of summary.arms)lines.push(`| ${arm.caseId} | ${arm.status} / ${arm.stage} | ${arm.accounting.versionedAdditional?.calls ?? "pending"} / ${arm.accounting.versionedAdditional?.totalTokens ?? "pending"} | ${arm.audit?.reviewVersions ?? "pending"} / ${arm.audit?.invalidationEvents ?? "pending"} | ${arm.childExitCode ?? "not closed"} |`);
  lines.push("","Historical use is preserved and not counted as new: original DeepSeek, provider-continuation r5, and provider-repair r1 are split by immutable usage row IDs, not by model names.","","| Usage layer | Calls | Tokens | Cost |","|---|---:|---:|---|");
  for(const [name,usage] of Object.entries(summary.accounting))lines.push(`| ${name} | ${usage?.calls ?? "pending"} | ${usage?.totalTokens ?? "pending"} | ${usage?.estimatedCostUsd == null?"unknown, not zero":usage.estimatedCostUsd} |`);
  lines.push("","Audit events and re-review do not add original evidence. Changed limitations require a new interpretation check; citation-only coarse cache invalidation can produce explicitly logged redundant re-review. Any changed factual role is evaluated by the existing engine, not rewritten by this accounting tool. Every archived review preserves its original model/time and canonical input.","","Source parents, frozen source/schema/lock, shared dependencies, pinned harness files, final database/checkpoint and every audit-index/archive hash and lineage have been verified. A parent exit of zero does not mean quality acceptance. Gateway model identity and price are not independently verified; unknown cost is not zero.","","Prior failed attempts remain separate artifacts. Report packets still require independent semantic review and user acceptance. This summary contains no raw evidence, prompts, credentials or response bodies.","");return lines.join("\n");
}
export async function buildVersionedSummary(batch) {
  requireThat(/^[\w-]+$/.test(batch || ""),"Simple batch identifier required");const folder=path.join(home,batch),manifest=await parse(path.join(folder,"manifest.json"));await verifyVersionedRuntime(manifest);
  requireThat(manifest.arms.length>0 && new Set(manifest.arms.map(a=>a.caseId)).size===manifest.arms.length && manifest.arms.every(a=>a.directory===`${a.caseId}-engine3`),"Manifest arm scope invalid");
  const children=await optional(path.join(folder,"child-results.json"),true);if(children)requireThat(children.kind===KIND && new Set(children.results.map(c=>c.caseId)).size===children.results.length && children.results.every(c=>manifest.arms.some(a=>a.caseId===c.caseId)),"Child result lineage or duplicate case mismatch");
  const arms=[];for(const arm of manifest.arms) {
    const source=await readVersionedSource(arm.caseId,arm.sourceHashes),ancestor=await readRepairSource(arm.caseId),original=await verifyOriginal(arm.caseId),directory=path.join(folder,arm.directory);
    requireThat(ancestor.hashes.database===arm.sourceHashes.ancestorDatabase,"Ancestor source hash mismatch");
    const child=children?.results.find(c=>c.caseId===arm.caseId),childClosed=Number.isInteger(child?.exitCode);
    const initial=await parse(path.join(directory,"original-checkpoint.json"));requireThat(equal(initial,source.checkpoint),"Copied initial checkpoint mismatch");
    const metrics=await optional(path.join(directory,"metrics.json"),!childClosed),final=await optional(path.join(directory,"final-checkpoint.json"),!childClosed),progress=await optional(path.join(directory,"progress.json"),true);
    const terminal=Boolean(childClosed && metrics && final && TERMINAL_STATUSES.has(metrics.status));let finalDatabaseVerified=false,finalDatabaseSha256=null,audit=null;
    if(metrics)requireThat(metrics.caseId===arm.caseId && metrics.kind===KIND && metrics.frozenSourceSha256===manifest.sourceSha256 && metrics.semanticModuleSha256===manifest.semanticModuleSha256 && metrics.timeoutMs===manifest.timeoutMs,"Metrics runtime or case mismatch");
    if(terminal) {
      assertTerminalOutcome(metrics,child.exitCode,final.run.status);
      const database=path.join(directory,"research.db");for(const suffix of ["-wal","-journal"])requireThat(!await stat(database+suffix).then(s=>s.size>0).catch(()=>false),"Final database journal still active");
      const hash=await fileHash(database),current=inspectDatabase(database);requireThat(equal(final,current),"Final checkpoint differs from database");assertVersionedHistory(initial,current);requireThat(await fileHash(database)===hash,"Final database changed during validation");finalDatabaseVerified=true;finalDatabaseSha256=hash;
      audit=await verifyAuditLedger(path.join(directory,"review-audits"),{lineage:{batch,caseId:arm.caseId,sourceHashes:arm.sourceHashes},closure:metrics.auditClosure,initialReviews:initial.retainedReviews,finalReviews:final.retainedReviews,expectedSummary:metrics.audit});
    }
    const accounting=versionedAccounting({original:original.checkpoint,r5:ancestor.checkpoint,r1:initial,final:terminal?final:null,metrics:terminal?metrics:null});let blindPacket=null,reportPresent=false;
    if(terminal && metrics.blindId){requireThat(/^[a-f0-9]{12}$/.test(metrics.blindId),"Invalid blind ID");const file=path.join(directory,`blind-${metrics.blindId}.json`),packet=await parse(file);requireThat(packet.blindId===metrics.blindId && packet.caseId===arm.caseId,"Blind packet identity mismatch");blindPacket=path.relative(root,file).replaceAll("\\","/");reportPresent=Boolean(packet.report?.trim());}
    arms.push({caseId:arm.caseId,status:terminal?metrics.status:childClosed?"closed_incomplete_artifacts":"in_progress",stage:terminal?final.run.stage:progress?.stage || arm.stage,terminal,childClosed,childExitCode:child?.exitCode ?? null,sourceVerified:true,sourceHashes:arm.sourceHashes,finalDatabaseVerified,finalDatabaseSha256,audit,accounting,progressReportedNewUsage:terminal?null:progress?.newUsage || null,progressCounts:terminal?final.counts:progress?.counts || null,failure:terminal?metrics.failure:null,elapsedMs:terminal?metrics.elapsedMs:null,sufficiency:terminal?metrics.sufficiency:null,opportunity:terminal?metrics.opportunity:null,blindPacket,reportPresent,accepted:false,acceptanceStatus:"not_established_by_accounting_or_process_exit"});
  }
  await verifyVersionedRuntime(manifest);const terminal=arms.every(a=>a.terminal),finalized=arms.filter(a=>a.terminal);
  return {batch,kind:KIND,sourceBatch:VERSIONED_SOURCE,generatedAt:new Date().toISOString(),status:terminal?"terminal":"in_progress",terminal,runtime:{sourceSha256:manifest.sourceSha256,semanticModuleSha256:manifest.semanticModuleSha256,timeoutMs:manifest.timeoutMs,snapshotFiles:manifest.snapshotFiles,harnessFiles:manifest.harnessFiles,sharedDependencies:manifest.dependencies},gateway:manifest.target,integrity:{runtimeVerified:true,harnessVerified:true,sourcesVerified:true},fairSameConfigurationComparison:false,independentlyInstalledDependencies:false,parentExitZeroIsNotAcceptance:true,arms,accountingScope:terminal?"All terminal selected arms; four immutable usage layers":"Historical layers verified; finalized new use excludes active arms. Progress counts are unfinalized and missing totals are unknown, not zero.",accounting:{originalDeepSeek:sumUsage(arms.map(a=>a.accounting.originalDeepSeek)),r5Additional:sumUsage(arms.map(a=>a.accounting.r5Additional)),r1Additional:sumUsage(arms.map(a=>a.accounting.r1Additional)),historicalCopiedTotal:sumUsage(arms.map(a=>a.accounting.historicalCopiedTotal)),versionedAdditional:finalized.length?sumUsage(finalized.map(a=>a.accounting.versionedAdditional)):null}};
}
export async function main(args=process.argv.slice(2)) {
  const value=name=>args.find(a=>a.startsWith(`--${name}=`))?.slice(name.length+3),batch=value("batch"),label=value("label") || batch;
  requireThat(!(args.includes("--write") && args.includes("--snapshot")),"Choose --snapshot or --write");const summary=await buildVersionedSummary(batch);
  if(args.includes("--write")){assertWritableVersioned(summary);requireThat(/^[\w-]+$/.test(label || ""),"Simple output label required");const base=path.join(root,"docs/benchmark-v07",label+"-summary");await writeNew(base+".json",summary);await writeFile(base+".md",renderVersionedSummary(summary),{flag:"wx"});console.log(JSON.stringify({status:"written_new_summary",json:base+".json",markdown:base+".md"}));}
  else console.log(JSON.stringify({batch,status:summary.status,terminal:summary.terminal,integrity:summary.integrity,accountingScope:summary.accountingScope,arms:summary.arms.map(a=>({caseId:a.caseId,status:a.status,stage:a.stage,childClosed:a.childClosed,audit:a.audit,newUsage:a.accounting.versionedAdditional,progressReportedNewUsage:a.progressReportedNewUsage})),accounting:summary.accounting}));
}
if(process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url))main().catch(error=>{console.error(error.message);process.exitCode=1;});
