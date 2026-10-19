/** Versioned native revision actions. No credential loading, network or launch.
 * The host runtime supplies its already claimed/fenced frozen formal modules. */
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir,copyFile,lstat,readdir} from 'node:fs/promises';
import {isBuiltin} from 'node:module';
import ts from 'typescript';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {readSealedResult,validateResultSource} from './research-result-reader-v07.mjs';
import {createRecoveryDAG} from './research-recovery-dag-v07.mjs';
import {inspectRuntime,regular,fileHash,exact,executionVerifier,inventory} from './research-acceptance-runtime-contract-v07.mjs';
import {OWNER,TARGET,ROOT,sha,assertNoSecrets} from './current-agent-acceptance-v07.mjs';
import {inspectCompletedDatabase,validateCorrectionInput,assertCorrectionScope,preservedHistory,assertHistoryPreserved,isPublicCorrectionEvidence,HISTORY_TABLES as BASE_HISTORY} from './correction-phase2-acceptance-v07.mjs';
import {syntheticMaterial,validateSyntheticMaterial,validateSyntheticAuthorization,assertSyntheticEvidence,auditSyntheticConclusion} from './experiment-result-contract-v07.mjs';
export const REVISION_ACTION_PROTOCOL='research_revision_action_v1';
export const REVISION_EXECUTION_POLICY=Object.freeze({kind:'model-only-native-revision-v1',modelTimeoutMs:300000,automaticExecutorRetries:0,modelRetries:'unchanged_frozen_production_policy',sourceEgressAllowed:false});
const REVISIONED_HISTORY_TABLES=Object.freeze([...BASE_HISTORY,'ResearchExperimentV3','ResearchExperimentVersionV3','ResearchExperimentResultV3']);
const UNVERSIONED_HISTORY_TABLES=Object.freeze(['AgentStep','AgentDecision']);
export const HISTORY_TABLES=Object.freeze([...REVISIONED_HISTORY_TABLES,...UNVERSIONED_HISTORY_TABLES]);
export const REQUIRED_POLICIES=Object.freeze({evaluationProtocol:'bound-statements-v1',boundReviewProtocol:'locator-v2',scopeReusePolicy:'confirmed-scope-reuse-v1',textPolicy:'bounded-narrative-v1',sufficiencyPolicy:'resolved-original-coverage-v2',reviewFailurePolicy:'isolated-check-failures-v1',citationRolePolicy:'statement-quote-role-v1'});
/** Old revision rows and old unversioned execution audits are immutable. For
 * the latter, capture every parent ID/hash: new rows may append but no existing
 * row may change or disappear. The registered table names are never input SQL. */
function historyFromDatabase(db,source){return preservedHistory(Object.fromEntries(HISTORY_TABLES.map(table=>[table,UNVERSIONED_HISTORY_TABLES.includes(table)?db.prepare(`SELECT * FROM "${table}" WHERE runId=? ORDER BY id`).all(source.runId):db.prepare(`SELECT * FROM "${table}" WHERE runId=? AND revision<=? ORDER BY id`).all(source.runId,source.revision)])));}
export function readRevisionHistory(database,source){const db=new DatabaseSync(database,{readOnly:true});try{return historyFromDatabase(db,source);}finally{db.close();}}
const json=async f=>JSON.parse(await readFile(f,'utf8'));
const hash=v=>sha(JSON.stringify(v));
const same=(a,b)=>assert.deepEqual(a,b,'REVISION_ACTION_IDENTITY_CHANGED');
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const save=(f,v)=>writeFile(f,JSON.stringify(v,null,2)+'\n',{flag:'wx'});
const exists=f=>lstat(f).then(()=>true).catch(e=>{if(e.code==='ENOENT')return false;throw e;});
export const ACTION_WORKER='research-revision-runtime-v07.worker.test.ts',ACTION_CONFIG='research-revision-runtime-v07.config.mts',ACTION_PRELOAD='research-same-material-run-v07.preload.cjs';
export const ACTION_ENTRIES=['research-revision-runtime-v07.mjs',ACTION_WORKER,ACTION_CONFIG,ACTION_PRELOAD];
export const FORMAL_IMPORTS=['src/lib/db.ts','src/lib/ai/provider.ts','src/lib/research/model.ts','src/lib/research/v3/controller.ts','src/lib/research/v3/request.ts','src/lib/research/v3/revisions.ts'];
/** Runtime syntax only. Unknown computed imports and business mocks fail closed.
 * This graph is pinned before any copied module is imported by the child. */
export function actionImports(name,text){
  const ast=ts.createSourceFile(name,text,ts.ScriptTarget.Latest,true);assert(!ast.parseDiagnostics.length,'REVISION_HARNESS_SYNTAX');const imports=[];
  const add=s=>{if(s.startsWith('.')){assert(/^\.\/[\w.-]+\.(?:mjs|cjs|ts|mts|js)$/.test(s),'REVISION_HARNESS_PATH:'+name+':'+s);imports.push(s.slice(2));}else assert(isBuiltin(s)||['typescript','vitest','vitest/config','@next/env','dotenv'].includes(s)||name==='research-same-material-run-v07.mjs'&&s==='openai','REVISION_HARNESS_EXTERNAL_IMPORT:'+name+':'+s);};
  function walk(n){
    if(ts.isImportDeclaration(n)&&!n.importClause?.isTypeOnly&&ts.isStringLiteral(n.moduleSpecifier))add(n.moduleSpecifier.text);
    if(ts.isExportDeclaration(n)&&!n.isTypeOnly&&n.moduleSpecifier&&ts.isStringLiteral(n.moduleSpecifier))add(n.moduleSpecifier.text);
    if(ts.isCallExpression(n)&&(n.expression.kind===ts.SyntaxKind.ImportKeyword||ts.isIdentifier(n.expression)&&n.expression.text==='require')){assert(n.arguments.length===1&&ts.isStringLiteral(n.arguments[0]),'REVISION_COMPUTED_IMPORT_FORBIDDEN');add(n.arguments[0].text);}
    if(ts.isCallExpression(n)&&ts.isPropertyAccessExpression(n.expression)&&['importActual','doMock','mock','importMock'].includes(n.expression.name.text)){
      assert(name===ACTION_WORKER&&n.expression.expression.getText(ast)==='vi'&&!['mock','importMock'].includes(n.expression.name.text),'REVISION_BUSINESS_MOCK_FORBIDDEN');
      const a=n.arguments[0];assert(a&&ts.isCallExpression(a)&&a.expression.getText(ast)==='path.join'&&a.arguments.length===2&&ts.isIdentifier(a.arguments[0])&&ts.isStringLiteral(a.arguments[1]),'REVISION_ACTUAL_IMPORT_SHAPE');
      const base=a.arguments[0].text,target=a.arguments[1].text;assert(base==='snapshot'&&FORMAL_IMPORTS.includes(target)||base==='workspace'&&target==='node_modules/@prisma/client/default.js','REVISION_ACTUAL_IMPORT_NOT_REGISTERED');
      assert(n.expression.name.text!=='doMock'||target==='src/lib/ai/provider.ts','REVISION_BUSINESS_MOCK_FORBIDDEN');
    }
    ts.forEachChild(n,walk);
  }walk(ast);return [...new Set(imports)].sort();
}
export async function actionHarnessInventory(scripts,entries=ACTION_ENTRIES){
  const files={},imports={};async function visit(name){assert(/^[\w.-]+$/.test(name),'REVISION_HARNESS_NAME');if(files[name])return;const file=path.join(scripts,name);assert((await regular(file)).isFile());const bytes=await readFile(file);files[name]=sha(bytes);imports[name]=actionImports(name,bytes.toString());for(const child of imports[name])await visit(child);assert.equal(await fileHash(file),files[name],'REVISION_HARNESS_CHANGED_DURING_READ');}for(const entry of entries)await visit(entry);
  return {files:Object.fromEntries(Object.entries(files).sort()),imports:Object.fromEntries(Object.entries(imports).sort()),entries:[...entries]};
}
export async function verifyActionHarness(checked){const dir=path.join(checked.folder,'harness'),expected=checked.manifest.harness;assert(expected&&exact(await inventory(dir),expected.files)&&exact(await actionHarnessInventory(dir),expected),'REVISION_ACTUAL_HARNESS_CHANGED');return dir;}
export function revisionExecutionVerifier(checked){
  const target=executionVerifier(checked.manifest.runtime.folder,checked.manifest.runtime.manifestSha256);let initial;
  const first=()=>initial??=(async()=>{await inspectRevisionClone(checked.folder,checked.manifestSha256,{allowAdvanced:true});return target.boundary();})();
  return {async boundary(){await first();assert.equal(await fileHash(path.join(checked.folder,'manifest.json')),checked.manifestSha256,'REVISION_MANIFEST_CHANGED');await verifyActionHarness(checked);return target.boundary();},async finalize(){await first();await verifyActionHarness(checked);await inspectRevisionClone(checked.folder,checked.manifestSha256,{allowAdvanced:true});return target.finalize();}};
}
/** The old fresh registration and same-material schemas are NOT widened.
 * A continuation is an explicitly registered, independently sealed native
 * parent, with its unknown ancestor and non-fresh lane retained in the clone. */
export async function inspectRevisionParent(source,{workspaceRoot=ROOT,readResult=readSealedResult}={}){
  validateResultSource(source);const continuation=source.kind==='acceptance-runtime-continuation';assert(source.kind==='acceptance-runtime'||continuation,'REVISION_NATIVE_CONFIRMED_PARENT_REQUIRED');
  const result=await readResult(source,{workspaceRoot});assert(result.identity.owner===OWNER&&result.proof.confirmedSnapshotId,'REVISION_NATIVE_CONFIRMED_PARENT_REQUIRED');
  if(continuation)assert(result.identity.nativeFreshRun===false&&result.identity.acceptanceLane==='native_source_transition_continuation'&&result.identity.resumedExistingResearch===true&&result.proof.continuation?.readySha256===source.readySha256&&result.proof.continuation.generation===1&&result.proof.continuation.parentUnknownRequests===1&&result.proof.continuation.parentOutcome==='unknown_external_interruption'&&result.proof.continuation.parentNaturalClosure===false,'REVISION_CONTINUATION_ANCESTRY_REQUIRED');
  else assert(result.identity.nativeFreshRun===true,'REVISION_NATIVE_CONFIRMED_PARENT_REQUIRED');
  const folder=path.join(workspaceRoot,'prisma/backups/verification/bench-v07',source.batch),arm=path.join(folder,source.caseId+'-engine3'),database=path.join(arm,'research.db');
  const dag=createRecoveryDAG({boundary:folder});await dag.exact(database);
  const quiescent=async()=>{for(const suffix of ['-journal','-wal','-shm'])assert(!await exists(database+suffix),'REVISION_PARENT_DATABASE_ACTIVE');assert(!await exists(path.join(arm,'.active-execution')),'REVISION_PARENT_EXECUTION_ACTIVE');};await quiescent();dag.assertAtSeal(quiescent);
  const databaseBlob=await dag.blob(database),sourceState=inspectCompletedDatabase(database,source.caseId),db=new DatabaseSync(database,{readOnly:true});
  try{
    assert.equal(sourceState.snapshotId,result.proof.confirmedSnapshotId);assert.equal(sourceState.runId,result.identity.runId);assert.equal(sourceState.projectId,result.identity.projectId);assert.equal(sourceState.revision,result.identity.revision);
    assert(Object.values(db.prepare('PRAGMA quick_check(1)').get()).every(v=>v==='ok'),'REVISION_PARENT_DATABASE_INVALID');
    const state=JSON.parse(db.prepare('SELECT researchState FROM ValidationRun WHERE id=?').get(sourceState.runId).researchState);
    assert(Object.entries(REQUIRED_POLICIES).every(([k,v])=>state[k]===v),'REVISION_PARENT_MUST_ALREADY_HAVE_CURRENT_POLICIES');
    sourceState.history=historyFromDatabase(db,sourceState);
  }finally{db.close();}
  await dag.seal();return {protocol:REVISION_ACTION_PROTOCOL,source,resultSourcePins:result.sourcePins,sourceState,database,databaseSha256:databaseBlob.sha256,publicPacketSha256:result.packetSha256,policies:REQUIRED_POLICIES,...(continuation?{parentIdentity:result.identity,continuation:result.proof.continuation}:{}),qualityAcceptance:false};
}
export function validateRevisionAction(action,parent){
  assert(action&&['correction','experiment_result'].includes(action.kind),'REVISION_ACTION_KIND');
  same(Object.keys(action).sort(),['input','kind']);
  if(action.kind==='correction')validateCorrectionInput(action.input,parent.sourceState);else validateSyntheticMaterial(action.input,parent.sourceState);
  assertNoSecrets(Buffer.from(JSON.stringify(action)),[]);return action;
}
/** Independent byte clone and read-only backup only. No row/marker migration. */
export async function prepareRevisionClone({parent,action,batch,runtime,workspaceRoot=ROOT,inspectParent=inspectRevisionParent,inspectTarget=inspectRuntime}){
  assert(typeof batch==='string'&&/^revision-action-[\w-]+$/.test(batch),'REVISION_ACTION_BATCH');validateRevisionAction(action,parent);
  assert(runtime&&path.isAbsolute(runtime.folder)&&hex(runtime.manifestSha256),'REVISION_PINNED_TARGET_RUNTIME_REQUIRED');const target=await inspectTarget(runtime.folder,{expectedManifestSha256:runtime.manifestSha256});
  assert(target.manifest.workspaceRoot===workspaceRoot&&target.manifest.owner===OWNER,'REVISION_TARGET_RUNTIME_OWNER');
  const current=await inspectParent(parent.source,{workspaceRoot});same(current,parent);
  const scripts=path.join(workspaceRoot,'scripts'),harness=await actionHarnessInventory(scripts);
  const folder=path.join(workspaceRoot,'prisma/backups/verification/bench-v07',batch);await mkdir(folder);await mkdir(path.join(folder,'backups'));await mkdir(path.join(folder,'steps'));await mkdir(path.join(folder,'executions'));await mkdir(path.join(folder,'harness'));
  for(const [name,pin]of Object.entries(harness.files)){await copyFile(path.join(scripts,name),path.join(folder,'harness',name),1);assert.equal(await fileHash(path.join(folder,'harness',name)),pin,'REVISION_HARNESS_COPY_CHANGED');}same(await actionHarnessInventory(scripts),harness);
  for(const relative of ['research.db','backups/confirmed-parent.db']){await copyFile(parent.database,path.join(folder,relative),1);assert.equal(sha(await readFile(path.join(folder,relative))),parent.databaseSha256,'REVISION_CLONE_CHANGED');}
  same(await inspectParent(parent.source,{workspaceRoot}),parent);
  const manifest={protocol:REVISION_ACTION_PROTOCOL,batch,folder,workspaceRoot,preparedAt:new Date().toISOString(),parent,parentContractSha256:hash(parent),action,inputSha256:hash(action.input),actionSha256:hash(action),generation:1,target:TARGET,owner:OWNER,harness,executionPolicy:REVISION_EXECUTION_POLICY,runtime:{...runtime,sourceSha256:target.manifest.sourceSha256,dependencyFilesSha256:target.manifest.dependencies.filesSha256},database:'research.db',backup:'backups/confirmed-parent.db',sourceEgressAllowed:false,privateMaterial:action.kind==='experiment_result'?'exact_registered_synthetic_result_only':'none',qualityAcceptance:false,sourcePolicyUpgrade:false,networkCalls:0,databaseWrites:0};
  await save(path.join(folder,'manifest.json'),manifest);return {manifest,manifestSha256:sha(await readFile(path.join(folder,'manifest.json')))};
}
export async function inspectRevisionClone(folder,manifestSha256,{inspectParent=inspectRevisionParent,inspectTarget=inspectRuntime,allowAdvanced=false}={}){
  const dag=createRecoveryDAG({boundary:folder}),blob=await dag.blob(path.join(folder,'manifest.json'));assert(hex(manifestSha256)&&blob.sha256===manifestSha256,'REVISION_MANIFEST_PIN');const m=JSON.parse(blob.bytes);
  assert(m.protocol===REVISION_ACTION_PROTOCOL&&m.folder===path.resolve(folder)&&path.basename(folder)===m.batch&&/^revision-action-[\w-]+$/.test(m.batch)&&path.isAbsolute(m.workspaceRoot)&&path.join(m.workspaceRoot,'prisma/backups/verification/bench-v07',m.batch)===m.folder&&m.owner===OWNER&&m.sourceEgressAllowed===false&&m.sourcePolicyUpgrade===false,'REVISION_MANIFEST_SCOPE');same(m.target,TARGET);validateRevisionAction(m.action,m.parent);assert(m.parentContractSha256===hash(m.parent)&&m.inputSha256===hash(m.action.input)&&m.actionSha256===hash(m.action)&&m.generation===1,'REVISION_MANIFEST_IDENTITY');
  same(m.executionPolicy,REVISION_EXECUTION_POLICY);
  const target=await inspectTarget(m.runtime.folder,{expectedManifestSha256:m.runtime.manifestSha256});assert(target.manifest.workspaceRoot===m.workspaceRoot&&target.manifest.owner===OWNER&&target.manifest.sourceSha256===m.runtime.sourceSha256&&target.manifest.dependencies.filesSha256===m.runtime.dependencyFilesSha256,'REVISION_TARGET_RUNTIME_CHANGED');
  same(await inspectParent(m.parent.source,{workspaceRoot:m.workspaceRoot}),m.parent);
  assert((await dag.blob(path.join(folder,'backups/confirmed-parent.db'))).sha256===m.parent.databaseSha256,'REVISION_BACKUP_CHANGED');if(!allowAdvanced)assert((await dag.blob(path.join(folder,'research.db'))).sha256===m.parent.databaseSha256,'REVISION_DATABASE_NOT_PRISTINE');await dag.seal();const checked={manifest:m,manifestSha256,folder};await verifyActionHarness(checked);return checked;
}
export function validateRevisionAuthorization(value,checked){
  const m=checked.manifest;if(m.action.kind==='experiment_result')return validateSyntheticAuthorization(value,{batch:m.batch,manifestSha256:checked.manifestSha256,parentContractSha256:m.parentContractSha256,inputSha256:m.inputSha256});
  same(Object.keys(value||{}).sort(),['actionSha256','authority','authorized','batch','grantedAt','manifestSha256','parentContractSha256','privateMaterials','protocol','sourceEgressAllowed','target'].sort());same(Object.keys(value.authority||{}).sort(),['kind','reference']);assert(Number.isFinite(Date.parse(value.grantedAt)),'REVISION_AUTHORIZATION_DATE');
  assert(value?.protocol===REVISION_ACTION_PROTOCOL&&value.authorized===true&&value.authority?.kind==='direct_human_user_approval'&&typeof value.authority.reference==='string'&&value.authority.reference.length>=8,'REVISION_DIRECT_AUTHORIZATION_REQUIRED');
  assert(value.batch===m.batch&&value.manifestSha256===checked.manifestSha256&&value.parentContractSha256===m.parentContractSha256&&value.actionSha256===m.actionSha256&&value.sourceEgressAllowed===false&&value.privateMaterials===false,'REVISION_AUTHORIZATION_SCOPE');same(value.target,TARGET);return value;
}
export function assertRevisionEvidence(view,manifest,binding){
  const source=manifest.parent.sourceState;assertCorrectionScope(view,source);
  const evidence=view.research.evidence,privateRows=evidence.filter(e=>!isPublicCorrectionEvidence(e));
  if(manifest.action.kind==='correction'||view.research.revision===source.revision){assert(privateRows.length===0,'REVISION_UNAUTHORIZED_PRIVATE_MATERIAL');return;}
  assert(privateRows.length===1&&binding,'REVISION_EXACT_SINGLE_PRIVATE_EXCEPTION');return assertSyntheticEvidence(privateRows[0],manifest.action.input,binding);
}
export function assertClosedRevisionAttempt(receipt,requests,steps){
  assert(receipt?.closedAt&&receipt.signal===null&&Number.isInteger(receipt.exitCode)&&receipt.childStarted===true&&Number.isSafeInteger(receipt.childPid)&&receipt.workerPid>0,'REVISION_UNKNOWN_PROCESS_OUTCOME');
  assert(requests.closed===true&&steps.every(s=>s.started&&s.finished&&s.started.commandSha256===s.finished.commandSha256),'REVISION_UNKNOWN_INFLIGHT_NO_REPLAY');
}
export {syntheticMaterial,assertHistoryPreserved,preservedHistory,auditSyntheticConclusion};
