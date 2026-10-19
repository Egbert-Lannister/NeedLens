/** Offline runtime boundary tests. No credentials, research DBs or model calls. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,writeFile,copyFile,readdir,access} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {EventEmitter} from 'node:events';
import {spawnSync} from 'node:child_process';
import {actionImports,actionHarnessInventory,verifyActionHarness,validateRevisionAuthorization,ACTION_WORKER,ACTION_CONFIG,REVISION_ACTION_PROTOCOL,REVISION_EXECUTION_POLICY} from './research-revision-action-v07.mjs';
import {revisionChildEnvironment,observedRevisionTransport,claimRevisionExecutor,claimRevisionWorker,verifyRevisionWorker,executeRevisionAction,revisionArguments,inspectRevisionTerminal,ACTION_EXECUTION} from './research-revision-runtime-v07.mjs';
import {requestClosure} from './research-acceptance-runtime-execution-v07.mjs';
import {OWNER,TARGET,sha} from './current-agent-acceptance-v07.mjs';
const root=path.resolve(import.meta.dirname,'..'),pin=sha('offline-synthetic-pin'),hash=v=>sha(JSON.stringify(v));
const json=async f=>JSON.parse(await readFile(f,'utf8')),save=(f,v)=>writeFile(f,JSON.stringify(v),{flag:'wx'});
const absent=async f=>access(f).then(()=>false,e=>{if(e.code==='ENOENT')return true;throw e;});
const defer=()=>{let resolve;const promise=new Promise(r=>{resolve=r;});return {promise,resolve};};
let harnessPromise;const harness=()=>harnessPromise??=actionHarnessInventory(path.join(root,'scripts'));
async function fixture({copyHarness=false}={}){
  const folder=await mkdtemp(path.join(os.tmpdir(),'n2c-revision-runtime-'));
  for(const name of ['steps','executions','harness'])await mkdir(path.join(folder,name));await writeFile(path.join(folder,'research.db'),'pristine synthetic bytes; never used as an actual DB');
  const manifest={protocol:REVISION_ACTION_PROTOCOL,batch:'revision-action-offline',folder,workspaceRoot:root,owner:OWNER,executionPolicy:REVISION_EXECUTION_POLICY,action:{kind:'correction'},actionSha256:pin,parentContractSha256:pin,runtime:{folder:path.join(folder,'target'),sourceSha256:pin,dependencyFilesSha256:pin},sourceEgressAllowed:false};
  if(copyHarness){manifest.harness=await harness();for(const name of Object.keys(manifest.harness.files))await copyFile(path.join(root,'scripts',name),path.join(folder,'harness',name));}
  const checked={manifest,manifestSha256:pin,folder};
  const authorization={protocol:REVISION_ACTION_PROTOCOL,authorized:true,authority:{kind:'direct_human_user_approval',reference:'offline fixture only, not real authorization'},grantedAt:'2026-10-15T00:00:00Z',batch:manifest.batch,manifestSha256:pin,parentContractSha256:pin,actionSha256:pin,target:TARGET,sourceEgressAllowed:false,privateMaterials:false};
  return {checked,authorization,verify:async()=>checked};
}
test('exact correction authorization rejects extra fields, widened scope and changed pins',async()=>{
  const {checked,authorization}=await fixture();assert.equal(validateRevisionAuthorization(authorization,checked),authorization);
  for(const patch of [{sourceEgressAllowed:true},{privateMaterials:true},{actionSha256:sha('changed')},{grantedAt:'bad-date'},{secret:'not-allowed'}])assert.throws(()=>validateRevisionAuthorization({...authorization,...patch},checked));
});
test('child environment removes every ambient source/session/database/credential setting',async()=>{
  const {checked}=await fixture(),env=revisionChildEnvironment(checked,{execution:'offline-child',credentials:{baseUrl:TARGET.endpoint,apiKey:'synthetic-only-not-a-secret'},systemEnv:{PATH:'minimal',SYSTEMROOT:'C:/Windows',DATABASE_URL:'private',ZHIHU_ACCESS_SECRET:'private',XHS_COOKIE:'private',BROWSER_TOKEN:'private',OPENAI_API_KEY:'ambient',HTTPS_PROXY:'private',USERPROFILE:'private',NODE_OPTIONS:'malicious'}});
  assert.equal(env.OPENAI_API_KEY,'synthetic-only-not-a-secret');assert.equal(env.OPENAI_MODEL,TARGET.model);assert.equal(env.RESEARCH_MODEL_TIMEOUT_MS,'300000');
  for(const name of ['DATABASE_URL','ZHIHU_ACCESS_SECRET','XHS_COOKIE','BROWSER_TOKEN','HTTPS_PROXY','USERPROFILE'])assert.equal(env[name],undefined);
  assert.match(env.NODE_OPTIONS,/research-same-material-run-v07\.preload\.cjs/);assert.doesNotMatch(env.NODE_OPTIONS,/malicious/);
  assert.throws(()=>revisionChildEnvironment(checked,{execution:'../escape',credentials:{baseUrl:TARGET.endpoint,apiKey:'synthetic-only'}}));
});
test('registered AST closure rejects computed imports, unknown dependencies and business mocks',async()=>{
  const closure=await harness();assert(Object.keys(closure.files).length>20);assert.deepEqual(closure,await actionHarnessInventory(path.join(root,'scripts')));
  assert.throws(()=>actionImports('x.mjs','import(name)'),/COMPUTED_IMPORT/);
  assert.throws(()=>actionImports('x.mjs','import "unknown-package"'),/EXTERNAL_IMPORT/);
  assert.throws(()=>actionImports('x.mjs','import "../escape.mjs"'),/HARNESS_PATH/);
  assert.throws(()=>actionImports(ACTION_WORKER,'vi.doMock(path.join(snapshot,"src/lib/research/v3/controller.ts"),()=>({}))'),/BUSINESS_MOCK/);
  assert.throws(()=>actionImports(ACTION_WORKER,'vi.mock("@/lib/research/v3/controller",()=>({}))'),/BUSINESS_MOCK/);
  assert.throws(()=>actionImports(ACTION_WORKER,'vi.importActual(path.join(snapshot,"src/private.ts"))'),/NOT_REGISTERED/);
});
test('actual copied helper drift is rejected before a dynamic worker import',async()=>{
  const {checked}=await fixture({copyHarness:true});await verifyActionHarness(checked);
  await writeFile(path.join(checked.folder,'harness',ACTION_CONFIG),'// changed registered bytes\n',{flag:'a'});
  await assert.rejects(verifyActionHarness(checked),/HARNESS_CHANGED/);
});
test('raw HTTP body/status/code/Retry-After are preserved and every physical attempt is closed',async()=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'n2c-revision-wire-'));await mkdir(path.join(dir,'calls'));let dispatched=0,boundaries=0;
  const raw='{"error":{"code":"rate_limit","message":"synthetic"}}',transport=observedRevisionTransport({dir,secret:'not-present-synthetic-secret',boundary:async()=>{boundaries++;},send:async()=>{dispatched++;return new Response(raw,{status:429,statusText:'Too Many Requests',headers:{'retry-after':'7','x-request-id':'synthetic-id'}});}});
  const response=await transport.fetch(TARGET.endpoint+'/chat/completions',{method:'POST',body:JSON.stringify({model:TARGET.model,messages:[]})});
  assert.equal(response.status,429);assert.equal(response.headers.get('retry-after'),'7');assert.equal(response.headers.get('x-request-id'),'synthetic-id');assert.equal(await response.text(),raw);assert.equal(dispatched,1);assert.equal(boundaries,1);
  const receipts=await requestClosure(dir);assert.equal(receipts.requests,1);assert.equal(receipts.unknownUsageRequests,1);assert.equal(receipts.calls[0].httpStatus,429);assert.equal(receipts.calls[0].responseSha256,sha(raw));assert.deepEqual(receipts.calls[0].responseControl,{retryAfter:'7',requestId:'synthetic-id'});
});
test('transport failure is unknown cost, with no outer retry; failed boundary prevents dispatch',async()=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'n2c-revision-wire-failure-'));await mkdir(path.join(dir,'calls'));let dispatched=0;
  const transport=observedRevisionTransport({dir,secret:'synthetic-secret',boundary:async()=>{},send:async()=>{dispatched++;throw Error('synthetic connection reset');}});
  await assert.rejects(transport.fetch(TARGET.endpoint+'/chat/completions',{body:JSON.stringify({model:TARGET.model})}),/connection reset/);assert.equal(dispatched,1);
  const receipt=await requestClosure(dir);assert.equal(receipt.requests,1);assert.equal(receipt.calls[0].outcome,'transport_failed');assert.equal(receipt.calls[0].costUsd,null);assert.equal(receipt.calls[0].usageKnown,false);
  const fenced=observedRevisionTransport({dir,secret:'synthetic-secret',boundary:async()=>{throw Error('lost claim');},send:async()=>{dispatched++;}});
  await assert.rejects(fenced.fetch(TARGET.endpoint+'/chat/completions',{body:'{}'}),/lost claim/);assert.equal(dispatched,1);
});
test('exclusive owner-child-worker claim is required and cannot release elsewhere',async()=>{
  const {checked}=await fixture(),execution='offline-claim',lock=await claimRevisionExecutor(checked.folder,execution);await mkdir(path.join(checked.folder,'executions',execution));await lock.child(91234);
  await assert.rejects(claimRevisionExecutor(checked.folder,'other'),/LOCKED/);
  const worker=await claimRevisionWorker(checked,execution,{pid:91235,ppid:91234});await verifyRevisionWorker(checked,worker);
  await assert.rejects(verifyRevisionWorker(checked,{...worker,ownerPid:1}),/LEASE_LOST/);await assert.rejects(lock.release(path.join(checked.folder,'outside')),/RELEASE_PATH/);
  await lock.release(path.join(checked.folder,'executions',execution,'released-executor-lock'));assert(await absent(path.join(checked.folder,'.active-execution')));
});
test('simultaneous execution permits one claim; proven pre-spawn failure releases its own lock',async()=>{
  const {checked,authorization,verify}=await fixture(),entered=defer(),leave=defer();let reads=0,spawns=0;
  const first=executeRevisionAction(checked,{authorization,executeAuthorized:true},{verify,readCredentials:async()=>{reads++;entered.resolve();await leave.promise;throw Error('synthetic configuration absent');},spawnImpl:()=>{spawns++;throw Error('must not spawn');}});
  await entered.promise;await assert.rejects(executeRevisionAction(checked,{authorization,executeAuthorized:true},{verify,readCredentials:async()=>{reads++;}}),/FRESH_ACTION_REQUIRED|LOCKED/);leave.resolve();
  const terminal=await first;assert.equal(terminal.status,'proven_not_started');assert.equal(terminal.qualityAcceptance,false);assert.equal(reads,1);assert.equal(spawns,0);assert(await absent(path.join(checked.folder,'.active-execution')));
});
test('delayed contender rechecks after claim and never reads credentials or launches twice',async()=>{
  const {checked,authorization,verify}=await fixture(),waiting=defer(),release=defer();let loserReads=0;
  const contender=executeRevisionAction(checked,{authorization,executeAuthorized:true},{verify,claim:async(folder,execution)=>{waiting.resolve();await release.promise;return claimRevisionExecutor(folder,execution);},readCredentials:async()=>{loserReads++;throw Error('must not read');}});
  await waiting.promise;await executeRevisionAction(checked,{authorization,executeAuthorized:true},{verify,readCredentials:async()=>{throw Error('synthetic missing configuration');}});release.resolve();
  await assert.rejects(contender,/FRESH_ACTION_REQUIRED/);assert.equal(loserReads,0);assert(await absent(path.join(checked.folder,'.active-execution')));assert((await readdir(checked.folder)).some(n=>n.startsWith('rejected-unused-claim-')));
});
test('spawn with no registered worker is unknown and keeps the claim, never auto-replays',async()=>{
  const {checked,authorization,verify}=await fixture({copyHarness:true});let spawns=0;
  await assert.rejects(executeRevisionAction(checked,{authorization,executeAuthorized:true},{verify,readCredentials:async()=>({baseUrl:TARGET.endpoint,apiKey:'synthetic-test-only'}),spawnImpl:()=>{spawns++;const child=new EventEmitter();child.pid=91234;child.kill=()=>{};setImmediate(()=>child.emit('close',1,null));return child;},processProof:async()=>{}}),/ENOENT/);
  assert.equal(spawns,1);assert.equal(await absent(path.join(checked.folder,'.active-execution')),false);
  await assert.rejects(executeRevisionAction(checked,{authorization,executeAuthorized:true},{verify,readCredentials:async()=>{throw Error('must not read');}}),/FRESH_ACTION_REQUIRED|LOCKED/);assert.equal(spawns,1);
});
test('explicit native spawn error with no PID preserves errno and safely archives its claim',async()=>{
  const {checked,authorization,verify}=await fixture({copyHarness:true});
  const terminal=await executeRevisionAction(checked,{authorization,executeAuthorized:true},{verify,readCredentials:async()=>({baseUrl:TARGET.endpoint,apiKey:'synthetic-test-only'}),spawnImpl:()=>{const child=new EventEmitter();setImmediate(()=>{child.emit('error',Object.assign(Error('synthetic executable missing'),{code:'ENOENT'}));child.emit('close',-4058,null);});return child;}});
  assert.equal(terminal.status,'proven_not_started');assert(await absent(path.join(checked.folder,'.active-execution')));const receipt=await json(path.join(checked.folder,'executions',terminal.execution,'process-result.json'));assert.equal(receipt.launchExitCode,-4058);assert.equal(receipt.childStarted,false);assert.equal(receipt.provenNotStarted,true);
});
test('unfinished physical request rejects even naturally closed process evidence',async()=>{
  const {checked,authorization,verify}=await fixture(),execution='unfinished-physical',dir=path.join(checked.folder,'executions',execution);await mkdir(dir);await mkdir(path.join(dir,'calls'));const lock=await claimRevisionExecutor(checked.folder,execution);await lock.child(91234);await claimRevisionWorker(checked,execution,{pid:91235,ppid:91234});
  await save(path.join(dir,'authorization.json'),authorization);await save(path.join(dir,'execution.json'),{protocol:ACTION_EXECUTION,execution,owner:OWNER,ownerPid:process.pid,manifestSha256:pin,authorizationSha256:hash(authorization)});await save(path.join(dir,'process-result.json'),{protocol:ACTION_EXECUTION,execution,closedAt:new Date().toISOString(),exitCode:0,signal:null,childStarted:true,childPid:91234});
  await save(path.join(dir,'calls/000001.started.json'),{number:1,startedAt:new Date().toISOString(),requestSha256:pin});
  await assert.rejects(inspectRevisionTerminal(checked,execution,{verify,processProof:async()=>{}}),/UNKNOWN_INFLIGHT_REQUEST/);assert.equal(await absent(path.join(checked.folder,'.active-execution')),false);
});
test('CLI refuses broadened or incomplete continuation and mode-specific extra flags',()=>{
  assert.equal(revisionArguments(['--inspect','--batch=revision-action-test','--manifest-sha256='+pin]).mode,'inspect');
  for(const args of [ ['--inspect','--batch=revision-action-test','--manifest-sha256='+pin,'--authorization=unused'],['--prepare','--registration=x','--registration-sha256='+pin,'--execute-authorized'],['--run','--batch=revision-action-test','--manifest-sha256='+pin,'--authorization=x','--authorization-sha256='+pin,'--execute-authorized','--previous=old'] ])assert.throws(()=>revisionArguments(args));
});
test('actual installed ESM config and frozen worker collect with dotenv and execution disabled', {skip:process.env.N2C_REVISION_CONFIG_CANARY!=='1',timeout:120000},async()=>{
  const folder=await mkdtemp(path.join(root,'prisma/backups/verification/revision-action-config-canary-')),h=path.join(folder,'harness');await mkdir(h);const closure=await harness();for(const name of Object.keys(closure.files))await copyFile(path.join(root,'scripts',name),path.join(h,name));
  const env={PATH:path.dirname(process.execPath)+';C:/Windows/System32',SYSTEMROOT:process.env.SYSTEMROOT,WINDIR:process.env.WINDIR,COMSPEC:process.env.COMSPEC,TEMP:process.env.TEMP,TMP:process.env.TMP,CI:'1',NO_COLOR:'1',FORCE_COLOR:'0',NODE_ENV:'test',NODE_OPTIONS:'--require='+path.join(root,'scripts/xhs-offline-no-env-v07.cjs'),N2C_REVISION_ACTION:folder,N2C_REVISION_SNAPSHOT:root};
  const output=path.join(folder,'collection.json'),run=spawnSync(process.execPath,[path.join(root,'node_modules/vitest/vitest.mjs'),'run','--config',path.join(h,ACTION_CONFIG),'--reporter=json','--outputFile='+output],{cwd:folder,env,encoding:'utf8',timeout:110000,windowsHide:true});
  assert.equal(run.status,0,run.stderr?.slice(0,2000));const report=await json(output);assert.equal(report.numTotalTests,1);assert.equal(report.numPendingTests,1);assert.equal(report.numPassedTests,0);assert.equal(report.numFailedTests,0);assert(await absent(path.join(folder,'research.db')));assert(await absent(path.join(folder,'executions')));
  console.log('REVISION_CONFIG_CANARY',JSON.stringify({folder,helperFiles:Object.keys(closure.files).length,realTestsExecuted:0,workerCollected:1,networkCalls:0,databaseWrites:0}));
});
