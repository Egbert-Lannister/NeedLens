/** Pure/offline runner contracts; no credential file, source DB or model call. */
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp,mkdir,writeFile,readFile,rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { EventEmitter } from "node:events";
import { spawn } from "node:child_process";
import vm from "node:vm";
import OpenAI,{ APIConnectionError,APIUserAbortError,APIError } from "openai";
import { runnerArguments,sameMaterialEnvironment,sameMaterialExecutionProfile,resumeFailureAllowed,resumeFailureKind,executionHistory as actualExecutionHistory,executionInventory,scriptClosure,ROOT,TARGET,selectResumeCheckpoint,dispatchSameMaterialAttempt,bindSameMaterialTransport,usageMigrationEnvironment,claimSameMaterialWorker,verifySameMaterialWorker,assertSameMaterialHistory,verifySameMaterialHarness,sha } from "./research-same-material-run-v07.mjs";
import { ACCEPTANCE_EXECUTION_PROFILE, acceptanceExecutionProfile } from "./current-agent-acceptance-v07.mjs";
const executionHistory=folder=>actualExecutionHistory(folder,{processProof:async()=>({synthetic:true})});

test("execution requires the explicit flag, fixed new namespace and no mutable registration",()=>{
 assert.equal(runnerArguments(["--run","--batch=same-material-bound-offline","--execute-authorized"]).mode,"run");
 for(const args of [["--run","--batch=same-material-bound-offline"],["--prepare","--batch=same-material-bound-offline","--input-registration=x.json","--execute-authorized"],["--run","--batch=old","--execute-authorized"],["--resume","--batch=same-material-bound-offline","--execute-authorized","--input-registration=x.json"],["--run","--resume","--batch=same-material-bound-offline","--execute-authorized"],["--inspect","--batch=same-material-bound-offline","--model=another"],["--inspect","--batch=same-material-bound-offline","--inspect"]])assert.throws(()=>runnerArguments(args));
 assert.equal(runnerArguments(["--inspect","--batch=same-material-bound-offline","--input-registration=public.json"]).registration,"public.json");
 assert.equal(runnerArguments(["--resume","--batch=same-material-bound-offline","--execute-authorized","--configuration-corrected"]).configurationCorrected,true);
 assert.throws(()=>runnerArguments(["--run","--batch=same-material-bound-offline","--execute-authorized","--configuration-corrected"]));
});
test("policy profile is a single fixed prepare-only flag, never a mutable execution override",()=>{
 const prepare=["--prepare","--batch=same-material-bound-offline","--input-registration=x.json"];
 assert.equal(runnerArguments([...prepare,"--evaluation-policy=efficiency-recovery-v1"]).evaluationPolicy,"efficiency-recovery-v1");
 assert.equal(runnerArguments([...prepare,"--evaluation-policy=efficiency-semantics-v2"]).evaluationPolicy,"efficiency-semantics-v2");
 assert.equal(runnerArguments([...prepare,"--evaluation-policy=efficiency-review-v3"]).evaluationPolicy,"efficiency-review-v3");
 assert.equal(runnerArguments([...prepare,"--evaluation-policy=efficiency-qualification-v4"]).evaluationPolicy,"efficiency-qualification-v4");
 for(const args of [[...prepare,"--evaluation-policy=anything"],[...prepare,"--evaluation-policy"],["--inspect","--batch=same-material-bound-offline","--evaluation-policy=efficiency-recovery-v1"],...["run","resume"].map(mode=>[`--${mode}`,"--batch=same-material-bound-offline","--execute-authorized","--evaluation-policy=efficiency-recovery-v1"])])assert.throws(()=>runnerArguments(args),/POLICY_PREPARE_ONLY/);
});
test("model and timing are explicitly registered at prepare and cannot be overridden at run",()=>{
 const prepare=["--prepare","--batch=same-material-bound-offline","--input-registration=x.json"];
 assert.equal(runnerArguments([...prepare,`--execution-profile=${ACCEPTANCE_EXECUTION_PROFILE}`,"--evaluation-policy=efficiency-qualification-v4"]).executionProfile,ACCEPTANCE_EXECUTION_PROFILE);
 for(const args of [[...prepare,"--execution-profile=anything"],[...prepare,"--execution-profile"],["--inspect","--batch=same-material-bound-offline",`--execution-profile=${ACCEPTANCE_EXECUTION_PROFILE}`],...["run","resume"].map(mode=>[`--${mode}`,"--batch=same-material-bound-offline","--execute-authorized",`--execution-profile=${ACCEPTANCE_EXECUTION_PROFILE}`])])assert.throws(()=>runnerArguments(args),/EXECUTION_PROFILE_PREPARE_ONLY/);
 const legacy={target:TARGET},current={...acceptanceExecutionProfile(ACCEPTANCE_EXECUTION_PROFILE),executionProfile:ACCEPTANCE_EXECUTION_PROFILE};
 assert.deepEqual(sameMaterialExecutionProfile(legacy),{target:TARGET,transactionTiming:false});
 assert.equal(sameMaterialExecutionProfile(current).target.model,"gpt-5.6-sol");
 for(const changed of [{...legacy,transactionTiming:false},{...legacy,transactionTiming:true},{...current,target:TARGET},{...current,executionProfile:undefined},{...current,transactionTiming:false},{...current,transactionTiming:undefined},{...current,executionProfile:"unregistered"}])
  assert.throws(()=>sameMaterialExecutionProfile(changed));
});
test("historical reader may accept changed current helper but never changed frozen helper",async()=>{
 const root=await mkdtemp(path.join(tmpdir(),"need2code-same-material-harness-"));
 try{
  const folder=path.join(root,"batch");await mkdir(path.join(folder,"harness"),{recursive:true});await mkdir(path.join(root,"scripts"));
  const original="export const immutable = true;",manifest={harness:{"helper.mjs":sha(original)}};
  await writeFile(path.join(folder,"harness/helper.mjs"),original);await writeFile(path.join(root,"scripts/helper.mjs"),original);
  await verifySameMaterialHarness(manifest,folder,{currentRoot:root});
  await writeFile(path.join(root,"scripts/helper.mjs"),"current helper changed");
  await assert.rejects(verifySameMaterialHarness(manifest,folder,{currentRoot:root}),/SAME_MATERIAL_HARNESS_CHANGED/);
  await verifySameMaterialHarness(manifest,folder,{currentRoot:root,requireCurrentHarness:false});
  await writeFile(path.join(folder,"harness/helper.mjs"),"frozen helper tampered");
  await assert.rejects(verifySameMaterialHarness(manifest,folder,{currentRoot:root,requireCurrentHarness:false}),/FROZEN_HARNESS_CHANGED/);
 }finally{assert.equal(path.dirname(root),path.resolve(tmpdir()));assert.ok(path.basename(root).startsWith("need2code-same-material-harness-"));await rm(root,{recursive:true,force:true});}
});
test("child env reuses current builder without inherited source/browser/alternate-provider secrets",()=>{
 const env=sameMaterialEnvironment({PATH:"fixture",OPENAI_API_KEY:"wrong-fake",OPENAI_MODEL:"gpt-5.6-sol",RESEARCH_TRANSACTION_TIMING:"1",DEEPSEEK_API_KEY:"no",XHS_COOKIE:"no",BROWSER_SIDECAR_TOKEN:"no",TAVILY_API_KEY:"no",NODE_OPTIONS:"--import=unsafe",HTTP_PROXY:"https://example.invalid"},{baseUrl:TARGET.endpoint,apiKey:"synthetic-provider-key"});
 assert.equal(env.OPENAI_API_KEY,"synthetic-provider-key");assert.equal(env.OPENAI_MODEL,"gpt-6-luna");assert.equal(env.OPENAI_BASE_URL,TARGET.endpoint);
 for(const key of ["DEEPSEEK_API_KEY","XHS_COOKIE","BROWSER_SIDECAR_TOKEN","TAVILY_API_KEY","HTTP_PROXY","NEED2CODE_CURRENT_ACCEPTANCE","RESEARCH_TRANSACTION_TIMING"])assert.equal(env[key],undefined);
 assert.equal(env.NODE_OPTIONS,`--require=${JSON.stringify(path.join(ROOT,"scripts/research-same-material-run-v07.preload.cjs"))}`);
 assert.equal(env.NEED2CODE_SAME_MATERIAL,"1");assert.equal(env.RESEARCH_MODEL_PRICES_JSON,"{}");
 assert.throws(()=>sameMaterialEnvironment({},{baseUrl:"https://example.invalid",apiKey:"synthetic-provider-key"}));
 const selected=sameMaterialEnvironment({OPENAI_MODEL:TARGET.model,RESEARCH_TRANSACTION_TIMING:"0",TAVILY_API_KEY:"no"},{baseUrl:TARGET.endpoint,apiKey:"synthetic-provider-key"},ACCEPTANCE_EXECUTION_PROFILE);
 assert.equal(selected.OPENAI_MODEL,"gpt-5.6-sol");assert.equal(selected.RESEARCH_TRANSACTION_TIMING,"1");assert.equal(selected.TAVILY_API_KEY,undefined);
});
test("manual resume distinguishes known transport/access failure from content and guessed names",()=>{
 assert.equal(resumeFailureAllowed(new APIConnectionError({})),true);assert.equal(resumeFailureAllowed(new APIUserAbortError({})),false);
 assert.equal(resumeFailureAllowed(Object.assign(Error("fake"),{name:"APIConnectionError"})),false);
 const authentication=new APIError(402,{},"synthetic",new Headers());assert.equal(resumeFailureAllowed(authentication),false);assert.equal(resumeFailureAllowed(authentication,{configurationCorrected:true}),true);assert.equal(resumeFailureKind(authentication),"configuration");
 assert.equal(resumeFailureAllowed(Object.assign(new APIError(403,{},"synthetic",new Headers()),{code:"content_filter"})),false);
 assert.equal(resumeFailureAllowed(Object.assign(Error("schema"),{code:"INVALID_MODEL_OUTPUT"})),false);
});
async function historyFixture(){
 const folder=await mkdtemp(path.join(tmpdir(),"need2code-same-material-run-")),dir=path.join(folder,"executions","attempt-1");await mkdir(path.join(dir,"calls"),{recursive:true});await mkdir(path.join(dir,"steps"));
 const save=(file,data)=>writeFile(path.join(dir,file),JSON.stringify(data));
 await save("execution.json",{execution:"attempt-1",pid:process.pid});await save("terminal.json",{closed:true,status:"failed",resumable:true,recoveryKind:"transport"});
 await mkdir(path.join(dir,"released-executor-lock"));await save("released-executor-lock/owner.json",{pid:process.pid,execution:path.join("executions","attempt-1")});await save("released-executor-lock/child.json",{pid:200});await save("released-executor-lock/worker.json",{execution:"attempt-1",pid:300,ppid:200,ownerPid:process.pid});
 return {folder,dir,save,close:async()=>save("process-result.json",{execution:"attempt-1",closedAt:new Date(0).toISOString(),exitCode:1,signal:null,childStarted:true,childPid:200,artifactPins:await executionInventory(dir)}),cleanup:async()=>{const absolute=path.resolve(folder);assert.equal(path.dirname(absolute),path.resolve(tmpdir()));assert.ok(path.basename(absolute).startsWith("need2code-same-material-run-"));await rm(absolute,{recursive:true,force:true});}};
}
test("closed known failure may be inspected without credential access",async()=>{const f=await historyFixture();try{await f.close();assert.equal((await executionHistory(f.folder))[0].terminal.resumable,true);}finally{await f.cleanup();}});
test("unclosed attempt never silently resumes",async()=>{const f=await historyFixture();try{await assert.rejects(executionHistory(f.folder),/UNKNOWN_INFLIGHT_ATTEMPT/);}finally{await f.cleanup();}});
for(const kind of ["calls","steps"])test(`unknown ${kind} in flight refuses resume even after process close`,async()=>{const f=await historyFixture();try{await f.save(`${kind}/000001.started.json`,{});await f.close();await assert.rejects(executionHistory(f.folder),kind==="calls"?/UNKNOWN_INFLIGHT_REQUEST/:/UNKNOWN_INFLIGHT_TASK/);}finally{await f.cleanup();}});
test("changed/inserted history artifacts cannot authorize checkpoint reuse",async()=>{const f=await historyFixture();try{await f.save("checkpoint.json",{sequence:0});await f.close();await f.save("checkpoint.json",{sequence:1});await assert.rejects(executionHistory(f.folder),/EXECUTION_HISTORY_CHANGED/);}finally{await f.cleanup();}});
test("only ledger names are accepted; no hidden extra material",async()=>{const f=await historyFixture();try{await f.save("private-import.json",{text:"synthetic"});await assert.rejects(executionInventory(f.dir),/UNREGISTERED_EXECUTION_FILE/);}finally{await f.cleanup();}});
test("runtime closure pins the driver, input/provenance and actual transport helpers",async()=>{
 const files=await scriptClosure();for(const file of ["research-same-material-driver-v07.mjs","research-same-material-input-v07.mjs","research-recovery-dag-v07.mjs","current-agent-semantic-review-v07.mjs","continue-benchmark-v07.mjs","gateway-report-review-v07.mjs"])assert.match(files[file],/^[a-f0-9]{64}$/);
 const config=await readFile(path.join(ROOT,"scripts/research-same-material-run-v07.config.ts"),"utf8"),worker=await readFile(path.join(ROOT,"scripts/research-same-material-run-v07.worker.test.ts"),"utf8");
 assert.match(config,/envDir:false/);assert.match(worker,/advanceBoundMaterialSession/);assert.match(worker,/withResearchUsage/);assert.doesNotMatch(worker,/mockResolvedValue|controlResearch\(|advanceResearchRun\(|collectDeepPage\(/);
});
test("auth failures and pre-spawn receipts require an explicitly corrected configuration",()=>{
 const first={execution:"one",terminal:{status:"failed",resumable:true,recoveryKind:"configuration"}};
 assert.throws(()=>selectResumeCheckpoint([first]),/CONFIGURATION_CORRECTION_REQUIRED/);
 assert.equal(selectResumeCheckpoint([first],{configurationCorrected:true}),first);
 const stopped={execution:"two",terminal:{status:"proven_not_started",resumable:true,recoveryKind:"configuration"}};
 assert.equal(selectResumeCheckpoint([first,stopped],{configurationCorrected:true}),first);
 assert.equal(selectResumeCheckpoint([stopped],{configurationCorrected:true}),null);
 assert.throws(()=>selectResumeCheckpoint([{terminal:{status:"content_blocked",resumable:false}}],{configurationCorrected:true}),/TERMINAL_NOT_RESUMABLE/);
});
async function dispatchFixture(){
 const f=await historyFixture();await rm(path.join(f.dir,"execution.json"));await rm(path.join(f.dir,"terminal.json"));
 const args={dir:f.dir,execution:"attempt-1",options:{mode:"run",batch:"same-material-bound-offline"},manifest:{sourceSha256:"a".repeat(64),inputSha256:"b".repeat(64)},verified:{snapshot:"synthetic"},lock:{child:async()=>{}}};
 const deps={readCredentials:async()=>({baseUrl:TARGET.endpoint,apiKey:"synthetic-provider-key"}),checkIntegrity:async()=>{},inherited:{},spawnImpl:()=>{throw Error("must not spawn");}};
 return {...f,args,deps};
}
test("registered execution profile reaches the child without an ambient model override",async()=>{const f=await dispatchFixture();try{
 const profile=acceptanceExecutionProfile(ACCEPTANCE_EXECUTION_PROFILE);Object.assign(f.args.manifest,{...profile,executionProfile:ACCEPTANCE_EXECUTION_PROFILE});
 let childEnv;await dispatchSameMaterialAttempt(f.args,{...f.deps,inherited:{OPENAI_MODEL:"wrong",RESEARCH_TRANSACTION_TIMING:"0"},spawnImpl:(_bin,_args,options)=>{childEnv=options.env;const child=new EventEmitter();child.pid=123456;queueMicrotask(()=>child.emit("close",1,null));return child;}});
 assert.equal(childEnv.OPENAI_MODEL,"gpt-5.6-sol");assert.equal(childEnv.OPENAI_BASE_URL,"https://sytokens.cn/v1");assert.equal(childEnv.RESEARCH_TRANSACTION_TIMING,"1");assert.equal(childEnv.NEED2CODE_SAME_MATERIAL,"1");
 }finally{await f.cleanup();}});
test("credential parsing failure is recorded as proven-not-started without a child",async()=>{const f=await dispatchFixture();try{
 let dispatched=false;const result=await dispatchSameMaterialAttempt(f.args,{...f.deps,readCredentials:async()=>{throw Object.assign(Error("must not print secret"),{code:"SYNTHETIC_CONFIG_ERROR"});},spawnImpl:()=>{dispatched=true;throw Error("unexpected");}});
 assert.equal(dispatched,false);assert.equal(result.childStarted,false);assert.equal(result.dispatchAttempted,false);
 const history=await executionHistory(f.folder);assert.equal(history[0].terminal.status,"proven_not_started");assert.throws(()=>selectResumeCheckpoint(history),/CONFIGURATION_CORRECTION_REQUIRED/);
 assert.doesNotMatch(await readFile(path.join(f.dir,"terminal.json"),"utf8"),/must not print secret/);
 }finally{await f.cleanup();}});
test("synchronous spawn rejection and explicit no-PID spawn error are auditable not-started",async()=>{
 for(const asynchronous of [false,true]){const f=await dispatchFixture();try{
 const spawnImpl=()=>{if(!asynchronous)throw Object.assign(Error("synthetic"),{code:"ENOENT"});const child=new EventEmitter();queueMicrotask(()=>{child.emit("error",Object.assign(Error("synthetic"),{code:"ENOENT"}));child.emit("close",-4058,null);});return child;};
 const result=await dispatchSameMaterialAttempt(f.args,{...f.deps,spawnImpl});assert.equal(result.childStarted,false);assert.equal((await executionHistory(f.folder))[0].terminal.physicalRequests,0);
 }finally{await f.cleanup();}}
});
test("ambiguous no-PID close is not relabeled proven-not-started",async()=>{const f=await dispatchFixture();try{
 await assert.rejects(dispatchSameMaterialAttempt(f.args,{...f.deps,spawnImpl:()=>{const child=new EventEmitter();queueMicrotask(()=>child.emit("close",1,null));return child;}}),/UNKNOWN_LAUNCH_OUTCOME/);
 await assert.rejects(executionHistory(f.folder),/UNKNOWN_INFLIGHT_ATTEMPT/);
 }finally{await f.cleanup();}});
test("a created child with missing terminal cannot be replayed",async()=>{const f=await dispatchFixture();try{
 await dispatchSameMaterialAttempt(f.args,{...f.deps,spawnImpl:()=>{const child=new EventEmitter();child.pid=123456;queueMicrotask(()=>child.emit("close",1,null));return child;}});
 await assert.rejects(executionHistory(f.folder),/UNKNOWN_INFLIGHT_TASK/);
 }finally{await f.cleanup();}});
test("binder preserves denial body, Retry-After and native transport errors",async()=>{
 const target={endpoint:TARGET.endpoint,gatewayDeclaredModel:TARGET.model,adapterModelLabel:`openai/${TARGET.model}`},config={provider:"openai",model:TARGET.model,label:target.adapterModelLabel,client:{baseURL:TARGET.endpoint}};
 const response=new Response(JSON.stringify({error:{message:"synthetic denial",code:"content_filter"}}),{status:403,headers:{"retry-after":"17","x-should-retry":"false","content-type":"application/json"}});
 let outgoing;bindSameMaterialTransport(config,target,async(_input,init)=>{outgoing=init;return response;},["synthetic-provider-key"]);
 const result=await config.client.fetch(`${TARGET.endpoint}/chat/completions`,{body:JSON.stringify({model:TARGET.model,messages:[]}),headers:{"content-length":"1"}});
 assert.equal(result,response);assert.equal(result.headers.get("retry-after"),"17");assert.equal(result.headers.get("x-should-retry"),"false");assert.equal((await result.json()).error.code,"content_filter");assert.equal(outgoing.headers.has("content-length"),false);assert.equal(outgoing.redirect,"error");
 await assert.rejects(config.client.fetch("https://example.invalid/chat/completions",{body:"{}"}),/GATEWAY_ONLY/);
 await assert.rejects(config.client.fetch(`${TARGET.endpoint}/chat/completions`,{body:JSON.stringify({model:TARGET.model,messages:["synthetic-provider-key"]})}),/SECRET_IN_RESEARCH_ARTIFACT/);
 const original=Error("synthetic transport");bindSameMaterialTransport(config,target,async()=>{throw original;});await assert.rejects(config.client.fetch(`${TARGET.endpoint}/chat/completions`,{body:JSON.stringify({model:TARGET.model})}),error=>error===original);
});
test("Prisma migration child receives no model or source credentials",()=>{
 const env=usageMigrationEnvironment({PATH:"fixture",OPENAI_API_KEY:"secret",XHS_COOKIE:"secret",NODE_OPTIONS:"unsafe",DATABASE_URL:"formal"},"file:isolated.db");assert.equal(env.DATABASE_URL,"file:isolated.db");assert.equal(env.PATH,"fixture");assert.equal(env.CHECKPOINT_DISABLE,"1");for(const key of ["OPENAI_API_KEY","XHS_COOKIE"])assert.equal(env[key],undefined);assert.match(env.NODE_OPTIONS,/xhs-offline-no-env-v07\.cjs/);assert.doesNotMatch(env.NODE_OPTIONS,/unsafe/);
});
test("actual installed SDK retains policy code and retry headers without real networking",async()=>{
 const target={endpoint:TARGET.endpoint,gatewayDeclaredModel:TARGET.model,adapterModelLabel:`openai/${TARGET.model}`};let calls=0;
 const client=new OpenAI({baseURL:TARGET.endpoint,apiKey:"synthetic-provider-key",maxRetries:0});
 bindSameMaterialTransport({client,provider:"openai",model:TARGET.model,label:target.adapterModelLabel},target,async()=>{calls++;return new Response(JSON.stringify({error:{message:"Synthetic policy refusal",code:"content_filter"}}),{status:403,headers:{"retry-after":"7","x-should-retry":"false","content-type":"application/json"}});});
 await assert.rejects(client.chat.completions.create({model:TARGET.model,messages:[{role:"user",content:"Synthetic engineering only"}]}),error=>{assert.ok(error instanceof APIError);assert.equal(error.code,"content_filter");assert.equal(new Headers(error.headers).get("retry-after"),"7");assert.equal(resumeFailureAllowed(error,{configurationCorrected:true}),false);return true;});assert.equal(calls,1);
});
test("registered Sol transport sends the exact model and refuses Luna before dispatch",async()=>{
 const selected=acceptanceExecutionProfile(ACCEPTANCE_EXECUTION_PROFILE).target;
 const target={endpoint:selected.endpoint,gatewayDeclaredModel:selected.model,adapterModelLabel:`openai/${selected.model}`};let calls=0;
 const client=new OpenAI({baseURL:selected.endpoint,apiKey:"synthetic-provider-key",maxRetries:0});
 bindSameMaterialTransport({client,provider:"openai",model:selected.model,label:target.adapterModelLabel},target,async(_input,init)=>{
  calls++;assert.equal(JSON.parse(init.body).model,"gpt-5.6-sol");
  return new Response(JSON.stringify({id:"synthetic",object:"chat.completion",created:1,model:"gpt-5.6-sol",choices:[{index:0,message:{role:"assistant",content:'{"ok":true}'},finish_reason:"stop"}]}),{status:200,headers:{"content-type":"application/json"}});
 });
 const response=await client.chat.completions.create({model:selected.model,messages:[{role:"user",content:"Synthetic engineering only"}]});
 assert.equal(response.choices[0].message.content,'{"ok":true}');assert.equal(calls,1);
 await assert.rejects(client.chat.completions.create({model:TARGET.model,messages:[{role:"user",content:"Synthetic engineering only"}]}));assert.equal(calls,1);
});
test("boundary validation is latched separately from transport errors",async()=>{
 const target={endpoint:TARGET.endpoint,gatewayDeclaredModel:TARGET.model,adapterModelLabel:`openai/${TARGET.model}`},client=new OpenAI({baseURL:TARGET.endpoint,apiKey:"synthetic-provider-key",maxRetries:0});let violations=0,calls=0;
 bindSameMaterialTransport({client,provider:"openai",model:TARGET.model,label:target.adapterModelLabel},target,async()=>{calls++;throw Error("unexpected");},["synthetic-provider-key"],()=>{violations++;});
 await assert.rejects(client.chat.completions.create({model:TARGET.model,messages:[{role:"user",content:"synthetic-provider-key"}]}));assert.equal(calls,0);assert.equal(violations,1);
});
test("one registered worker and its exact parent claim are fenced at every call",async()=>{const f=await historyFixture();try{
 const lock=path.join(f.folder,".active-execution");await mkdir(lock);const save=(name,value)=>writeFile(path.join(lock,name),JSON.stringify(value));
 await save("owner.json",{pid:100,execution:path.join("executions","attempt-1")});await save("child.json",{pid:200});
 await assert.rejects(claimSameMaterialWorker({folder:f.folder,execution:"attempt-1",pid:301,ppid:201}),/PARENT_NOT_CLAIMED/);
 const identity=await claimSameMaterialWorker({folder:f.folder,execution:"attempt-1",pid:300,ppid:200});await verifySameMaterialWorker(f.folder,identity);
 await assert.rejects(claimSameMaterialWorker({folder:f.folder,execution:"attempt-1",pid:301,ppid:200}),{code:"EEXIST"});
 await save("child.json",{pid:201});await assert.rejects(verifySameMaterialWorker(f.folder,identity),/LEASE_LOST/);
 }finally{await f.cleanup();}});
test("history changed during lock acquisition cannot repeat an old checkpoint",async()=>{
 const before=[{execution:"one",closed:{artifactPins:{checkpoint:"old"}}}],same=structuredClone(before);assertSameMaterialHistory(before,same);
 assert.throws(()=>assertSameMaterialHistory(before,[...same,{execution:"two",closed:{artifactPins:{checkpoint:"new"}}}]),/HISTORY_CHANGED_BEFORE_CLAIM/);
 same[0].closed.artifactPins.checkpoint="changed";assert.throws(()=>assertSameMaterialHistory(before,same),/HISTORY_CHANGED_BEFORE_CLAIM/);
});
test("a surviving orphan worker prevents recovery despite a closed launcher receipt",async()=>{const f=await historyFixture();try{
 await f.close();const checked=[];await assert.rejects(actualExecutionHistory(f.folder,{processProof:async pid=>{checked.push(pid);if(pid===300)throw Error("SYNTHETIC_WORKER_STILL_ALIVE");}}),/WORKER_STILL_ALIVE/);assert.deepEqual(checked,[process.pid,200,300]);
 await f.save("released-executor-lock/worker.json",{execution:"attempt-1",pid:300,ppid:201,ownerPid:process.pid});await assert.rejects(executionHistory(f.folder),/RELEASED_WORKER_INVALID/);
 }finally{await f.cleanup();}});
test("installed Vitest fork has the claimed parent PID (explicit local-process smoke)",{skip:process.env.N2C_RUN_SAME_MATERIAL_PROCESS_TEST!=="1"},async()=>{const f=await historyFixture();try{
 const lock=path.join(f.folder,".active-execution");await mkdir(lock);await writeFile(path.join(lock,"owner.json"),JSON.stringify({pid:process.pid,execution:path.join("executions","attempt-1")}));
 const env={...usageMigrationEnvironment(process.env,"file:never-opened.db"),NODE_OPTIONS:`--require=${JSON.stringify(path.join(ROOT,"scripts/xhs-offline-no-env-v07.cjs"))}`,N2C_SAME_LEASE_TEST_DIR:f.folder};
 const child=spawn(process.execPath,[path.join(ROOT,"node_modules/vitest/vitest.mjs"),"run","--config",path.join(ROOT,"scripts/research-same-material-run-v07.config.ts")],{cwd:f.folder,env,windowsHide:true,stdio:["ignore","pipe","pipe"]});let output="";child.stdout.on("data",chunk=>{output+=chunk;});child.stderr.on("data",chunk=>{output+=chunk;});
 const closed=new Promise((resolve,reject)=>{child.on("error",reject);child.on("close",(code,signal)=>resolve({code,signal}));});
 if(child.pid)await writeFile(path.join(lock,"child.json"),JSON.stringify({pid:child.pid}),{flag:"wx"});
 const result=await closed;assert.equal(result.code,0,output);assert.equal(result.signal,null);const receipt=JSON.parse(await readFile(path.join(f.folder,"lease-smoke.json"),"utf8"));assert.equal(receipt.ppid,child.pid);assert.equal(receipt.noNetwork,true);
 }finally{await f.cleanup();}});
test("worker preload blocks generated-client and framework dotenv reads without reading real files",async()=>{
 let reads=0;const read=()=>{reads++;return "synthetic file";},fs={existsSync:()=>true,readFileSync:read,readFile:read,openSync:read,open:read,createReadStream:read,promises:{readFile:async()=>read(),open:async()=>read()}};
 const code=await readFile(path.join(ROOT,"scripts/research-same-material-run-v07.preload.cjs"),"utf8");
 vm.runInNewContext(code,{Buffer,URL,require:name=>name==="node:fs"?fs:name==="node:path"?path:name==="node:url"?{fileURLToPath:url=>url.pathname}:name==="node:module"?{syncBuiltinESMExports:()=>{}}:assert.fail("unexpected module")});
 for(const filename of [".env",".env.local",".env.research-resume.local","prisma/.env",Buffer.from(".env")]){
  assert.equal(fs.existsSync(filename),false);for(const name of ["readFileSync","readFile","openSync","open","createReadStream"])assert.throws(()=>fs[name](filename),/DOTENV_READ_FORBIDDEN/);
  for(const name of ["readFile","open"])await assert.rejects(fs.promises[name](filename),/DOTENV_READ_FORBIDDEN/);
 }assert.equal(reads,0);assert.equal(fs.readFileSync("package.json"),"synthetic file");assert.equal(reads,1);
});
