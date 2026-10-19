/** Read-only adapters for completed, sealed research. No credentials, model calls,
 * database writes, repair, conclusion substitution or permission to restart work. */
import assert from 'node:assert/strict';
import {lstat, readdir} from 'node:fs/promises';
import path from 'node:path';
import {isDeepStrictEqual as equal} from 'node:util';
import {ROOT, OWNER, FIXTURES, SOURCES, TARGET, objectiveFor, assertNoSecrets, assertPlanScope} from './current-agent-acceptance-v07.mjs';
import {createRecoveryDAG, digest} from './research-recovery-dag-v07.mjs';
import {inspectRuntime} from './research-acceptance-runtime-contract-v07.mjs';
import {inspectClosedRuntime} from './research-acceptance-runtime-execution-v07.mjs';
import {inspectInterruptionTerminal,SOURCE_TRANSITION_PROTOCOL} from './research-acceptance-interruption-v07.mjs';
import {verifySameMaterial, executionHistory, RUN_PROTOCOL} from './research-same-material-run-v07.mjs';
import {assertBoundMaterialSession,assertSameMaterialPolicyTransition} from './research-same-material-driver-v07.mjs';
import {buildResultReviewUnits} from './research-result-semantic-contract-v07.mjs';

export const RESULT_READER_PROTOCOL='sealed-public-research-result-reader-v1';
export const RESULT_HOME='prisma/backups/verification/bench-v07';
const hex=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const hash=value=>digest(JSON.stringify(value));
const exists=file=>lstat(file).then(()=>true).catch(e=>{if(e.code==='ENOENT')return false;throw e;});
const relative=(root,file)=>path.relative(root,file).replaceAll('\\','/');
export function validateResultSource(source){
  const continuation=source?.kind==='acceptance-runtime-continuation';
  assert(source&&equal(Object.keys(source).sort(),['batch','caseId','execution','kind','manifestSha256','processSha256',...(continuation?['readySha256']:[]),'terminalSha256']),'RESULT_SOURCE_FIELDS');
  assert(['acceptance-runtime','acceptance-runtime-continuation','same-material'].includes(source.kind)&&Object.hasOwn(FIXTURES,source.caseId),'RESULT_SOURCE_KIND_OR_CASE');
  assert(typeof source.batch==='string'&&/^[\w-]+$/.test(source.batch)&&source.batch.startsWith(source.kind==='same-material'?'same-material-bound-':'acceptance-runtime-'),'RESULT_SOURCE_BATCH');
  assert(typeof source.execution==='string'&&/^[\w-]+$/.test(source.execution),'RESULT_SOURCE_EXECUTION');
  assert([source.manifestSha256,source.terminalSha256,source.processSha256,...(continuation?[source.readySha256]:[])].every(hex),'RESULT_EXPLICIT_PINS_REQUIRED');
  return source;
}
function publicMetadata(value,depth=0){
  if(depth>20)return false;if(!value||typeof value!=='object')return true;
  return Object.entries(value).every(([key,v])=>{
    if(/private|memory|shared|import|survey|interview/i.test(key)&&v!==false&&v!==null&&v!==undefined&&v!==''&&!(Array.isArray(v)&&!v.length))return false;
    if(/scope|access|visibility/i.test(key)&&typeof v==='string'&&/private|restricted|owner.only|internal.only/i.test(v))return false;
    return publicMetadata(v,depth+1);
  });
}
export function assertPublicResultPacket(packet,caseId){
  assert(Object.hasOwn(FIXTURES,caseId)&&packet.caseId===caseId&&packet.objective===objectiveFor(caseId)&&packet.audience===FIXTURES[caseId].audience,'RESULT_FIXED_CASE_SCOPE');
  assert(packet.plan?.objective===packet.objective,'RESULT_APPROVED_OBJECTIVE_CHANGED');assertPlanScope(packet.plan);
  assert(Array.isArray(packet.evidence)&&packet.evidence.every(e=>[...SOURCES,'web'].includes(e.sourceId)&&!['manual','survey','interview','private_import'].includes(e.kind)&&publicMetadata(e.metadata)&&!/private|interview|upload|manual/i.test(e.method||'')&&!e.metadata?.userAttested),'RESULT_PUBLIC_ONLY');
  assertNoSecrets(Buffer.from(JSON.stringify(packet)),[]);
  // This existing pure contract checks original URLs, IDs, exact quotation
  // anchors, report references and complete approved hypotheses. It does not
  // declare interpretation or model judgment correct.
  buildResultReviewUnits(packet);
  return packet;
}

/** Wire/provenance binding, not an independent reimplementation of the formal
 * compiler. The final formal-step output must be exactly the saved report and
 * evaluation, and its complete review ledger must survive in the checkpoint. */
export function assertCompletedBoundResult({session,work,finalStep,evaluation,gaps,report}){
  assertBoundMaterialSession(session);
  assert(work?.protocol==='bound-statements-v1'&&work.status==='completed'&&work.stage==='completed'&&!work.error&&work.inputFingerprint===session.initialWork.inputFingerprint,'RESULT_BOUND_WORK_NOT_COMPLETED');
  const {checkpointHash,...body}=work;assert(hex(checkpointHash)&&checkpointHash===hash(body),'RESULT_BOUND_CHECKPOINT_HASH');
  assert(Array.isArray(work.tasks)&&work.tasks.every(t=>t.status==='completed'),'RESULT_BOUND_TASKS_INCOMPLETE');
  assert(finalStep?.status==='completed'&&equal(finalStep.work,work)&&equal(finalStep.evaluation,evaluation)&&equal(finalStep.gaps||[],gaps)&&finalStep.report===report,'RESULT_FINAL_FORMAL_OUTPUT_MISMATCH');
  const seal=evaluation?.boundEvaluation;assert(seal?.protocol===work.protocol&&seal.inputFingerprint===work.inputFingerprint&&hex(seal.compileHash)&&seal.planHash===hash(session.input.plan)&&seal.evidenceHash===hash(session.input.evidence),'RESULT_BOUND_COMPILE_SCOPE');
  for(const key of ['scopes','selections','statements','reviews','scopeAssessments','gapReviews','reviewProtocol','audiencePolicy','counterevidencePolicy','reportPresentationPolicy','statementSemanticPolicy'])assert(equal(seal[key],work[key]),'RESULT_BOUND_LEDGER_CHANGED:'+key);
  for(const key of ['counterevidencePolicy','reportPresentationPolicy','statementSemanticPolicy'])assert(equal(work[key],session.input[key]),'RESULT_BOUND_POLICY_CHANGED:'+key);
  assert(Array.isArray(seal.selectedStatementIds)&&new Set(seal.selectedStatementIds).size===seal.selectedStatementIds.length&&seal.selectedStatementIds.every(id=>seal.statements.some(s=>s.id===id)&&seal.reviews.find(r=>r.statementId===id)?.status==='pass'),'RESULT_WITHHELD_STATEMENT_SELECTED');
  assert(typeof report==='string'&&report.trim(),'RESULT_REPORT_REQUIRED');
  return {compileHash:seal.compileHash,checkpointHash,reviewProtocol:work.reviewProtocol||'legacy-v1',reviewCounts:Object.fromEntries(['pass','needs_revision','uncertain','failed'].map(status=>[status,work.reviews.filter(r=>r.status===status).length])),formalCompileProvenance:'exact_final_step_and_complete_ledger_not_independent_semantic_acceptance'};
}

/** The optional inspector implementations are solely for offline fault-injection
 * tests; CLI callers cannot select or supply replacements. */
export async function readSealedResult(source,{workspaceRoot=ROOT,inspectors={}}={}){
  validateResultSource(source);workspaceRoot=path.resolve(workspaceRoot);
  const continuation=source.kind==='acceptance-runtime-continuation',runtime=source.kind!=='same-material';
  const folder=path.join(workspaceRoot,RESULT_HOME,source.batch),dir=runtime?path.join(folder,source.caseId+'-engine3',source.execution):path.join(folder,'executions',source.execution);
  // The continuation has one registered ancestor in the same verification home.
  // Other lanes retain their original single-batch boundary and wire shape.
  const dag=createRecoveryDAG({boundary:continuation?path.join(workspaceRoot,RESULT_HOME):folder}),pins={};await dag.exact(folder);await dag.exact(dir);
  const read=async(file,pin,{binary=false}={})=>{const b=await dag.blob(file);if(pin)assert.equal(b.sha256,pin,'RESULT_PIN_CHANGED');if(!binary)assertNoSecrets(b.bytes,[]);pins[relative(workspaceRoot,file)]=b.sha256;return b;};
  const json=async(file,pin)=>JSON.parse((await read(file,pin)).bytes);
  const manifest=await json(path.join(folder,'manifest.json'),source.manifestSha256),terminal=await json(path.join(dir,'terminal.json'),source.terminalSha256),process=await json(path.join(dir,'process-result.json'),source.processSha256);
  const lock=runtime?path.join(folder,source.caseId+'-engine3','.active-execution'):path.join(folder,'.active-execution');
  const inactive=async()=>assert(!await exists(lock),'RESULT_PRODUCER_STILL_ACTIVE');await inactive();dag.assertAtSeal(inactive);
  assert(equal(manifest.target,TARGET)&&process.exitCode===0&&process.signal===null&&!process.spawnFailure&&terminal.qualityAcceptance===false,'RESULT_COMPLETED_REAL_PRODUCER_REQUIRED');
  let packet,identity,proof;
  if(runtime){
    const checked=await (inspectors.inspectRuntime||inspectRuntime)(folder,{expectedManifestSha256:source.manifestSha256});
    assert(checked.manifestSha256===source.manifestSha256&&equal(checked.manifest,manifest)&&manifest.owner===OWNER&&manifest.privateMaterials===false&&manifest.browserSessions===false,'RESULT_RUNTIME_MANIFEST_SCOPE');
    assert(manifest.sourceConfiguration?.services?.every(s=>!['xiaohongshu','xhs','browser'].includes(s.id)),'RESULT_BROWSER_SOURCE_NOT_AUTHORIZED');
    // This is a separate, full inspector path, not a relaxed natural-close gate.
    // It rechecks the prepared source transition, the still-unclosed parent,
    // process identities, permanent parent claim, response ledger and SQLite.
    const closed=continuation?await inspectInterruptionTerminal({folder,manifestSha256:source.manifestSha256,readySha256:source.readySha256,caseId:source.caseId,execution:source.execution}):await (inspectors.inspectClosedRuntime||inspectClosedRuntime)({folder,manifestSha256:source.manifestSha256,caseId:source.caseId,execution:source.execution},{verify:async()=>checked});
    assert(equal(closed,terminal)&&closed.status===(continuation?'successor_natural_closed':'natural_closed')&&closed.classification?.kind==='completed'&&closed.completed?.confirmedSnapshotId&&closed.processResultSha256===source.processSha256,'RESULT_RUNTIME_NOT_SEALED_COMPLETED');
    let ancestry;
    if(continuation){
      const c=manifest.continuation;assert(manifest.workspaceRoot===workspaceRoot&&c?.protocol===SOURCE_TRANSITION_PROTOCOL&&closed.generation===1&&closed.readySha256===source.readySha256&&closed.parentUnknownRequests===1&&closed.parentOutcome==='unknown_external_interruption'&&closed.parentNaturalClosure===false&&closed.unknownUsageRequests>=1&&closed.costUsd===null,'RESULT_CONTINUATION_ANCESTRY_REQUIRED');
      const ready=await json(path.join(folder,'continuation-ready.json'),source.readySha256),entry=ready.cases[source.caseId],proofDir=path.join(folder,'continuations',source.caseId),parentProof=await json(path.join(proofDir,'parent-proof.json'),entry.parentProofSha256),checkpoint=parentProof.checkpoint;
      assert(checkpoint.parent.folder===c.parentFolder&&checkpoint.parent.manifestSha256===c.parentManifestSha256&&checkpoint.parent.caseId===source.caseId&&checkpoint.parent.execution===c.cases[source.caseId].execution&&checkpoint.originalNaturalClosure===false&&checkpoint.originalFilesModified===false&&checkpoint.requestLedger.unknownRequests===1&&checkpoint.requestLedger.naturalClosure===false,'RESULT_CONTINUATION_PARENT_CHANGED');
      await read(path.join(proofDir,'projection.json'),entry.projectionSha256);await read(path.join(proofDir,'projection-input.json'),entry.projectionInputSha256);await read(path.join(proofDir,'parent-backup.db'),entry.backupSha256,{binary:true});
      const parentFolder=path.join(workspaceRoot,RESULT_HOME,checkpoint.parent.batch);assert(parentFolder===checkpoint.parent.folder,'RESULT_CONTINUATION_PARENT_PATH');
      await json(path.join(parentFolder,'manifest.json'),checkpoint.parent.manifestSha256);
      const parentArm=path.join(parentFolder,source.caseId+'-engine3'),parentDir=path.join(parentArm,checkpoint.parent.execution);
      assert(equal(await json(path.join(parentArm,'identity.json')),checkpoint.identity),'RESULT_CONTINUATION_PARENT_IDENTITY');
      for(const [name,pin]of Object.entries(checkpoint.artifactPins))await read(path.join(parentDir,name),pin.sha256);
      for(const [name,pin]of Object.entries(checkpoint.lockPins))await read(path.join(parentArm,'.active-execution',name),pin.sha256);
      for(const [name,pin]of Object.entries(checkpoint.databaseFiles))await read(path.join(parentArm,name),pin.sha256,{binary:true});
      const parentUnclosed=async()=>assert(!await exists(path.join(parentDir,'terminal.json'))&&!await exists(path.join(parentDir,'process-result.json')),'RESULT_CONTINUATION_PARENT_CLOSED');await parentUnclosed();dag.assertAtSeal(parentUnclosed);
      const execution=await json(path.join(dir,'execution.json'));await read(execution.parentClaim.file,execution.parentClaim.sha256);
      await read(path.join(folder,source.caseId+'-engine3','research.db'),closed.databaseSha256,{binary:true});
      ancestry={protocol:SOURCE_TRANSITION_PROTOCOL,generation:1,readySha256:source.readySha256,parent:checkpoint.parent,parentCheckpointSha256:closed.parentCheckpointSha256,parentUnknownRequests:1,parentOutcome:'unknown_external_interruption',parentNaturalClosure:false,unknownUsageRequests:closed.unknownUsageRequests,costUsd:null};
    }
    for(const [file,pin]of Object.entries(terminal.artifactPins||{}))await read(path.join(dir,file),pin);
    const run=await json(path.join(dir,'run.json')),report=(await read(path.join(dir,'report.md'))).bytes.toString('utf8'),id=await json(path.join(folder,source.caseId+'-engine3','identity.json'));
    assert(run.id===id.runId&&run.project_id===id.projectId&&run.research.snapshotId===closed.completed.confirmedSnapshotId&&run.objective===objectiveFor(source.caseId)&&run.research.artifacts.report===report,'RESULT_RUNTIME_IDENTITY_CHANGED');
    packet={caseId:source.caseId,objective:run.objective,audience:FIXTURES[source.caseId].audience,plan:run.research.plan,evidence:run.research.evidence,evaluation:run.research.evaluation,report};
    identity={owner:OWNER,caseId:source.caseId,runId:run.id,projectId:run.project_id,revision:run.research.revision,sourceSha256:manifest.sourceSha256,acceptanceLane:continuation?'native_source_transition_continuation':'native_current_production_run',nativeFreshRun:!continuation,fairThreeEngineComparison:false,...(continuation?{resumedExistingResearch:true}: {})};
    proof={closedTerminalSha256:source.terminalSha256,confirmedSnapshotId:closed.completed.confirmedSnapshotId,sourceConfiguration:manifest.sourceConfiguration,scope:'Registered public-source API/search configuration; no browser sessions or Xiaohongshu cookies',...(ancestry?{continuation:ancestry}:{}),qualityAcceptance:false};
  }else{
    assert(manifest.protocol===RUN_PROTOCOL&&manifest.identity?.owner===OWNER&&manifest.caseId===source.caseId&&manifest.nativeFreshRun===false&&manifest.fairThreeEngineComparison===false,'RESULT_SAME_MATERIAL_MANIFEST_SCOPE');
    const verified=await (inspectors.verifySameMaterial||verifySameMaterial)(manifest,{requireCurrentHarness:false});assert(path.resolve(verified.folder)===folder,'RESULT_SAME_MATERIAL_FOLDER');
    const history=await (inspectors.executionHistory||executionHistory)(folder),last=history.at(-1);
    assert(last?.execution===source.execution&&equal(last.closed,process)&&equal(last.terminal,terminal)&&terminal.closed===true&&terminal.status==='completed'&&terminal.resumable===false&&terminal.recoveryKind==='none'&&terminal.failure===null&&terminal.nativeFreshRun===false,'RESULT_SAME_MATERIAL_NOT_CLOSED_COMPLETED');
    for(const [file,pin]of Object.entries(process.artifactPins||{}))await read(path.join(dir,file),pin);
    const session=await json(path.join(dir,'session.json')),work=await json(path.join(dir,'checkpoint.json')),evaluation=await json(path.join(dir,'evaluation.json')),gaps=await json(path.join(dir,'gaps.json')),report=(await read(path.join(dir,'report.md'))).bytes.toString('utf8');
    const input=await json(path.join(folder,'input.json'),manifest.inputFileSha256);
    await read(path.join(folder,'registration.json'),manifest.registrationSha256);await read(path.join(folder,'public-evidence-manifest.json'),manifest.publicManifestFileSha256);
    assert(equal(input,verified.input)&&equal(session.identity,manifest.identity)&&session.sourceInputSha256===manifest.inputSha256&&session.publicEvidenceManifestSha256===manifest.publicEvidenceManifestSha256,'RESULT_SAME_MATERIAL_INPUT_CHANGED');
    for(const key of ['userId','plan','evidence','claims','corrections','sourceStatuses','reviewScope','previous','dirtyHypothesisIds'])assert(equal(session.input[key],input.input[key]),'RESULT_SAME_MATERIAL_INPUT_CHANGED:'+key);
    assertSameMaterialPolicyTransition(session,input,manifest.evaluationPolicyTransition);
    assert(Number.isSafeInteger(terminal.steps)&&terminal.steps>0&&terminal.checkpointFileSha256===pins[relative(workspaceRoot,path.join(dir,'checkpoint.json'))],'RESULT_SAME_MATERIAL_CHECKPOINT_CHANGED');
    const stepFiles=(await readdir(path.join(dir,'steps'))).filter(n=>/^\d{6}\.finished\.json$/.test(n)).sort();assert(stepFiles.length===terminal.steps&&stepFiles.at(-1)===String(terminal.steps).padStart(6,'0')+'.finished.json','RESULT_SAME_MATERIAL_FINAL_STEP');
    const finalStep=await json(path.join(dir,'steps',stepFiles.at(-1)));assert(finalStep.step===terminal.steps,'RESULT_SAME_MATERIAL_STEP_NUMBER');
    proof={...assertCompletedBoundResult({session,work,finalStep,evaluation,gaps,report}),closedTerminalSha256:source.terminalSha256,sourcePublicEvidenceManifestSha256:manifest.publicEvidenceManifestSha256,...(manifest.evaluationPolicyTransition?{evaluationPolicyTransition:manifest.evaluationPolicyTransition}:{}),limitations:input.limitations,qualityAcceptance:false};
    packet={caseId:source.caseId,objective:session.input.plan.objective,audience:FIXTURES[source.caseId].audience,plan:session.input.plan,evidence:session.input.evidence,evaluation,report};
    identity={...manifest.identity,revision:session.input.reviewScope.revision,sourceSha256:manifest.sourceSha256,acceptanceLane:manifest.acceptanceLane,nativeFreshRun:false,fairThreeEngineComparison:false};
  }
  assertPublicResultPacket(packet,source.caseId);await dag.seal();
  return {protocol:RESULT_READER_PROTOCOL,source,identity,packet,packetSha256:hash(packet),proof,sourcePins:Object.fromEntries(Object.entries(pins).sort(([a],[b])=>a.localeCompare(b))),qualityAcceptance:false,humanReview:'not_performed',reportWriteback:false};
}
