/** Restores a verified ledger; probe imports are archival events, never new API calls. */
import {mkdir,readFile,copyFile,writeFile} from "node:fs/promises";
import {constants} from "node:fs";
import path from "node:path";
import {VersionedReviewAudit,unitProjection,unitKey} from "./versioned-review-audit-v07.mjs";
import {verifyAuditLedger} from "./summarize-versioned-repair-v07.mjs";
import {sha,fileHash} from "./continue-benchmark-v07.mjs";
const parse=async file=>JSON.parse(await readFile(file,"utf8")),same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const ensure=(condition,message)=>{if(!condition)throw Error(message);};
export class InheritedProbeAudit extends VersionedReviewAudit {
  constructor(directory,semantic,lineage,execution){super(directory,semantic,lineage);this.execution=execution;}
  append(type,payload){return super.append(type,{...payload,execution:structuredClone(this.execution)});}
  static async restore({parentDirectory,directory,parentOptions,semantic,execution,parentIndexDestination}) {
    await verifyAuditLedger(parentDirectory,parentOptions);
    const index=await parse(path.join(parentDirectory,"audit-index.json"));await mkdir(directory);
    const audit=new InheritedProbeAudit(directory,semantic,index.lineage,execution);
    for(const [file,hash] of Object.entries(index.files)) {await copyFile(path.join(parentDirectory,file),path.join(directory,file),constants.COPYFILE_EXCL);ensure(await fileHash(path.join(directory,file))===hash,"COPIED_PARENT_EVENT_CHANGED");audit.files.set(file,hash);}
    await copyFile(path.join(parentDirectory,"audit-index.json"),parentIndexDestination,constants.COPYFILE_EXCL);
    ensure(await fileHash(parentIndexDestination)===parentOptions.closure.sha256,"COPIED_PARENT_INDEX_CHANGED");
    audit.sequence=Object.keys(index.files).length;
    for(const value of index.latest) {const event=await parse(path.join(directory,value.archive.file));audit.latest.set(value.key,{key:value.key,archive:value.archive,review:event.review,reviewHash:event.reviewHash,fingerprint:event.fingerprint,projection:event.projection,projectionHash:event.projectionHash,proof:event.canonicalProof,origin:event.origin});}
    for(const value of index.pending) {const event=await parse(path.join(directory,value.archive.file));audit.pending.set(value.key,{archive:value.archive,projectionHash:value.projectionHash,fingerprint:value.fingerprint,proof:event.newCanonicalProof});}
    audit.dispatched=new Map(Object.entries(index.dispatched));await audit.verifyArchives();return audit;
  }
}
export async function importPassedProbe({audit,beforeInput,afterInput,probeInputProof,probeOutputProof,probeDispatches,probeUsage,probeHashes,probeBatch,caseId,bridgeFile,liveExecution}) {
  ensure(probeUsage.length===1 && probeUsage[0].status==="success" && probeUsage.every(u=>u.model==="openai/gpt-5.5" && u.purpose===probeInputProof.selection.purpose),"PROBE_IMPORT_USAGE_MISMATCH");
  ensure(probeDispatches.length===probeUsage.length && probeDispatches.every(d=>same(d.selection,probeInputProof.selection) && d.target.gatewayDeclaredModel==="gpt-5.5"),"PROBE_IMPORT_DISPATCH_MISMATCH");
  ensure(probeOutputProof.status==="protocol_step_passed_not_semantic_acceptance" && same(probeOutputProof.beforeSelection,probeInputProof.selection),"PROBE_IMPORT_PROOF_MISMATCH");
  const validBefore=audit.semantic.semanticReviewUnits(beforeInput).filter(u=>u.review).map(u=>({key:unitKey(u),hash:sha(JSON.stringify(u.review))}));
  ensure(same(validBefore,probeInputProof.validReviews),"PROBE_IMPORT_VALID_REVIEW_PROOF_MISMATCH");
  const importedAt=new Date().toISOString(),start=audit.sequence+1;
  audit.execution={kind:"historical_probe_import",probeBatch,caseId,importedAt,actualCallAlreadyOccurred:true,apiCallsByThisImport:0,probeHashes};
  await audit.observe(beforeInput);
  if(probeInputProof.selection.purpose==="research_v3_semantic_review") {
    const selected=audit.semantic.selectSemanticReviewBatch(beforeInput).map(u=>({key:unitKey(u),fingerprint:u.fingerprint,projectionHash:sha(JSON.stringify(unitProjection(beforeInput,u))),reviewAlreadyValid:Boolean(u.review)}));
    ensure(same(selected,probeInputProof.selection.selected),"PROBE_IMPORT_SELECTED_UNIT_MISMATCH");
    // This records an explicitly labelled import of a call that already happened.
    // It invokes no model and preserves the original output's model/time values.
    await audit.beforeSemanticCall(beforeInput);
    const afterUnits=new Map(audit.semantic.semanticReviewUnits(afterInput).map(u=>[unitKey(u),u]));
    for(const expected of selected){const unit=afterUnits.get(expected.key);ensure(unit?.review && unit.fingerprint===expected.fingerprint && sha(JSON.stringify(unitProjection(afterInput,unit)))===expected.projectionHash && unit.review.model==="openai/gpt-5.5","PROBE_IMPORT_RESULT_INPUT_MISMATCH");}
  } else ensure(probeInputProof.selection.purpose==="research_claims","PROBE_IMPORT_PURPOSE_REJECTED");
  await audit.observe(afterInput);
  const afterValid=audit.semantic.semanticReviewUnits(afterInput).filter(u=>u.review).map(u=>({key:unitKey(u),hash:sha(JSON.stringify(u.review))}));ensure(same(afterValid,probeOutputProof.afterValidReviews),"PROBE_IMPORT_RESULT_REVIEW_HASH_MISMATCH");
  const bridge={kind:"historical_probe_import_not_new_execution",probeBatch,caseId,importedAt,actualCallTimes:"Preserved in original probe usage rows and review reviewedAt fields; importedAt is not a model-call time",apiCallsByThisImport:0,probeHashes,ledgerOrigin:audit.lineage,events:{first:start,last:audit.sequence},importedPurpose:probeInputProof.selection.purpose,successfulProbeUnits:probeInputProof.selection.selected.length,probeUsageIds:probeUsage.map(u=>u.id),afterValidReviewCount:afterValid.length,liveExecution};
  await writeFile(bridgeFile,JSON.stringify(bridge,null,2)+"\n",{flag:"wx"});audit.execution=liveExecution;return {...bridge,bridgeSha256:await fileHash(bridgeFile)};
}
