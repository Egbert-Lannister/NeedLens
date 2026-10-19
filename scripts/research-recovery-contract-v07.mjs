/** One recovery contract: cause and generation are data, never separate executors. */
import {isDeepStrictEqual as same} from "node:util";
import {digest} from "./research-recovery-dag-v07.mjs";
export const RECOVERY_PROTOCOL="need2code_recovery_envelope_v1";
export const TERMINAL_PROTOCOL="need2code_sealed_terminal_v1";
export const EVIDENCE_PROTOCOL="need2code_public_evidence_manifest_v1";
export const FAILURE_KINDS=["connection","timeout","no_response","schema","cancelled","unknown"];
const ensure=(ok,code)=>{if(!ok)throw Error(code);},hash=s=>typeof s==="string"&&/^[a-f0-9]{64}$/.test(s);
/** Classification never authorizes I/O. No-response alone is deliberately insufficient. */
export function classifyRecoveryFailure(snapshot,usageRows){
  const run=snapshot.saved?.run||{},calls=snapshot.calls||[],starts=calls.filter(c=>c.type==="started").sort((a,b)=>a.number-b.number),last=starts.slice(-3),error=run.error||"";
  let kind=run.status==="cancelled"||snapshot.result?.signal?"cancelled":error==="Request timed out."?"timeout":error==="Connection error."?"connection":/invalid.*(?:model|json)|schema|model.*(?:output|validation)|zod/i.test(error)?"schema":starts.length&&starts.every(s=>calls.some(c=>c.number===s.number&&c.type==="failed"&&c.receivedResponse===false))?"no_response":"unknown";
  const denied=reason=>({kind,recoverable:false,reason,knownUsage:false,costUsd:null});
  if(!["connection","timeout"].includes(kind))return denied(kind==="schema"?"MODEL_REPAIR_REQUIRED":kind==="cancelled"?"CANCELLATION_NOT_RETRYABLE":"NATIVE_FAILURE_IDENTITY_UNPROVEN");
  if(snapshot.result?.exitCode!==1||snapshot.result.signal!==null||snapshot.result.spawnFailure||snapshot.metrics?.status!=="failed_not_accepted"||snapshot.metrics.failure!=="BASELINE_TERMINAL_OR_OPERATOR_ATTENTION"||run.status!=="failed"||run.current_stage!=="analyzing"||run.research?.revision!==1||run.research.evaluation||run.research.snapshotId||Object.values(run.research.artifacts||{}).some(Boolean))return denied("NATURAL_UNCONFIRMED_ANALYSIS_FAILURE_REQUIRED");
  if(!starts.every((s,i)=>s.number===i+1&&calls.filter(c=>c.number===s.number&&c.type!=="started").length===1)||calls.some(c=>!starts.some(s=>s.number===c.number)))return denied("INFLIGHT_OR_AMBIGUOUS_REQUEST");
  const matchingBody=s=>{try{return JSON.parse(s.publicRequest.body).model==="gpt-6-luna";}catch{return false;}};
  if(last.length!==3||!last.every(s=>s.service==="model"&&s.origin==="https://sytokens.cn"&&s.path==="/v1/chat/completions"&&s.modelRequest?.model==="gpt-6-luna"&&typeof s.publicRequest?.body==="string"&&hash(s.requestBodySha256)&&digest(s.publicRequest.body)===s.requestBodySha256&&s.requestBodySha256===last[0].requestBodySha256&&matchingBody(s)))return denied("THREE_IDENTICAL_NATIVE_ATTEMPTS_REQUIRED");
  const attempts=[];for(const [i,s]of last.entries()){
    const end=calls.find(c=>c.number===s.number&&c.type!=="started"),elapsed=end?Date.parse(end.endedAt)-Date.parse(s.startedAt):NaN;
    if(end?.type!=="failed"||end.failure!=="PUBLIC_TRANSPORT_FAILED"||end.receivedResponse!==false||!Number.isFinite(elapsed)||elapsed<0||!Number.isFinite(end.elapsedMs)||Math.abs(end.elapsedMs-elapsed)>5||end.usageKnown!==false||end.costUsd!==null)return denied("NO_RESPONSE_TERMINAL_PROOF_REQUIRED");
    if(kind==="timeout"&&elapsed<120000)return denied("NATIVE_TIMEOUT_BOUND_NOT_REACHED");
    if(i&&(s.number!==last[i-1].number+1||Date.parse(s.startedAt)<Date.parse(attempts[i-1].endedAt)))return denied("ATTEMPTS_NOT_SEQUENTIAL");
    attempts.push({number:s.number,startedAt:s.startedAt,endedAt:end.endedAt,elapsedMs:end.elapsedMs,requestBodySha256:s.requestBodySha256});
  }
  if(!Array.isArray(usageRows)||usageRows.length!==3||!usageRows.every(r=>typeof r.purpose==="string"&&r.purpose.length&&r.purpose===usageRows[0].purpose&&r.status==="failed"&&Number.isFinite(r.durationMs)&&r.durationMs>=0&&["inputTokens","outputTokens","totalTokens"].every(k=>r[k]===0||r[k]===null)))return denied("NATIVE_USAGE_PROOF_REQUIRED");
  for(let i=0;i<3;i++){const row=usageRows[i],receipt=attempts[i],created=Number(row.createdAt),nativeStart=created-row.durationMs,start=Date.parse(receipt.startedAt),end=Date.parse(receipt.endedAt);if(!Number.isFinite(created)||created<end||created-end>1000||nativeStart>start||start-nativeStart>5000||kind==="timeout"&&row.durationMs<120000)return denied("NATIVE_USAGE_RECEIPT_MISMATCH");}
  return {kind,recoverable:true,reason:"PROVEN_NATIVE_TRANSPORT_FAILURE",attempts,nativeUsageRows:usageRows,configuredTimeoutMs:120000,knownUsage:false,costUsd:null,failedTokenZerosAreNotUsageProof:true};
}
export function assertRecoveryEnvelope(value){
  ensure(value?.protocol===RECOVERY_PROTOCOL&&value.schemaVersion===1&&Number.isSafeInteger(value.generation)&&value.generation>0&&value.parent&&typeof value.parent.execution==="string"&&hash(value.parent.terminalSha256)&&Array.isArray(value.ancestry)&&value.ancestry.length===value.generation,"RECOVERY_ENVELOPE_IDENTITY");
  const protocols=new Set(["fresh_r2_v3_natural_transport_failure_continuation_v1","fresh_r2_v3_second_natural_transport_failure_continuation_v1","fresh_r2_v3_explicit_followup_transport_failure_continuation_v1","fresh_r2_v3_explicit_timeout_failure_continuation_v1",RECOVERY_PROTOCOL]);
  const seen=new Set();for(const [i,row]of value.ancestry.entries()){ensure(typeof row.execution==="string"&&(row.execution==="execution"||/^resume-(?:interruption|failure)-[\w-]+$/.test(row.execution))&&!seen.has(row.execution)&&hash(row.terminalSha256)&&row.generation===value.generation-i-1&&(row.generation===0?row.protocol===null&&row.reviewSha256===null:protocols.has(row.protocol)&&hash(row.reviewSha256)),"RECOVERY_ENVELOPE_ANCESTRY");seen.add(row.execution);}
  ensure(value.ancestry[0].execution===value.parent.execution&&value.ancestry[0].terminalSha256===value.parent.terminalSha256&&hash(value.ancestrySha256)&&value.ancestrySha256===digest(JSON.stringify(value.ancestry)),"RECOVERY_ENVELOPE_PARENT");
  ensure(value.scope?.batch==="fresh-comparison-20261004-r2"&&["consumer","developer","specific","sparse"].includes(value.scope.caseId)&&value.scope.engine===3&&value.scope.owner==="benchmark-v07-isolated-owner"&&value.scope.revision===1&&value.scope.stage==="analyzing"&&["armSha256","sourceSha256","objectiveSha256","planSha256","accessProfileSha256"].every(k=>hash(value.scope[k]))&&typeof value.scope.runId==="string"&&typeof value.scope.projectId==="string","RECOVERY_ENVELOPE_SCOPE");
  ensure(value.failure?.recoverable===true&&["connection","timeout"].includes(value.failure.kind)&&value.failure.knownUsage===false&&value.failure.costUsd===null&&hash(value.databaseSha256)&&hash(value.publicEvidenceManifestSha256)&&same(value.continuation,{action:"resume",body:{},retryFailedSources:false}),"RECOVERY_ENVELOPE_ACTION");
  return value;
}
export function assertResumedCheckpoint(before,after){
  ensure(before.status==="failed"&&["Connection error.","Request timed out."].includes(before.error)&&before.current_stage==="analyzing"&&after.status==="running"&&after.error==null&&after.current_stage===before.current_stage,"RECOVERY_NATIVE_RESUME_STATE");
  for(const key of ["id","project_id","engine_version","objective"])ensure(same(before[key],after[key]),"RECOVERY_NATIVE_RESUME_CHANGED_SCOPE");
  for(const key of ["revision","plan","planVersion","planApproved","tasks","evidence","evaluation","snapshotId","round","noProgressRounds","artifacts","sourceStatuses","questions","answers","messages","stopReason","history"])ensure(same(before.research[key],after.research[key]),"RECOVERY_NATIVE_RESUME_CHANGED_SCOPE");
}
