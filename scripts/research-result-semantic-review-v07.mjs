/** One append-only semantic-review runner for registered completed result kinds.
 * Reuses the existing unit builder, validator, physical-call slots and gateway
 * retry policy. It never resumes research, corrects reports or writes a DB. */
import assert from 'node:assert/strict';
import {mkdir,readFile,readdir,rename,writeFile,lstat,realpath} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {isBuiltin} from 'node:module';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {isDeepStrictEqual as equal} from 'node:util';
import ts from 'typescript';
import {ROOT,TARGET,assertNoSecrets} from './current-agent-acceptance-v07.mjs';
import {parseCredentials,assertNoSecret} from './gateway-report-review-v07.mjs';
import {executeUnit,summarizeUsage,decodeReview} from './gateway-chunked-review-v07.mjs';
import {shouldRetry} from './gateway-retry-transport-v07.mjs';
import {INDEPENDENT_RETRY_POLICY,independentGatewayRequest,semanticSummary,reviewExitCode,safeFailure} from './current-agent-semantic-review-v07.mjs';
import {buildResultReviewUnits,validateIndependentUnitReview,RESULT_BATCHED_UNIT_PROTOCOL,RESULT_UNIT_PROTOCOL} from './research-result-semantic-contract-v07.mjs';
import {digest,createRecoveryDAG} from './research-recovery-dag-v07.mjs';
import {readSealedResult,validateResultSource,RESULT_HOME} from './research-result-reader-v07.mjs';

export const RESULT_REVIEW_PROTOCOL='sealed-public-result-semantic-review-v1';
export const REVISION_REVIEW_PROTOCOL='sealed-revision-action-semantic-review-v1';
const ENTRY=path.basename(fileURLToPath(import.meta.url)),READER='research-result-reader-v07.mjs';
const bytes=v=>Buffer.from(JSON.stringify(v,null,2)+'\n');
const save=(f,v)=>writeFile(f,bytes(v),{flag:'wx'});
const json=async f=>JSON.parse(await readFile(f,'utf8'));
const exists=f=>lstat(f).then(()=>true).catch(e=>{if(e.code==='ENOENT')return false;throw e;});
const inside=(root,file)=>{const r=path.relative(root,file);return r!==''&&r!=='..'&&!r.startsWith('..'+path.sep)&&!path.isAbsolute(r);};
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
async function exactFile(file){const s=await lstat(file);assert(s.isFile()&&!s.isSymbolicLink()&&s.nlink===1&&(await realpath(file)).toLowerCase()===path.resolve(file).toLowerCase(),'REVIEW_PATH_ALIAS');return readFile(file);}
async function destinationFor(workspaceRoot,batch){assert(/^result-semantic-[a-z0-9][a-z0-9-]{0,79}$/.test(batch),'REVIEW_BATCH_INVALID');const home=path.join(workspaceRoot,RESULT_HOME);assert((await realpath(home)).toLowerCase()===path.resolve(home).toLowerCase(),'REVIEW_HOME_ALIAS');return path.join(home,batch);}
const relative=(root,file)=>path.relative(root,file).replaceAll('\\','/');

/** Pin the transitive local script graph, not a hand-maintained per-case list.
 * Only literal imports are supported. The runner has no plugin/script hook. */
export async function reviewDependencies(workspaceRoot=ROOT,{internalProtocol}={}){
  assert(internalProtocol===undefined||internalProtocol===REVISION_REVIEW_PROTOCOL,'REVIEW_INTERNAL_PROTOCOL');
  const scripts=path.join(workspaceRoot,'scripts'),pending=[ENTRY,READER,...(internalProtocol?['research-revision-result-reader-v07.mjs','research-revision-result-review-v07.mjs']:[])],files={},packages=new Set();
  while(pending.length){const name=pending.pop();if(Object.hasOwn(files,name))continue;
    const file=path.resolve(scripts,name);assert(inside(scripts,file),'REVIEW_IMPORT_OUTSIDE_SCRIPTS');const data=await exactFile(file);files[relative(workspaceRoot,file)]=digest(data);
    // Track by relative filename separately because the public pins include scripts/.
    files[name]=files[relative(workspaceRoot,file)];
    const ast=ts.createSourceFile(file,data.toString('utf8'),ts.ScriptTarget.Latest,true);const edges=[];
    function walk(node){if((ts.isImportDeclaration(node)||ts.isExportDeclaration(node))&&node.moduleSpecifier){assert(ts.isStringLiteral(node.moduleSpecifier),'REVIEW_NONLITERAL_IMPORT');edges.push(node.moduleSpecifier.text);}
      if(ts.isCallExpression(node)&&node.expression.kind===ts.SyntaxKind.ImportKeyword){assert(node.arguments.length===1&&ts.isStringLiteral(node.arguments[0]),'REVIEW_COMPUTED_IMPORT');edges.push(node.arguments[0].text);}
      ts.forEachChild(node,walk);
    }walk(ast);
    for(const edge of edges){if(isBuiltin(edge))continue;if(edge.startsWith('.')){const next=path.resolve(path.dirname(file),edge);assert(inside(scripts,next)&&/\.(?:mjs|cjs|ts)$/.test(next),'REVIEW_IMPORT_OUTSIDE_SCRIPTS');pending.push(relative(scripts,next));}else{assert(['openai','typescript'].includes(edge),'REVIEW_PACKAGE_NOT_REGISTERED');packages.add(edge);}}
  }
  for(const key of Object.keys(files))if(!key.startsWith('scripts/'))delete files[key];
  for(const file of ['package.json','package-lock.json',...([...packages].flatMap(p=>p==='typescript'?['node_modules/typescript/package.json','node_modules/typescript/lib/typescript.js']:['node_modules/openai/package.json','node_modules/openai/index.mjs','node_modules/openai/error.mjs']))])files[file]=digest(await exactFile(path.join(workspaceRoot,file)));
  return {node:process.version,executable:process.execPath,executableSha256:digest(await exactFile(process.execPath)),files:Object.fromEntries(Object.entries(files).sort(([a],[b])=>a.localeCompare(b))),modelTransport:'existing_native_fetch_gateway_no_new_sdk_or_retry_layer'};
}
function selectionFor(units,ids){const all=units.map(u=>u.id);assert(ids===undefined||Array.isArray(ids)&&ids.length&&new Set(ids).size===ids.length&&ids.every(id=>all.includes(id)),'REVIEW_SELECTION_INVALID');const selected=ids?units.filter(u=>ids.includes(u.id)):units;return {units:selected,selection:{mode:ids?'explicit':'all',selectedUnitIds:selected.map(u=>u.id),omittedUnitIds:all.filter(id=>!selected.some(u=>u.id===id)),totalUnits:all.length}};}
function internalContract(c){if(c===undefined)return;assert(c.protocol===REVISION_REVIEW_PROTOCOL&&['validateSource','build','boundary'].every(k=>typeof c[k]==='function'),'REVIEW_INTERNAL_PROTOCOL');return c;}
export async function prepareResultReview({source,batch,unitIds,workspaceRoot=ROOT},{reader=readSealedResult,dependencies=reviewDependencies,sourceContract}={}){
  const c=internalContract(sourceContract);if(c)c.validateSource(source);
  const input=await reader(source,{workspaceRoot}),built=c?c.build(input.packet,input.reviewContract):buildResultReviewUnits(input.packet,{partitionProtocol:RESULT_BATCHED_UNIT_PROTOCOL}),selected=selectionFor(built.units,unitIds),destination=await destinationFor(workspaceRoot,batch);
  const manifest={protocol:c?c.protocol:RESULT_REVIEW_PROTOCOL,...(c?{internalSourceContract:input.reviewContract}:{}),batch,preparedAt:new Date().toISOString(),source,sourceIdentity:input.identity,sourceProof:input.proof,sourcePins:input.sourcePins,packetSha256:input.packetSha256,packetFileSha256:digest(bytes(input.packet)),target:TARGET,dependencies:await dependencies(workspaceRoot),retryPolicy:INDEPENDENT_RETRY_POLICY,unitManifest:built.manifest,selection:selected.selection,units:selected.units.map(u=>({id:u.id,sha256:u.sha256,bytes:u.bytes.length})),qualityAcceptance:false,humanReview:'not_performed',reportWriteback:false,fullAgentAcceptance:false,crossUnitSynthesis:'not_performed',scope:c?'Independent partial semantic review of one sealed native revision action, exact report and all delivered artifact fields. Private synthetic material remains explicitly private and fictional; no collection, action execution, human approval or fair three-engine comparison.':'Independent partial semantic review of one sealed public result. No new collection, source access, corrected report, human approval or fair three-engine comparison; same-material remains a separate lane.'};
  assertNoSecrets(bytes(manifest),[]);await mkdir(destination);await save(path.join(destination,'packet.json'),input.packet);
  for(const unit of selected.units){const dir=path.join(destination,unit.id);await mkdir(dir);await writeFile(path.join(dir,'request.json'),unit.bytes,{flag:'wx'});}
  await save(path.join(destination,'manifest.json'),manifest);return {destination,manifest,manifestSha256:digest(bytes(manifest)),networkCalls:0};
}
export async function verifyResultReview({batch,manifestSha256,workspaceRoot=ROOT},{reader=readSealedResult,dependencies=reviewDependencies,full=true,sourceContract}={}){
  const c=internalContract(sourceContract);
  assert(hex(manifestSha256),'REVIEW_EXPECTED_MANIFEST_REQUIRED');const destination=await destinationFor(workspaceRoot,batch),manifestBytes=await exactFile(path.join(destination,'manifest.json'));assert.equal(digest(manifestBytes),manifestSha256,'REVIEW_MANIFEST_CHANGED');const m=JSON.parse(manifestBytes);
  assert(m.protocol===(c?c.protocol:RESULT_REVIEW_PROTOCOL)&&m.batch===batch&&equal(m.target,TARGET)&&equal(m.retryPolicy,INDEPENDENT_RETRY_POLICY)&&m.qualityAcceptance===false&&m.fullAgentAcceptance===false&&m.humanReview==='not_performed'&&m.reportWriteback===false,'REVIEW_MANIFEST_SCOPE');if(c)c.validateSource(m.source);else{assert(!Object.hasOwn(m,'internalSourceContract'),'REVIEW_PUBLIC_CONTRACT_ONLY');validateResultSource(m.source);}
  assert(equal(m.dependencies,await dependencies(workspaceRoot)),'REVIEW_DEPENDENCIES_CHANGED');const packetBytes=await exactFile(path.join(destination,'packet.json')),packet=JSON.parse(packetBytes);assert.equal(digest(packetBytes),m.packetFileSha256,'REVIEW_PACKET_CHANGED');assert.equal(digest(JSON.stringify(packet)),m.packetSha256,'REVIEW_PACKET_CHANGED');
  if(full){const input=await reader(m.source,{workspaceRoot});assert(equal(input.identity,m.sourceIdentity)&&equal(input.proof,m.sourceProof)&&equal(input.sourcePins,m.sourcePins)&&equal(input.packet,packet)&&(!c||equal(input.reviewContract,m.internalSourceContract)),'REVIEW_SOURCE_CHANGED');}
  else{
    const home=path.join(workspaceRoot,RESULT_HOME),dag=createRecoveryDAG({boundary:home});for(const [file,pin]of Object.entries(m.sourcePins)){assert(typeof file==='string'&&file.startsWith(RESULT_HOME+'/')&&!file.split('/').some(p=>p==='..'||p.startsWith('.env'))&&hex(pin),'REVIEW_SOURCE_PIN_SCOPE');assert.equal((await dag.blob(path.join(workspaceRoot,file))).sha256,pin,'REVIEW_SOURCE_CHANGED');}
    if(c)dag.assertAtSeal(()=>c.boundary(m,{workspaceRoot}));else{const folder=path.join(home,m.source.batch),lock=m.source.kind==='same-material'?path.join(folder,'.active-execution'):path.join(folder,m.source.caseId+'-engine3','.active-execution');dag.assertAtSeal(async()=>assert(!await exists(lock),'REVIEW_SOURCE_REACTIVATED'));}await dag.seal();
  }
  const built=c?c.build(packet,m.internalSourceContract):buildResultReviewUnits(packet,{partitionProtocol:m.unitManifest?.protocol===RESULT_BATCHED_UNIT_PROTOCOL?RESULT_BATCHED_UNIT_PROTOCOL:RESULT_UNIT_PROTOCOL});assert(['all','explicit'].includes(m.selection?.mode),'REVIEW_SELECTION_CHANGED');const selected=selectionFor(built.units,m.selection.mode==='explicit'?m.selection.selectedUnitIds:undefined);assert(equal(m.unitManifest,built.manifest)&&equal(m.selection,selected.selection)&&equal(m.units,selected.units.map(u=>({id:u.id,sha256:u.sha256,bytes:u.bytes.length}))),'REVIEW_UNITS_CHANGED');
  for(const unit of selected.units)assert((await exactFile(path.join(destination,unit.id,'request.json'))).equals(unit.bytes),'REVIEW_REQUEST_CHANGED');
  return {destination,manifest:m,manifestSha256,packet,units:selected.units};
}
export async function assertReviewCallsClosed(destination,units){
  const attempts=[];
  for(const unit of units){
    const dir=path.join(destination,unit.id),files=await readdir(dir),requestBytes=await exactFile(path.join(dir,'request.json')),requestSha256=digest(requestBytes);
    assert(unit.sha256===requestSha256,'REVIEW_LEDGER_REQUEST_CHANGED');
    assert(files.every(n=>n==='request.json'||n==='result.json'||/^attempt-[1-3]\.(?:start|headers|response|result)\.json$/.test(n)),'REVIEW_LEDGER_UNKNOWN_FILE');
    const starts=files.filter(n=>/^attempt-[1-3]\.start\.json$/.test(n)).sort();let last;
    for(const file of files.filter(n=>/^attempt-/.test(n)))assert(files.includes(file.replace(/\.(?:headers|response|result)\.json$/,'.start.json')),'REVIEW_ORPHAN_ATTEMPT_ARTIFACT');
    for(const [index,name]of starts.entries()){
      const attempt=index+1,prefix='attempt-'+attempt;assert.equal(name,prefix+'.start.json','REVIEW_LEDGER_SLOT_GAP');assert(files.includes(prefix+'.result.json'),'REVIEW_UNKNOWN_INFLIGHT_REQUIRES_RECONCILIATION');
      const started=JSON.parse(await exactFile(path.join(dir,name))),result=JSON.parse(await exactFile(path.join(dir,prefix+'.result.json')));
      assert(started.attempt===attempt&&started.model===TARGET.model&&started.requestSha256===requestSha256&&typeof started.startedAt==='string'&&result.attempt===attempt&&result.unit===unit.id&&result.startedAt===started.startedAt&&result.requestSha256===requestSha256&&typeof result.finishedAt==='string'&&['validated','failed'].includes(result.status),'REVIEW_LEDGER_IDENTITY_MISMATCH');
      if(last)assert(last.retryScheduled===true&&last.inputsUnchanged===true&&shouldRetry({ok:false,code:last.code,httpStatus:last.httpStatus},last.attempt),'REVIEW_LEDGER_UNAUTHORIZED_SLOT');
      const hasResponse=files.includes(prefix+'.response.json');assert(Boolean(result.responseSha256)===hasResponse,'REVIEW_LEDGER_RESPONSE_MISSING_OR_ORPHAN');
      if(hasResponse){const response=await exactFile(path.join(dir,prefix+'.response.json'));assert.equal(digest(response),result.responseSha256,'REVIEW_LEDGER_RESPONSE_CHANGED');if(result.status==='validated'&&unit.registry){const decoded=decodeReview(response,value=>validateIndependentUnitReview(value,unit));assert(result.inputsUnchanged===true&&equal(decoded.output,result.output),'REVIEW_LEDGER_OUTPUT_CHANGED');}}
      assert(result.status!=='validated'||hasResponse&&result.inputsUnchanged===true,'REVIEW_LEDGER_UNPROVEN_SUCCESS');
      if(result.retryScheduled)assert(result.inputsUnchanged===true&&shouldRetry({ok:false,code:result.code,httpStatus:result.httpStatus},attempt),'REVIEW_LEDGER_UNAUTHORIZED_RETRY');
      attempts.push(result);last=result;
    }
    if(files.includes('result.json'))assert(last&&equal(JSON.parse(await exactFile(path.join(dir,'result.json'))),last),'REVIEW_FINAL_RESULT_WITHOUT_MATCHING_SLOT');
  }
  return attempts;
}
async function claimReview(destination,resume,units){
  const lock=path.join(destination,'.active-review'),id=randomUUID();await mkdir(lock);await save(path.join(lock,'owner.json'),{id,pid:process.pid,startedAt:new Date().toISOString()});
  const verify=async()=>{const owner=await json(path.join(lock,'owner.json'));assert(owner.id===id&&owner.pid===process.pid,'REVIEW_LEASE_LOST');};
  try{const started=path.join(destination,'review-started.json');assert(await exists(started)?resume===true:resume===false,'REVIEW_FRESH_OR_RESUME_MISMATCH');await assertReviewCallsClosed(destination,units);if(!resume)await save(started,{id,at:new Date().toISOString()});}
  catch(error){await verify();await rename(lock,path.join(destination,'rejected-lock-'+id));throw error;}
  return {verify,async release(){await verify();await assertReviewCallsClosed(destination,units);await rename(lock,path.join(destination,'released-lock-'+id));}};
}
function render(result){return `# 封存研究独立内容复核\n\n案例：${result.caseId}；来源路径：${result.acceptanceLane}。\n\n模型语义结果：${result.semanticOutcome}；完成 ${result.units.filter(u=>u.status==='validated').length}/${result.expectedUnits} 个已选单元；全体 ${result.selection.totalUnits} 个单元，未选 ${result.selection.omittedUnitIds.length} 个。\n\n这不是人工验收或整个产品验收；同材料重评不是重新采集。原研究和报告未改写。跨单元语义综合未执行。\n\n实际请求 ${result.usage.physicalCalls} 次；费用未知。详情及原文定位保存在同名 JSON。\n`;}
export async function runResultReview({batch,manifestSha256,executeAuthorized=false,resume=false,workspaceRoot=ROOT},{reader=readSealedResult,dependencies=reviewDependencies,credentialReader,request=independentGatewayRequest,sleep,random,emit=console.log,sourceContract}={}){
  assert(executeAuthorized===true,'REVIEW_EXPLICIT_EXECUTION_REQUIRED');const opts={batch,manifestSha256,workspaceRoot},deps={reader,dependencies,sourceContract},frozen=await verifyResultReview(opts,deps),lock=await claimReview(frozen.destination,resume,frozen.units);
  try{
    await lock.verify();await verifyResultReview(opts,deps);
    const credentials=parseCredentials(await(credentialReader?credentialReader():exactFile(path.join(workspaceRoot,'.env.research-resume.local'))));assertNoSecret(bytes(frozen.packet),credentials.apiKey);
    const verifyIntegrity=async()=>{await lock.verify();await verifyResultReview(opts,{...deps,full:false});await lock.verify();};const units=[];
    for(const unit of frozen.units){const result=await executeUnit({dir:path.join(frozen.destination,unit.id),unit,credentials,verifyIntegrity,validator:value=>validateIndependentUnitReview(value,unit),request,...(sleep?{sleep}:{}),...(random?{random}:{}),emit});units.push(result);if(!result.inputsUnchanged||[400,401,402,403,404].includes(result.httpStatus)||['RESPONSE_POLICY_ERROR','RESPONSE_SECRET_DETECTED','RESPONSE_MODEL_MISMATCH','GATEWAY_RETRY_DECLINED','GATEWAY_RETRY_AFTER_INVALID','GATEWAY_RETRY_DEFERRED'].includes(result.code))break;}
    await lock.verify();await verifyResultReview(opts,deps);const attempts=await assertReviewCallsClosed(frozen.destination,frozen.units);
    const result={protocol:frozen.manifest.protocol,batch,finishedAt:new Date().toISOString(),manifestSha256,caseId:frozen.manifest.source.caseId,source:frozen.manifest.source,acceptanceLane:frozen.manifest.sourceIdentity.acceptanceLane,nativeFreshRun:frozen.manifest.sourceIdentity.nativeFreshRun,fairThreeEngineComparison:false,expectedUnits:frozen.units.length,selection:frozen.manifest.selection,units,...semanticSummary(units,frozen.units.length),usage:summarizeUsage(attempts),qualityAcceptance:false,fullAgentAcceptance:false,humanReview:'not_performed',coverageIsModelSelfReport:true,crossUnitSynthesis:'not_performed',reportWriteback:false,status:units.length===frozen.units.length&&units.every(u=>u.status==='validated')?'partial_reviews_completed_not_quality_acceptance':'incomplete_not_accepted'};
    const suffix=new Date().toISOString().replace(/[:.]/g,'-')+'-'+randomUUID().slice(0,8),output=path.join(frozen.destination,'summary-'+suffix);assertNoSecret(bytes(result),credentials.apiKey);await save(output+'.json',result);await writeFile(output+'.md',render(result),{flag:'wx'});emit({status:result.status,semanticOutcome:result.semanticOutcome,summary:output+'.json',exitCode:reviewExitCode(result),qualityAcceptance:false});return result;
  }finally{await lock.release();}
}
export function resultReviewArguments(args){
  const out={};for(const arg of args){const m=/^--(inspect|prepare|check|run|resume|execute-authorized|source-registration|batch|manifest-sha256|units)(?:=(.+))?$/.exec(arg);assert(m&&!Object.hasOwn(out,m[1]),'REVIEW_ARGUMENT_INVALID');out[m[1]]=m[2]??true;}
  const modes=['inspect','prepare','check','run','resume'].filter(k=>out[k]===true);assert.equal(modes.length,1,'REVIEW_ONE_MODE');const mode=modes[0];assert((out['execute-authorized']===true)===['run','resume'].includes(mode),'REVIEW_EXECUTION_FLAG');assert(out['execute-authorized']===undefined||out['execute-authorized']===true,'REVIEW_EXECUTION_FLAG');
  const sourceMode=['inspect','prepare'].includes(mode);assert(sourceMode?typeof out['source-registration']==='string':out['source-registration']===undefined,'REVIEW_REGISTRATION_MODE');assert(mode==='inspect'?out.batch===undefined:typeof out.batch==='string','REVIEW_BATCH_MODE');assert(sourceMode?out['manifest-sha256']===undefined:hex(out['manifest-sha256']),'REVIEW_MANIFEST_MODE');assert(out.units===undefined||mode==='prepare'&&/^review-\d{4,8}(?:,review-\d{4,8})*$/.test(out.units),'REVIEW_UNITS_MODE');
  return {mode,registration:out['source-registration'],batch:out.batch,manifestSha256:out['manifest-sha256'],...(out.units?{unitIds:out.units.split(',')}:{})};
}
export async function main(args=process.argv.slice(2)){
  const a=resultReviewArguments(args);let source;if(a.registration){assert(!path.isAbsolute(a.registration)&&a.registration.endsWith('.json')&&!a.registration.split(/[\\/]/).some(p=>p==='..'||p.startsWith('.env')),'REVIEW_REGISTRATION_PATH');const file=path.resolve(ROOT,a.registration);assert(inside(ROOT,file),'REVIEW_REGISTRATION_PATH');source=JSON.parse(await exactFile(file));validateResultSource(source);}
  if(a.mode==='inspect'){const input=await readSealedResult(source),built=buildResultReviewUnits(input.packet,{partitionProtocol:RESULT_BATCHED_UNIT_PROTOCOL});console.log(JSON.stringify({status:'inspected_read_only_no_network',source:input.source,identity:input.identity,packetSha256:input.packetSha256,partitionProtocol:built.manifest.protocol,units:built.units.length,deterministicFormatRanges:built.manifest.deterministicFormatCoverage?.length||0,formatIsModelReview:false,qualityAcceptance:false}));return;}
  if(a.mode==='prepare'){const prepared=await prepareResultReview({...a,source});console.log(JSON.stringify({status:'prepared_no_credentials_or_network',destination:prepared.destination,manifestSha256:prepared.manifestSha256,units:prepared.manifest.units.length}));return;}
  if(a.mode==='check'){const checked=await verifyResultReview(a);console.log(JSON.stringify({status:'verified_read_only_no_network',manifestSha256:checked.manifestSha256,units:checked.units.length}));return;}
  const result=await runResultReview({...a,executeAuthorized:true,resume:a.mode==='resume'});process.exitCode=reviewExitCode(result);
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))main().catch(error=>{console.error(JSON.stringify(safeFailure(error)));process.exitCode=1;});
