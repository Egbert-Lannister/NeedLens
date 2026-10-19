/** Closed native revision results only. Never executes/restarts an action,
 * upgrades a policy, rewrites a snapshot, or converts private material to public. */
import assert from 'node:assert/strict';
import {lstat,readdir} from 'node:fs/promises';
import path from 'node:path';
import {isDeepStrictEqual as equal} from 'node:util';
import {ROOT,OWNER,TARGET,FIXTURES,objectiveFor,assertNoSecrets} from './current-agent-acceptance-v07.mjs';
import {RESULT_HOME} from './research-result-reader-v07.mjs';
import {createRecoveryDAG,digest} from './research-recovery-dag-v07.mjs';
import {inspectRevisionClone,validateRevisionAuthorization,assertRevisionEvidence,REVISION_ACTION_PROTOCOL} from './research-revision-action-v07.mjs';
import {inspectRevisionTerminal,ACTION_TERMINAL} from './research-revision-runtime-v07.mjs';
import {buildResultReviewUnits} from './research-result-semantic-contract-v07.mjs';
import {REVISION_UNIT_PROTOCOL} from './research-revision-result-contract-v07.mjs';
export const REVISION_RESULT_PROTOCOL='sealed-native-revision-result-reader-v1';
const hash=v=>digest(JSON.stringify(v)),hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const exists=f=>lstat(f).then(()=>true).catch(e=>{if(e.code==='ENOENT')return false;throw e;});
const relative=(root,file)=>path.relative(root,file).replaceAll('\\','/');
export function validateRevisionResultSource(source){
  assert(source&&equal(Object.keys(source).sort(),['batch','caseId','execution','kind','manifestSha256','processSha256','terminalSha256']),'REVISION_RESULT_SOURCE_FIELDS');
  assert(source.kind==='revision-action'&&Object.hasOwn(FIXTURES,source.caseId)&&/^revision-action-[\w-]+$/.test(source.batch)&&/^[\w-]+$/.test(source.execution),'REVISION_RESULT_SOURCE_SCOPE');
  assert([source.manifestSha256,source.terminalSha256,source.processSha256].every(hex),'REVISION_RESULT_PINS_REQUIRED');return source;
}
/** Called at every physical review boundary after exact source-pin rechecks.
 * No action lease is claimed or impersonated by this read-only consumer. */
export async function assertRevisionResultInactive(source,{workspaceRoot=ROOT}={}){
  validateRevisionResultSource(source);const folder=path.join(workspaceRoot,RESULT_HOME,source.batch);
  assert(!await exists(path.join(folder,'.active-execution')),'REVISION_RESULT_ACTION_ACTIVE');
  for(const suffix of ['-wal','-shm','-journal'])assert(!await exists(path.join(folder,'research.db')+suffix),'REVISION_RESULT_DATABASE_ACTIVE');
  const executions=await readdir(path.join(folder,'executions'));assert(executions.every(e=>/^[\w-]+$/.test(e))&&executions.sort().at(-1)===source.execution,'REVISION_RESULT_LATEST_COMPLETED_REQUIRED');
}
export async function readRevisionResult(source,{workspaceRoot=ROOT,inspectors={}}={}){
  validateRevisionResultSource(source);workspaceRoot=path.resolve(workspaceRoot);
  const home=path.join(workspaceRoot,RESULT_HOME),folder=path.join(home,source.batch),dir=path.join(folder,'executions',source.execution),dag=createRecoveryDAG({boundary:home}),pins={};
  await dag.exact(folder);await dag.exact(dir);await assertRevisionResultInactive(source,{workspaceRoot});dag.assertAtSeal(()=>assertRevisionResultInactive(source,{workspaceRoot}));
  const read=async(file,pin,{binary=false}={})=>{const b=await dag.blob(file);if(pin)assert.equal(b.sha256,pin,'REVISION_RESULT_PIN_CHANGED');if(!binary)assertNoSecrets(b.bytes,[]);pins[relative(workspaceRoot,file)]=b.sha256;return b;};
  const json=async(file,pin)=>JSON.parse((await read(file,pin)).bytes);
  const manifest=await json(path.join(folder,'manifest.json'),source.manifestSha256),terminal=await json(path.join(dir,'terminal.json'),source.terminalSha256),closed=await json(path.join(dir,'process-result.json'),source.processSha256);
  assert(manifest.protocol===REVISION_ACTION_PROTOCOL&&manifest.workspaceRoot===workspaceRoot&&manifest.folder===folder&&manifest.owner===OWNER&&manifest.parent?.sourceState?.caseId===source.caseId&&equal(manifest.target,TARGET)&&manifest.sourceEgressAllowed===false&&manifest.sourcePolicyUpgrade===false,'REVISION_RESULT_MANIFEST_SCOPE');
  assert(closed.exitCode===0&&closed.signal===null&&closed.childStarted===true&&!closed.spawnFailure&&!closed.provenNotStarted,'REVISION_RESULT_REAL_CLOSED_PROCESS_REQUIRED');
  const checked=await(inspectors.inspectRevisionClone||inspectRevisionClone)(folder,source.manifestSha256,{allowAdvanced:true});
  assert(equal(checked.manifest,manifest)&&checked.manifestSha256===source.manifestSha256&&checked.folder===folder,'REVISION_RESULT_MANIFEST_CHANGED');
  const actual=await(inspectors.inspectRevisionTerminal||inspectRevisionTerminal)(checked,source.execution,{verify:async()=>checked});
  assert(equal(actual,terminal)&&terminal.protocol===ACTION_TERMINAL&&terminal.status==='completed_pending_independent_review'&&terminal.resumable===false&&terminal.completed?.confirmedSnapshotId&&terminal.qualityAcceptance===false&&terminal.humanAcceptance===false&&terminal.processSha256===source.processSha256,'REVISION_RESULT_CONFIRMED_COMPLETION_REQUIRED');
  for(const [file,pin]of Object.entries(terminal.artifactPins||{}))await read(path.join(dir,file),pin);
  for(const [file,pin]of Object.entries(terminal.stepPins||{}))await read(path.join(folder,'steps',file),pin);
  await read(path.join(folder,'research.db'),terminal.databaseSha256,{binary:true});
  await read(path.join(folder,'backups','confirmed-parent.db'),manifest.parent.databaseSha256,{binary:true});
  for(const [file,pin]of Object.entries(manifest.parent.resultSourcePins||{})){assert(file.startsWith(RESULT_HOME+'/')&&!file.split('/').some(p=>p==='..'||p.startsWith('.env')),'REVISION_RESULT_PARENT_PIN_SCOPE');await read(path.join(workspaceRoot,file),pin,{binary:file.endsWith('.db')});}
  // The native action terminal verifies these process identities. Pin the
  // released owner/child/worker receipts too; an active lock is never accepted.
  for(const name of ['owner.json','child.json','worker.json'])await read(path.join(dir,'released-executor-lock',name));
  const run=await json(path.join(dir,'run.json')),outcome=await json(path.join(dir,'outcome.json')),authorization=await json(path.join(dir,'authorization.json')),record=await json(path.join(dir,'execution.json'));
  validateRevisionAuthorization(authorization,checked);assert(hash(authorization)===record.authorizationSha256,'REVISION_RESULT_AUTHORIZATION_CHANGED');
  assert(outcome.execution===source.execution&&outcome.status===terminal.status&&outcome.sourceEgressAllowed===false,'REVISION_RESULT_OUTCOME_CHANGED');
  assertRevisionEvidence(run,manifest,outcome.binding);
  const sourceState=manifest.parent.sourceState,report=(await read(path.join(dir,'report.md'))).bytes.toString('utf8');
  assert(run.id===sourceState.runId&&run.project_id===sourceState.projectId&&run.objective===objectiveFor(source.caseId)&&run.research.revision===sourceState.revision+1&&run.research.snapshotId===terminal.completed.confirmedSnapshotId&&run.research.artifacts.report===report,'REVISION_RESULT_SNAPSHOT_IDENTITY');
  const snapshots=await json(path.join(dir,'database-ResearchSnapshot.json')),snapshot=snapshots.find(s=>s.id===run.research.snapshotId);
  assert(snapshot?.approvedAt&&snapshot.runId===run.id&&snapshot.revision===run.research.revision&&equal(JSON.parse(snapshot.artifacts),run.research.artifacts),'REVISION_RESULT_ALL_ARTIFACTS_NOT_SNAPSHOT_BOUND');
  const packet={caseId:source.caseId,objective:run.objective,audience:FIXTURES[source.caseId].audience,plan:run.research.plan,evidence:run.research.evidence,evaluation:run.research.evaluation,report,artifacts:run.research.artifacts};
  const reviewContract={protocol:REVISION_UNIT_PROTOCOL,actionKind:manifest.action.kind,sourceState:Object.fromEntries(['caseId','runId','projectId','revision','snapshotId','plan'].map(k=>[k,sourceState[k]])),input:manifest.action.input,inputSha256:manifest.inputSha256,binding:outcome.binding??null,authorization,authorizationPins:{batch:manifest.batch,manifestSha256:source.manifestSha256,parentContractSha256:manifest.parentContractSha256,inputSha256:manifest.inputSha256}};
  buildResultReviewUnits(packet,{revisionContract:reviewContract});assertNoSecrets(Buffer.from(JSON.stringify(packet)),[]);await dag.seal();
  return {protocol:REVISION_RESULT_PROTOCOL,source,identity:{owner:OWNER,caseId:source.caseId,runId:run.id,projectId:run.project_id,revision:run.research.revision,sourceSha256:manifest.runtime.sourceSha256,actionKind:manifest.action.kind,acceptanceLane:'native_revision_action_'+manifest.action.kind,nativeFreshRun:false,fairThreeEngineComparison:false},packet,packetSha256:hash(packet),reviewContract,proof:{closedTerminalSha256:source.terminalSha256,confirmedSnapshotId:snapshot.id,actionSha256:manifest.actionSha256,authorizationSha256:record.authorizationSha256,bindingSha256:hash(outcome.binding??null),artifactsSha256:hash(packet.artifacts),privateMaterial:manifest.privateMaterial,qualityAcceptance:false},sourcePins:Object.fromEntries(Object.entries(pins).sort(([a],[b])=>a.localeCompare(b))),qualityAcceptance:false,humanReview:'not_performed',reportWriteback:false};
}
