/** Pure proof for one native three-attempt model timeout; no I/O or state changes. */
import { isDeepStrictEqual as same } from "node:util";
import { assertFollowupTransportRetries } from "./fresh-matrix-failure-lineage-v07.mjs";
export const TIMEOUT_KIND="fresh_r2_v3_explicit_timeout_failure_continuation_v1";
export const TIMEOUT_MS=120000;
const ensure=(value,code)=>{if(!value)throw Error(code);};
export function assertTimeoutFailure(snapshot){
  const {saved,result,metrics,calls}=snapshot,run=saved.run;
  ensure(result.exitCode===1&&result.signal===null&&!result.spawnFailure&&metrics.status==="failed_not_accepted"&&metrics.failure==="BASELINE_TERMINAL_OR_OPERATOR_ATTENTION"&&run?.status==="failed"&&run.current_stage==="analyzing"&&run.error==="Request timed out."&&run.research?.revision===1&&!run.research.evaluation&&!run.research.snapshotId&&!Object.values(run.research.artifacts||{}).some(Boolean),"TIMEOUT_NATURAL_TERMINAL_REQUIRED");
  const starts=calls.filter(row=>row.type==="started").sort((a,b)=>a.number-b.number);
  ensure(starts.every((row,index)=>row.number===index+1&&calls.filter(other=>other.number===row.number&&other.type!=="started").length===1)&&calls.every(row=>["started","failed","finished"].includes(row.type)&&starts.some(start=>start.number===row.number)),"TIMEOUT_UNRESOLVED_OR_AMBIGUOUS_REQUEST");
  assertFollowupTransportRetries(snapshot);
  const last=starts.slice(-3);
  return last.map((start,index)=>{
    const end=calls.find(row=>row.number===start.number&&row.type==="failed"),elapsed=end?Date.parse(end.endedAt)-Date.parse(start.startedAt):NaN;
    ensure(end&&end.failure==="PUBLIC_TRANSPORT_FAILED"&&end.receivedResponse===false&&!calls.some(row=>row.number===start.number&&row.type==="finished")&&Number.isFinite(elapsed)&&elapsed>=TIMEOUT_MS&&Number.isFinite(end.elapsedMs)&&Math.abs(end.elapsedMs-elapsed)<=5&&end.usageKnown===false&&end.costUsd===null,"TIMEOUT_THREE_NATIVE_TIMEOUTS_REQUIRED");
    if(index){const previous=calls.find(row=>row.number===last[index-1].number&&row.type==="failed");ensure(start.number===last[index-1].number+1&&Date.parse(start.startedAt)>=Date.parse(previous.endedAt),"TIMEOUT_NATIVE_ATTEMPTS_NOT_SEQUENTIAL");}
    return {number:start.number,startedAt:start.startedAt,endedAt:end.endedAt,elapsedMs:end.elapsedMs,requestBodySha256:start.requestBodySha256};
  });
}
export function timeoutRetryProof(snapshot,rows){
  const requests=assertTimeoutFailure(snapshot);
  ensure(Array.isArray(rows)&&rows.length===3&&rows.every(row=>typeof row.purpose==="string"&&row.purpose===rows[0].purpose&&row.status==="failed"&&Number.isFinite(row.durationMs)&&row.durationMs>=TIMEOUT_MS&&["inputTokens","outputTokens","totalTokens"].every(k=>row[k]===0||row[k]===null)),"TIMEOUT_NATIVE_USAGE_ROWS_REQUIRED");
  for(let i=0;i<3;i++){
    const row=rows[i],receipt=requests[i],ended=Date.parse(receipt.endedAt),started=Date.parse(receipt.startedAt),created=Number(row.createdAt),nativeStarted=created-row.durationMs;
    ensure(Number.isFinite(created)&&created>=ended&&created-ended<=1000&&nativeStarted<=started&&started-nativeStarted<=5000,"TIMEOUT_NATIVE_USAGE_RECEIPT_MISMATCH");
  }
  return {kind:"three_native_model_timeout_receipts_v1",configuredTimeoutMs:TIMEOUT_MS,requests,nativeUsageRows:rows,allThreeWithoutResponse:true,failedTokenZerosAreNotUsageProof:true,knownUsage:false,costUsd:null};
}
export function assertTimeoutRun(run,manifest,now=Date.now()){
  ensure(run&&run.userId==="benchmark-v07-isolated-owner"&&run.objective===manifest.objective&&run.ideaDescription===manifest.objective&&run.targetUsers===manifest.audience&&run.engineVersion===3&&run.status==="failed"&&run.currentStage==="analyzing"&&run.error==="Request timed out."&&!run.serverAdvance&&run.completedAt==null,"TIMEOUT_NATIVE_CHECKPOINT_CHANGED");
  ensure(run.leaseToken==null&&run.leaseUntil==null||typeof run.leaseToken==="string"&&run.leaseToken.length>0&&Number(run.leaseUntil)>0&&Number(run.leaseUntil)<now,"TIMEOUT_RELEASED_OR_EXPIRED_LEASE_REQUIRED");
  const state=JSON.parse(run.researchState);ensure(state.revision===1&&state.round===1&&!state.snapshotId&&(!state.questions||!state.questions.length),"TIMEOUT_REVISION_OR_STAGE_CHANGED");
}
export function assertResumedCheckpoint(before,after){
  ensure(before.status==="failed"&&before.error==="Request timed out."&&before.current_stage==="analyzing"&&after.id===before.id&&after.status==="running"&&after.current_stage==="analyzing"&&after.error==null&&after.research.revision===before.research.revision,"TIMEOUT_FORMAL_RESUME_CHANGED_SCOPE");
  for(const key of ["project_id","engine_version","objective"])ensure(same(before[key],after[key]),"TIMEOUT_FORMAL_RESUME_CHANGED_SCOPE");
  for(const key of ["plan","planVersion","planApproved","tasks","evidence","evaluation","snapshotId","round","noProgressRounds","artifacts","sourceStatuses","questions","answers","messages","stopReason","history"])ensure(same(before.research[key],after.research[key]),"TIMEOUT_FORMAL_RESUME_RESET_RESEARCH");
}
