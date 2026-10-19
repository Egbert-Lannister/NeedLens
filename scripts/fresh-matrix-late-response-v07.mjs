/** Pure validation of ONE independently audited late-HTTP-200 retry sequence. No I/O. */
import { createHash } from "node:crypto";
export const LATE_RETRY_KIND = "audited_r2_developer_late_response_then_two_transport_failures_v1";
export const LATE_PARENT = Object.freeze({execution:"resume-failure-2026-10-15T06-28-20-802Z-75910dc4",terminalSha256:"71012e79328b255285c6ec04cb24c474f145c51fb8fd17bcd9de4b460ef68b7d",bodySha256:"384018df986c748d87fee9785b9dda7d09bebb5800b3f97d649f78b8435c2561",responseSha256:"626d1305264f411889df55f845059d4d704004f1bfcfa714fd9957095a1769ff",sourceSha256:"cd84a3daf4b4d6fe5b1529745c10cca7a8bbc3c2ddca2def3f6c4a989ec3bd18",deadlineMs:120000});
const ensure=(condition,code)=>{if(!condition)throw Error(code);},sha=value=>createHash("sha256").update(value).digest("hex"),same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
export function isAuditedLateParent(snapshot){return snapshot.options?.caseId==="developer"&&snapshot.options.execution===LATE_PARENT.execution&&snapshot.terminalSha256===LATE_PARENT.terminalSha256;}
export function auditLateResponseCalls(snapshot){
  ensure(isAuditedLateParent(snapshot)&&snapshot.options.batch==="fresh-comparison-20261004-r2"&&snapshot.options.engine===3&&snapshot.manifest.sourceSha256===LATE_PARENT.sourceSha256,"LATE_RETRY_EXACT_PARENT_REQUIRED");
  const {result,metrics,saved,calls}=snapshot,run=saved.run;
  ensure(result.exitCode===1&&result.signal===null&&!result.spawnFailure&&metrics.status==="failed_not_accepted"&&metrics.failure==="BASELINE_TERMINAL_OR_OPERATOR_ATTENTION"&&run?.status==="failed"&&run.current_stage==="analyzing"&&run.error==="Connection error."&&!run.research?.evaluation&&!run.research?.snapshotId&&!Object.values(run.research?.artifacts||{}).some(Boolean),"LATE_RETRY_NATIVE_TERMINAL_REQUIRED");
  const starts=calls.filter(c=>c.type==="started").sort((a,b)=>a.number-b.number),last=starts.slice(-3);
  ensure(same(last.map(s=>s.number),[18,19,20])&&starts.every(s=>calls.filter(c=>c.number===s.number&&c.type!=="started").length===1),"LATE_RETRY_EXACT_RESOLVED_SEQUENCE_REQUIRED");
  ensure(last.every(s=>s.service==="model"&&s.modelRequest?.model==="gpt-6-luna"&&s.method==="POST"&&s.origin==="https://sytokens.cn"&&s.path==="/v1/chat/completions"&&typeof s.publicRequest?.body==="string"&&sha(s.publicRequest.body)===LATE_PARENT.bodySha256),"LATE_RETRY_REQUEST_CHANGED");
  const first=calls.find(c=>c.number===18&&c.type!=="started"),retries=[19,20].map(n=>calls.find(c=>c.number===n&&c.type!=="started"));
  ensure(first.type==="finished"&&first.httpStatus===200&&first.responseSha256===LATE_PARENT.responseSha256&&first.responseBytes===1809&&first.rawResponseEncoding==="utf8"&&typeof first.rawResponse==="string"&&sha(first.rawResponse)===first.responseSha256&&Buffer.byteLength(first.rawResponse)===first.responseBytes&&first.elapsedMs===163184&&first.elapsedMs>LATE_PARENT.deadlineMs&&first.startedAt==="2026-10-15T06:45:55.160Z"&&first.endedAt==="2026-10-15T06:48:38.344Z"&&Date.parse(first.endedAt)-Date.parse(first.startedAt)===first.elapsedMs,"LATE_RETRY_LATE_RESPONSE_REQUIRED");
  const body=JSON.parse(first.rawResponse),usage=body.usage;
  ensure(body.model==="gpt-6-luna"&&body.choices?.length===1&&body.choices[0].finish_reason==="stop"&&usage?.prompt_tokens===6263&&usage.completion_tokens===782&&usage.total_tokens===7045&&first.usageKnown===true&&same(first.usage,usage),"LATE_RETRY_RESPONSE_OR_USAGE_CHANGED");
  ensure(retries.every((r,i)=>r?.type==="failed"&&r.failure==="PUBLIC_TRANSPORT_FAILED"&&r.receivedResponse===false&&r.service==="model"&&r.startedAt===last[i+1].startedAt&&Date.parse(r.endedAt)>Date.parse(r.startedAt)&&Date.parse(r.startedAt)>=Date.parse(i===0?first.endedAt:retries[0].endedAt)),"LATE_RETRY_TRANSPORT_ONLY_REQUIRED");
  return {first,retries,usage};
}
export function lateResponseRetryProof(snapshot,rows){
  const {first,retries,usage}=auditLateResponseCalls(snapshot);
  ensure(Array.isArray(rows)&&rows.length===3,"LATE_RETRY_NATIVE_USAGE_REQUIRED");
  const expected=[{durationMs:163188,inputTokens:6263,outputTokens:782,totalTokens:7045,createdAt:1792046918346},{durationMs:5023,inputTokens:0,outputTokens:0,totalTokens:0,createdAt:1792046924476},{durationMs:5022,inputTokens:0,outputTokens:0,totalTokens:0,createdAt:1792046931609}];
  for(const[row,i]of rows.map((r,i)=>[r,i])){
    ensure(row.purpose==="research_claims"&&row.status==="failed"&&Object.entries(expected[i]).every(([key,value])=>row[key]===value),"LATE_RETRY_NATIVE_USAGE_CHANGED");
    const event=i===0?first:retries[i-1];ensure(row.createdAt>=Date.parse(event.endedAt)&&row.createdAt-Date.parse(event.endedAt)<1000,"LATE_RETRY_NATIVE_USAGE_TIME_CHANGED");
  }
  return {kind:LATE_RETRY_KIND,sourceExecution:LATE_PARENT.execution,terminalSha256:LATE_PARENT.terminalSha256,bodySha256:LATE_PARENT.bodySha256,responseSha256:first.responseSha256,deadlineMs:LATE_PARENT.deadlineMs,requestNumbers:[18,19,20],purpose:"research_claims",nativeUsageRows:rows.map(row=>Object.fromEntries(["purpose","status","inputTokens","outputTokens","totalTokens","durationMs","createdAt"].map(key=>[key,row[key]]))),knownReceivedTokens:usage.total_tokens,retryUsageUnknown:true,classification:"Frozen pre-schema response-body deadline rejected late HTTP 200; then two no-response transport failures. Original response and known usage remain unchanged."};
}
