/** Explicit read-only review export for the registered, CLOSED policy-transition batch. */
import { randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { BATCH, buildSummary, assertWritableSummary } from "./summarize-policy-transition-v07.mjs";
import { home, sha, fileHash } from "./continue-benchmark-v07.mjs";
import { buildNeutralTerminalPacket, isolatedPath, assertSeparateReviewDirectories } from "./prepare-terminal-report-review-v07.mjs";

const ensure=(value,code)=>{if(!value)throw Object.assign(Error(code),{code});};
export function validateExportSummary(summary){
  assertWritableSummary(summary);
  ensure(summary.batch===BATCH&&summary.outcome==="completed_pending_semantic_review"&&summary.childExitCode===0&&summary.report?.reportPresent===true&&summary.report.snapshotConfirmedByTestOperator===true&&summary.report.snapshotBinding?.snapshotId,"POLICY_REVIEW_CONFIRMED_TERMINAL_REPORT_REQUIRED");
}
export function validateBoundSnapshot(snapshot,summary){
  validateExportSummary(summary);
  const binding=summary.report.snapshotBinding;
  ensure(snapshot?.id===binding.snapshotId&&snapshot.revision===1&&snapshot.approvedAt!==null&&typeof snapshot.report==="string"&&snapshot.report.trim(),"POLICY_REVIEW_SNAPSHOT_IDENTITY");
  ensure(sha(snapshot.report)===summary.report.reportSha256&&sha(snapshot.plan)===binding.planSha256&&sha(snapshot.evaluation)===binding.evaluationSha256&&sha(snapshot.evidence)===binding.evidenceSha256,"POLICY_REVIEW_SNAPSHOT_CONTENT_CHANGED");
  const artifacts=JSON.parse(snapshot.artifacts);
  ensure(artifacts.mode==="report"&&artifacts.report===snapshot.report&&!artifacts.prd&&!artifacts.prompt,"POLICY_REVIEW_NOT_REPORT_ONLY");
  return {plan:JSON.parse(snapshot.plan),evaluation:JSON.parse(snapshot.evaluation),evidence:JSON.parse(snapshot.evidence),report:snapshot.report};
}

/** Integrity verifier replays the complete parent/ledger chain before export.
 * No metrics, legacy blind files or old engine checkpoint formats are invented. */
export async function preparePolicyTerminalReview(destinationDirectory){
  const summary=await buildSummary(BATCH,{snapshot:false});validateExportSummary(summary);
  const database=await isolatedPath(path.join(home,BATCH,"consumer-engine3/research.db"));
  ensure(await fileHash(database)===summary.finalDatabaseSha256,"POLICY_REVIEW_DATABASE_CHANGED");
  const db=new DatabaseSync(database,{readOnly:true});let snapshot;
  try{snapshot=db.prepare("SELECT id,revision,plan,evaluation,evidence,report,artifacts,approvedAt FROM ResearchSnapshot WHERE id=?").get(summary.report.snapshotBinding.snapshotId);}finally{db.close();}
  const input=validateBoundSnapshot(snapshot,summary),opaqueId=randomBytes(12).toString("hex"),{packet,provenance}=buildNeutralTerminalPacket(input,opaqueId);
  const destination=await isolatedPath(destinationDirectory,{existing:false}),privateDirectory=await isolatedPath(path.join(home,"terminal-review-provenance"),{existing:false});
  const rel=path.relative(destination,privateDirectory);
  ensure(destination!==privateDirectory&&(path.isAbsolute(rel)||rel===".."||rel.startsWith(`..${path.sep}`)),"POLICY_REVIEW_PROVENANCE_NOT_SEPARATE");
  ensure(await fileHash(database)===summary.finalDatabaseSha256,"POLICY_REVIEW_DATABASE_CHANGED");
  for(const [relative,expected]of Object.entries(summary.artifactHashes)){
    const file=await isolatedPath(path.join(home,BATCH,relative));ensure(await fileHash(file)===expected,"POLICY_REVIEW_VERIFIED_ARTIFACT_CHANGED");
  }
  await mkdir(destination,{recursive:true});await mkdir(privateDirectory,{recursive:true});
  await assertSeparateReviewDirectories(destination,privateDirectory);
  const packetPath=path.join(destination,`report-${opaqueId}.json`),provenancePath=path.join(privateDirectory,`${opaqueId}.json`),bytes=JSON.stringify(packet,null,2)+"\n";
  await writeFile(provenancePath,JSON.stringify({...provenance,batch:BATCH,kind:summary.kind,finalDatabaseSha256:summary.finalDatabaseSha256,snapshotBinding:summary.report.snapshotBinding,verifiedSummarySha256:sha(JSON.stringify(summary)),sourceFileHashes:summary.artifactHashes,packetPath,scope:"Closed report independently integrity-verified; test operator confirmation is not human or semantic acceptance. Mapping must not be sent to reviewer."},null,2)+"\n",{flag:"wx"});
  await writeFile(packetPath,bytes,{flag:"wx"});
  // Publication is write-once. Re-read the output itself, never overwrite it on mismatch.
  ensure(sha(await readFile(packetPath))===sha(bytes),"POLICY_REVIEW_PACKET_WRITE_MISMATCH");
  return {opaqueId,packetPath,provenancePath,packetSha256:sha(bytes),evidenceRecords:packet.evidence.length,reportCharacters:packet.report.length,reportReferences:packet.coverage.reportReferencedOriginals,qualityAcceptance:false};
}
export function parseArguments(args){
  const destination=args.find(a=>a.startsWith("--destination="))?.slice(14);
  ensure(args.length===2&&args.includes(`--batch=${BATCH}`)&&destination,"POLICY_REVIEW_EXPLICIT_DESTINATION_REQUIRED");return {destination};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const {destination}=parseArguments(process.argv.slice(2));
  preparePolicyTerminalReview(destination).then(result=>console.log(JSON.stringify(result))).catch(error=>{console.error(error.code||"POLICY_REVIEW_EXPORT_FAILED");process.exitCode=1;});
}
