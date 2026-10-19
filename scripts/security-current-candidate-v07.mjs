/** Isolated compatibility candidate. Exact R2 lock only; no dependency solver or research. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {isBuiltin} from 'node:module';
import ts from 'typescript';
import {ROOT,fileHash,treeDigest,writeNew} from './current-agent-acceptance-v07.mjs';
import {rootVerificationEnvironment} from './root-verification-environment-v07.mjs';
import {runVerificationProcess,assertOfficialLockHosts,confirmDependencyResolution,inspectBuildTraces,cacheInventory} from './comparison-v3-install-v07.mjs';
import {assertInstalledLock,inspectBaselineDependencies} from './prepare-baseline-comparison-v07.mjs';
import {inspectClosedProcess} from './research-sealed-process-v07.mjs';

export const PINS=Object.freeze({parentSeal:'0d09be003c8ddec1ce568462dfcf4d43aa5463fae7a578a39fb53062bf1f1a1a',package:'32b5ed128eaaf414133ad868d81382563f6d8db80bf58a44d144cfafb133b2e7',lock:'16900c4b4ee4bef735892e0ce19ef681c721549b52c4887b2db9411878d484e7',preload:'f31a366c5a4cb98f3c0aa743008c0aa79e8320251787c445cac8cf3b0ecd09be',preloadTest:'84387e798c23e281dff25c17139e00bef536b21a38be714f31404fbdffa7777d'});
const self=fileURLToPath(import.meta.url),home=path.join(ROOT,'prisma/backups/verification/security-candidate-20261015-r3'),parent=path.join(ROOT,'prisma/backups/verification/security-candidate-20261015-r2');
const protectedFiles=['package.json','package-lock.json','node_modules/.package-lock.json','next.config.ts','prisma/schema.prisma'];
const configFiles=['tsconfig.json','next.config.ts','next-env.d.ts','vitest.config.ts','eslint.config.mjs','postcss.config.mjs'];
const json=async file=>JSON.parse(await fs.readFile(file,'utf8'));
const exists=async file=>fs.lstat(file).then(()=>true).catch(e=>{if(e.code==='ENOENT')return false;throw e;});
const hash=value=>createHash('sha256').update(value).digest('hex');
const hashMap=async(root,files)=>Object.fromEntries(await Promise.all(files.map(async f=>[f,await fileHash(path.join(root,f))])));
const exact=async file=>{const s=await fs.lstat(file);assert(!s.isSymbolicLink()&&(!s.isFile()||s.nlink===1),'NO_LINKS');assert.equal((await fs.realpath(file)).toLowerCase(),path.resolve(file).toLowerCase(),'PATH_ALIAS');return s;};
export function allowedRelative(relative){assert(typeof relative==='string'&&!relative.includes('\\')&&!path.isAbsolute(relative)&&relative.split('/').every(p=>p&&p!=='.'&&p!=='..'&&!/^\.env(?:\.|$)|^\.?npmrc$|\.db(?:-(?:wal|shm|journal))?$|^(?:node_modules|backups|\.profiles|\.git)$/i.test(p)),'FORBIDDEN_SOURCE_PATH');return relative;}
export function candidateNextConfig(text){assert.equal(text.split('const nextConfig: NextConfig = {').length,2);assert.equal(text.split('  experimental: {').length,2);assert(!text.includes('outputFileTracingRoot:')&&!/\bcpus\s*:/.test(text));return text.replace('const nextConfig: NextConfig = {','const nextConfig: NextConfig = {\n  // Isolated verification only; never copied to the root application.\n  outputFileTracingRoot: process.cwd(),').replace('  experimental: {','  experimental: {\n    cpus: 2,');}
export function argumentsFor(args){
  const [stage,...rest]=args;assert(['prepare','policy-test','install','engines','validate','generate','smoke','typecheck','bound','regression','build','audit-installed','audit-all','seal'].includes(stage),'STAGE_NOT_ALLOWED');
  const result={stage};for(const arg of rest){const m=/^--(source-sha256|attempt|execute-authorized)=(.+)$/.exec(arg);assert(m&&!Object.hasOwn(result,m[1]),'ARGUMENT_NOT_ALLOWED');result[m[1]]=m[2];}
  if(stage==='prepare')assert(/^[a-f0-9]{64}$/.test(result['source-sha256']||'')&&!result['execute-authorized'],'EXPLICIT_SOURCE_PIN_REQUIRED');
  else {assert(!result['source-sha256'],'SOURCE_PIN_ONLY_AT_PREPARE');assert(result['execute-authorized']==='true','EXPLICIT_EXECUTION_AUTHORIZATION_REQUIRED');}
  result.attempt??='r1';assert(/^r[1-9]\d*$/.test(result.attempt),'ATTEMPT_INVALID');return result;
}
export function assertReviewedAudit(current,previous){
  assert(current.auditReportVersion===2&&!current.error&&current.metadata?.vulnerabilities,'VALID_ONLINE_AUDIT_REQUIRED');
  const known=previous.vulnerabilities;
  for(const [name,item]of Object.entries(current.vulnerabilities)){
    assert(known[name],'NEW_AUDIT_PACKAGE_REQUIRES_REVIEW');
    const old=known[name],identity=v=>JSON.stringify(typeof v==='string'?v:{source:v.source,name:v.name,dependency:v.dependency,title:v.title,url:v.url,severity:v.severity,range:v.range});
    assert(item.severity===old.severity&&item.range===old.range,'CHANGED_AUDIT_FINDING_REQUIRES_REVIEW');
    const via=new Set(old.via.map(identity));assert(item.via.every(v=>via.has(identity(v))),'NEW_ADVISORY_REQUIRES_REVIEW');
  }
}
async function parentIntegrity(){
  assert.equal(await fileHash(path.join(parent,'candidate-result.json')),PINS.parentSeal,'R2_SEAL_CHANGED');const seal=await json(path.join(parent,'candidate-result.json'));
  for(const [f,h]of Object.entries(seal.records)){assert(/^[\w.-]+$/.test(f));assert.equal(await fileHash(path.join(parent,'verification',f)),h,'R2_RECORD_CHANGED:'+f);}
  for(const [f,h]of Object.entries(seal.helperSha256)){assert(/^[\w.-]+$/.test(f));assert.equal(await fileHash(path.join(parent,f)),h,'R2_HELPER_CHANGED:'+f);}
  assert.equal(await fileHash(path.join(parent,'app/package.json')),PINS.package);assert.equal(await fileHash(path.join(parent,'app/package-lock.json')),PINS.lock);return seal;
}
// The only computed import lives inside an unused legacy CLI export. It is not
// a capability of this runner: exact bytes and no incoming reference are required.
export const INACTIVE_IMPORT=Object.freeze({file:'comparison-v3-install-v07.mjs',fileSha256:'0675c54a933fdbf31431aa1ffd05c8044924c638738c785206b5896ca21a5498',functionName:'launchV3Install',functionSha256:'79bc64346c8722b0061bcabb27bd2ae73f139973803f857ca1a466f72ecc341d',expressionSha256:'07759edcd48e1bbc529fbf76bbfa06cc39f828a8a7831bf4f92841ce1c2c8a61'});
export function helperRuntimeImports(file,text){
  const ast=ts.createSourceFile(file,text,ts.ScriptTarget.Latest,true),specifiers=[];
  assert(!ast.parseDiagnostics.length,'HELPER_PARSE_FAILED');
  const registered=path.resolve(file)===path.join(ROOT,'scripts',INACTIVE_IMPORT.file)&&hash(text)===INACTIVE_IMPORT.fileSha256;
  const check=specifier=>{assert(specifier.startsWith('.')||isBuiltin(specifier)||['typescript','dotenv'].includes(specifier),'HELPER_EXTERNAL_IMPORT_UNREGISTERED');specifiers.push(specifier);};
  function walk(node){
    if(!registered&&ts.isIdentifier(node)&&node.text===INACTIVE_IMPORT.functionName)throw Error('INACTIVE_HELPER_REFERENCE_FORBIDDEN');
    if(ts.isImportDeclaration(node)&&!node.importClause?.isTypeOnly&&ts.isStringLiteral(node.moduleSpecifier)){
      if(path.basename(node.moduleSpecifier.text)===INACTIVE_IMPORT.file)assert(node.importClause?.namedBindings&&ts.isNamedImports(node.importClause.namedBindings)&&!node.importClause.name,'INACTIVE_MODULE_NAMESPACE_FORBIDDEN');
      check(node.moduleSpecifier.text);
    }
    if(ts.isExportDeclaration(node)&&!node.isTypeOnly&&node.moduleSpecifier&&ts.isStringLiteral(node.moduleSpecifier)){assert(path.basename(node.moduleSpecifier.text)!==INACTIVE_IMPORT.file,'INACTIVE_MODULE_REEXPORT_FORBIDDEN');check(node.moduleSpecifier.text);}
    if(ts.isCallExpression(node)&&(node.expression.kind===ts.SyntaxKind.ImportKeyword||ts.isIdentifier(node.expression)&&node.expression.text==='require')){
      if(node.arguments.length===1&&ts.isStringLiteral(node.arguments[0])){assert(path.basename(node.arguments[0].text)!==INACTIVE_IMPORT.file,'INACTIVE_MODULE_DYNAMIC_FORBIDDEN');check(node.arguments[0].text);}
      else {
        let owner=node.parent;while(owner&&!ts.isFunctionLike(owner))owner=owner.parent;
        assert(registered&&node.expression.kind===ts.SyntaxKind.ImportKeyword&&owner&&ts.isFunctionDeclaration(owner)&&owner.name?.text===INACTIVE_IMPORT.functionName&&hash(owner.getText(ast))===INACTIVE_IMPORT.functionSha256&&hash(node.getText(ast))===INACTIVE_IMPORT.expressionSha256,'HELPER_COMPUTED_IMPORT_FORBIDDEN');
      }
    }
    ts.forEachChild(node,walk);
  }
  walk(ast);return [...new Set(specifiers.filter(s=>s.startsWith('.')))];
}
async function helperClosure(file=self,seen=new Map()){
  if(seen.has(file))return seen;const text=await fs.readFile(file,'utf8');seen.set(file,hash(text));
  for(const specifier of helperRuntimeImports(file,text)){let dep=path.resolve(path.dirname(file),specifier);assert(dep.startsWith(path.join(ROOT,'scripts')+path.sep),'HELPER_OUTSIDE_SCRIPTS');if(!path.extname(dep)){const matches=[];for(const suffix of ['.mjs','.cjs','.js','.ts'])if(await exists(dep+suffix))matches.push(dep+suffix);assert.equal(matches.length,1,'HELPER_EXTENSION_RESOLUTION_AMBIGUOUS');dep=matches[0];}await helperClosure(dep,seen);}return seen;
}
async function copyTree(source,destination,relative,files){
  allowedRelative(relative);const input=path.join(source,relative),output=path.join(destination,relative),s=await exact(input);
  if(s.isDirectory()){await fs.mkdir(output,{recursive:true});for(const item of (await fs.readdir(input)).sort())await copyTree(source,destination,relative+'/'+item,files);}
  else {assert(s.isFile(),'REGULAR_FILE_REQUIRED');await fs.mkdir(path.dirname(output),{recursive:true});const before=await fileHash(input);await fs.copyFile(input,output,1);assert.equal(await fileHash(input),before);assert.equal(await fileHash(output),before);files[relative]=before;}
}
export async function prepareCandidate(sourceSha256){
  assert(/^[a-f0-9]{64}$/.test(sourceSha256));assert(!await exists(home),'FRESH_CANDIDATE_REQUIRED');await parentIntegrity();assert.equal(await treeDigest(ROOT),sourceSha256,'APPROVED_SOURCE_CHANGED');
  const protectedRoot=await hashMap(ROOT,protectedFiles),helpers=Object.fromEntries(await helperClosure());helpers[path.join(ROOT,'scripts/root-verification-preload-v07.cjs')]=await fileHash(path.join(ROOT,'scripts/root-verification-preload-v07.cjs'));
  await fs.mkdir(home);const app=path.join(home,'app');await fs.mkdir(app);await fs.mkdir(path.join(home,'verification'));await fs.mkdir(path.join(home,'sandboxes'));const sourceFiles={};
  for(const item of ['src','public','prisma/migrations','prisma/schema.prisma',...configFiles])await copyTree(ROOT,app,item,sourceFiles);
  for(const [name,pin]of [['package.json',PINS.package],['package-lock.json',PINS.lock]]){await fs.copyFile(path.join(parent,'app',name),path.join(app,name),1);assert.equal(await fileHash(path.join(app,name)),pin);sourceFiles[name]=pin;}
  // Mechanical verification-only configuration, recorded separately from copied bytes.
  await fs.writeFile(path.join(app,'next.config.ts'),candidateNextConfig(await fs.readFile(path.join(app,'next.config.ts'),'utf8')));
  await fs.writeFile(path.join(app,'security-regression.config.ts'),'import original from "./vitest.config";\nexport default {...original,envDir:false,test:{...original.test,maxWorkers:2}};\n',{flag:'wx'});
  for(const [name,pin]of [['install-preload.cjs',PINS.preload],['install-preload.test.mjs',PINS.preloadTest]]){await fs.copyFile(path.join(parent,name),path.join(home,name),1);assert.equal(await fileHash(path.join(home,name)),pin);}
  const snapshot={kind:'current_source_exact_security_lock_candidate_v1',createdAt:new Date().toISOString(),root:ROOT,home,parent,sourceSha256,migrationsSha256:await treeDigest(ROOT,'prisma/migrations'),protectedRoot,sourceFiles,helpers,inactiveComputedImport:INACTIVE_IMPORT,parentSealSha256:PINS.parentSeal,packageSha256:PINS.package,lockSha256:PINS.lock,npmCliSha256:await fileHash(path.join(path.dirname(process.execPath),'node_modules/npm/bin/npm-cli.js')),candidateConfigSha256:await fileHash(path.join(app,'next.config.ts')),testConfigSha256:await fileHash(path.join(app,'security-regression.config.ts')),workers:2,solverPermitted:false,sourceCredentialsCopied:false,sourceDatabaseCopied:false,rootDependenciesModified:false};
  assert.equal(await treeDigest(app),sourceSha256);assert.equal(await treeDigest(ROOT),sourceSha256);assert.deepEqual(await hashMap(ROOT,protectedFiles),protectedRoot);await parentIntegrity();await writeNew(path.join(home,'source-copy.json'),snapshot);return {home,sourceSha256,files:Object.keys(sourceFiles).length,snapshotSha256:await fileHash(path.join(home,'source-copy.json'))};
}
async function integrity(snapshot){
  assert.equal(snapshot.home,home);assert.equal(snapshot.root,ROOT);assert.equal(snapshot.parent,parent);await parentIntegrity();assert.deepEqual(await hashMap(ROOT,protectedFiles),snapshot.protectedRoot,'ROOT_PROTECTED_FILES_CHANGED');
  const app=path.join(home,'app');assert.equal(await treeDigest(app),snapshot.sourceSha256);assert.equal(await treeDigest(app,'prisma/migrations'),snapshot.migrationsSha256);
  for(const [file,pin]of Object.entries(snapshot.sourceFiles))if(file!=='next.config.ts')assert.equal(await fileHash(path.join(app,file)),pin,'COPIED_INPUT_CHANGED:'+file);
  assert.equal(await fileHash(path.join(app,'next.config.ts')),snapshot.candidateConfigSha256);assert.equal(await fileHash(path.join(app,'security-regression.config.ts')),snapshot.testConfigSha256);
  for(const [file,pin]of Object.entries(snapshot.helpers))assert.equal(await fileHash(file),pin,'RUNNER_HELPER_CHANGED:'+file);
  for(const [name,pin]of [['install-preload.cjs',PINS.preload],['install-preload.test.mjs',PINS.preloadTest]])assert.equal(await fileHash(path.join(home,name)),pin);
  for(const folder of [app,path.join(app,'prisma')])assert(!(await fs.readdir(folder)).some(n=>/^\.env(?:\.|$)|^\.npmrc$|\.db(?:-(?:wal|shm|journal))?$/i.test(n)),'CANDIDATE_PRIVATE_STATE_FORBIDDEN');
  assertOfficialLockHosts(await json(path.join(app,'package-lock.json')));
}
export function commandFor(stage,{app,home,out,attempt,npm}){
  const common=['--registry=https://registry.npmjs.org','--offline=false','--proxy=null','--https-proxy=null','--fetch-retries=1','--fetch-timeout=120000'];const command={name:stage,network:'checks',timeoutMs:300000};
  if(stage==='policy-test')command.args=['--test','--test-isolation=none',path.join(home,'install-preload.test.mjs')];
  if(stage==='install')Object.assign(command,{network:'npm',timeoutMs:900000,args:[npm,'ci','--ignore-scripts','--no-audit','--no-fund',...common,'--prefer-offline','--maxsockets=2']});
  if(stage==='engines')Object.assign(command,{network:'engines',args:[path.join(app,'node_modules/@prisma/engines/scripts/postinstall.js')]});
  if(stage==='generate'||stage==='validate')command.args=[path.join(app,'node_modules/prisma/build/index.js'),stage,'--schema',path.join(app,'prisma/schema.prisma')];
  if(stage==='smoke')command.args=['--input-type=module','-e',`import assert from 'node:assert/strict';import sharp from 'sharp';import {PrismaClient} from '@prisma/client';import {createRequire} from 'node:module';import path from 'node:path';const r=createRequire(path.join(process.cwd(),'package.json'));for(const n of ['sharp','next','undici','source-map-js','@prisma/client'])assert(r.resolve(n).toLowerCase().startsWith(process.cwd().toLowerCase()+path.sep));const b=await sharp(Buffer.from('<svg width="7" height="9"><rect width="7" height="9" fill="blue"/></svg>')).png().toBuffer();const m=await sharp(b).metadata();assert.equal(m.width,7);assert.equal(m.height,9);const client=new PrismaClient();await client.$disconnect();console.log(JSON.stringify({sharp:sharp.versions,prismaClientConstructed:true,databaseConnected:false,imageDimensions:[m.width,m.height]}));`];
  if(stage==='typecheck')command.args=[path.join(app,'node_modules/typescript/bin/tsc'),'--noEmit','--pretty','false'];
  if(['bound','regression'].includes(stage))Object.assign(command,{timeoutMs:900000,report:path.join(out,stage+'-'+attempt+'.tests.json'),args:[path.join(app,'node_modules/vitest/vitest.mjs'),'run',...(stage==='bound'?['src/lib/research/v3/bound-']:[]),'--config','security-regression.config.ts','--maxWorkers=2','--reporter=json','--outputFile='+path.join(out,stage+'-'+attempt+'.tests.json')]});
  if(stage==='build')Object.assign(command,{network:'build',timeoutMs:900000,args:[path.join(app,'node_modules/next/dist/bin/next'),'build']});
  if(['audit-installed','audit-all'].includes(stage))Object.assign(command,{network:'npm',args:[npm,'audit',...(stage==='audit-installed'?['--omit=dev']:[]),'--json',...common]});
  assert(command.args,'NO_COMMAND_FOR_STAGE');return command;
}
async function copyCache(sandbox,out,id){
  const row=await json(path.join(parent,'verification/install-r1.raw.json'));assert(row.exitCode===0&&!row.signal&&!row.timedOut&&!row.spawnError);const closed=await inspectClosedProcess(row.pid,row.finishedAt);
  const from=path.join(parent,'sandboxes/install-r1/npm-cache/_cacache'),to=path.join(sandbox,'npm-cache/_cacache'),before=await cacheInventory(from);await fs.mkdir(to);
  for(const item of before.files){const input=path.join(from,item.path),output=path.join(to,item.path);assert.equal(await fileHash(input),item.sha256);await fs.mkdir(path.dirname(output),{recursive:true});await fs.copyFile(input,output,1);assert.equal(await fileHash(output),item.sha256);}
  const copied=await cacheInventory(to);assert.equal(copied.inventorySha256,before.inventorySha256);assert.equal((await cacheInventory(from)).inventorySha256,before.inventorySha256);await parentIntegrity();await inspectClosedProcess(row.pid,row.finishedAt);
  await writeNew(path.join(out,id+'.cache-copy.json'),{source:from,destination:to,closedProcess:closed,parentSealSha256:PINS.parentSeal,sourceUnchanged:true,installedTreeCopied:false,sharedWritableCache:false,...copied});
}
export async function executeStage(options){
  const {stage,attempt}=options,snapshot=await json(path.join(home,'source-copy.json')),app=path.join(home,'app'),out=path.join(home,'verification'),npm=path.join(path.dirname(process.execPath),'node_modules/npm/bin/npm-cli.js');await integrity(snapshot);assert.equal(await fileHash(npm),snapshot.npmCliSha256);assert(!await exists(path.join(home,'candidate-result.json')),'SEALED_CANDIDATE_IS_READ_ONLY');
  const id=stage+'-'+attempt,lock=path.join(home,'.active-stage');assert(!await exists(path.join(home,'sandboxes',id))&&!(await fs.readdir(out)).some(f=>f.startsWith(id+'.')),'NEW_ATTEMPT_REQUIRED');await fs.mkdir(lock);await writeNew(path.join(lock,'owner.json'),{pid:process.pid,id,at:new Date().toISOString()});let row=null,spawnAttempted=false;
  try{
    const command=commandFor(stage,{app,home,out,attempt,npm}),sandbox=path.join(home,'sandboxes',id);await fs.mkdir(sandbox);for(const dir of ['home','appdata','localappdata','tmp','npm-cache'])await fs.mkdir(path.join(sandbox,dir));for(const file of ['empty.npmrc','empty-global.npmrc'])await fs.writeFile(path.join(sandbox,file),'',{flag:'wx'});
    if(stage==='install'){assert(!await exists(path.join(app,'node_modules')),'OWN_INSTALL_FRESH_ONLY');await copyCache(sandbox,out,id);}
    const prepared=rootVerificationEnvironment({root:app,sandbox,phase:command.network,nodeEnv:stage==='build'?'production':'test'}),env=prepared.env;env.NUMBER_OF_PROCESSORS='2';env.UV_THREADPOOL_SIZE='2';env.RAYON_NUM_THREADS='2';
    if(stage==='install')env.NODE_OPTIONS='--require='+JSON.stringify(path.join(home,'install-preload.cjs').replaceAll('\\','/'));
    if(!['policy-test','install','engines','audit-installed','audit-all'].includes(stage)){env.PRISMA_SCHEMA_ENGINE_BINARY=path.join(app,'node_modules/@prisma/engines/schema-engine-windows.exe');env.PRISMA_QUERY_ENGINE_LIBRARY=path.join(app,'node_modules/@prisma/engines/query_engine-windows.dll.node');}
    await writeNew(path.join(out,id+'.environment.json'),{...prepared.diagnostic,workers:2,sourceSha256:snapshot.sourceSha256,packageSha256:PINS.package,lockSha256:PINS.lock,runnerSha256:await fileHash(self),npmCliSha256:snapshot.npmCliSha256});
    spawnAttempted=true;row=await runVerificationProcess({source:app,command,env,logFile:env.N2C_ROOT_VERIFY_LOG});await writeNew(path.join(out,id+'.raw.json'),row);await integrity(snapshot);
    assert.equal(await exists(path.join(sandbox,'schema-only-do-not-create.db')),false,'UNEXPECTED_DATABASE_CREATED');assert(!row.signal&&!row.timedOut&&!row.spawnError&&!row.outputLimitExceeded&&!row.networkLogReadError,'EXECUTION_FAILED');assert(row.networkEvents.every(e=>e.permitted!==false&&e.unchanged!==false),'NETWORK_OR_ENVIRONMENT_POLICY_FAILED');
    const allowedExit=stage==='audit-all'?[0,1]:[0];assert(allowedExit.includes(row.exitCode),'CHECK_FAILED:'+id);
    let details={};if(stage==='install'){assertInstalledLock(await json(path.join(app,'package-lock.json')),await json(path.join(app,'node_modules/.package-lock.json')));await confirmDependencyResolution(app);details.installedLockSha256=await fileHash(path.join(app,'node_modules/.package-lock.json'));}
    if(stage==='smoke')await confirmDependencyResolution(app);
    if(command.report){const tests=await json(command.report);assert(tests.success&&tests.numFailedTests===0&&tests.numPassedTests>=(stage==='bound'?8:1000));details.tests={passed:tests.numPassedTests,skipped:tests.numPendingTests,failed:tests.numFailedTests,total:tests.numTotalTests};}
    if(stage==='build'){const traces=await inspectBuildTraces(app);await writeNew(path.join(out,id+'.traces.json'),traces);assert(traces.passed,'BUILD_TRACE_ISOLATION_FAILED');details.traces={files:traces.traceFiles,references:traces.entries};}
    if(stage.startsWith('audit-')){const audit=JSON.parse(row.stdout);assert(audit.auditReportVersion===2&&!audit.error&&audit.metadata?.vulnerabilities);details.audit=audit.metadata.vulnerabilities;details.noVulnerabilities=audit.metadata.vulnerabilities.total===0;assert.equal(row.exitCode,details.noVulnerabilities?0:1,'AUDIT_EXIT_INCONSISTENT');if(stage==='audit-installed')assert(details.noVulnerabilities,'PRODUCTION_VULNERABILITIES_REMAIN');else {const previous=JSON.parse((await json(path.join(parent,'verification/audit-all-r1.raw.json'))).stdout);assertReviewedAudit(audit,previous);details.remainingFindings=Object.keys(audit.vulnerabilities);details.securityAcceptance=false;}}
    await writeNew(path.join(out,id+'.passed.json'),{passed:true,meaning:stage==='audit-all'?'Online audit completed; findings remain, not security acceptance':'Engineering stage passed',rawSha256:await fileHash(path.join(out,id+'.raw.json')),sourceSha256:snapshot.sourceSha256,rootIntegrityVerified:true,packageSha256:PINS.package,lockSha256:PINS.lock,researchCalls:0,...details});return {id,passed:true,...details};
  }catch(error){await writeNew(path.join(out,id+'.failure.json'),{at:new Date().toISOString(),code:error.code||null,message:String(error.message),rawPreserved:!!row});throw error;}
  finally{const owner=await json(path.join(lock,'owner.json'));assert(owner.pid===process.pid&&owner.id===id,'LOCK_OWNERSHIP_CHANGED');if(!spawnAttempted||(row&&!row.signal&&!row.timedOut&&!row.outputLimitExceeded))await fs.rename(lock,path.join(out,id+'.released-lock'));}
}
async function sealCandidate(){
  const snapshot=await json(path.join(home,'source-copy.json'));await integrity(snapshot);assert(!await exists(path.join(home,'.active-stage')));const stages=['policy-test','install','engines','validate','generate','smoke','typecheck','bound','regression','build','audit-installed','audit-all'],checks={};
  for(const stage of stages){const files=(await fs.readdir(path.join(home,'verification'))).filter(f=>new RegExp('^'+stage+'-r[1-9]\\d*\\.passed\\.json$').test(f));assert(files.length===1,'ONE_SUCCESS_REQUIRED:'+stage);const record=await json(path.join(home,'verification',files[0]));assert(record.passed&&record.sourceSha256===snapshot.sourceSha256&&record.packageSha256===PINS.package&&record.lockSha256===PINS.lock);assert.equal(await fileHash(path.join(home,'verification',files[0].replace('.passed.json','.raw.json'))),record.rawSha256);checks[stage]={record:files[0],sha256:await fileHash(path.join(home,'verification',files[0])),...record};}
  const records=await hashMap(path.join(home,'verification'),(await fs.readdir(path.join(home,'verification'))).filter(f=>/\.(?:json|jsonl)$/.test(f))),dependencies=await inspectBaselineDependencies(path.join(home,'app'),ROOT);
  const result={kind:'current_source_exact_security_lock_verified_v1',finishedAt:new Date().toISOString(),sourceSha256:snapshot.sourceSha256,packageSha256:PINS.package,lockSha256:PINS.lock,parentSealSha256:PINS.parentSeal,sourceCopySha256:await fileHash(path.join(home,'source-copy.json')),currentBoundImplementationEngineeringVerified:true,rootDependenciesUpgraded:false,overallSecurityAccepted:false,qualityAcceptance:false,rootIntegrityVerified:true,researchCalls:0,workers:2,records,checks,dependencies,limitations:['Full audit findings remain explicitly recorded.','No root integration performed; in-flight frozen runs are untouched.','No model or source calls; engineering compatibility is not research-quality acceptance.','Historical research materials are intentionally absent; archive-dependent tests may skip.']};await writeNew(path.join(home,'candidate-result.json'),result);return {sealed:true,home,sha256:await fileHash(path.join(home,'candidate-result.json'))};
}
if(process.argv[1]&&path.resolve(process.argv[1])===self){try{const args=argumentsFor(process.argv.slice(2));console.log(JSON.stringify(args.stage==='prepare'?await prepareCandidate(args['source-sha256']):args.stage==='seal'?await sealCandidate():await executeStage(args)));}catch(error){console.error(JSON.stringify({error:error.message,code:error.code||null}));process.exitCode=1;}}
