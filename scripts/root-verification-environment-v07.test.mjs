// Actual framework loading in new synthetic TEMP folders; never root .env or databases.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,existsSync,rmSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {rootVerificationEnvironment,readEnvironmentKeyInventory} from './root-verification-environment-v07.mjs';
const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const SECRET='SYNTHETIC_CANARY_NEVER_REAL_CREDENTIAL';
function fixture(t){
  const folder=mkdtempSync(path.join(tmpdir(),'n2c-root-env-canary-')),root=path.join(folder,'project'),sandbox=path.join(folder,'sandbox');
  mkdirSync(root);mkdirSync(path.join(root,'prisma'));mkdirSync(sandbox);for(const d of ['home','appdata','localappdata','tmp','npm-cache'])mkdirSync(path.join(sandbox,d));for(const f of ['empty.npmrc','empty-global.npmrc'])writeFileSync(path.join(sandbox,f),'');
  const body=`UNRECOGNIZED_CANARY=${SECRET}\nOPENAI_API_KEY=${SECRET}\nDATABASE_URL=file:LIVE_CANARY_MUST_NOT_CREATE.db\nMULTILINE_CANARY="${SECRET}\nsecond line"\nEXPANDED_CANARY=\${UNRECOGNIZED_CANARY}\nNODE_OPTIONS=--require=SYNTHETIC_UNSAFE\nNODE_PATH=SYNTHETIC_UNSAFE\nHTTPS_PROXY=https://synthetic-proxy.invalid\nNPM_CONFIG_USERCONFIG=SYNTHETIC_UNSAFE\nNODE_TLS_REJECT_UNAUTHORIZED=0\n`;
  for(const name of ['.env','.env.local','.env.production','.env.production.local','.env.test','.env.test.local','.env.research-resume.local'])writeFileSync(path.join(root,name),body);
  writeFileSync(path.join(root,'prisma/.env'),`PRISMA_SCHEMA_CANARY=${SECRET}\n`);
  t.after(()=>{const target=path.resolve(folder);assert(target.startsWith(path.resolve(tmpdir())+path.sep)&&path.basename(target).startsWith('n2c-root-env-canary-'));rmSync(target,{recursive:true,force:true});});
  return {folder,root,sandbox};
}
function run(f,args,{phase='checks',nodeEnv='test'}={}){
  const wrapped=rootVerificationEnvironment({...f,phase,nodeEnv,inherited:{...process.env,OPENAI_API_KEY:'AMBIENT_SYNTHETIC',NODE_OPTIONS:'--require synthetic-unsafe',NODE_PATH:'synthetic-unsafe',NPM_CONFIG_USERCONFIG:'synthetic-unsafe',HTTPS_PROXY:'https://synthetic-proxy.invalid'}});
  const result=spawnSync(process.execPath,args,{cwd:f.root,env:wrapped.env,encoding:'utf8',windowsHide:true,timeout:120000});
  assert.equal(result.error,undefined);assert.equal(result.status,0,`${result.stdout}\n${result.stderr}`);assert(!result.stdout.includes(SECRET));assert(!result.stderr.includes(SECRET));
  const events=readFileSync(path.join(f.sandbox,'network.jsonl'),'utf8').trim().split('\n').map(JSON.parse);
  assert(events.some(e=>e.kind==='environment_exit'));assert(events.filter(e=>e.kind==='environment_exit').every(e=>e.unchanged));assert(!JSON.stringify(events).includes(SECRET));assert(!existsSync(path.join(f.sandbox,'schema-only-do-not-create.db')));assert(!existsSync(path.join(f.root,'LIVE_CANARY_MUST_NOT_CREATE.db')));
  return {wrapped,events,result};
}
test('all dotenv key names including unknown/multiline/schema keys are shadowed; ambient injection is discarded',t=>{
  const f=fixture(t),inventory=readEnvironmentKeyInventory(f.root),before=readFileSync(path.join(f.root,'.env'));
  assert(inventory.keys.includes('PRISMA_SCHEMA_CANARY'));assert(inventory.keys.includes('MULTILINE_CANARY'));assert.equal(inventory.files.length,8);assert(!JSON.stringify(inventory).includes(SECRET));
  const {env,diagnostic}=rootVerificationEnvironment({...f,inherited:{PATH:'SYNTHETIC_UNSAFE_BIN',COMSPEC:'SYNTHETIC_UNSAFE_SHELL',SystemRoot:'SYNTHETIC_UNSAFE_WINDOWS',PATHEXT:'.UNSAFE',NODE_OPTIONS:'unsafe',NODE_PATH:'unsafe',UNKNOWN_AMBIENT_SECRET:'unsafe',NPM_TOKEN:'unsafe'}});
  for(const key of ['UNRECOGNIZED_CANARY','OPENAI_API_KEY','MULTILINE_CANARY','EXPANDED_CANARY','PRISMA_SCHEMA_CANARY','NODE_PATH','NPM_TOKEN'])assert.equal(env[key],'');
  assert.equal(env.UNKNOWN_AMBIENT_SECRET,undefined);assert.equal(env.NODE_TLS_REJECT_UNAUTHORIZED,'1');assert.equal(env.NPM_CONFIG_STRICT_SSL,'true');assert.match(env.DATABASE_URL,/schema-only-do-not-create\.db$/);assert(!env.NODE_OPTIONS.includes('unsafe'));assert(!JSON.stringify(diagnostic).includes(SECRET));assert(readFileSync(path.join(f.root,'.env')).equals(before));
  assert.equal(env.PATH,[path.dirname(process.execPath),path.resolve('C:/Windows/System32')].join(path.delimiter));assert.equal(env.COMSPEC,path.resolve('C:/Windows/System32/cmd.exe'));assert.equal(env.SYSTEMROOT,path.resolve('C:/Windows'));assert.equal(env.PATHEXT,'.COM;.EXE;.BAT;.CMD');assert.equal(diagnostic.ambientKeysInherited,0);assert(!JSON.stringify(env).includes('SYNTHETIC_UNSAFE'));
});
test('numeric model controls use explicit offline defaults instead of invalid blank values',t=>{
  const f=fixture(t);
  writeFileSync(path.join(f.root,'.env.controls'),'RESEARCH_MODEL_TIMEOUT_MS=600000\nRESEARCH_MODEL_PRICES_JSON={"synthetic":999}\n');
  const {env}=rootVerificationEnvironment({...f,inherited:{RESEARCH_MODEL_TIMEOUT_MS:'999999'}});
  assert.equal(env.RESEARCH_MODEL_TIMEOUT_MS,'120000');
  assert.equal(env.RESEARCH_MODEL_PRICES_JSON,'{}');
  assert.equal(env.OPENAI_API_KEY,'');
  assert.equal(env.OPENAI_BASE_URL,'http://127.0.0.1:1/v1');
});
test('real Next 15.5 @next/env cannot inject production dotenv canaries or live DATABASE_URL',t=>{
  const f=fixture(t),next=path.join(ROOT,'node_modules/@next/env/dist/index.js');
  const code=`const a=require('node:assert/strict');const x=require(${JSON.stringify(next)}).loadEnvConfig(process.cwd(),false);a(x.loadedEnvFiles.length>=4);for(const k of ['UNRECOGNIZED_CANARY','OPENAI_API_KEY','MULTILINE_CANARY','EXPANDED_CANARY']){a.equal(process.env[k],'');a.equal(x.combinedEnv[k],'');}a(process.env.DATABASE_URL.endsWith('schema-only-do-not-create.db'));process.stdout.write('NEXT_CANARY_PASS');`;
  run(f,['--eval',code],{nodeEnv:'production'});
});
test('real Prisma CLI validate loads only synthetic schema and leaves every canary shadowed; no generate/migration',t=>{
  const f=fixture(t);writeFileSync(path.join(f.root,'prisma/schema.prisma'),'datasource db {\n provider = "sqlite"\n url = env("DATABASE_URL")\n}\nmodel Synthetic {\n id Int @id\n}\n');
  const wrapped=rootVerificationEnvironment({...f});wrapped.env.PRISMA_SCHEMA_ENGINE_BINARY=path.join(ROOT,'node_modules/@prisma/engines/schema-engine-windows.exe');wrapped.env.PRISMA_QUERY_ENGINE_LIBRARY=path.join(ROOT,'node_modules/@prisma/engines/query_engine-windows.dll.node');
  const result=spawnSync(process.execPath,[path.join(ROOT,'node_modules/prisma/build/index.js'),'validate','--schema',path.join(f.root,'prisma/schema.prisma')],{cwd:f.root,env:wrapped.env,encoding:'utf8',windowsHide:true,timeout:120000});
  assert.equal(result.error,undefined);assert.equal(result.status,0,`${result.stdout}\n${result.stderr}`);assert.match(result.stdout,/valid/);assert(!result.stdout.includes(SECRET));assert(!result.stderr.includes(SECRET));
  const events=readFileSync(path.join(f.sandbox,'network.jsonl'),'utf8').trim().split('\n').map(JSON.parse);assert(events.some(e=>e.kind==='environment_exit'));assert(events.filter(e=>e.kind==='environment_exit').every(e=>e.unchanged));assert(!events.some(e=>e.permitted===true&&e.destination!=='loopback'));assert(!existsSync(path.join(f.sandbox,'schema-only-do-not-create.db')));assert(!existsSync(path.join(f.root,'LIVE_CANARY_MUST_NOT_CREATE.db')));
});
test('real Vitest deliberately enables dotenv loading yet sees blanks, not synthetic live values',t=>{
  const f=fixture(t),entry=pathToFileURL(path.join(ROOT,'node_modules/vitest/dist/index.js')).href;
  writeFileSync(path.join(f.root,'vitest.config.mjs'),`export default {root:${JSON.stringify(f.root)},envDir:${JSON.stringify(f.root)},test:{include:['canary.test.mjs'],environment:'node',pool:'forks',maxWorkers:1,fileParallelism:false}};`);
  writeFileSync(path.join(f.root,'canary.test.mjs'),`import {it,expect} from ${JSON.stringify(entry)};it('real loaded environment remains shadowed',()=>{for(const k of ['UNRECOGNIZED_CANARY','OPENAI_API_KEY','MULTILINE_CANARY','EXPANDED_CANARY','PRISMA_SCHEMA_CANARY'])expect(process.env[k]).toBe('');expect(process.env.DATABASE_URL.endsWith('schema-only-do-not-create.db')).toBe(true);});`);
  run(f,[path.join(ROOT,'node_modules/vitest/vitest.mjs'),'run','--config',path.join(f.root,'vitest.config.mjs')]);
});
test('checks deny fonts/model/DNS before transport and logs contain no URL paths, queries, bodies or values',t=>{
  const f=fixture(t),code=`const a=require('node:assert/strict');for(const host of ['fonts.googleapis.com','fonts.gstatic.com','sytokens.cn','registry.npmjs.org','binaries.prisma.sh'])a.throws(()=>fetch('https://'+host+'/SYNTHETIC_SECRET_PATH?key=SYNTHETIC_QUERY'),/ROOT_VERIFY_EXTERNAL_NETWORK_BLOCKED/);a.throws(()=>require('node:dns').lookup('secret-subdomain.invalid'),/ROOT_VERIFY_EXTERNAL_NETWORK_BLOCKED/);process.stdout.write('DENY_PASS');`;
  const {events}=run(f,['--eval',code]);assert(!JSON.stringify(events).includes('SYNTHETIC_SECRET_PATH'));assert(!JSON.stringify(events).includes('SYNTHETIC_QUERY'));assert(!JSON.stringify(events).includes('secret-subdomain'));
});
test('npm and engine phases are distinct and never allow fonts or sibling service',t=>{
  for(const phase of ['npm','engines']){const f=fixture(t),blocked=phase==='npm'?'binaries.prisma.sh':'registry.npmjs.org',allowed=phase==='npm'?'registry.npmjs.org':'binaries.prisma.sh';const code=`const a=require('node:assert/strict');const guard=require(${JSON.stringify(path.join(ROOT,'scripts/root-verification-preload-v07.cjs'))});a.equal(guard.permittedDestination('${allowed}',443),true);a.equal(guard.permittedDestination('${allowed}',80),false);a.equal(guard.permittedDestination('${blocked}',443),false);a.throws(()=>fetch('https://${blocked}/never-connect'),/ROOT_VERIFY_EXTERNAL_NETWORK_BLOCKED/);a.throws(()=>fetch('https://fonts.googleapis.com/never-connect'),/ROOT_VERIFY_EXTERNAL_NETWORK_BLOCKED/);a.throws(()=>fetch('https://cdn.sheetjs.com/never-connect'),/ROOT_VERIFY_EXTERNAL_NETWORK_BLOCKED/);process.stdout.write('PHASE_DENY_PASS');`;run(f,['--eval',code],{phase});}
});
test('project npmrc or an unreviewed phase refuses before creating a child environment',t=>{
  const f=fixture(t);assert.throws(()=>rootVerificationEnvironment({...f,phase:'build-fonts'}));writeFileSync(path.join(f.root,'.npmrc'),'//registry.npmjs.org/:_authToken=SYNTHETIC_ONLY');assert.throws(()=>rootVerificationEnvironment(f),/PROJECT_NPMRC/);
});
test('explicit build phase permits only font hosts and local IPC, not models or package registries',t=>{
  const f=fixture(t),code=`const a=require('node:assert/strict');const g=require(${JSON.stringify(path.join(ROOT,'scripts/root-verification-preload-v07.cjs'))});for(const h of ['fonts.googleapis.com','fonts.gstatic.com']){a.equal(g.permittedDestination(h,443),true);a.equal(g.permittedDestination(h,80),false);}a.equal(g.permittedDestination('localhost',3000),true);for(const h of ['sytokens.cn','registry.npmjs.org','binaries.prisma.sh','cdn.sheetjs.com','fonts.googleapis.com.invalid']){a.equal(g.permittedDestination(h,443),false);a.throws(()=>fetch('https://'+h+'/never-connect'),/ROOT_VERIFY_EXTERNAL_NETWORK_BLOCKED/);}process.stdout.write('BUILD_PHASE_POLICY_PASS');`;
  run(f,['--eval',code],{phase:'build',nodeEnv:'production'});
});
test('public HTTP cannot borrow an allowed HTTPS hostname and port',t=>{
  for(const [phase,host] of [['build','fonts.googleapis.com'],['npm','registry.npmjs.org'],['engines','binaries.prisma.sh']]){
    const f=fixture(t),code=`const a=require('node:assert/strict'),http=require('node:http');a.throws(()=>fetch('http://${host}:443/never-connect'),/ROOT_VERIFY_HTTPS_REQUIRED/);a.throws(()=>http.request({hostname:'${host}',port:443,path:'/never-connect'}),/ROOT_VERIFY_HTTPS_REQUIRED/);a.throws(()=>http.get('https://${host}/never-connect'),/ROOT_VERIFY_HTTPS_REQUIRED/);process.stdout.write('HTTPS_ONLY_PASS');`;
    run(f,['--eval',code],{phase});
  }
});
test('added dotenv keys/files between inventory and spawn abort before child application code',t=>{
  for(const mode of ['changed','new']){const f=fixture(t),{env}=rootVerificationEnvironment(f);writeFileSync(path.join(f.root,mode==='changed'?'.env':'.env.extra'),`NEW_CANARY=${SECRET}`);
    const r=spawnSync(process.execPath,['--eval',"process.stdout.write('MUST_NOT_REACH')"],{cwd:f.root,env,encoding:'utf8',windowsHide:true,timeout:10000});assert.equal(r.status,1);assert.match(r.stderr,/ROOT_VERIFY_ENV_FILE_CHANGED/);assert(!r.stdout.includes('MUST_NOT_REACH'));assert(!r.stderr.includes(SECRET));}
});
test('sync, callback and promise dotenv reads detect content changed after preload without leaking values',t=>{
  const f=fixture(t),{env}=rootVerificationEnvironment(f);
  const code=`const a=require('node:assert/strict'),f=require('node:fs');f.appendFileSync('.env','\\nNEW_CANARY=SYNTHETIC_RUNTIME_CHANGE');a.throws(()=>f.readFileSync('.env','utf8'),/ROOT_VERIFY_ENV_FILE_CHANGED/);f.readFile('.env','utf8',e=>a.match(e.message,/ROOT_VERIFY_ENV_FILE_CHANGED/));f.promises.readFile(new URL('file:///'+process.cwd().replaceAll('\\\\','/')+'/.env')).then(()=>{throw Error('unexpected')},e=>a.match(e.message,/ROOT_VERIFY_ENV_FILE_CHANGED/));`;
  const r=spawnSync(process.execPath,['--eval',code],{cwd:f.root,env,encoding:'utf8',windowsHide:true,timeout:10000});assert.equal(r.status,1);assert(!r.stderr.includes(SECRET));
  const events=readFileSync(path.join(f.sandbox,'network.jsonl'),'utf8').trim().split('\n').map(JSON.parse);assert.equal(events.filter(e=>e.kind==='environment_file_changed').length,3);
});
test('case-ambiguous keys fail closed rather than silently skipping an environment shadow',t=>{
  const f=fixture(t);writeFileSync(path.join(f.root,'.env.case'),'mixed_case_canary=x\nMIXED_CASE_CANARY=y\n');assert.throws(()=>readEnvironmentKeyInventory(f.root),/CASE_COLLIDING_ENV_KEYS/);
});
test('project npmrc added after environment preparation cannot be loaded at child startup',t=>{
  const f=fixture(t),{env}=rootVerificationEnvironment(f);writeFileSync(path.join(f.root,'.npmrc'),'//registry.npmjs.org/:_authToken=SYNTHETIC_ONLY');
  const r=spawnSync(process.execPath,['--eval',"process.stdout.write('MUST_NOT_REACH')"],{cwd:f.root,env,encoding:'utf8',windowsHide:true,timeout:10000});assert.equal(r.status,1);assert.match(r.stderr,/PROJECT_NPMRC/);assert(!r.stdout.includes('MUST_NOT_REACH'));
});
