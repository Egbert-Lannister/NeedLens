/** Explicit, append-only independent review of allowlisted completed production runs. No report writeback. */
import { mkdir, readFile, readdir, realpath, rename, stat, lstat, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { ROOT, BASE_URL, MODEL, parseCredentials, assertNoSecret, sha256 } from "./gateway-report-review-v07.mjs";
import { executeUnit, summarizeUsage } from "./gateway-chunked-review-v07.mjs";
import { RETRY_POLICY, attemptRequest, shouldRetry } from "./gateway-retry-transport-v07.mjs";
import { buildIndependentReviewUnits, validateIndependentUnitReview } from "./current-agent-semantic-review-contract-v07.mjs";
import { KIND, TARGET, FIXTURES, SOURCES, objectiveFor, treeDigest, assertPlanScope, assertNoSecrets } from "./current-agent-acceptance-v07.mjs";

export const SOURCE_BATCH="current-production-20261004-r2";
export const HOME="prisma/backups/verification/bench-v07";
const PROTOCOL="independent-current-agent-semantic-runner-v3";
export const INDEPENDENT_RETRY_POLICY=Object.freeze({...RETRY_POLICY,headerPolicy:"exact-numeric-or-http-date-v1",longRetryAfter:"stop_and_defer_without_retry",invalidRetryAfter:"stop_without_retry",providerDeclinedRetry:"stop_without_retry"});
const DEPENDENCIES=["current-agent-semantic-review-v07.mjs","current-agent-semantic-review-contract-v07.mjs","gateway-chunked-review-v07.mjs","gateway-chunked-contract-v07.mjs","gateway-report-review-v07.mjs","gateway-retry-transport-v07.mjs","current-agent-acceptance-v07.mjs"];
const ensure=(value,code)=>{if(!value)throw Object.assign(new Error(code),{code});};
const json=async file=>JSON.parse(await readFile(file,"utf8"));
const bytes=value=>Buffer.from(JSON.stringify(value,null,2)+"\n");
const writeNew=(file,value)=>writeFile(file,bytes(value),{flag:"wx"});
const exists=async file=>stat(file).then(()=>true).catch(error=>{if(error.code==="ENOENT")return false;throw error;});
const lower=value=>path.resolve(value).toLowerCase();
const inside=(base,file)=>{const rel=path.relative(base,file);return rel!==""&&rel!==".."&&!rel.startsWith(`..${path.sep}`)&&!path.isAbsolute(rel);};
const safeName=value=>typeof value==="string"&&/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value)&&!value.includes("..");
export const safeFailure=error=>({code:/^[A-Z][A-Z0-9_]{0,99}$/.test(error?.code||"")?error.code:"SEMANTIC_REVIEW_LOCAL_FAILURE"});

/** Do not inherit the frozen shared transport's 60s truncation/date omission. */
export function gatewayRetryDirective(headers,now=Date.now()){
  ensure(Number.isSafeInteger(now)&&now>=0,"INVALID_RETRY_CLOCK");
  const values=[];let invalid=false;const supplied=[];
  for(const name of ["retry-after","retry-after-ms"]){
    const raw=headers?.get?.(name);if(raw===null||raw===undefined)continue;supplied.push(name);
    const value=raw.trim();let delay;
    if(/^\d+(?:\.\d+)?$/.test(value))delay=Math.ceil(Number(value)*(name==="retry-after"?1000:1));
    else if(name==="retry-after"&&/^[A-Za-z]{3}, \d{2} [A-Za-z]{3} \d{4} \d{2}:\d{2}:\d{2} GMT$/.test(value))delay=Math.max(0,Date.parse(value)-now);
    else invalid=true;
    if(!Number.isSafeInteger(delay)||delay<0||!Number.isFinite(new Date(now+delay).getTime()))invalid=true;
    else values.push(delay);
  }
  const declined=headers?.get?.("x-should-retry")?.split(",").some(value=>value.trim().toLowerCase()==="false")===true;
  const retryAfterMs=values.length?Math.max(...values):null;
  const disposition=declined?"provider_declined":invalid?"invalid_header":retryAfterMs>RETRY_POLICY.maxRetryAfterMs?"deferred_long_wait":"allowed";
  return {policy:INDEPENDENT_RETRY_POLICY.headerPolicy,disposition,supplied,retryAfterMs,retryNotBefore:retryAfterMs===null?null:new Date(now+retryAfterMs).toISOString()};
}

/** One physical call; future retries remain owned by executeUnit's three slots. */
export async function independentGatewayRequest({requestBytes,credentials,onHeaders,fetchImpl=globalThis.fetch,now=Date.now,timeoutMs}={}){
  let directive=gatewayRetryDirective(undefined,now());
  const result=await attemptRequest({requestBytes,credentials,...(timeoutMs===undefined?{}:{timeoutMs}),
    fetchImpl:async(...args)=>{const response=await fetchImpl(...args);directive=gatewayRetryDirective(response.headers,now());return response;},
    onHeaders:async headers=>onHeaders?.({...headers,...(directive.retryAfterMs===null?{}:{retryAfterMs:directive.retryAfterMs}),retryDirective:directive})});
  const codes={provider_declined:"GATEWAY_RETRY_DECLINED",invalid_header:"GATEWAY_RETRY_AFTER_INVALID",deferred_long_wait:"GATEWAY_RETRY_DEFERRED"};
  // A terminal auth/policy/model error stays terminal; a hint never forces retry.
  if(shouldRetry(result,1)&&directive.disposition!=="allowed")return {...result,code:codes[directive.disposition],retryDirective:directive,...(directive.retryAfterMs===null?{}:{retryAfterMs:directive.retryAfterMs})};
  return {...result,retryDirective:directive,...(directive.retryAfterMs===null?{}:{retryAfterMs:directive.retryAfterMs})};
}
function publicMetadata(value,depth=0){
  if(depth>20)return false;
  if(!value||typeof value!=="object")return true;
  return Object.entries(value).every(([key,child])=>{
    if(/private|memory|shared|import|survey|interview/i.test(key)&&child!==false&&child!==null&&child!==undefined&&child!==""&&!(Array.isArray(child)&&child.length===0))return false;
    if(/scope|access|visibility/i.test(key)&&typeof child==="string"&&/private|restricted|owner.only|internal.only/i.test(child))return false;
    return publicMetadata(child,depth+1);
  });
}

async function exactPath(file){ensure(lower(await realpath(file))===lower(file),"PATH_ALIAS_FORBIDDEN");return file;}
async function homeFor(root){return exactPath(path.join(root,HOME));}
const sourceBatchAllowed=value=>typeof value==="string"&&/^current-production-[0-9]{8}-r[1-9][0-9]*$/.test(value);
/** Explicit read-only evidence of old helper bytes; never an execution override.
 * The original producer's hash remains authoritative for every helper. */
async function historicalHarnessFor(workspaceRoot,registration){
  if(registration===undefined)return undefined;
  ensure(registration&&Object.keys(registration).sort().join(",")==="directory,manifestSha256"&&typeof registration.directory==="string"&&/^prisma\/backups\/verification\/bench-v07\/same-material-bound-[\w-]+\/harness$/.test(registration.directory)&&/^[a-f0-9]{64}$/.test(registration.manifestSha256),"SOURCE_HISTORICAL_HARNESS_REGISTRATION_INVALID");
  const directory=path.resolve(workspaceRoot,registration.directory),folder=path.dirname(directory),manifestFile=path.join(folder,"manifest.json");
  await exactPath(folder);await exactPath(directory);
  ensure((await lstat(directory)).isDirectory()&&!await exists(path.join(folder,".active-execution")),"SOURCE_HISTORICAL_HARNESS_NOT_SEALED");
  const read=async file=>{await exactPath(file);const s=await lstat(file);ensure(s.isFile()&&!s.isSymbolicLink()&&s.nlink===1,"SOURCE_HISTORICAL_HARNESS_FILE_INVALID");const data=await readFile(file);return {data,pin:{path:path.relative(workspaceRoot,file).replaceAll("\\","/"),sha256:sha256(data),bytes:data.length}};};
  const loaded=await read(manifestFile);ensure(loaded.pin.sha256===registration.manifestSha256,"SOURCE_HISTORICAL_HARNESS_MANIFEST_CHANGED");
  const manifest=JSON.parse(loaded.data);
  ensure(manifest.protocol==="same-material-bound-execution-v1"&&manifest.batch===path.basename(folder)&&manifest.harness&&typeof manifest.harness==="object"&&!Array.isArray(manifest.harness),"SOURCE_HISTORICAL_HARNESS_MANIFEST_INVALID");
  return {directory,manifest,read,proof:{directory:registration.directory,manifest:loaded.pin,files:[]}};
}
async function sourceData({workspaceRoot=ROOT,source,allowedSourceBatch=SOURCE_BATCH,historicalHarness}){
  ensure(sourceBatchAllowed(allowedSourceBatch),"INVALID_EXPLICIT_SOURCE_BATCH");
  const home=await homeFor(workspaceRoot),file=path.resolve(workspaceRoot,source);
  ensure(inside(path.join(home,allowedSourceBatch),file),"SOURCE_BATCH_NOT_EXPLICITLY_ALLOWED");
  const parts=path.relative(path.join(home,allowedSourceBatch),file).split(path.sep);
  ensure(parts.length===3&&/^(consumer|developer|specific|sparse)-engine3$/.test(parts[0])&&safeName(parts[1])&&/^blind-[a-f0-9]{12}\.json$/.test(parts[2]),"EXACT_COMPLETED_BLIND_PACKET_REQUIRED");
  await exactPath(file);
  const caseId=parts[0].slice(0,-8),folder=path.join(home,allowedSourceBatch),arm=path.join(folder,parts[0]),execution=path.join(arm,parts[1]);
  ensure(!await exists(path.join(arm,".active-execution")),"SOURCE_EXECUTOR_NOT_RELEASED");
  const artifacts={packet:file,manifest:path.join(folder,"manifest.json"),metrics:path.join(execution,"metrics.json"),run:path.join(execution,"run.json"),report:path.join(execution,"report.md"),identity:path.join(arm,"identity.json"),process:path.join(execution,"process-result.json"),execution:path.join(execution,"execution.json")};
  const sourceFiles={},loaded={};
  for(const [kind,target] of Object.entries(artifacts)){await exactPath(target);const data=await readFile(target);assertNoSecrets(data,[]);sourceFiles[path.relative(workspaceRoot,target).replaceAll("\\","/")]=sha256(data);loaded[kind]=kind==="report"?data.toString("utf8"):JSON.parse(data);}
  const {packet,manifest,metrics,run,report,identity,process:processResult,execution:executionRecord}=loaded;
  ensure(manifest.kind===KIND&&manifest.batch===allowedSourceBatch&&isDeepStrictEqual(manifest.target,TARGET)&&manifest.qualityAcceptance===false,"SOURCE_MANIFEST_INVALID");
  ensure(manifest.arms?.some(a=>a.caseId===caseId&&a.directory===parts[0]&&a.objectiveSha256===sha256(objectiveFor(caseId))),"SOURCE_ARM_NOT_REGISTERED");
  ensure(processResult.exitCode===0&&processResult.caseId===caseId&&processResult.execution===parts[1]&&!processResult.spawnFailure,"SOURCE_PROCESS_NOT_COMPLETE");
  ensure(metrics.kind===KIND&&metrics.caseId===caseId&&metrics.engine===3&&metrics.status==="completed_pending_independent_semantic_review"&&!metrics.failure&&metrics.sourceSnapshotUnchanged===true&&metrics.reportsEditedByHarness===false&&metrics.qualityAcceptance===false&&metrics.humanReview==="not_performed"&&isDeepStrictEqual(metrics.gateway,TARGET),"SOURCE_RESEARCH_NOT_COMPLETE");
  ensure(run.status==="completed"&&run.engine_version===3&&run.server_advance===false&&run.id===metrics.runId&&run.id===identity.runId&&run.project_id===identity.projectId&&metrics.projectId===identity.projectId,"SOURCE_RUN_IDENTITY_MISMATCH");
  ensure(identity.caseId===caseId&&identity.objectiveSha256===sha256(objectiveFor(caseId))&&run.objective===objectiveFor(caseId)&&packet.objective===objectiveFor(caseId)&&packet.audience===FIXTURES[caseId].audience&&packet.caseId===caseId,"SOURCE_SCOPE_MISMATCH");
  const blindId=sha256(`${allowedSourceBatch}:${caseId}:${run.id}`).slice(0,12);
  ensure(packet.blindId===blindId&&parts[2]===`blind-${blindId}.json`,"BLIND_ID_MISMATCH");
  ensure([metrics.sourceSha256,identity.sourceSha256,executionRecord.sourceSha256].every(hash=>hash===manifest.sourceSha256),"SOURCE_HASH_LINEAGE_MISMATCH");
  ensure(report===packet.report&&report===run.research.artifacts?.report&&isDeepStrictEqual(packet.plan,run.research.plan)&&isDeepStrictEqual(packet.evaluation,run.research.evaluation)&&isDeepStrictEqual(packet.evidence,run.research.evidence),"BLIND_PACKET_DIFFERS_FROM_RUN");
  ensure(metrics.citationIntegrity?.missingIds===0&&metrics.citationIntegrity?.nonExactQuotes===0&&metrics.citationIntegrity?.missingReportReferences===0&&metrics.evidenceRecords===packet.evidence.length,"SOURCE_CITATION_INTEGRITY_FAILED");
  assertPlanScope(packet.plan);
  const publicIds=new Set([...SOURCES,"web"]);
  ensure(packet.evidence.every(e=>publicIds.has(e.sourceId)&&!["manual","survey"].includes(e.kind)&&publicMetadata(e.metadata)&&!e.metadata?.userAttested),"PUBLIC_ONLY_REVIEW_REQUIRED");
  const snapshot=path.join(folder,"current-source");await exactPath(snapshot);
  ensure(await treeDigest(snapshot)===manifest.sourceSha256&&await treeDigest(snapshot,"prisma/migrations")===manifest.migrationsSha256,"SOURCE_SNAPSHOT_CHANGED");
  for(const [name,hash] of Object.entries(manifest.snapshotFiles||{})){
    ensure(["package.json","package-lock.json","tsconfig.json","prisma/schema.prisma"].includes(name),"SOURCE_CONFIG_PATH_INVALID");const target=path.join(snapshot,name);await exactPath(target);ensure(sha256(await readFile(target))===hash,"SOURCE_CONFIG_CHANGED");
  }
  const historical=await historicalHarnessFor(workspaceRoot,historicalHarness);
  for(const [name,hash] of Object.entries(manifest.harness||{})){
    ensure(safeName(name),"SOURCE_HARNESS_PATH_INVALID");const target=path.join(workspaceRoot,"scripts",name);
    let current;try{await exactPath(target);current=sha256(await readFile(target));}catch(error){if(!historical||error.code!=="ENOENT")throw error;}
    if(current===hash)continue;
    ensure(historical,"SOURCE_HARNESS_CHANGED");
    ensure(historical.manifest.harness[name]===hash,"SOURCE_HISTORICAL_HARNESS_PIN_MISMATCH");
    const archived=await historical.read(path.join(historical.directory,name));
    ensure(archived.pin.sha256===hash,"SOURCE_HISTORICAL_HARNESS_CHANGED");
    historical.proof.files.push(archived.pin);
  }
  const built=buildIndependentReviewUnits(packet);
  return {...built,packet,sourceFiles,caseId,sourceBatch:allowedSourceBatch,sourceManifestSha256:sourceFiles[path.relative(workspaceRoot,artifacts.manifest).replaceAll("\\","/")],sourceRelativePath:path.relative(workspaceRoot,file).replaceAll("\\","/"),sourceSha256:manifest.sourceSha256,...(historical?{historicalHarnessProof:historical.proof}:{})};
}

async function dependencies(root){return Object.fromEntries(await Promise.all(DEPENDENCIES.map(async name=>[name,sha256(await readFile(path.join(root,"scripts",name)))])));}
async function destinationFor(root,batch,{existing=false}={}){
  ensure(/^current-semantic-[a-z0-9][a-z0-9-]{0,79}$/.test(batch),"INVALID_REVIEW_BATCH");const home=await homeFor(root),destination=path.join(home,batch);
  if(existing||await exists(destination))await exactPath(destination);return destination;
}
function selectUnits(units,unitIds){
  const all=units.map(unit=>unit.id);
  ensure(unitIds===undefined||(Array.isArray(unitIds)&&unitIds.length>0&&new Set(unitIds).size===unitIds.length&&unitIds.every(id=>all.includes(id))),"UNKNOWN_OR_DUPLICATE_REVIEW_UNIT");
  const selected=unitIds?units.filter(unit=>unitIds.includes(unit.id)):units;
  return {units:selected,selection:{mode:unitIds?"explicit":"all",selectedUnitIds:selected.map(unit=>unit.id),omittedUnitIds:all.filter(id=>!selected.some(unit=>unit.id===id)),totalUnits:all.length}};
}
export async function inspectReview({workspaceRoot=ROOT,source,allowedSourceBatch=SOURCE_BATCH,historicalHarness}){
  const input=await sourceData({workspaceRoot,source,allowedSourceBatch,historicalHarness});
  return {status:"inspected_no_writes_or_network_calls",sourceBatch:input.sourceBatch,sourceManifestSha256:input.sourceManifestSha256,caseId:input.caseId,unitCount:input.units.length,requestBytes:input.units.reduce((n,unit)=>n+unit.bytes.length,0),knownPricing:null,qualityAcceptance:false,...(input.historicalHarnessProof?{historicalHarnessProof:input.historicalHarnessProof}:{}),scope:"Unit index for targeted diagnostics. No semantic reviews have run; selecting units does not imply full coverage.",units:input.units.map(unit=>({id:unit.id,kind:unit.context.kind,bytes:unit.bytes.length,originalIds:[...new Set(unit.context.passages.filter(p=>p.kind==="original").map(p=>p.evidenceId))],reportRanges:unit.context.passages.filter(p=>p.kind==="report").map(p=>({start:p.start,end:p.end})),companionBatch:unit.context.reportCompanionBatch,companionBatches:unit.context.reportCompanionBatches}))};
}
export async function prepareReview({workspaceRoot=ROOT,source,batch,allowedSourceBatch=SOURCE_BATCH,unitIds}){
  const input=await sourceData({workspaceRoot,source,allowedSourceBatch}),destination=await destinationFor(workspaceRoot,batch),selected=selectUnits(input.units,unitIds);
  const manifest={protocol:PROTOCOL,batch,preparedAt:new Date().toISOString(),sourceBatch:input.sourceBatch,sourceAuthorization:{mode:"explicit_source_batch_allowlist",batch:input.sourceBatch,manifestSha256:input.sourceManifestSha256},sourceRelativePath:input.sourceRelativePath,sourceFiles:input.sourceFiles,sourceSha256:input.sourceSha256,caseId:input.caseId,endpoint:`${BASE_URL}/chat/completions`,model:MODEL,node:process.version,dependencies:await dependencies(workspaceRoot),retryPolicy:INDEPENDENT_RETRY_POLICY,unitManifest:input.manifest,selection:selected.selection,units:selected.units.map(u=>({id:u.id,sha256:u.sha256,bytes:u.bytes.length})),scope:"Independent partial semantic review of a completed frozen current production run; no new research, writeback, corrected report, human acceptance or cross-unit semantic synthesis. Explicit unit selection is diagnostic only and does not cover omitted units.",qualityAcceptance:false,fullAgentAcceptance:false,humanReview:"not_performed"};
  await mkdir(destination);
  for(const unit of selected.units){const dir=path.join(destination,unit.id);await mkdir(dir);await writeFile(path.join(dir,"request.json"),unit.bytes,{flag:"wx"});}
  await writeNew(path.join(destination,"manifest.json"),manifest);
  return {status:"prepared_no_network_calls",destination,manifest};
}
export async function verifyReview({workspaceRoot=ROOT,batch}){
  const destination=await destinationFor(workspaceRoot,batch,{existing:true}),manifestBytes=await readFile(path.join(destination,"manifest.json")),manifest=JSON.parse(manifestBytes);
  ensure(manifest.protocol===PROTOCOL&&manifest.batch===batch&&sourceBatchAllowed(manifest.sourceBatch)&&manifest.endpoint===`${BASE_URL}/chat/completions`&&manifest.model===MODEL&&manifest.node===process.version&&manifest.qualityAcceptance===false&&manifest.fullAgentAcceptance===false,"REVIEW_MANIFEST_CHANGED");
  ensure(isDeepStrictEqual(manifest.dependencies,await dependencies(workspaceRoot))&&isDeepStrictEqual(manifest.retryPolicy,INDEPENDENT_RETRY_POLICY),"REVIEW_DEPENDENCIES_CHANGED");
  const input=await sourceData({workspaceRoot,source:manifest.sourceRelativePath,allowedSourceBatch:manifest.sourceBatch});
  ensure(isDeepStrictEqual(manifest.sourceAuthorization,{mode:"explicit_source_batch_allowlist",batch:input.sourceBatch,manifestSha256:input.sourceManifestSha256}),"SOURCE_BATCH_AUTHORIZATION_CHANGED");
  ensure(isDeepStrictEqual(input.sourceFiles,manifest.sourceFiles)&&input.sourceSha256===manifest.sourceSha256&&input.caseId===manifest.caseId&&isDeepStrictEqual(input.manifest,manifest.unitManifest),"FROZEN_SOURCE_CHANGED");
  ensure(["all","explicit"].includes(manifest.selection?.mode),"FROZEN_SELECTION_INVALID");
  const selected=selectUnits(input.units,manifest.selection.mode==="explicit"?manifest.selection.selectedUnitIds:undefined);
  ensure(isDeepStrictEqual(manifest.selection,selected.selection)&&isDeepStrictEqual(manifest.units,selected.units.map(u=>({id:u.id,sha256:u.sha256,bytes:u.bytes.length}))),"FROZEN_UNIT_MANIFEST_CHANGED");
  for(const unit of selected.units){const file=path.join(destination,unit.id,"request.json");await exactPath(file);ensure((await readFile(file)).equals(unit.bytes),"FROZEN_UNIT_REQUEST_CHANGED");}
  return {...input,units:selected.units,destination,manifest,manifestSha256:sha256(manifestBytes)};
}
const alive=pid=>{ensure(Number.isSafeInteger(pid)&&pid>0,"INVALID_LOCK_PID");try{process.kill(pid,0);return true;}catch(error){return error.code!=="ESRCH";}};
async function claim(destination,resume){
  const lock=path.join(destination,".active-review"),id=randomUUID();
  try{await mkdir(lock);}catch(error){
    if(error.code!=="EEXIST")throw error;ensure(resume,"REVIEW_ALREADY_LOCKED");await exactPath(lock);const previous=await json(path.join(lock,"owner.json"));ensure(!alive(previous.pid),"REVIEW_EXECUTOR_STILL_ACTIVE");await rename(lock,path.join(destination,`recovered-lock-${randomUUID()}`));await mkdir(lock);
  }
  await writeNew(path.join(lock,"owner.json"),{id,pid:process.pid,startedAt:new Date().toISOString()});
  return async()=>{const owner=await json(path.join(lock,"owner.json"));ensure(owner.id===id&&owner.pid===process.pid,"REVIEW_LOCK_OWNERSHIP_CHANGED");await rename(lock,path.join(destination,`released-lock-${id}`));};
}
function render(result){
  const escape=value=>String(value??"").replaceAll("<","&lt;").replaceAll(">","&gt;");
  let out=`# 当前 Agent 独立语义复核\n\n案例：${escape(result.caseId)}；已完成结构／引用校验单元：${result.units.filter(u=>u.status==="validated").length}/${result.expectedUnits}。\n\n这是分批模型复核，不是人工或整个产品验收。引用精确回填不保证解释正确；跨批次语义综合未执行。原报告未改写。\n\n实际请求：${result.usage.physicalCalls}；已知 token：${result.usage.knownReportedTokens.totalTokens}；用量未知请求：${result.usage.unknownUsageCalls}；费用未知。\n\n`;
  out+=`冻结选择：${result.selection.mode}；全体 ${result.selection.totalUnits} 单元；未选单元：${result.selection.omittedUnitIds.join(", ")||"无"}。定点复核不等于完整覆盖。\n\n`;
  out+=`语义结果：${result.semanticOutcome}。模型单元 pass=${result.semanticCounts.pass}；needs_revision=${result.semanticCounts.needs_revision}；uncertain=${result.semanticCounts.uncertain}；failed=${result.semanticCounts.failed}；not_run=${result.semanticCounts.not_run}。结构有效不代表内容通过；即使全部 pass 也不是人工或全产品验收。\n\n`;
  for(const unit of result.units){out+=`## ${unit.unit} · ${unit.output?.status||unit.code||unit.status}\n\n${escape(unit.output?.summary||"未完成有效语义复核")}\n\n`;for(const finding of unit.output?.findings||[]){out+=`- ${escape(finding.kind)}：${escape(finding.explanation)}\n\n`;for(const quote of finding.quotes||[])out+=`  ${escape(quote.ref)} (${escape(quote.evidenceId||"report")})\n\n${escape(quote.text).split(/\r?\n/).map(line=>`  > ${line}`).join("\n")}\n\n`;}for(const limitation of unit.output?.coverage?.limitations||[])out+=`限制：${escape(limitation)}\n\n`;}
  return out;
}
export function semanticSummary(units,expectedUnits){
  const semanticCounts={pass:0,needs_revision:0,uncertain:0,failed:0,not_run:Math.max(0,expectedUnits-units.length)};
  for(const unit of units){if(unit.status==="validated"&&["pass","needs_revision","uncertain"].includes(unit.output?.status))semanticCounts[unit.output.status]++;else semanticCounts.failed++;}
  const semanticOutcome=semanticCounts.failed||semanticCounts.not_run?"failed":semanticCounts.needs_revision?"needs_revision":semanticCounts.uncertain?"uncertain":"partial_model_pass_not_quality_acceptance";
  return {semanticCounts,semanticOutcome};
}
export function reviewExitCode(result){
  if(result.semanticOutcome==="failed")return 1;
  if(result.semanticOutcome==="needs_revision")return 2;
  if(result.semanticOutcome==="uncertain")return 3;
  if(result.selection.omittedUnitIds.length)return 4;
  return 0; // Only all selected model units passed; never human/product acceptance.
}
export async function runReview({workspaceRoot=ROOT,batch,executeAuthorized=false,resume=false,credentialReader,request=independentGatewayRequest,sleep,random,emit=value=>console.log(JSON.stringify(value))}={}){
  ensure(executeAuthorized===true,"EXPLICIT_EXECUTION_AUTHORIZATION_REQUIRED");
  const frozen=await verifyReview({workspaceRoot,batch}),release=await claim(frozen.destination,resume);
  try{
    const credentials=parseCredentials(await(credentialReader?credentialReader():readFile(path.join(workspaceRoot,".env.research-resume.local"))));
    assertNoSecret(bytes(frozen.packet),credentials.apiKey);
    const verifyIntegrity=async()=>{const current=await verifyReview({workspaceRoot,batch});ensure(current.manifestSha256===frozen.manifestSha256,"REVIEW_MANIFEST_CHANGED");};
    const units=[];
    for(const unit of frozen.units){
      const result=await executeUnit({dir:path.join(frozen.destination,unit.id),unit,credentials,verifyIntegrity,emit,validator:value=>validateIndependentUnitReview(value,unit),...(request?{request}:{}),...(sleep?{sleep}:{}),...(random?{random}:{})});units.push(result);
      if(!result.inputsUnchanged||[400,401,402,403,404].includes(result.httpStatus)||["RESPONSE_POLICY_ERROR","RESPONSE_SECRET_DETECTED","RESPONSE_MODEL_MISMATCH","GATEWAY_RETRY_DECLINED","GATEWAY_RETRY_AFTER_INVALID","GATEWAY_RETRY_DEFERRED"].includes(result.code))break;
    }
    await verifyIntegrity();const attempts=[];
    for(const unit of frozen.units){const dir=path.join(frozen.destination,unit.id);for(const name of await readdir(dir))if(/^attempt-[1-3]\.result\.json$/.test(name))attempts.push(await json(path.join(dir,name)));}
    const result={protocol:PROTOCOL,batch,caseId:frozen.caseId,finishedAt:new Date().toISOString(),manifestSha256:frozen.manifestSha256,expectedUnits:frozen.units.length,selection:frozen.manifest.selection,units,...semanticSummary(units,frozen.units.length),usage:summarizeUsage(attempts),status:units.length===frozen.units.length&&units.every(unit=>unit.status==="validated")?"partial_reviews_completed_not_quality_acceptance":"incomplete_not_accepted",model:MODEL,gateway:BASE_URL,qualityAcceptance:false,fullAgentAcceptance:false,humanReview:"not_performed",coverageIsModelSelfReport:true,crossUnitSynthesis:"not_performed",reportWriteback:false};
    const suffix=new Date().toISOString().replace(/[:.]/g,"-")+"-"+randomUUID().slice(0,8),output=path.join(frozen.destination,`summary-${suffix}`);
    const report=render(result);assertNoSecret(bytes(result),credentials.apiKey);assertNoSecret(Buffer.from(report),credentials.apiKey);
    await writeNew(`${output}.json`,result);await writeFile(`${output}.md`,report,{flag:"wx"});
    emit({status:result.status,semanticOutcome:result.semanticOutcome,semanticCounts:result.semanticCounts,exitCode:reviewExitCode(result),summary:`${output}.md`,units:units.length,expectedUnits:frozen.units.length,usage:result.usage,qualityAcceptance:false});return result;
  }finally{await release();}
}
export function argumentsFor(args){
  ensure(Array.isArray(args)&&new Set(args).size===args.length,"DUPLICATE_ARGUMENT");
  ensure(args.every(arg=>/^(--prepare|--inspect|--check|--run|--resume|--execute-authorized|--source=.+|--batch=current-semantic-[a-z0-9-]+|--allow-source-batch=current-production-[0-9]{8}-r[1-9][0-9]*|--units=review-[0-9]{4,8}(?:,review-[0-9]{4,8})*)$/.test(arg)),"UNKNOWN_ARGUMENT");
  const modes=["prepare","inspect","check","run","resume"].filter(mode=>args.includes(`--${mode}`));ensure(modes.length===1,"ONE_MODE_REQUIRED");
  const mode=modes[0],sourceMode=["prepare","inspect"].includes(mode);
  const named=name=>args.filter(arg=>arg.startsWith(`--${name}=`));ensure(named("batch").length===(mode==="inspect"?0:1)&&named("source").length===(sourceMode?1:0)&&named("allow-source-batch").length<=(sourceMode?1:0)&&named("units").length<=(mode==="prepare"?1:0),"BATCH_AND_SOURCE_ARGUMENT_REQUIRED");
  ensure(args.includes("--execute-authorized")===["run","resume"].includes(modes[0]),"EXPLICIT_EXECUTION_AUTHORIZATION_REQUIRED");
  return {mode,...(named("batch").length?{batch:named("batch")[0].slice(8)}:{}),...(named("source").length?{source:named("source")[0].slice(9)}:{}),...(named("allow-source-batch").length?{allowedSourceBatch:named("allow-source-batch")[0].slice(21)}:{}),...(named("units").length?{unitIds:named("units")[0].slice(8).split(",")}:{})};
}
export async function main(args=process.argv.slice(2)){
  const options=argumentsFor(args);
  if(options.mode==="inspect"){console.log(JSON.stringify(await inspectReview(options)));return;}
  if(options.mode==="prepare"){const value=await prepareReview(options);console.log(JSON.stringify({status:value.status,destination:value.destination,units:value.manifest.units.length,selection:value.manifest.selection}));return;}
  if(options.mode==="check"){const value=await verifyReview(options);console.log(JSON.stringify({status:"verified_no_network_calls",batch:options.batch,units:value.units.length}));return;}
  const result=await runReview({...options,executeAuthorized:true,resume:options.mode==="resume"});process.exitCode=reviewExitCode(result);
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))main().catch(error=>{console.error(JSON.stringify(safeFailure(error)));process.exitCode=1;});
