/** Versioned acceptance runtime contract. No credential reads, launches or DB access. */
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {lstat,realpath,readFile,readdir} from 'node:fs/promises';
import {isBuiltin} from 'node:module';
import path from 'node:path';
import ts from 'typescript';
import {FIXTURES,objectiveFor,acceptanceExecutionProfile} from './current-agent-acceptance-v07.mjs';
export const RUNTIME_KIND='versioned_current_production_acceptance_runtime_v1';
export const RUNTIME_VERSION=1;
export const RUNTIME_PREFIX='acceptance-runtime-';
export const ADAPTER='research-acceptance-runtime-adapter-v07.mjs';
export const TRANSPORT_ADAPTER='research-acceptance-runtime-transport-v07.mjs';
export const CONFIG='research-acceptance-runtime-v07.config.mts';
export const GUARD='research-acceptance-runtime-v07.guard.ts';
export const PRELOAD='research-same-material-run-v07.preload.cjs';
export const WORKER='current-agent-acceptance-v07.worker.test.ts';
export const LEGACY_CORE='current-agent-acceptance-v07.mjs';
export const HARNESS_FILES=Object.freeze([LEGACY_CORE,'current-agent-acceptance-v07.config.ts',WORKER,'gateway-report-review-v07.mjs','continue-benchmark-v07.mjs','replay-evaluation-v07.mjs',PRELOAD,ADAPTER,TRANSPORT_ADAPTER,CONFIG,GUARD,'research-acceptance-runtime-contract-v07.mjs','research-acceptance-runtime-v07.mjs','research-acceptance-runtime-execution-v07.mjs','research-sealed-process-v07.mjs']);
export const TARGET=Object.freeze({endpoint:'https://sytokens.cn/v1',model:'gpt-6-luna'});
export const OWNER='benchmark-v07-isolated-owner';
export const CASES=Object.freeze(['consumer','developer','specific','sparse']);
export const PARAMETERS=Object.freeze({modelTimeoutMs:300000,engine:3,workers:1,maxAutomaticTransportRetries:2,totalResearchLimit:null,prices:'unknown',dotenv:'forbid_all_implicit_reads',browserSessions:false,privateMaterials:false});
export function runtimeExecutionProfile(manifest){
  const selected=acceptanceExecutionProfile(manifest.executionProfile);
  assert(exact(manifest.target,selected.target)&&manifest.transactionTiming===(selected.transactionTiming?true:undefined),'RUNTIME_EXECUTION_PROFILE_CHANGED');
  return selected;
}
export const SOURCE_REGISTRY=Object.freeze({
  tavily:{fields:['TAVILY_API_KEY'],endpoint:'https://api.tavily.com',mode:'public_search_service'},
  firecrawl:{fields:['FIRECRAWL_API_KEY'],endpoint:'https://api.firecrawl.dev',mode:'public_extract_service'},
  github:{fields:['GITHUB_TOKEN'],endpoint:'https://api.github.com',mode:'official_public_api'},
  stackexchange:{fields:['STACKEXCHANGE_KEY'],endpoint:'https://api.stackexchange.com',mode:'official_public_api'},
  v2ex:{fields:['V2EX_TOKEN'],endpoint:'https://www.v2ex.com',mode:'official_public_api'},
  zhihu:{fields:['ZHIHU_ACCESS_SECRET','ZHIHU_OPENAPI_SECRET'],endpoint:'https://developer.zhihu.com',mode:'official_public_api'},
  reddit:{fields:['REDDIT_ACCESS_TOKEN'],endpoint:'https://oauth.reddit.com',mode:'official_public_api'},
});
export const sha=value=>createHash('sha256').update(value).digest('hex');
export const fileHash=async file=>sha(await readFile(file));
export const json=async file=>JSON.parse(await readFile(file,'utf8'));
const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(k=>[k,canonical(value[k])])):value;
export const exact=(a,b)=>JSON.stringify(canonical(a))===JSON.stringify(canonical(b));
export const inside=(root,file)=>path.resolve(file).startsWith(path.resolve(root)+path.sep);
export async function regular(file){const s=await lstat(file);assert(!s.isSymbolicLink()&&(!s.isFile()||s.nlink===1),'RUNTIME_LINK_FORBIDDEN');assert.equal((await realpath(file)).toLowerCase(),path.resolve(file).toLowerCase(),'RUNTIME_PATH_ALIAS');return s;}
export function safeRelative(file){assert(typeof file==='string'&&!path.isAbsolute(file)&&!file.includes('\\')&&file.split('/').every(p=>p&&p!=='.'&&p!=='..'),'RUNTIME_RELATIVE_PATH_INVALID');return file;}
export function validateRegistration(registration){
  assert(registration&&Object.keys(registration).sort().join(',')==='kind,scrapeProvider,searchProvider,services','SOURCE_REGISTRATION_FIELDS');assert.equal(registration.kind,'explicit_public_source_configuration_v1');
  assert(['tavily','auto'].includes(registration.searchProvider));assert(['firecrawl','auto'].includes(registration.scrapeProvider));assert(Array.isArray(registration.services));const names=new Set();
  for(const service of registration.services){
    assert(service&&Object.keys(service).sort().join(',')===(service.id==='reddit'?'credentialRef,endpoint,id,qualification,userAgent':'credentialRef,endpoint,id,qualification'),'SOURCE_CAPABILITY_FIELDS');
    const known=SOURCE_REGISTRY[service.id];assert(known&&!names.has(service.id),'SOURCE_NOT_REGISTERED_OR_DUPLICATE');names.add(service.id);
    assert(known.fields.includes(service.credentialRef),'SOURCE_CREDENTIAL_REFERENCE_NOT_ALLOWED');assert.equal(service.endpoint,known.endpoint,'SOURCE_OFFICIAL_ENDPOINT_CHANGED');assert.equal(service.qualification,'operator_declared_public_api_access_not_network_verified');
    if(service.id==='reddit')assert(typeof service.userAgent==='string'&&/^[A-Za-z0-9 _:.()/+-]{8,200}$/.test(service.userAgent),'REDDIT_APPLICATION_IDENTITY_REQUIRED');
  }
  assert(registration.searchProvider!=='tavily'||names.has('tavily'),'TAVILY_REGISTRATION_REQUIRED');assert(registration.scrapeProvider!=='firecrawl'||names.has('firecrawl'),'FIRECRAWL_REGISTRATION_REQUIRED');
  return registration;
}
/** Parse runtime imports, not text matches in comments/prompts. Unknown local modules fail closed. */
export function inspectHarnessImports(name,text){
  assert(HARNESS_FILES.includes(name),'UNREGISTERED_HARNESS_FILE');const ast=ts.createSourceFile(name,text,ts.ScriptTarget.Latest,true),imports=[];
  function actualTarget(node){
    if(ts.isIdentifier(node)&&node.text==='providerPath'){const found=[];function find(n){if(ts.isVariableDeclaration(n)&&ts.isIdentifier(n.name)&&n.name.text==='providerPath')found.push(n.initializer);ts.forEachChild(n,find);}find(ast);assert(found.length===1&&found[0],'UNREGISTERED_ACTUAL_IMPORT');return actualTarget(found[0]);}
    assert(ts.isCallExpression(node)&&ts.isPropertyAccessExpression(node.expression)&&node.expression.expression.getText(ast)==='path'&&node.expression.name.text==='join'&&node.arguments.length===2&&ts.isIdentifier(node.arguments[0])&&ts.isStringLiteral(node.arguments[1]),'UNREGISTERED_ACTUAL_IMPORT');
    const [base,target]=[node.arguments[0].text,node.arguments[1].text];assert(base==='ROOT'&&target==='node_modules/@prisma/client/default.js'||base==='snapshot'&&['src/lib/db.ts','src/lib/ai/provider.ts','src/lib/research/model.ts','src/lib/research/dispatch.ts','src/lib/research/v3/request.ts'].includes(target),'UNREGISTERED_ACTUAL_IMPORT');return `runtime:${base}:${target}`;
  }
  const check=(specifier,typeOnly=false)=>{
    if(typeOnly)return;
    if(specifier.startsWith('.')){const resolved=path.posix.normalize(path.posix.join(path.posix.dirname(name),specifier));assert(HARNESS_FILES.includes(resolved),'UNKNOWN_HARNESS_IMPORT:'+specifier);imports.push(resolved);}
    else assert(specifier.startsWith('node:')&&isBuiltin(specifier)||['vitest','vitest/config','typescript'].includes(specifier)||name==='replay-evaluation-v07.mjs'&&specifier==='@next/env','UNREGISTERED_EXTERNAL_HARNESS_IMPORT:'+specifier);
  };
  function walk(node){
    if(ts.isImportDeclaration(node)&&node.moduleSpecifier&&ts.isStringLiteral(node.moduleSpecifier))check(node.moduleSpecifier.text,node.importClause?.isTypeOnly===true);
    if(ts.isExportDeclaration(node)&&node.moduleSpecifier&&ts.isStringLiteral(node.moduleSpecifier))check(node.moduleSpecifier.text,node.isTypeOnly===true);
    if(ts.isCallExpression(node)&&(node.expression.kind===ts.SyntaxKind.ImportKeyword||ts.isIdentifier(node.expression)&&node.expression.text==='require')){assert(node.arguments.length===1&&ts.isStringLiteral(node.arguments[0]),'DYNAMIC_HARNESS_IMPORT_FORBIDDEN');check(node.arguments[0].text);}
    if(ts.isCallExpression(node)&&ts.isPropertyAccessExpression(node.expression)&&['importActual','importMock','doMock'].includes(node.expression.name.text)){assert(name===WORKER&&node.expression.expression.getText(ast)==='vi'&&node.expression.name.text!=='importMock','UNREGISTERED_ACTUAL_IMPORT');const target=actualTarget(node.arguments[0]);assert(node.expression.name.text!=='doMock'||target==='runtime:snapshot:src/lib/ai/provider.ts','BUSINESS_MOCK_FORBIDDEN');imports.push(target);}
    ts.forEachChild(node,walk);
  }
  walk(ast);return [...new Set(imports)].sort();
}
export const INVENTORY_CONCURRENCY=6;
/** Bounded queue, including traversal: at most six before/read/after operations
 * are active by default. Every byte is hashed; metadata is only an additional
 * concurrent-change guard, never a cache key or substitute for content hashing. */
async function boundedQueue(seed,limit,visit){
  const queue=[...seed];let index=0,active=0,failure;
  return new Promise((resolve,reject)=>{function pump(){
    while(!failure&&active<limit&&index<queue.length){const item=queue[index++];active++;Promise.resolve().then(()=>visit(item,child=>queue.push(child))).catch(e=>{failure??=e;}).finally(()=>{active--;pump();});}
    if(active===0&&(failure||index===queue.length)){if(failure)reject(failure);else resolve();}
  }pump();});
}
export async function inventory(root,{excludeCaches=false,concurrency=INVENTORY_CONCURRENCY,hashFile=fileHash,onProgress=()=>{}}={}){
  assert(Number.isInteger(concurrency)&&concurrency>=1&&concurrency<=8,'INVENTORY_CONCURRENCY_INVALID');const files=new Map(),directories=new Map();await regular(root);
  const started=Date.now();onProgress({phase:'inventory',status:'started',concurrency});
  const names=async relative=>(await readdir(path.join(root,relative))).filter(name=>!(excludeCaches&&relative===''&&['.cache','.vite','.vite-temp'].includes(name))).sort();
  await boundedQueue([''],concurrency,async(relative,enqueue)=>{
    if(relative)safeRelative(relative);const file=path.join(root,relative),before=await regular(file);
    if(before.isDirectory()){const children=await names(relative);directories.set(relative,children);for(const name of children)enqueue(relative?relative+'/'+name:name);}
    else{assert(before.isFile(),'RUNTIME_REGULAR_FILE_REQUIRED');const digest=await hashFile(file),after=await regular(file);assert(before.size===after.size&&before.mtimeMs===after.mtimeMs&&before.ctimeMs===after.ctimeMs&&before.ino===after.ino&&before.dev===after.dev,'RUNTIME_FILE_CHANGED_DURING_HASH');files.set(relative,digest);if(files.size%5000===0)onProgress({phase:'inventory',status:'hashing',files:files.size,directories:directories.size,elapsedMs:Date.now()-started});}
  });
  await boundedQueue([...directories],concurrency,async([relative,before])=>{assert((await regular(path.join(root,relative))).isDirectory()&&exact(await names(relative),before),'RUNTIME_DIRECTORY_CHANGED_DURING_HASH');});
  onProgress({phase:'inventory',status:'completed',files:files.size,directories:directories.size,elapsedMs:Date.now()-started});return Object.fromEntries([...files].sort(([a],[b])=>a<b?-1:a>b?1:0));
}
export async function dependencyIdentity(root,{onProgress=()=>{}}={}){
  const modules=path.join(root,'node_modules');const files=await inventory(modules,{excludeCaches:true,onProgress});
  for(const name of ['vitest/vitest.mjs','prisma/build/index.js','@prisma/client/default.js','.prisma/client/index.js','.prisma/client/schema.prisma','@prisma/client/runtime/library.js','openai/package.json','typescript/lib/typescript.js','.package-lock.json'])assert(files[name],'ACTUAL_RUNTIME_DEPENDENCY_MISSING:'+name);
  return {root,mode:'shared_installed_tree_full_content_pinned_not_independent_install',node:process.version,executable:process.execPath,executableSha256:await fileHash(process.execPath),packageSha256:await fileHash(path.join(root,'package.json')),lockSha256:await fileHash(path.join(root,'package-lock.json')),files,filesSha256:sha(JSON.stringify(files)),excludedMutableCaches:['.cache','.vite','.vite-temp']};
}
export function sourcePaths(){return ['src','prisma/migrations','package.json','package-lock.json','tsconfig.json','prisma/schema.prisma'];}
export async function sourceInventory(root){const files={};for(const name of sourcePaths()){const file=path.join(root,name),s=await regular(file);if(s.isDirectory())for(const [relative,pin]of Object.entries(await inventory(file)))files[name+'/'+relative]=pin;else files[name]=await fileHash(file);}return files;}
export async function harnessInventory(scripts){const files={},imports={};for(const name of HARNESS_FILES){const file=path.join(scripts,name);assert((await regular(file)).isFile());const bytes=await readFile(file);files[name]=sha(bytes);imports[name]=inspectHarnessImports(name,bytes.toString('utf8'));}return {files,imports};}
export function validateManifest(manifest,folder){
  assert.equal(manifest.kind,RUNTIME_KIND,'WRONG_RUNTIME_KIND');assert.equal(manifest.runtimeVersion,RUNTIME_VERSION);assert.equal(manifest.folder,path.resolve(folder));assert.equal(manifest.workspaceRoot,manifest.dependencies.root);
  assert(manifest.batch.startsWith(RUNTIME_PREFIX)&&/^[\w-]+$/.test(manifest.batch)&&path.basename(folder)===manifest.batch,'RUNTIME_BATCH_INVALID');assert.equal(path.dirname(folder),path.join(manifest.workspaceRoot,'prisma/backups/verification/bench-v07'));
  runtimeExecutionProfile(manifest);assert(exact(manifest.parameters,PARAMETERS),'RUNTIME_PARAMETERS_CHANGED');validateRegistration(manifest.sourceConfiguration);
  assert(exact(manifest.arms.map(a=>a.caseId),CASES)&&manifest.arms.every(a=>a.directory===a.caseId+'-engine3'&&a.objectiveSha256===sha(objectiveFor(a.caseId))&&a.fixtureSha256===sha(JSON.stringify(FIXTURES[a.caseId]))),'FOUR_FIXED_CASES_REQUIRED');
  assert(exact(Object.keys(manifest.harness.files).sort(),[...HARNESS_FILES].sort()),'RUNTIME_HARNESS_CLOSURE_INCOMPLETE');assert.equal(manifest.owner,OWNER);assert.equal(manifest.privateMaterials,false);assert.equal(manifest.browserSessions,false);
}
export async function runtimePhase(name,operation,onProgress=()=>{}){const started=Date.now();onProgress({phase:name,status:'started'});try{const value=await operation();onProgress({phase:name,status:'completed',elapsedMs:Date.now()-started});return value;}catch(error){error.runtimePhase??=name;onProgress({phase:name,status:'failed',elapsedMs:Date.now()-started});throw error;}}
export async function inspectRuntime(folder,{expectedManifestSha256,onProgress=()=>{}}={}){
  folder=path.resolve(folder);await regular(folder);const file=path.join(folder,'manifest.json');assert((await regular(file)).isFile());const bytes=await readFile(file);if(expectedManifestSha256)assert.equal(sha(bytes),expectedManifestSha256,'RUNTIME_MANIFEST_CHANGED');const manifest=JSON.parse(bytes);validateManifest(manifest,folder);
  const snapshot=path.join(folder,'current-source'),harness=path.join(folder,'harness');assert(exact(await sourceInventory(snapshot),manifest.sourceFiles),'RUNTIME_SNAPSHOT_CHANGED');assert(exact(await inventory(harness),manifest.harness.files),'RUNTIME_HARNESS_FILES_CHANGED');
  const parsed=await harnessInventory(harness);assert(exact(parsed,manifest.harness),'RUNTIME_IMPORT_CLOSURE_CHANGED');await runtimePhase('inspect_dependencies',async()=>{assert(exact(await dependencyIdentity(manifest.workspaceRoot,{onProgress}),manifest.dependencies),'RUNTIME_ACTUAL_DEPENDENCIES_CHANGED');},onProgress);
  return {manifest,manifestSha256:sha(bytes),folder,snapshot,harness,config:path.join(harness,CONFIG),preload:path.join(harness,PRELOAD),worker:path.join(harness,WORKER),credentialRead:false,networkCalls:0,databaseWrites:0};
}
/** Only this one old-worker edge is redirected. Formal app/model imports stay untouched. */
export function workerAdapterResolution(source,importer,harness){
  let from=importer?.split('?')[0];if(from?.startsWith('/@fs/'))from=from.slice(4);if(process.platform==='win32'&&/^\/[A-Za-z]:\//.test(from||''))from=from.slice(1);
  if(!from||path.resolve(from).toLowerCase()!==path.join(harness,WORKER).toLowerCase())return null;
  if(source==='./'+LEGACY_CORE)return path.join(harness,ADAPTER);
  if(source==='./continue-benchmark-v07.mjs')return path.join(harness,TRANSPORT_ADAPTER);
  return null;
}
export const CRITICAL_DEPENDENCIES=Object.freeze(['.package-lock.json','vitest/vitest.mjs','prisma/build/index.js','@prisma/client/default.js','.prisma/client/index.js','.prisma/client/schema.prisma','@prisma/client/runtime/library.js','openai/package.json','openai/core.mjs','typescript/lib/typescript.js']);
/** Full hashing once per process at entry; small exact pins at call boundaries.
 * Final acceptance MUST call finalize() for another complete scan. This does not
 * claim detection of arbitrary same-metadata changes to noncritical files mid-call. */
export function executionVerifier(folder,manifestSha256,{inspect=inspectRuntime,readHash=fileHash}={}){
  let initialized;
  const initial=()=>initialized??=(async()=>{const checked=await inspect(folder,{expectedManifestSha256:manifestSha256}),m=checked.manifest,pins={};
    pins[path.join(folder,'manifest.json')]=manifestSha256;pins[path.join(m.workspaceRoot,'package.json')]=m.dependencies.packageSha256;pins[path.join(m.workspaceRoot,'package-lock.json')]=m.dependencies.lockSha256;
    for(const name of CRITICAL_DEPENDENCIES)if(m.dependencies.files[name])pins[path.join(m.workspaceRoot,'node_modules',name)]=m.dependencies.files[name];
    for(const [name,pin]of Object.entries(m.harness.files))pins[path.join(checked.harness,name)]=pin;
    for(const name of ['src/lib/ai/provider.ts','src/lib/research/model.ts','src/lib/research/dispatch.ts','src/lib/research/v3/request.ts'])if(m.sourceFiles[name])pins[path.join(checked.snapshot,name)]=m.sourceFiles[name];
    return {checked,pins};})();
  return {async boundary(){const cached=await initial();for(const [file,pin]of Object.entries(cached.pins))assert.equal(await readHash(file),pin,'RUNTIME_CRITICAL_BOUNDARY_CHANGED');return cached.checked;},async finalize(){await initial();return inspect(folder,{expectedManifestSha256:manifestSha256});}};
}
