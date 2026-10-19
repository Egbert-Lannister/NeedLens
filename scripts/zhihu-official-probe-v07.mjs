/** New source-only acceptance batches; never mutates historical research/access profiles. */
import { mkdir,readFile,readdir,realpath,lstat,rename } from "node:fs/promises";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { parseEnv,isDeepStrictEqual as same } from "node:util";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ROOT,ensure,fileHash,treeDigest,writeNew,safeFailure,dependencies } from "./current-agent-acceptance-v07.mjs";
import { ZHIHU_PROFILE,assertZhihuProfile,zhihuProbeEnvironment } from "./zhihu-source-profile-v07.mjs";
export const PROBE_KIND="zhihu_official_deep_discovery_acceptance_v1";
export const PROBE_INPUT=Object.freeze({kind:"discover",query:"Notion",language:"zh"});
export const PROBE_OWNER="zhihu-official-readonly-source-probe";
const BASE=path.join(ROOT,"prisma/backups/verification/zhihu-official-v07");
export const HELPERS=["zhihu-source-profile-v07.mjs","zhihu-official-probe-v07.mjs","zhihu-official-probe-v07.config.ts","zhihu-official-probe-v07.worker.test.ts","current-agent-acceptance-v07.mjs","baseline-public-fetch-v07.mjs","baseline-public-transport-v07.mjs","prepare-baseline-comparison-v07.mjs","gateway-report-review-v07.mjs"];
const hash=value=>typeof value==="string"&&/^[a-f0-9]{64}$/.test(value);
export function probeArguments(args){
 const flags=new Set(),values={},seen=new Set();for(const arg of args){const m=/^--([a-z-]+)(?:=(.+))?$/.exec(arg);ensure(m&&!seen.has(m[1]),"ZHIHU_PROBE_UNKNOWN_OR_DUPLICATE_ARGUMENT");seen.add(m[1]);if(["prepare","inspect","step","execute-authorized"].includes(m[1])){ensure(!m[2],"ZHIHU_PROBE_FLAG_VALUE");flags.add(m[1]);}else{ensure(["batch","source-sha","expected-manifest-sha"].includes(m[1])&&m[2],"ZHIHU_PROBE_UNKNOWN_ARGUMENT");values[m[1]]=m[2];}}
 const modes=["prepare","inspect","step"].filter(mode=>flags.has(mode));ensure(modes.length===1&&/^zhihu-official-\d{8}-r[1-9]\d*$/.test(values.batch||""),"ZHIHU_PROBE_EXPLICIT_MODE_AND_BATCH_REQUIRED");const mode=modes[0];
 ensure(mode==="prepare"?hash(values["source-sha"])&&!values["expected-manifest-sha"]&&!flags.has("execute-authorized"):!values["source-sha"]&&hash(values["expected-manifest-sha"]),"ZHIHU_PROBE_PINS_REQUIRED");ensure(flags.has("execute-authorized")===(mode==="step"),"ZHIHU_PROBE_EXPLICIT_SOURCE_AUTHORIZATION_REQUIRED");return{mode,...values};
}
export function probeFolder(batch){ensure(/^zhihu-official-\d{8}-r[1-9]\d*$/.test(batch||""),"ZHIHU_PROBE_NEW_BATCH_REQUIRED");return path.join(BASE,batch);}
async function exact(file){const info=await lstat(file);ensure(!info.isSymbolicLink()&&(await realpath(file)).toLowerCase()===path.resolve(file).toLowerCase(),"ZHIHU_PROBE_PATH_ALIAS_FORBIDDEN");return file;}
export async function probePins(){return {sourceSha256:await treeDigest(ROOT),dependencies:await dependencies(),undiciManifestSha256:await fileHash(path.join(ROOT,"node_modules/undici/package.json")),helpers:Object.fromEntries(await Promise.all(HELPERS.map(async file=>[file,await fileHash(path.join(ROOT,"scripts",file))])))};}
export async function verifyProbe(batch,manifestSha){const folder=await exact(probeFolder(batch));ensure(hash(manifestSha)&&await fileHash(path.join(folder,"manifest.json"))===manifestSha,"ZHIHU_PROBE_MANIFEST_CHANGED");const manifest=JSON.parse(await readFile(path.join(folder,"manifest.json"),"utf8"));ensure(manifest.kind===PROBE_KIND&&manifest.batch===batch&&same(manifest.input,PROBE_INPUT)&&manifest.owner===PROBE_OWNER,"ZHIHU_PROBE_SCOPE_CHANGED");assertZhihuProfile(manifest.sourceProfile);ensure(same(manifest.pins,await probePins()),"ZHIHU_PROBE_CODE_CHANGED_PREPARE_NEW_BATCH");return{folder,manifest};}
/** Explicit local subprocess only; registration failure kills this child, never an arbitrary PID. */
export function runProbeChild(options,{spawnImpl=spawn,register}={}){
 return new Promise((resolve,reject)=>{
  let child;try{child=spawnImpl(process.execPath,[path.join(ROOT,"node_modules/vitest/vitest.mjs"),"run","--config",path.join(ROOT,"scripts/zhihu-official-probe-v07.config.ts")],options);}catch(error){reject(error);return;}
  let error;const registered=Promise.resolve().then(()=>{ensure(Number.isInteger(child.pid)&&child.pid>0,"ZHIHU_CHILD_NOT_STARTED");return register({pid:child.pid,parentPid:process.pid,registeredAt:new Date().toISOString()});}).catch(e=>{error=safeFailure(e);if(child.pid)child.kill();});
  child.on("error",e=>{error=safeFailure(e);});child.on("close",async(exitCode,signal)=>{await registered;resolve({exitCode,signal,...(error?{error}:{})});});
 });
}
export async function main(args=process.argv.slice(2)){
 const options=probeArguments(args),folder=probeFolder(options.batch);
 if(options.mode==="prepare"){const pins=await probePins();ensure(pins.sourceSha256===options["source-sha"],"ZHIHU_PROBE_SOURCE_PIN_MISMATCH");await mkdir(BASE,{recursive:true});await mkdir(folder);await writeNew(path.join(folder,"manifest.json"),{kind:PROBE_KIND,batch:options.batch,createdAt:new Date().toISOString(),owner:PROBE_OWNER,input:PROBE_INPUT,sourceProfile:ZHIHU_PROFILE,pins,sourceCredentialPresence:"checked_only_on_explicit_live_step",networkCalls:0,databaseAccess:false,modelAccess:false,browserSessionAccess:false,qualityAcceptance:false,fairThreeEngineComparison:false,scope:"One native collectDeepPage zhihu discover call; official public search content only. Bodies partial and replies unknown. No browser, extraction fallback, other source or model call authorized."});console.log(JSON.stringify({status:"prepared_no_credentials_no_network_no_database",batch:options.batch,manifestSha256:await fileHash(path.join(folder,"manifest.json"))}));return;}
 const {manifest}=await verifyProbe(options.batch,options["expected-manifest-sha"]);
 if(options.mode==="inspect"){console.log(JSON.stringify({status:"inspected_no_credentials_no_network",batch:options.batch,manifest,executions:(await readdir(folder)).filter(name=>name.startsWith("step-"))}));return;}
 // The full env file stays local; only the selected Zhihu key enters the child.
 // No source/credential values, hashes or cookies enter the receipt.
 const {env,sourcePresence}=zhihuProbeEnvironment(process.env,parseEnv(await readFile(path.join(ROOT,".env"),"utf8")),manifest.sourceProfile);
 const execution=`step-${new Date().toISOString().replace(/[:.]/g,"-")}-${randomUUID().slice(0,8)}`,out=path.join(folder,execution);await mkdir(out);
 const lock=path.join(folder,".active-step");await mkdir(lock);
 try{
  await writeNew(path.join(lock,"owner.json"),{pid:process.pid,execution,startedAt:new Date().toISOString()});await writeNew(path.join(out,"execution.json"),{execution,manifestSha256:options["expected-manifest-sha"],sourcePresence,sourceProfile:manifest.sourceProfile,publicQuery:manifest.input.query,startedAt:new Date().toISOString(),authority:"Explicit --step --execute-authorized source-only operator action; not research/model approval"});
  const result=await runProbeChild({cwd:folder,windowsHide:true,stdio:"inherit",env:{...env,N2C_ZHIHU_PROBE_AUTHORIZED:"1",N2C_ZHIHU_PROBE_BATCH:options.batch,N2C_ZHIHU_PROBE_MANIFEST_SHA:options["expected-manifest-sha"],N2C_ZHIHU_PROBE_EXECUTION:execution}},{register:record=>writeNew(path.join(out,"child.json"),record)});await verifyProbe(options.batch,options["expected-manifest-sha"]);await writeNew(path.join(out,"process-result.json"),{...result,closedAt:new Date().toISOString(),processSuccessIsNotSourcePass:true});if(result.exitCode!==0||result.error)process.exitCode=1;
 }finally{await rename(lock,path.join(out,"released-step-lock"));}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))main().catch(error=>{console.error(JSON.stringify(safeFailure(error)));process.exitCode=1;});
