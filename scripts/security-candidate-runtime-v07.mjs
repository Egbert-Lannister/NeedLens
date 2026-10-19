/** Versioned candidate lifecycle; stage commands/guards remain the reviewed R3
 * capabilities. No dependency solver, model, arbitrary entry or in-place upgrade. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {writeFileSync} from 'node:fs';
import {spawn} from 'node:child_process';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID,createHash} from 'node:crypto';
import {ROOT,fileHash,treeDigest,writeNew} from './current-agent-acceptance-v07.mjs';
import {PINS,allowedRelative,candidateNextConfig,commandFor,assertReviewedAudit,helperRuntimeImports} from './security-current-candidate-v07.mjs';
import {rootVerificationEnvironment} from './root-verification-environment-v07.mjs';
import {runVerificationProcess,assertOfficialLockHosts,confirmDependencyResolution,inspectBuildTraces,cacheInventory} from './comparison-v3-install-v07.mjs';
import {assertInstalledLock,inspectBaselineDependencies} from './prepare-baseline-comparison-v07.mjs';
import {inspectClosedProcess} from './research-sealed-process-v07.mjs';
import {SECURITY_REGISTRATIONS,PUBLIC_JSON_FIXTURES} from './security-candidate-registration-v07.mjs';

const SELF=fileURLToPath(import.meta.url),SCRIPTS=path.join(ROOT,'scripts'),BASE=path.join(ROOT,'prisma/backups/verification'),PARENT=path.join(BASE,'security-candidate-20261015-r2');
const LEGACY_SHA='b61ce650228447ee9b67c48a48f709581eb118fca6742b8e1d4bbb8b87476bd3';
const PROTECTED=['package.json','package-lock.json','node_modules/.package-lock.json','next.config.ts','prisma/schema.prisma'];
const CONFIGS=['tsconfig.json','next.config.ts','next-env.d.ts','vitest.config.ts','eslint.config.mjs','postcss.config.mjs'];
export const SECURITY_STAGES=Object.freeze(['policy-test','install','engines','validate','generate','smoke','collect','typecheck','bound','regression','build','audit-installed','audit-all']);
export const SECURITY_TEST_CONFIG='security-regression.config.mts';
export const securityTestConfigText=()=>`import original from "./vitest.config";\nexport default {...original,envDir:false,test:{...original.test,maxWorkers:2,testTimeout:60000}};\n`;
const json=async file=>JSON.parse(await fs.readFile(file,'utf8'));
const exists=async file=>fs.lstat(file).then(()=>true).catch(e=>{if(e.code==='ENOENT')return false;throw e;});
const sha=value=>createHash('sha256').update(value).digest('hex');
const mapHash=async(root,files)=>Object.fromEntries(await Promise.all(files.map(async f=>[f,await fileHash(path.join(root,f))])));
async function exact(file){const s=await fs.lstat(file);assert(!s.isSymbolicLink()&&(!s.isFile()||s.nlink===1),'SECURITY_NO_LINKS');assert.equal((await fs.realpath(file)).toLowerCase(),path.resolve(file).toLowerCase(),'SECURITY_PATH_ALIAS');return s;}
function registration(candidate){assert(Object.hasOwn(SECURITY_REGISTRATIONS,candidate),'SECURITY_UNREGISTERED_CANDIDATE');return SECURITY_REGISTRATIONS[candidate];}
function locations(candidate){registration(candidate);const home=path.join(BASE,candidate);return {home,app:path.join(home,'app'),out:path.join(home,'verification')};}
export function securityArguments(args){
  const [stage,...rest]=args;assert(['prepare','preflight','check','seal',...SECURITY_STAGES].includes(stage),'SECURITY_STAGE_NOT_ALLOWED');const result={stage};
  for(const arg of rest){const m=/^--(candidate|source-sha256|attempt|execute-authorized)=(.+)$/.exec(arg);assert(m&&!Object.hasOwn(result,m[1]),'SECURITY_ARGUMENT_NOT_ALLOWED');result[m[1]]=m[2];}
  const registered=registration(result.candidate);result.attempt??='r1';assert(/^r[1-9]\d*$/.test(result.attempt),'SECURITY_ATTEMPT_INVALID');
  if(stage==='prepare')assert(result['source-sha256']===registered.sourceSha256&&!result['execute-authorized']&&result.attempt==='r1','SECURITY_EXPLICIT_SOURCE_PIN_REQUIRED');
  else {assert(!result['source-sha256'],'SECURITY_SOURCE_PIN_ONLY_PREPARE');assert(['preflight','check'].includes(stage)?!result['execute-authorized']:result['execute-authorized']==='true','SECURITY_EXECUTION_AUTHORIZATION_REQUIRED');}
  return result;
}
export function assertPublicFixture(entry){assert(PUBLIC_JSON_FIXTURES.some(v=>v.path===entry.path&&v.sha256===entry.sha256)&&entry.offlineOnly===true&&entry.uploadPermitted===false,'SECURITY_UNREGISTERED_FIXTURE');assert(entry.path.endsWith('.json')&&!entry.path.includes('\\')&&!entry.path.split('/').some(p=>['.','..'].includes(p)),'SECURITY_FIXTURE_PATH');return entry;}
/** Compare actual candidate bytes to code-owned R2 pins, not mutable manifests. */
export function assertSecurityDependencyPins(actualHashes,snapshot){
  assert(snapshot.packageSha256===PINS.package&&snapshot.lockSha256===PINS.lock,'SECURITY_DEPENDENCY_DECLARATION_CHANGED');
  for(const [name,pin]of [['package.json',PINS.package],['package-lock.json',PINS.lock]]){
    assert.equal(actualHashes[name],pin,'SECURITY_ACTUAL_DEPENDENCY_CHANGED:'+name);
    assert.equal(snapshot.sourceFiles?.[name],pin,'SECURITY_DEPENDENCY_MANIFEST_CHANGED:'+name);
  }
}
async function parentIntegrity(){
  assert.equal(await fileHash(path.join(SCRIPTS,'security-current-candidate-v07.mjs')),LEGACY_SHA,'SECURITY_OLD_HELPER_CHANGED');
  assert.equal(await fileHash(path.join(PARENT,'candidate-result.json')),PINS.parentSeal,'SECURITY_R2_SEAL_CHANGED');const parent=await json(path.join(PARENT,'candidate-result.json'));
  for(const [file,pin]of Object.entries(parent.records)){assert(/^[\w.-]+$/.test(file));assert.equal(await fileHash(path.join(PARENT,'verification',file)),pin,'SECURITY_R2_RECORD_CHANGED');}
  for(const [file,pin]of Object.entries(parent.helperSha256)){assert(/^[\w.-]+$/.test(file));assert.equal(await fileHash(path.join(PARENT,file)),pin,'SECURITY_R2_HELPER_CHANGED');}
  for(const [file,pin]of [['package.json',PINS.package],['package-lock.json',PINS.lock]])assert.equal(await fileHash(path.join(PARENT,'app',file)),pin);
}
async function closure(file,seen=new Map()){
  if(seen.has(file))return seen;await exact(file);const text=await fs.readFile(file,'utf8');seen.set(file,sha(text));
  for(const specifier of helperRuntimeImports(file,text)){let dep=path.resolve(path.dirname(file),specifier);assert(dep.startsWith(SCRIPTS+path.sep),'SECURITY_HELPER_OUTSIDE_SCRIPTS');if(!path.extname(dep)){const found=[];for(const ext of ['.mjs','.cjs','.js','.ts'])if(await exists(dep+ext))found.push(dep+ext);assert.equal(found.length,1,'SECURITY_HELPER_RESOLUTION');dep=found[0];}await closure(dep,seen);}return seen;
}
async function copyFilePinned(from,to,pin){await exact(from);assert.equal(await fileHash(from),pin);await fs.mkdir(path.dirname(to),{recursive:true});await fs.copyFile(from,to,1);await exact(to);assert.equal(await fileHash(to),pin);assert.equal(await fileHash(from),pin);}
async function copySource(relative,app,records){allowedRelative(relative);const source=path.join(ROOT,relative),entry=await exact(source);if(entry.isDirectory()){await fs.mkdir(path.join(app,relative),{recursive:true});for(const name of (await fs.readdir(source)).sort())await copySource(relative+'/'+name,app,records);}else{assert(entry.isFile());const pin=await fileHash(source);await copyFilePinned(source,path.join(app,relative),pin);records[relative]=pin;}}
async function assertNoPrivateState(app){for(const relative of ['','prisma']){const folder=path.join(app,relative);assert(!(await fs.readdir(folder)).some(n=>/^\.env(?:\.|$)|^\.?npmrc$|\.db(?:-(?:wal|shm|journal))?$/i.test(n)),'SECURITY_PRIVATE_STATE_FORBIDDEN');}}
export async function preflightSecurityCandidate(candidate){
  const reg=registration(candidate),{home}=locations(candidate);await parentIntegrity();assert.equal(await treeDigest(ROOT),reg.sourceSha256,'SECURITY_SOURCE_CHANGED');const helpers=Object.fromEntries(await closure(path.join(SCRIPTS,'security-candidate-v07.mjs')));let fixtureBytes=0;
  for(const entry of PUBLIC_JSON_FIXTURES){assertPublicFixture(entry);const stat=await exact(path.join(ROOT,entry.path));assert(stat.isFile());fixtureBytes+=stat.size;assert.equal(await fileHash(path.join(ROOT,entry.path)),entry.sha256,'SECURITY_FIXTURE_CHANGED');}
  return {candidate,sourceSha256:reg.sourceSha256,parentSealSha256:PINS.parentSeal,packageSha256:PINS.package,lockSha256:PINS.lock,helpers,publicJsonFixtures:PUBLIC_JSON_FIXTURES.length,fixtureBytes,candidateAlreadyExists:await exists(home),filesystemWrites:0,networkRequests:0,credentialReads:0};
}
export async function prepareSecurityCandidate(options){
  const args=securityArguments(['prepare',`--candidate=${options.candidate}`,`--source-sha256=${options['source-sha256']}`]),reg=registration(args.candidate),{home,app,out}=locations(args.candidate);
  assert(!await exists(home),'SECURITY_NEW_CANDIDATE_REQUIRED');await parentIntegrity();assert.equal(await treeDigest(ROOT),reg.sourceSha256,'SECURITY_SOURCE_CHANGED');
  const protectedRoot=await mapHash(ROOT,PROTECTED),helpers=await closure(path.join(SCRIPTS,'security-candidate-v07.mjs'));helpers.set(path.join(SCRIPTS,'root-verification-preload-v07.cjs'),await fileHash(path.join(SCRIPTS,'root-verification-preload-v07.cjs')));
  for(const entry of PUBLIC_JSON_FIXTURES){assertPublicFixture(entry);await exact(path.join(ROOT,entry.path));assert.equal(await fileHash(path.join(ROOT,entry.path)),entry.sha256,'SECURITY_FIXTURE_CHANGED');}
  await exact(BASE);await fs.mkdir(home);await fs.mkdir(app);await fs.mkdir(out);await fs.mkdir(path.join(home,'sandboxes'));const sourceFiles={};
  for(const relative of ['src','public','prisma/migrations','prisma/schema.prisma',...CONFIGS])await copySource(relative,app,sourceFiles);
  for(const [name,pin]of [['package.json',PINS.package],['package-lock.json',PINS.lock]]){await copyFilePinned(path.join(PARENT,'app',name),path.join(app,name),pin);sourceFiles[name]=pin;}
  await fs.writeFile(path.join(app,'next.config.ts'),candidateNextConfig(await fs.readFile(path.join(app,'next.config.ts'),'utf8')));
  await fs.writeFile(path.join(app,SECURITY_TEST_CONFIG),securityTestConfigText(),{flag:'wx'});
  for(const entry of PUBLIC_JSON_FIXTURES)await copyFilePinned(path.join(ROOT,entry.path),path.join(app,entry.path),entry.sha256);
  for(const [name,pin]of [['install-preload.cjs',PINS.preload],['install-preload.test.mjs',PINS.preloadTest]])await copyFilePinned(path.join(PARENT,name),path.join(home,name),pin);
  const snapshot={kind:'registered_security_compatibility_candidate_v2',candidate:args.candidate,createdAt:new Date().toISOString(),root:ROOT,home,parent:PARENT,sourceSha256:reg.sourceSha256,migrationsSha256:await treeDigest(ROOT,'prisma/migrations'),protectedRoot,sourceFiles,helpers:Object.fromEntries(helpers),fixtureFiles:PUBLIC_JSON_FIXTURES,
    packageSha256:PINS.package,lockSha256:PINS.lock,parentSealSha256:PINS.parentSeal,npmCliSha256:await fileHash(path.join(path.dirname(process.execPath),'node_modules/npm/bin/npm-cli.js')),candidateConfigSha256:await fileHash(path.join(app,'next.config.ts')),testConfigSha256:await fileHash(path.join(app,SECURITY_TEST_CONFIG)),workers:2,testTimeoutMs:60000,fixtureUploadsPermitted:false,solverPermitted:false,sourceCredentialsCopied:false,sourceDatabaseCopied:false,rootDependenciesModified:false};
  assertSecurityDependencyPins(await mapHash(app,['package.json','package-lock.json']),snapshot);assert.equal(await treeDigest(app),reg.sourceSha256);assert.equal(await treeDigest(ROOT),reg.sourceSha256);assert.deepEqual(await mapHash(ROOT,PROTECTED),protectedRoot);await parentIntegrity();await assertNoPrivateState(app);await writeNew(path.join(home,'source-copy.json'),snapshot);
  return {home,sourceSha256:reg.sourceSha256,files:Object.keys(sourceFiles).length,publicJsonFixtures:PUBLIC_JSON_FIXTURES.length,snapshotSha256:await fileHash(path.join(home,'source-copy.json')),executionStarted:false};
}
async function integrity(candidate){
  const reg=registration(candidate),{home,app}=locations(candidate);await exact(home);const snapshot=await json(path.join(home,'source-copy.json'));
  assert(snapshot.kind==='registered_security_compatibility_candidate_v2'&&snapshot.candidate===candidate&&snapshot.home===home&&snapshot.root===ROOT&&snapshot.parent===PARENT&&snapshot.sourceSha256===reg.sourceSha256,'SECURITY_SNAPSHOT_SCOPE');
  assert(snapshot.packageSha256===PINS.package&&snapshot.lockSha256===PINS.lock&&snapshot.parentSealSha256===PINS.parentSeal&&snapshot.fixtureUploadsPermitted===false,'SECURITY_SNAPSHOT_POLICY');
  assertSecurityDependencyPins(await mapHash(app,['package.json','package-lock.json']),snapshot);
  await parentIntegrity();assert.deepEqual(await mapHash(ROOT,PROTECTED),snapshot.protectedRoot,'SECURITY_ROOT_PROTECTED_CHANGED');assert.equal(await treeDigest(app),reg.sourceSha256);assert.equal(await treeDigest(app,'prisma/migrations'),snapshot.migrationsSha256);
  for(const [relative,pin]of Object.entries(snapshot.sourceFiles)){allowedRelative(relative);if(relative!=='next.config.ts')assert.equal(await fileHash(path.join(app,relative)),pin,'SECURITY_COPIED_INPUT_CHANGED');}
  assert.equal(await fileHash(path.join(app,'next.config.ts')),snapshot.candidateConfigSha256);assert.equal(await fileHash(path.join(app,SECURITY_TEST_CONFIG)),snapshot.testConfigSha256);assert.equal(await fs.readFile(path.join(app,SECURITY_TEST_CONFIG),'utf8'),securityTestConfigText());
  const now=await closure(path.join(SCRIPTS,'security-candidate-v07.mjs'));now.set(path.join(SCRIPTS,'root-verification-preload-v07.cjs'),await fileHash(path.join(SCRIPTS,'root-verification-preload-v07.cjs')));assert.deepEqual(Object.fromEntries(now),snapshot.helpers,'SECURITY_HELPER_CHANGED');
  assert.deepEqual(snapshot.fixtureFiles,PUBLIC_JSON_FIXTURES);for(const entry of PUBLIC_JSON_FIXTURES){await exact(path.join(app,entry.path));assert.equal(await fileHash(path.join(app,entry.path)),entry.sha256,'SECURITY_COPIED_FIXTURE_CHANGED');assert.equal(await fileHash(path.join(ROOT,entry.path)),entry.sha256,'SECURITY_ORIGINAL_FIXTURE_CHANGED');}
  for(const [name,pin]of [['install-preload.cjs',PINS.preload],['install-preload.test.mjs',PINS.preloadTest]])assert.equal(await fileHash(path.join(home,name)),pin);
  await assertNoPrivateState(app);assertOfficialLockHosts(await json(path.join(app,'package-lock.json')));return snapshot;
}
export function securityCommand(stage,scope){
  assert(SECURITY_STAGES.includes(stage),'SECURITY_COMMAND_NOT_ALLOWED');
  if(stage==='collect')return {name:stage,network:'checks',timeoutMs:300000,args:[path.join(scope.app,'node_modules/vitest/vitest.mjs'),'list','--json','--config',SECURITY_TEST_CONFIG]};
  const command=commandFor(stage,scope);
  if(['bound','regression'].includes(stage)){assert.equal(command.args.filter(x=>x==='security-regression.config.ts').length,1);command.args=command.args.map(x=>x==='security-regression.config.ts'?SECURITY_TEST_CONFIG:x);}
  return command;
}
/** Keep the real child reachable even when its durable registration fails.
 * Returning it lets the existing runner attach close/error/timeout listeners.
 * A killed child is not a naturally closed stage: descendant state is unknown,
 * so this failure retains the active lock and never enables automatic replay. */
export function securitySpawnRecorder({recordFile,ownerToken,parentPid=process.pid,spawnChild=spawn,writeReceipt=writeFileSync}){
  let failure=null;
  return {
    spawnProcess(...parameters){
      const child=spawnChild(...parameters);
      if(Number.isSafeInteger(child.pid)){
        try{writeReceipt(recordFile,JSON.stringify({pid:child.pid,parentPid,ownerToken,at:new Date().toISOString()})+'\n',{flag:'wx'});}
        catch{
          failure={kind:'child_registration_failed_after_spawn',pid:child.pid,parentPid,ownerToken,at:new Date().toISOString(),terminationAttempted:false,terminationRequested:false,closeObserved:false,descendantState:'unknown_after_registration_failure'};
          child.once('close',(exitCode,signal)=>{Object.assign(failure,{closeObserved:true,exitCode,signal,closedAt:new Date().toISOString()});});
          // The runner attaches its own error handler immediately after return.
          // Run termination after that synchronous setup, without another spawn.
          queueMicrotask(()=>{failure.terminationAttempted=true;try{failure.terminationRequested=child.kill('SIGTERM')===true;}catch{failure.terminationError='SECURITY_CHILD_TERMINATION_FAILED';}});
        }
      }
      return child;
    },
    registrationFailure(){return failure?structuredClone(failure):null;},
  };
}
export function closedProcessRow(row){return !!row&&Number.isSafeInteger(row.pid)&&row.pid>0&&Number.isInteger(row.exitCode)&&!row.signal&&!row.timedOut&&!row.spawnError&&!row.outputLimitExceeded&&!row.registrationFailure&&typeof row.finishedAt==='string'&&Number.isFinite(Date.parse(row.finishedAt));}
export function validateStageRow(stage,row){assert(closedProcessRow(row),'SECURITY_PROCESS_NOT_CLOSED');assert(!row.networkLogReadError&&Array.isArray(row.networkEvents)&&row.networkEvents.every(e=>e.permitted!==false&&e.unchanged!==false),'SECURITY_ENVIRONMENT_OR_NETWORK_VIOLATION');assert((stage==='audit-all'?[0,1]:[0]).includes(row.exitCode),'SECURITY_STAGE_FAILED');}
export function securityLedgerStarts(files){
  const starts=files.filter(f=>f.endsWith('.started.json')),ids=starts.map(f=>f.slice(0,-13));assert.equal(new Set(ids).size,ids.length,'SECURITY_DUPLICATE_START');const known=new Set(ids);
  for(const name of files.filter(f=>/\.(raw|passed|failure|child|environment|cache-copy|traces|tests)\.json$/.test(f)))assert(known.has(name.replace(/\.(raw|passed|failure|child|environment|cache-copy|traces|tests)\.json$/,'')),'SECURITY_ORPHAN_RECEIPT');
  return starts;
}
export function assertSecurityAttemptBinding(start,row,child,{candidate,sourceSha256,app,command}){
  assert(start.candidate===candidate&&start.sourceSha256===sourceSha256&&SECURITY_STAGES.includes(start.stage)&&/^r[1-9]\d*$/.test(start.attempt)&&Number.isSafeInteger(start.pid)&&start.pid>0&&/^[a-f0-9-]{36}$/.test(start.ownerToken)&&Number.isFinite(Date.parse(start.at)),'SECURITY_START_IDENTITY');
  assert.equal(start.commandHash,sha(JSON.stringify(command.args)),'SECURITY_START_COMMAND_CHANGED');
  assert(closedProcessRow(row)&&row.cwd===app&&row.check===start.stage&&row.executable===process.execPath&&row.networkPolicy===command.network&&sha(JSON.stringify(row.args))===start.commandHash,'SECURITY_RAW_BINDING');
  assert(child.pid===row.pid&&child.ownerToken===start.ownerToken&&child.parentPid===start.pid,'SECURITY_CHILD_IDENTITY');
}
/** Every start has exactly one terminal raw receipt or a proven pre-spawn abort.
 * Missing/unknown children never get a new automatic attempt. */
export async function inspectSecurityAttemptLedger(candidate,{allowActive=false}={}){
  const {home,out,app}=locations(candidate),files=await fs.readdir(out);if(!allowActive)assert(!await exists(path.join(home,'.active-stage')),'SECURITY_ACTIVE_OR_UNKNOWN_STAGE');
  const starts=securityLedgerStarts(files),rows=[];
  for(const name of starts){const id=name.slice(0,-13),start=await json(path.join(out,name));assert(start.candidate===candidate&&SECURITY_STAGES.includes(start.stage)&&id===start.stage+'-'+start.attempt&&/^r[1-9]\d*$/.test(start.attempt),'SECURITY_START_IDENTITY');
    const rawPath=path.join(out,id+'.raw.json'),failedPath=path.join(out,id+'.failure.json');
    if(!await exists(rawPath)){const failure=await json(failedPath);assert(failure.spawnAttempted===false&&failure.ownerToken===start.ownerToken&&!await exists(path.join(out,id+'.child.json')),'SECURITY_UNKNOWN_INFLIGHT');rows.push({id,start,closed:'not_spawned'});continue;}
    const row=await json(rawPath),command=securityCommand(start.stage,{app,home,out,attempt:start.attempt,npm:path.join(path.dirname(process.execPath),'node_modules/npm/bin/npm-cli.js')});
    const child=await json(path.join(out,id+'.child.json'));assertSecurityAttemptBinding(start,row,child,{candidate,sourceSha256:registration(candidate).sourceSha256,app,command});await inspectClosedProcess(row.pid,row.finishedAt);
    const passedPath=path.join(out,id+'.passed.json');let passed;
    if(await exists(passedPath)){passed=await json(passedPath);validateStageRow(start.stage,row);assert(passed.passed===true&&passed.candidate===candidate&&passed.ownerToken===start.ownerToken&&passed.rawSha256===await fileHash(rawPath),'SECURITY_PASSED_BINDING');if(command.report){assert.equal(await fileHash(command.report),passed.testReportSha256,'SECURITY_TEST_REPORT_CHANGED');const report=await json(command.report);assert.deepEqual(passed.tests,{passed:report.numPassedTests,skipped:report.numPendingTests,failed:report.numFailedTests,total:report.numTotalTests});assert(report.success&&report.numFailedTests===0);}}
    else assert(await exists(failedPath),'SECURITY_MISSING_TERMINAL_CLASSIFICATION');rows.push({id,start,row,passed,closed:'closed'});
  }
  return rows;
}
export async function inspectSecurityCandidate(candidate){const snapshot=await integrity(candidate),rows=await inspectSecurityAttemptLedger(candidate);return {candidate,sourceSha256:snapshot.sourceSha256,closedAttempts:rows.length,passedStages:rows.filter(r=>r.passed).map(r=>r.start.stage),sealed:await exists(path.join(locations(candidate).home,'candidate-result.json')),networkRequests:0};}
async function copyCache(sandbox,out,id){
  const row=await json(path.join(PARENT,'verification/install-r1.raw.json'));assert(row.exitCode===0&&closedProcessRow(row));await inspectClosedProcess(row.pid,row.finishedAt);
  const from=path.join(PARENT,'sandboxes/install-r1/npm-cache/_cacache'),to=path.join(sandbox,'npm-cache/_cacache'),before=await cacheInventory(from);await fs.mkdir(to);
  for(const entry of before.files)await copyFilePinned(path.join(from,entry.path),path.join(to,entry.path),entry.sha256);
  const copied=await cacheInventory(to);assert.equal(copied.inventorySha256,before.inventorySha256);assert.equal((await cacheInventory(from)).inventorySha256,before.inventorySha256);await parentIntegrity();await inspectClosedProcess(row.pid,row.finishedAt);
  await writeNew(path.join(out,id+'.cache-copy.json'),{source:from,destination:to,parentSealSha256:PINS.parentSeal,sourceUnchanged:true,installedTreeCopied:false,sharedWritableCache:false,...copied});
}
export async function executeSecurityStage(options){
  const args=securityArguments([options.stage,`--candidate=${options.candidate}`,`--attempt=${options.attempt||'r1'}`,`--execute-authorized=${options['execute-authorized']}`]),{stage,attempt,candidate}=args;
  assert(SECURITY_STAGES.includes(stage),'SECURITY_EXECUTION_STAGE_REQUIRED');const {home,app,out}=locations(candidate),id=stage+'-'+attempt,lock=path.join(home,'.active-stage'),snapshot=await integrity(candidate);
  assert(!await exists(path.join(home,'candidate-result.json')),'SECURITY_SEALED_READ_ONLY');await inspectSecurityAttemptLedger(candidate);await fs.mkdir(lock);const ownerToken=randomUUID();await writeNew(path.join(lock,'owner.json'),{pid:process.pid,id,candidate,ownerToken,at:new Date().toISOString()});
  let row=null,spawnAttempted=false,started=false;
  try{
    await integrity(candidate);assert(!await exists(path.join(home,'candidate-result.json')),'SECURITY_SEALED_READ_ONLY');const prior=await inspectSecurityAttemptLedger(candidate,{allowActive:true});assert(!prior.some(r=>r.start.stage===stage&&r.passed),'SECURITY_STAGE_ALREADY_PASSED');const index=SECURITY_STAGES.indexOf(stage);assert(SECURITY_STAGES.slice(0,index).every(s=>prior.some(r=>r.start.stage===s&&r.passed)),'SECURITY_PREDECESSOR_REQUIRED');
    assert(!(await fs.readdir(out)).some(f=>f.startsWith(id+'.'))&&!await exists(path.join(home,'sandboxes',id)),'SECURITY_NEW_ATTEMPT_REQUIRED');
    const npm=path.join(path.dirname(process.execPath),'node_modules/npm/bin/npm-cli.js');assert.equal(await fileHash(npm),snapshot.npmCliSha256);const command=securityCommand(stage,{app,home,out,attempt,npm});
    await writeNew(path.join(out,id+'.started.json'),{candidate,stage,attempt,pid:process.pid,ownerToken,at:new Date().toISOString(),sourceSha256:snapshot.sourceSha256,commandHash:sha(JSON.stringify(command.args))});started=true;
    const sandbox=path.join(home,'sandboxes',id);await fs.mkdir(sandbox);for(const dir of ['home','appdata','localappdata','tmp','npm-cache'])await fs.mkdir(path.join(sandbox,dir));for(const file of ['empty.npmrc','empty-global.npmrc'])await fs.writeFile(path.join(sandbox,file),'',{flag:'wx'});
    if(stage==='install'){assert(!await exists(path.join(app,'node_modules')),'SECURITY_FRESH_INSTALL_REQUIRED');await copyCache(sandbox,out,id);}
    const prepared=rootVerificationEnvironment({root:app,sandbox,phase:command.network,nodeEnv:stage==='build'?'production':'test'}),env=prepared.env;env.NUMBER_OF_PROCESSORS='2';env.UV_THREADPOOL_SIZE='2';env.RAYON_NUM_THREADS='2';
    if(stage==='install')env.NODE_OPTIONS='--require='+JSON.stringify(path.join(home,'install-preload.cjs').replaceAll('\\','/'));
    if(!['policy-test','install','engines','audit-installed','audit-all'].includes(stage)){env.PRISMA_SCHEMA_ENGINE_BINARY=path.join(app,'node_modules/@prisma/engines/schema-engine-windows.exe');env.PRISMA_QUERY_ENGINE_LIBRARY=path.join(app,'node_modules/@prisma/engines/query_engine-windows.dll.node');}
    await writeNew(path.join(out,id+'.environment.json'),{...prepared.diagnostic,workers:2,testTimeoutMs:60000,sourceSha256:snapshot.sourceSha256,packageSha256:PINS.package,lockSha256:PINS.lock,fixtureUploadsPermitted:false,ambientResearchCredentials:0});
    await integrity(candidate);spawnAttempted=true;
    const recorder=securitySpawnRecorder({recordFile:path.join(out,id+'.child.json'),ownerToken});
    row=await runVerificationProcess({source:app,command,env,logFile:env.N2C_ROOT_VERIFY_LOG,spawnProcess:recorder.spawnProcess});
    const registrationFailure=recorder.registrationFailure();if(registrationFailure)row={...row,registrationFailure};
    await writeNew(path.join(out,id+'.raw.json'),row);assert(!registrationFailure,'SECURITY_CHILD_REGISTRATION_FAILED_AFTER_SPAWN');await integrity(candidate);validateStageRow(stage,row);await inspectClosedProcess(row.pid,row.finishedAt);assert(!await exists(path.join(sandbox,'schema-only-do-not-create.db')),'SECURITY_SENTINEL_CREATED');
    let details={};if(stage==='install'){assertInstalledLock(await json(path.join(app,'package-lock.json')),await json(path.join(app,'node_modules/.package-lock.json')));await confirmDependencyResolution(app);details.installedLockSha256=await fileHash(path.join(app,'node_modules/.package-lock.json'));}
    if(stage==='smoke')await confirmDependencyResolution(app);
    if(stage==='collect'){const tests=JSON.parse(row.stdout);assert(Array.isArray(tests)&&tests.length>1000,'SECURITY_COLLECTION_INCOMPLETE');details.collectedTests=tests.length;}
    if(command.report){const tests=await json(command.report);assert(tests.success&&tests.numFailedTests===0&&tests.numPassedTests>=(stage==='bound'?8:1000),'SECURITY_TESTS_FAILED');details.tests={passed:tests.numPassedTests,skipped:tests.numPendingTests,failed:tests.numFailedTests,total:tests.numTotalTests};details.testReportSha256=await fileHash(command.report);}
    if(stage==='build'){const traces=await inspectBuildTraces(app);await writeNew(path.join(out,id+'.traces.json'),traces);assert(traces.passed,'SECURITY_BUILD_TRACE_ISOLATION');details.traces={files:traces.traceFiles,references:traces.entries};}
    if(stage.startsWith('audit-')){const audit=JSON.parse(row.stdout);assert(audit.auditReportVersion===2&&!audit.error&&audit.metadata?.vulnerabilities);details.audit=audit.metadata.vulnerabilities;details.noVulnerabilities=audit.metadata.vulnerabilities.total===0;assert.equal(row.exitCode,details.noVulnerabilities?0:1);if(stage==='audit-installed')assert(details.noVulnerabilities,'SECURITY_PRODUCTION_VULNERABILITIES');else{assertReviewedAudit(audit,JSON.parse((await json(path.join(PARENT,'verification/audit-all-r1.raw.json'))).stdout));details.remainingFindings=Object.keys(audit.vulnerabilities);details.securityAcceptance=false;}}
    await writeNew(path.join(out,id+'.passed.json'),{candidate,ownerToken,passed:true,sourceSha256:snapshot.sourceSha256,packageSha256:PINS.package,lockSha256:PINS.lock,rawSha256:await fileHash(path.join(out,id+'.raw.json')),rootIntegrityVerified:true,researchCalls:0,meaning:stage==='audit-all'?'Valid online audit; residual findings are not security acceptance':'Engineering compatibility stage passed',...details});return {candidate,id,passed:true,...details};
  }catch(error){if(started)await writeNew(path.join(out,id+'.failure.json'),{candidate,ownerToken,at:new Date().toISOString(),message:String(error.message),spawnAttempted,rawPreserved:!!row});throw error;}
  finally{const owner=await json(path.join(lock,'owner.json'));assert(owner.pid===process.pid&&owner.ownerToken===ownerToken,'SECURITY_LOCK_OWNERSHIP_CHANGED');if(!spawnAttempted||closedProcessRow(row))await fs.rename(lock,path.join(out,id+(started?'':'.not-started-'+ownerToken)+'.released-lock'));}
}
export async function sealSecurityCandidate(options){
  securityArguments(['seal',`--candidate=${options.candidate}`,`--execute-authorized=${options['execute-authorized']}`]);const candidate=options.candidate,{home,app,out}=locations(candidate),lock=path.join(home,'.active-stage');await integrity(candidate);await inspectSecurityAttemptLedger(candidate);assert(!await exists(path.join(home,'candidate-result.json')),'SECURITY_SEALED_READ_ONLY');
  await fs.mkdir(lock);const ownerToken=randomUUID();await writeNew(path.join(lock,'owner.json'),{pid:process.pid,id:'seal',candidate,ownerToken,at:new Date().toISOString()});
  try{const snapshot=await integrity(candidate),rows=await inspectSecurityAttemptLedger(candidate,{allowActive:true});assert(!await exists(path.join(home,'candidate-result.json')),'SECURITY_SEALED_READ_ONLY');
  const checks={};for(const stage of SECURITY_STAGES){const passed=rows.filter(r=>r.start.stage===stage&&r.passed);assert.equal(passed.length,1,'SECURITY_ONE_SUCCESS_REQUIRED:'+stage);const entry=passed[0];assert(entry.passed.sourceSha256===snapshot.sourceSha256&&entry.passed.packageSha256===PINS.package&&entry.passed.lockSha256===PINS.lock,'SECURITY_STAGE_SOURCE_CHANGED');checks[stage]={record:entry.id+'.passed.json',sha256:await fileHash(path.join(out,entry.id+'.passed.json')),...entry.passed};}
  const dependencies=await inspectBaselineDependencies(app,ROOT),records=await mapHash(out,(await fs.readdir(out)).filter(f=>/\.(json|jsonl)$/.test(f)));
  const result={kind:'registered_security_compatibility_verified_v2',candidate,finishedAt:new Date().toISOString(),sourceSha256:snapshot.sourceSha256,packageSha256:PINS.package,lockSha256:PINS.lock,parentSealSha256:PINS.parentSeal,sourceCopySha256:await fileHash(path.join(home,'source-copy.json')),records,checks,dependencies,fixtureFiles:PUBLIC_JSON_FIXTURES,fixtureUploadsPermitted:false,rootDependenciesUpgraded:false,overallSecurityAccepted:false,qualityAcceptance:false,humanAcceptance:false,researchCalls:0,limitations:['Residual development audit findings remain; this is not overall security acceptance.','No root integration or research-quality acceptance.','Only registered public JSON fixtures copied; no SQLite, credentials, private interviews or installed tree copied.','Optional archive-dependent tests may skip; compare exact test identities and record the denominator.']};await writeNew(path.join(home,'candidate-result.json'),result);return {candidate,sealed:true,sha256:await fileHash(path.join(home,'candidate-result.json'))};
  }finally{const owner=await json(path.join(lock,'owner.json'));assert(owner.pid===process.pid&&owner.ownerToken===ownerToken,'SECURITY_LOCK_OWNERSHIP_CHANGED');await fs.rename(lock,path.join(out,'seal-'+ownerToken+'.released-lock'));}
}
