import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,copyFile,mkdir,mkdtemp,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {spawn,spawnSync} from 'node:child_process';
import {EventEmitter} from 'node:events';
import {createHash} from 'node:crypto';
import {ROOT} from './current-agent-acceptance-v07.mjs';
import {securityArguments,securityCommand,securityTestConfigText,SECURITY_TEST_CONFIG,SECURITY_STAGES,assertPublicFixture,closedProcessRow,validateStageRow,securityLedgerStarts,assertSecurityAttemptBinding,securitySpawnRecorder,assertSecurityDependencyPins} from './security-candidate-runtime-v07.mjs';
import {runVerificationProcess} from './comparison-v3-install-v07.mjs';
import {PINS} from './security-current-candidate-v07.mjs';
import {PUBLIC_JSON_FIXTURES,SECURITY_REGISTRATIONS} from './security-candidate-registration-v07.mjs';
const candidate='security-candidate-20261015-r4',pin=SECURITY_REGISTRATIONS[candidate].sourceSha256;
test('only registered candidate/source pairs can prepare, with no arbitrary path/entry or solver',()=>{
  assert.equal(securityArguments(['prepare',`--candidate=${candidate}`,`--source-sha256=${pin}`]).stage,'prepare');
  for(const a of [['prepare',`--candidate=${candidate}`,'--source-sha256='+'a'.repeat(64)],['prepare','--candidate=../r4',`--source-sha256=${pin}`],['prepare',`--candidate=${candidate}`,`--source-sha256=${pin}`,'--entry=evil'],['update',`--candidate=${candidate}`,'--execute-authorized=true']])assert.throws(()=>securityArguments(a));
});
test('read-only check cannot install and all mutating stages need explicit execution',()=>{
  assert.equal(securityArguments(['check',`--candidate=${candidate}`]).stage,'check');
  assert.equal(securityArguments(['preflight',`--candidate=${candidate}`]).stage,'preflight');
  for(const stage of [...SECURITY_STAGES,'seal'])assert.throws(()=>securityArguments([stage,`--candidate=${candidate}`]));
  assert.throws(()=>securityArguments(['check',`--candidate=${candidate}`,'--execute-authorized=true']));
  assert.throws(()=>securityArguments(['install',`--candidate=${candidate}`,'--execute-authorized=true','--attempt=../r2']));
  assert.throws(()=>securityArguments(['install',`--candidate=${candidate}`,'--execute-authorized=true','--execute-authorized=true']));
});
test('commands reuse exact R2 ci and phase-bound networks without any model capability',()=>{
  const ctx={app:'D:/isolated/app',home:'D:/isolated',out:'D:/isolated/verification',attempt:'r2',npm:'C:/node/npm-cli.js'};
  const ci=securityCommand('install',ctx);assert.equal(ci.args[1],'ci');assert(ci.args.includes('--ignore-scripts'));assert(ci.args.includes('--registry=https://registry.npmjs.org'));assert(!ci.args.includes('update'));
  for(const stage of ['bound','regression']){const cmd=securityCommand(stage,ctx);assert(cmd.args.includes(SECURITY_TEST_CONFIG));assert(cmd.args.includes('--maxWorkers=2'));assert.equal(cmd.network,'checks');}
  assert.equal(securityCommand('collect',ctx).args[1],'list');assert.equal(securityCommand('collect',ctx).network,'checks');
  assert.equal(securityCommand('build',ctx).network,'build');assert.equal(securityCommand('audit-all',ctx).network,'npm');assert.throws(()=>securityCommand('research',ctx));
});
test('ESM configuration changes only dotenv, two workers and local test timeout',()=>{
  const text=securityTestConfigText();assert(SECURITY_TEST_CONFIG.endsWith('.mts'));assert.match(text,/envDir:false/);assert.match(text,/maxWorkers:2/);assert.match(text,/testTimeout:60000/);assert.match(text,/\.\.\.original\.test/);assert(!/exclude|skip|alias|include/.test(text));
});
test('fixture registration is exact finite public JSON, never arbitrary backups or databases',()=>{
  assert.equal(PUBLIC_JSON_FIXTURES.length,19);assert.equal(new Set(PUBLIC_JSON_FIXTURES.map(f=>f.path)).size,19);
  for(const entry of PUBLIC_JSON_FIXTURES){assert.doesNotThrow(()=>assertPublicFixture(entry));assert(entry.path.endsWith('.json'));assert.equal(entry.uploadPermitted,false);}
  const f=PUBLIC_JSON_FIXTURES[0];for(const changed of [{...f,path:f.path.replace(/\.json$/,'.db')},{...f,path:'../.env'},{...f,sha256:'a'.repeat(64)},{...f,uploadPermitted:true}])assert.throws(()=>assertPublicFixture(changed));
});
test('registered original public fixtures are currently exact, without parsing or outputting bodies',async()=>{
  for(const f of PUBLIC_JSON_FIXTURES)assert.equal(createHash('sha256').update(await readFile(path.join(ROOT,f.path))).digest('hex'),f.sha256,f.path);
});
test('actual package and lock bytes remain fixed even if the mutable manifest is edited to agree with changed files',async()=>{
  const parent=path.join(ROOT,'prisma/backups/verification/security-candidate-20261015-r2/app'),hash=bytes=>createHash('sha256').update(bytes).digest('hex'),packageBytes=await readFile(path.join(parent,'package.json')),lockBytes=await readFile(path.join(parent,'package-lock.json'));
  const actual={'package.json':hash(packageBytes),'package-lock.json':hash(lockBytes)},snapshot={packageSha256:PINS.package,lockSha256:PINS.lock,sourceFiles:{...actual}};
  assert.doesNotThrow(()=>assertSecurityDependencyPins(actual,snapshot));
  for(const [name,bytes]of [['package.json',packageBytes],['package-lock.json',lockBytes]]){
    const changedHash=hash(Buffer.concat([bytes,Buffer.from('\n')])),changedActual={...actual,[name]:changedHash},changedSnapshot={...snapshot,sourceFiles:{...snapshot.sourceFiles,[name]:changedHash}};
    // This deliberately retains the old trusted-looking top-level declarations.
    assert.equal(changedSnapshot.packageSha256,PINS.package);assert.equal(changedSnapshot.lockSha256,PINS.lock);
    assert.throws(()=>assertSecurityDependencyPins(changedActual,changedSnapshot),/SECURITY_ACTUAL_DEPENDENCY_CHANGED/);
    assert.throws(()=>assertSecurityDependencyPins(actual,changedSnapshot),/SECURITY_DEPENDENCY_MANIFEST_CHANGED/);
  }
  assert.throws(()=>assertSecurityDependencyPins({...actual,'package.json':undefined},snapshot),/SECURITY_ACTUAL_DEPENDENCY_CHANGED/);
});
const row={pid:12345,exitCode:0,signal:null,timedOut:false,spawnError:null,outputLimitExceeded:false,finishedAt:'2026-10-15T15:00:00.000Z',networkEvents:[],networkLogReadError:null};
test('unknown inflight, killed, timeout, spawn failure or truncated output cannot be closed',()=>{
  assert(closedProcessRow(row));for(const changed of [{...row,pid:null},{...row,exitCode:null},{...row,signal:'SIGTERM'},{...row,timedOut:true},{...row,spawnError:'x'},{...row,outputLimitExceeded:true},{...row,registrationFailure:{kind:'child_registration_failed_after_spawn'}}])assert(!closedProcessRow(changed));
});
test('post-spawn registration failure preserves the child, requests termination and never becomes not-spawned or passed',async()=>{
  const child=new EventEmitter();child.pid=12345;let kills=0;child.kill=signal=>{assert.equal(signal,'SIGTERM');kills++;queueMicrotask(()=>child.emit('close',null,'SIGTERM'));return true;};
  const recorder=securitySpawnRecorder({recordFile:'synthetic.json',ownerToken:'synthetic-owner',spawnChild:()=>child,writeReceipt:()=>{throw Error('synthetic write failure');}});
  assert.equal(recorder.spawnProcess('synthetic-command'),child);await new Promise(resolve=>setImmediate(resolve));const failure=recorder.registrationFailure();
  assert.equal(kills,1);assert.equal(failure.pid,child.pid);assert.equal(failure.kind,'child_registration_failed_after_spawn');assert(failure.terminationAttempted&&failure.terminationRequested&&failure.closeObserved);assert.equal(failure.descendantState,'unknown_after_registration_failure');
  // Even exit 0 cannot turn a missing durable child registration into success.
  assert(!closedProcessRow({...row,registrationFailure:failure}));assert.throws(()=>validateStageRow('policy-test',{...row,registrationFailure:failure}));
  failure.pid=1;assert.equal(recorder.registrationFailure().pid,child.pid);
});
test('failed termination or missing close remains unknown, while an actual pre-spawn exception stays distinct',async()=>{
  const child=new EventEmitter();child.pid=12345;child.kill=()=>{throw Error('synthetic termination denied');};
  const recorder=securitySpawnRecorder({recordFile:'synthetic.json',ownerToken:'synthetic-owner',spawnChild:()=>child,writeReceipt:()=>{throw Error('synthetic write failure');}});
  assert.equal(recorder.spawnProcess(),child);await new Promise(resolve=>setImmediate(resolve));const failure=recorder.registrationFailure();
  assert.equal(failure.terminationError,'SECURITY_CHILD_TERMINATION_FAILED');assert.equal(failure.closeObserved,false);assert.equal(failure.terminationRequested,false);assert(!closedProcessRow({...row,registrationFailure:failure}));
  const before=securitySpawnRecorder({recordFile:'synthetic.json',ownerToken:'synthetic-owner',spawnChild:()=>{throw Error('actual pre-spawn failure');}});assert.throws(()=>before.spawnProcess(),/pre-spawn/);assert.equal(before.registrationFailure(),null);
});
test('actual short child is terminated and its real close is retained after synthetic registration write failure',{skip:process.env.N2C_SECURITY_CHILD_CANARY!=='1',timeout:30000},async()=>{
  const scratch=await mkdtemp(path.join(ROOT,'prisma/backups/verification/security-child-canary-')),preload=path.join(ROOT,'scripts/xhs-offline-no-env-v07.cjs');let child;
  const recorder=securitySpawnRecorder({recordFile:path.join(scratch,'never-written-child.json'),ownerToken:'synthetic-real-child',spawnChild:(...args)=>(child=spawn(...args)),writeReceipt:()=>{throw Error('synthetic disk write failure');}});
  const env={PATH:process.env.PATH,SystemRoot:process.env.SystemRoot,TEMP:process.env.TEMP,TMP:process.env.TMP,NODE_ENV:'test',NODE_OPTIONS:'--require='+JSON.stringify(preload)};
  try{
    const raw=await runVerificationProcess({source:scratch,command:{name:'synthetic-registration-failure',network:'checks',args:['-e','setInterval(()=>{},1000)'],timeoutMs:10000},env,logFile:path.join(scratch,'absent-network.jsonl'),spawnProcess:recorder.spawnProcess});
    const failure=recorder.registrationFailure();assert(Number.isSafeInteger(raw.pid)&&raw.pid>0);assert.equal(raw.pid,child.pid);assert(failure&&failure.pid===raw.pid&&failure.closeObserved);assert.equal(raw.exitCode,failure.exitCode);assert.equal(raw.signal,failure.signal);assert(!raw.spawnError&&!raw.timedOut);
    const preserved={...raw,registrationFailure:failure};assert(!closedProcessRow(preserved));assert.throws(()=>process.kill(raw.pid,0),error=>error.code==='ESRCH');
    await writeFile(path.join(scratch,'registration-failure-canary.json'),JSON.stringify({kind:'synthetic_local_child_registration_failure_no_network',directChildClosed:true,activeLockMustRemain:true,reason:'descendant state is not proven after termination',raw:preserved,researchCalls:0})+'\n',{flag:'wx'});
  }finally{if(child&&child.exitCode===null&&child.signalCode===null)child.kill('SIGTERM');}
});
test('nonzero full-audit remains a finding, all other stage failures remain failures',()=>{
  assert.doesNotThrow(()=>validateStageRow('audit-all',{...row,exitCode:1}));assert.throws(()=>validateStageRow('audit-installed',{...row,exitCode:1}));assert.throws(()=>validateStageRow('regression',{...row,exitCode:1}));
  assert.throws(()=>validateStageRow('build',{...row,networkEvents:[{permitted:false}]}));assert.throws(()=>validateStageRow('build',{...row,networkLogReadError:'x'}));
});
test('bidirectional ledger refuses every orphan artifact and duplicate start',()=>{
  const good=['install-r1.started.json','install-r1.child.json','install-r1.raw.json','install-r1.environment.json','install-r1.passed.json'];assert.deepEqual(securityLedgerStarts(good),['install-r1.started.json']);
  for(const suffix of ['raw','passed','failure','child','environment','cache-copy','traces','tests'])assert.throws(()=>securityLedgerStarts([`install-r1.${suffix}.json`]));
  assert.throws(()=>securityLedgerStarts([...good,'install-r1.started.json']));assert.throws(()=>securityLedgerStarts([...good,'install-r2.raw.json']));
});
test('closed receipts bind exact registered command, candidate, source, owner and child',()=>{
  const app='D:/isolated/app',ctx={app,home:'D:/isolated',out:'D:/isolated/verification',attempt:'r1',npm:'C:/node/npm-cli.js'},command=securityCommand('install',ctx),ownerToken='12345678-abcd-abcd-abcd-123456789abc';
  const start={candidate,sourceSha256:pin,stage:'install',attempt:'r1',pid:6789,ownerToken,at:'2026-10-15T14:59:59.000Z',commandHash:createHash('sha256').update(JSON.stringify(command.args)).digest('hex')},raw={...row,cwd:app,check:'install',executable:process.execPath,networkPolicy:command.network,args:command.args},child={pid:row.pid,parentPid:6789,ownerToken},scope={candidate,sourceSha256:pin,app,command};
  assert.doesNotThrow(()=>assertSecurityAttemptBinding(start,raw,child,scope));
  for(const altered of [{...start,sourceSha256:'a'.repeat(64)},{...start,candidate:'other'},{...start,commandHash:'a'.repeat(64)}])assert.throws(()=>assertSecurityAttemptBinding(altered,raw,child,scope));
  for(const altered of [{...raw,args:[...raw.args,'--ignore-anything']},{...raw,pid:2},{...raw,networkPolicy:'build'},{...raw,cwd:'D:/root'}])assert.throws(()=>assertSecurityAttemptBinding(start,altered,child,scope));
  assert.throws(()=>assertSecurityAttemptBinding(start,raw,{...child,parentPid:1},scope));assert.throws(()=>assertSecurityAttemptBinding(start,raw,{...child,ownerToken:'different'},scope));
});
test('old frozen R3 helper remains byte-identical',async()=>{assert.equal(createHash('sha256').update(await readFile(path.join(ROOT,'scripts/security-current-candidate-v07.mjs'))).digest('hex'),'b61ce650228447ee9b67c48a48f709581eb118fca6742b8e1d4bbb8b87476bd3');});
test('actual installed Vite/Vitest loads generated ESM config and collects unchanged original tests without executing them',{skip:process.env.N2C_SECURITY_CONFIG_CANARY!=='1',timeout:120000},async()=>{
  const scratch=await mkdtemp(path.join(ROOT,'prisma/backups/verification/security-config-canary-')),app=path.join(scratch,'app');await mkdir(path.join(app,'src/lib/research'),{recursive:true});
  const files=['vitest.config.ts','src/lib/research/text-contract.test.ts','src/lib/research/text-contract.ts','src/lib/research/text-contract-schema.ts'];
  for(const relative of files)await copyFile(path.join(ROOT,relative),path.join(app,relative));
  await writeFile(path.join(app,SECURITY_TEST_CONFIG),securityTestConfigText(),{flag:'wx'});
  const preload=path.join(ROOT,'scripts/xhs-offline-no-env-v07.cjs'),env={PATH:process.env.PATH,SystemRoot:process.env.SystemRoot,TEMP:process.env.TEMP,TMP:process.env.TMP,NODE_ENV:'test',CI:'1',NODE_OPTIONS:'--require='+JSON.stringify(preload)};
  const result=spawnSync(process.execPath,[path.join(ROOT,'node_modules/vitest/vitest.mjs'),'list','--json','--config',SECURITY_TEST_CONFIG],{cwd:app,env,encoding:'utf8',timeout:90000,windowsHide:true});
  assert.equal(result.status,0,result.stderr);assert(!result.error);const tests=JSON.parse(result.stdout);assert.equal(tests.length,11);assert(tests.every(t=>t.file.endsWith('text-contract.test.ts')));
  for(const relative of files)assert.deepEqual(await readFile(path.join(app,relative)),await readFile(path.join(ROOT,relative)));
  await writeFile(path.join(scratch,'collection-canary.json'),JSON.stringify({kind:'offline_config_collection_only_not_security_compatibility',status:result.status,collected:tests.length,usesInstalledRootToolForCanaryOnly:true,researchCalls:0,testsExecuted:0,sourceFiles:files})+'\n',{flag:'wx'});
});
