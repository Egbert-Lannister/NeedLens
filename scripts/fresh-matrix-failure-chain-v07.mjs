/** Explicit SECOND natural-transport-failure continuation. Never loops or changes frozen research. */
import { readFile, readdir, lstat, realpath, mkdir, copyFile, rename, writeFile } from "node:fs/promises";
import { constants } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { createHash, randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { parseEnv } from "node:util";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { readTerminal, summarizeTerminal } from "./fresh-matrix-terminal-summary-v07.mjs";
import { BATCH, REVIEWED, FAILURE_KIND, assertFailureRun, assertNaturalFailure, assertResumedCheckpoint, failureWorker, verifyFailureHistory } from "./fresh-matrix-failure-resume-v07.mjs";
import { isAlive, runRecoveryChild } from "./fresh-matrix-interruption-v07.mjs";
import { isAuditedLateParent, auditLateResponseCalls, lateResponseRetryProof } from "./fresh-matrix-late-response-v07.mjs";

export { assertResumedCheckpoint };
export const CHAIN_KIND = "fresh_r2_v3_second_natural_transport_failure_continuation_v1";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), HOME = "prisma/backups/verification/bench-v07";
const OWNER = "benchmark-v07-isolated-owner", SOURCE = "cd84a3daf4b4d6fe5b1529745c10cca7a8bbc3c2ddca2def3f6c4a989ec3bd18";
const ORIGINAL_HELPER = "ad138cc8ab104493ff531a3b8bf9ed87eb6a282bbf3ca8aae2db7d64e9b51fd8";
const SUPPORT = ["fresh-matrix-failure-chain-v07.mjs", "fresh-matrix-failure-resume-v07.mjs", "fresh-matrix-terminal-summary-v07.mjs", "fresh-matrix-failure-lineage-v07.mjs", "fresh-matrix-interruption-v07.mjs", "fresh-matrix-late-response-v07.mjs"];
const hash = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const ensure = (condition, code) => { if (!condition) throw Error(code); };
const sha = value => createHash("sha256").update(value).digest("hex"), same = (a,b) => JSON.stringify(a) === JSON.stringify(b);
const json = async file => JSON.parse(await readFile(file,"utf8")), fileHash = async file => sha(await readFile(file));
const exists = file => lstat(file).then(()=>true).catch(e=>{if(e.code==="ENOENT")return false;throw e;});
const writeNew = (file,value) => writeFile(file,typeof value === "string" ? value : JSON.stringify(value,null,2)+"\n",{flag:"wx"});
async function exact(file,directory=false){const info=await lstat(file);ensure(!info.isSymbolicLink()&&(await realpath(file)).toLowerCase()===path.resolve(file).toLowerCase()&&(directory?info.isDirectory():info.isFile()&&info.nlink===1),"CHAIN_PATH_ALIAS_OR_TYPE");return info;}
async function inventory(folder,prefix=""){
  await exact(folder,true);const result=[];
  for(const name of (await readdir(folder)).sort()){const file=path.join(folder,name),info=await lstat(file);if(info.isDirectory())result.push(...await inventory(file,prefix+name+"/"));else{await exact(file);ensure(info.size<=64*1024*1024,"CHAIN_RECORD_SIZE_LIMIT");result.push({file:prefix+name,bytes:info.size,sha256:await fileHash(file)});}}
  return result;
}
const parentName = value => /^resume-failure-[\w-]+$/.test(value||"");
export function chainArguments(args){
  const values={},flags=new Set();
  for(const arg of args){const match=/^--([a-z0-9-]+)(?:=(.*))?$/.exec(arg);ensure(match&&!flags.has(match[1]),"CHAIN_ARGUMENT_INVALID");flags.add(match[1]);if(["inspect-failure","prepare-failure","resume-failure","execute-authorized"].includes(match[1]))ensure(match[2]===undefined,"CHAIN_FLAG_VALUE");else{ensure(["batch","case","engine","execution","expected-arm-sha256","expected-terminal-sha256","expected-checkpoint-sha256","review","expected-review-sha256"].includes(match[1])&&match[2],"CHAIN_ARGUMENT_UNKNOWN");values[match[1]]=match[2];}}
  const modes=["inspect-failure","prepare-failure","resume-failure"].filter(k=>flags.has(k)),pin=REVIEWED[values.case];
  ensure(modes.length===1&&values.batch===BATCH&&values.engine==="3"&&pin&&parentName(values.execution)&&values["expected-arm-sha256"]===pin.arm&&hash(values["expected-terminal-sha256"]),"CHAIN_EXPLICIT_PARENT_SCOPE_REQUIRED");
  const mode=modes[0].split("-")[0];ensure(flags.has("execute-authorized")===(mode==="resume"),"CHAIN_EXECUTION_AUTHORIZATION_REQUIRED");
  ensure(mode==="prepare"?hash(values["expected-checkpoint-sha256"]):!values["expected-checkpoint-sha256"],"CHAIN_CHECKPOINT_PIN_REQUIRED");
  ensure(mode==="resume"?/^failure-reviews\/recovery-[\w-]+\/review\.json$/.test(values.review||"")&&hash(values["expected-review-sha256"]):!values.review&&!values["expected-review-sha256"],"CHAIN_REVIEW_PIN_REQUIRED");
  return {mode,batch:BATCH,caseId:values.case,engine:3,execution:values.execution,armSha256:pin.arm,terminalSha256:values["expected-terminal-sha256"],checkpointSha256:values["expected-checkpoint-sha256"],review:values.review,reviewSha256:values["expected-review-sha256"]};
}
export function assertFirstFailureParent(snapshot,options){
  const pin=REVIEWED[options.caseId];
  ensure(options.batch===BATCH&&options.engine===3&&pin&&options.armSha256===pin.arm&&parentName(options.execution)&&hash(options.terminalSha256)&&snapshot.terminalSha256===options.terminalSha256,"CHAIN_EXPLICIT_PARENT_SCOPE_REQUIRED");
  const history=snapshot.failureHistory;
  ensure(history?.protocol===FAILURE_KIND&&history.sourceExecution===pin.execution&&history.originalTerminalSha256===pin.terminal&&snapshot.execution.failureProtocol===FAILURE_KIND&&snapshot.options.execution===options.execution&&!snapshot.execution.continuationDepth&&!snapshot.execution.parentFailureReviewSha256,"CHAIN_FIRST_FAILURE_PARENT_ONLY");
  if(isAuditedLateParent(snapshot))auditLateResponseCalls(snapshot);else assertNaturalFailure(snapshot);
}
export async function inspectFailureChain(options,{root=ROOT,alive=isAlive,verify=true,now=Date.now(),readTerminalImpl=readTerminal}={}){
  const arm=path.join(root,HOME,BATCH,options.caseId+"-engine3");await exact(arm,true);
  const snapshot=await readTerminalImpl(options,{root,alive});assertFirstFailureParent(snapshot,options);
  const manifest=snapshot.manifest;ensure(manifest.workspaceRoot===root&&manifest.sourceSha256===SOURCE,"CHAIN_RUNTIME_ROOT_OR_SOURCE_CHANGED");
  if(verify)await(await import(pathToFileURL(path.join(arm,"harness/baseline-arm-runner-v07.mjs")))).verifyComparisonArm(manifest,arm);
  const database=path.join(arm,"research.db");await exact(database);for(const suffix of ["-wal","-shm","-journal"])ensure(!await exists(database+suffix),"CHAIN_DATABASE_SIDECAR");
  const databaseSha256=await fileHash(database);ensure(databaseSha256===snapshot.metrics.databaseSha256,"CHAIN_DATABASE_NOT_CLOSED_CHECKPOINT");
  const db=new DatabaseSync(database,{readOnly:true});let run,counts,lateRetryProof;
  try{
    ensure(db.prepare("PRAGMA quick_check").get().quick_check==="ok","CHAIN_DATABASE_INTEGRITY");
    const rows=db.prepare("SELECT r.*,p.userId,p.ideaDescription,p.targetUsers FROM ValidationRun r JOIN Project p ON p.id=r.projectId").all();
    ensure(rows.length===1&&db.prepare("SELECT COUNT(*) AS n FROM User").get().n===1&&db.prepare("SELECT COUNT(*) AS n FROM Project").get().n===1,"CHAIN_ISOLATED_DATABASE_REQUIRED");
    run=rows[0];assertFailureRun(run,manifest,now);ensure(run.id===snapshot.saved.run.id&&run.projectId===snapshot.saved.run.project_id&&new Date(Number(run.updatedAt)).toISOString()===snapshot.saved.run.updated_at,"CHAIN_DATABASE_RUN_BINDING_CHANGED");
    for(const table of ["ResearchSnapshot","ResearchEvaluation","AiOutput"])ensure(db.prepare("SELECT COUNT(*) AS n FROM "+table).get().n===0,"CHAIN_UNREVIEWED_ARTIFACTS");
    const plan=db.prepare("SELECT * FROM ResearchPlan WHERE runId=? AND revision=1 ORDER BY version DESC LIMIT 1").get(run.id);ensure(plan&&plan.approvedAt!=null,"CHAIN_APPROVED_PLAN_REQUIRED");
    counts=Object.fromEntries(["ResearchTask","ResearchEvidence","ResearchClaimV3"].map(t=>[t,db.prepare("SELECT COUNT(*) AS n FROM "+t).get().n]));
    if(isAuditedLateParent(snapshot)){
      const rows=db.prepare("SELECT purpose,status,inputTokens,outputTokens,totalTokens,durationMs,createdAt FROM ResearchUsage WHERE runId=? AND revision=1 ORDER BY createdAt DESC LIMIT 3").all(run.id).reverse();
      lateRetryProof=lateResponseRetryProof(snapshot,rows);
    }
  }finally{db.close();}
  const originals=await inventory(path.join(arm,options.execution)),owner=await json(path.join(arm,options.execution,"released-executor-lock/owner.json")),child=await json(path.join(arm,options.execution,"released-executor-lock/child.json"));
  const ancestorNames=[REVIEWED[options.caseId].execution,...(options.caseId==="consumer"?["execution"]:[])],ancestorTrees=[];
  for(const execution of ancestorNames)ancestorTrees.push({execution,files:await inventory(path.join(arm,execution))});
  const checkpoint={kind:CHAIN_KIND,continuationDepth:2,parentFailureReviewSha256:snapshot.failureHistory.reviewSha256,rootTerminalSha256:REVIEWED[options.caseId].terminal,...(lateRetryProof?{lateRetryProof}:{}),batch:BATCH,caseId:options.caseId,engine:3,owner:OWNER,armManifestSha256:options.armSha256,sourceSha256:SOURCE,sourceExecution:options.execution,terminalSha256:snapshot.terminalSha256,databaseSha256,runId:run.id,projectId:run.projectId,revision:1,stage:"analyzing",updatedAt:snapshot.saved.run.updated_at,registeredPids:[owner.pid,child.pid],originalTerminalOutcome:"naturally_failed_model_transport",originalClosedAt:snapshot.result.closedAt,originalFailure:"Connection error.",priorUsage:summarizeTerminal(snapshot).usage,counts,originals,ancestorOriginals:null,ancestorTrees,terminalInputs:snapshot.inventory,resumeBody:{},retryFailedSources:false};
  const checkpointSha256=sha(JSON.stringify(checkpoint));if(options.checkpointSha256)ensure(checkpointSha256===options.checkpointSha256,"CHAIN_CHECKPOINT_CHANGED");
  ensure(!alive(owner.pid)&&!alive(child.pid)&&!await exists(path.join(arm,".active-execution"))&&await fileHash(database)===databaseSha256,"CHAIN_CHANGED_DURING_INSPECTION");await verifyChainHistory(arm,checkpoint);
  return {arm,manifest,checkpoint,checkpointSha256,databaseWrites:0,networkCalls:0};
}
export function chainWorker(original){
  const derived=failureWorker(original);let source=derived.source;const substitutions=[...derived.substitutions];
  const replace=(before,after,label)=>{ensure(source.split(before).length===2,"CHAIN_PATCH_ANCHOR_CHANGED");source=source.replace(before,after);substitutions.push({label,beforeSha256:sha(before),afterSha256:sha(after)});};
  replace('from "./fresh-matrix-failure-resume-v07.mjs";','from "./fresh-matrix-failure-chain-v07.mjs";',"second_link_guards_only");
  replace('failureProtocol: "fresh_r2_v3_natural_transport_failure_continuation_v1",','failureProtocol: continuation.kind, continuationDepth: 2, parentFailureReviewSha256: continuation.parentFailureReviewSha256,',"explicit_second_link_accounting");
  return {...derived,source,substitutions,derivedSha256:sha(source)};
}
export async function verifyChainHistory(arm,review){
  await verifyFailureHistory(arm,review);
  const names=[REVIEWED[review.caseId].execution,...(review.caseId==="consumer"?["execution"]:[])];
  ensure(Array.isArray(review.ancestorTrees)&&same(review.ancestorTrees.map(t=>t.execution),names),"CHAIN_ANCESTOR_SCOPE_CHANGED");
  for(const tree of review.ancestorTrees)ensure(same(await inventory(path.join(arm,tree.execution)),tree.files),"CHAIN_ANCESTOR_FILES_CHANGED");
}
export async function verifyFailureHarness(reviewFile,expectedSha){
  await exact(reviewFile);ensure(hash(expectedSha)&&await fileHash(reviewFile)===expectedSha,"CHAIN_REVIEW_CHANGED");const review=await json(reviewFile),pin=REVIEWED[review.caseId],directory=path.dirname(reviewFile);
  ensure(review.kind===CHAIN_KIND&&review.continuationDepth===2&&hash(review.parentFailureReviewSha256)&&review.rootTerminalSha256===pin?.terminal&&review.batch===BATCH&&review.engine===3&&review.owner===OWNER&&pin&&parentName(review.sourceExecution)&&review.armManifestSha256===pin.arm&&hash(review.terminalSha256)&&hash(review.databaseSha256)&&review.sourceSha256===SOURCE&&review.originalTerminalOutcome==="naturally_failed_model_transport"&&review.retryFailedSources===false&&same(review.resumeBody,{}),"CHAIN_REVIEW_SCOPE_CHANGED");
  const backup=path.join(directory,"database-before-resume.db");await exact(backup);ensure(await fileHash(backup)===review.databaseSha256,"CHAIN_BACKUP_CHANGED");
  ensure(review.recoveryHarnessHashes?.["fresh-matrix-failure-resume-v07.mjs"]===ORIGINAL_HELPER&&SUPPORT.every(name=>hash(review.recoveryHarnessHashes[name])),"CHAIN_SUPPORT_CLOSURE_MISSING");
  for(const[name,digest]of Object.entries(review.recoveryHarnessHashes)){ensure(/^[\w.-]+$/.test(name)&&!name.includes("..")&&hash(digest),"CHAIN_HARNESS_NAME_INVALID");const file=path.join(directory,"harness",name);await exact(file);ensure(await fileHash(file)===digest,"CHAIN_HARNESS_CHANGED");}
  return review;
}
export async function prepareFailureChain(options){
  ensure(options.mode==="prepare","CHAIN_PREPARE_MODE_REQUIRED");const {arm,manifest,checkpoint,checkpointSha256}=await inspectFailureChain(options);
  const directory=path.join(arm,"failure-reviews","recovery-"+new Date().toISOString().replace(/[:.]/g,"-")+"-"+randomUUID().slice(0,8));
  await mkdir(path.dirname(directory),{recursive:true});await mkdir(directory);await mkdir(path.join(directory,"harness"));
  await copyFile(path.join(arm,"research.db"),path.join(directory,"database-before-resume.db"),constants.COPYFILE_EXCL);ensure(await fileHash(path.join(directory,"database-before-resume.db"))===checkpoint.databaseSha256,"CHAIN_BACKUP_COPY_CHANGED");
  const recoveryHarnessHashes={};
  for(const[name,expected]of Object.entries(manifest.helperHashes)){const input=path.join(arm,"harness",name),output=path.join(directory,"harness",name);ensure(await fileHash(input)===expected,"CHAIN_FROZEN_HELPER_CHANGED");await copyFile(input,output,constants.COPYFILE_EXCL);recoveryHarnessHashes[name]=await fileHash(output);}
  const derived=chainWorker(await readFile(path.join(arm,"harness/baseline-arm-runner-v07.worker.test.ts"))),worker="failed-arm-v07.worker.test.ts";
  await writeNew(path.join(directory,"harness",worker),derived.source);recoveryHarnessHashes[worker]=derived.derivedSha256;
  const input=await readFile(path.join(arm,"harness/baseline-arm-runner-v07.config.mjs"),"utf8");ensure(input.split("baseline-arm-runner-v07.worker.test.ts").length===2,"CHAIN_CONFIG_ANCHOR_CHANGED");const config=input.replace("baseline-arm-runner-v07.worker.test.ts",worker);
  await writeNew(path.join(directory,"harness/failed-arm-v07.config.mjs"),config);recoveryHarnessHashes["failed-arm-v07.config.mjs"]=sha(config);
  for(const name of SUPPORT){await copyFile(path.join(ROOT,"scripts",name),path.join(directory,"harness",name),constants.COPYFILE_EXCL);recoveryHarnessHashes[name]=await fileHash(path.join(directory,"harness",name));}
  ensure(recoveryHarnessHashes["fresh-matrix-failure-resume-v07.mjs"]===ORIGINAL_HELPER,"CHAIN_ORIGINAL_HELPER_CHANGED");await inspectFailureChain({...options,checkpointSha256});
  const review={...checkpoint,checkpointSha256,preparedAt:new Date().toISOString(),databaseBackup:"database-before-resume.db",recoveryHarnessHashes,workerDelta:{originalSha256:derived.originalSha256,derivedSha256:derived.derivedSha256,substitutions:derived.substitutions,nativeSourceChanged:false},oldExecutionDisposition:"All original and first-continuation failures remain immutable",authorization:"One explicit second continuation only. Native in-plan collection remains possible; source/model scope unchanged; no new plan/conclusion authority.",freshResearch:false,freshOriginRetained:true,qualityAcceptance:false,humanAcceptance:false};
  const reviewFile=path.join(directory,"review.json");await writeNew(reviewFile,review);return {review:path.relative(arm,reviewFile).replaceAll("\\","/"),reviewSha256:await fileHash(reviewFile),checkpointSha256,databaseWrites:0,databaseBackupWritten:true,networkCalls:0};
}
export async function validateFailureWorker({arm,output,manifest}){
  ensure(!process.env.N2C_BASELINE_REVIEW&&!process.env.N2C_BASELINE_REVIEW_SHA256&&!process.env.N2C_INTERRUPTION_REVIEW,"CHAIN_NOT_PLAN_OR_INTERRUPTION_APPROVAL");const reviewFile=path.resolve(process.env.N2C_FAILURE_REVIEW||"");
  ensure(path.dirname(path.dirname(reviewFile))===path.join(arm,"failure-reviews")&&parentName(path.basename(output)),"CHAIN_WORKER_PATH_SCOPE");const review=await verifyFailureHarness(reviewFile,process.env.N2C_FAILURE_REVIEW_SHA256);
  const owner=await json(path.join(arm,".active-execution/owner.json")),child=await json(path.join(arm,".active-execution/child.json")),claim=await json(path.join(path.dirname(reviewFile),"execution-claimed.json"));
  ensure((child.pid===process.pid||child.pid===process.ppid)&&owner.execution===path.basename(output)&&owner.caseId===manifest.caseId&&owner.engine===3&&owner.armManifestSha256===review.armManifestSha256&&claim.execution===owner.execution&&claim.reviewSha256===process.env.N2C_FAILURE_REVIEW_SHA256,"CHAIN_CHILD_NOT_REGISTERED");
  ensure(manifest.caseId===review.caseId&&manifest.engine===3&&manifest.owner===OWNER&&manifest.sourceSha256===review.sourceSha256&&review.armManifestSha256===process.env.N2C_BASELINE_MANIFEST_SHA256&&await fileHash(path.join(arm,"research.db"))===review.databaseSha256,"CHAIN_WORKER_CHECKPOINT_CHANGED");
  for(const pid of review.registeredPids)ensure(!isAlive(pid),"CHAIN_OLD_EXECUTOR_ALIVE");await verifyChainHistory(arm,review);return {...review,reviewFile};
}
export async function resumeFailureChain(options){
  ensure(options.mode==="resume","CHAIN_RESUME_MODE_REQUIRED");const arm=path.join(ROOT,HOME,BATCH,options.caseId+"-engine3"),reviewFile=path.join(arm,options.review),review=await verifyFailureHarness(reviewFile,options.reviewSha256);
  ensure(review.caseId===options.caseId&&review.armManifestSha256===options.armSha256&&review.sourceExecution===options.execution&&review.terminalSha256===options.terminalSha256,"CHAIN_REVIEW_SELECTION_CHANGED");
  const inspected=await inspectFailureChain({...options,checkpointSha256:review.checkpointSha256}),manifest=inspected.manifest,recoveryLock=path.join(arm,".failure-resume-lock");
  await mkdir(recoveryLock);await writeNew(path.join(recoveryLock,"owner.json"),{pid:process.pid,acquiredAt:new Date().toISOString(),reviewSha256:options.reviewSha256});
  // Any subsequent failure retains the lock for review; no automatic takeover or whole-run retry.
  await inspectFailureChain({...options,checkpointSha256:review.checkpointSha256});
  const transport=await import(pathToFileURL(path.join(arm,"harness/baseline-public-transport-v07.mjs"))),parser=await import(pathToFileURL(path.join(arm,"harness/gateway-report-review-v07.mjs")));
  const credentials=parser.parseCredentials(await readFile(path.join(ROOT,".env.research-resume.local"))),source=parseEnv(await readFile(path.join(ROOT,".env"),"utf8"));
  const env=transport.buildBaselineEnvironment(process.env,source,{gatewayKey:credentials.apiKey,baseUrl:credentials.baseUrl,model:"gpt-6-luna"},options);
  const execution="resume-failure-"+new Date().toISOString().replace(/[:.]/g,"-")+"-"+randomUUID().slice(0,8),output=path.join(arm,execution),lock=path.join(arm,".active-execution"),directory=path.dirname(reviewFile),originalLaunch=await json(path.join(arm,options.execution,"execution.json"));
  await writeNew(path.join(directory,"execution-claimed.json"),{execution,reviewSha256:options.reviewSha256,originalFailurePreserved:true,at:new Date().toISOString()});await mkdir(output);await mkdir(lock);
  await writeNew(path.join(lock,"owner.json"),{pid:process.pid,execution,acquiredAt:new Date().toISOString(),caseId:options.caseId,engine:3,armManifestSha256:options.armSha256});
  await writeNew(path.join(output,"execution.json"),{startedAt:new Date().toISOString(),mode:"same_fresh_arm_natural_failure_continuation",owner:OWNER,armManifestSha256:options.armSha256,sourceSha256:manifest.sourceSha256,sourceExecution:options.execution,failureProtocol:CHAIN_KIND,continuationDepth:2,parentFailureReviewSha256:review.parentFailureReviewSha256,failureReviewSha256:options.reviewSha256,failureReview:options.review,originalTerminalOutcome:review.originalTerminalOutcome,originalTerminalSha256:review.terminalSha256,accessProfile:originalLaunch.accessProfile,sourceCredentialPresence:Object.fromEntries(["TAVILY_API_KEY","FIRECRAWL_API_KEY","GITHUB_TOKEN","STACKEXCHANGE_KEY"].map(key=>[key,Boolean(env[key])])),credentialPresenceNotEligibilityProof:true,retryFailedSources:false,humanReview:"not_performed"});
  const childEnv={...env,NODE_ENV:"test",DATABASE_URL:"file:"+path.join(arm,"research.db").replaceAll("\\","/"),N2C_BASELINE_AUTHORIZED:"1",N2C_BASELINE_ARM:arm,N2C_BASELINE_OUTPUT:output,N2C_BASELINE_MANIFEST_SHA256:options.armSha256,N2C_BASELINE_SOURCE:manifest.baselinePath,N2C_FAILURE_REVIEW:reviewFile,N2C_FAILURE_REVIEW_SHA256:options.reviewSha256};
  const result=await runRecoveryChild({spawnChild:()=>spawn(process.execPath,[path.join(manifest.baselinePath,"node_modules/vitest/vitest.mjs"),"run","--config",path.join(directory,"harness/failed-arm-v07.config.mjs")],{cwd:arm,env:childEnv,windowsHide:true,stdio:"inherit"}),registerChild:pid=>writeNew(path.join(lock,"child.json"),{pid})});
  await writeNew(path.join(output,"process-result.json"),result);await rename(lock,path.join(output,"released-executor-lock"));await rename(recoveryLock,path.join(output,"released-recovery-lock"));await verifyFailureHarness(reviewFile,options.reviewSha256);await verifyChainHistory(arm,review);
  if(result.exitCode!==0)process.exitCode=1;return {...result,execution,oldExecutionUnchanged:true,priorUsageNotMerged:true,qualityAcceptance:false,continuationDepth:2};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{const options=chainArguments(process.argv.slice(2)),result=await(options.mode==="inspect"?inspectFailureChain(options):options.mode==="prepare"?prepareFailureChain(options):resumeFailureChain(options));console.log(JSON.stringify(options.mode==="inspect"?{checkpoint:result.checkpoint,checkpointSha256:result.checkpointSha256,databaseWrites:0,networkCalls:0}:result,null,2));}
  catch(error){console.error(JSON.stringify({error:/^[A-Z][A-Z0-9_]+$/.test(error?.message)?error.message:"CHAIN_OPERATION_FAILED"}));process.exitCode=1;}
}
