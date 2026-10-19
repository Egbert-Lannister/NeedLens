/** Offline contract fixtures. Not completed parents or real research runs. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {REVISION_ACTION_PROTOCOL,inspectRevisionParent,validateRevisionAction,validateRevisionAuthorization,assertRevisionEvidence,assertClosedRevisionAttempt,syntheticMaterial} from './research-revision-action-v07.mjs';
import {readRevisionSteps} from './research-revision-action-driver-v07.mjs';
import {sha,objectiveFor,FIXTURES,TARGET,SOURCES} from './current-agent-acceptance-v07.mjs';
const digest=v=>sha(JSON.stringify(v)),pin=sha('synthetic-pin');
const plan={objective:objectiveFor('sparse'),targetUsers:FIXTURES.sparse.audience,hypotheses:[{id:'h1',question:'Synthetic scope',importance:'core',requiresDirectFeedback:true}],markets:[{language:'en',priority:1},{language:'zh',priority:1}],sourceIds:[...SOURCES],tasks:[],assumptions:[]};
const sourceState={caseId:'sparse',runId:'synthetic-run',projectId:'synthetic-project',revision:1,snapshotId:'synthetic-snapshot',plan,evidence:[{id:'public-original',hypothesisIds:['h1']}],history:{}};
const correction={schemaVersion:1,caseId:'sparse',runId:sourceState.runId,projectId:sourceState.projectId,expectedRevision:1,sourceSnapshotId:sourceState.snapshotId,provenance:{kind:'engineering_ai_review_not_user_testimony',originalContextReviewed:true,containsPrivateMaterial:false,reviewer:'offline fixture',basis:'synthetic engineering review',observedAt:'2026-10-15T00:00:00.000Z'},items:[{kind:'interpretation',hypothesisId:'h1',evidenceId:'public-original',reason:'Synthetic correction, not new evidence'}]};
const parent={sourceState},material=syntheticMaterial(sourceState,'h1');
const manifest={protocol:REVISION_ACTION_PROTOCOL,batch:'revision-action-synthetic',parent,parentContractSha256:pin,action:{kind:'experiment_result',input:material},inputSha256:digest(material),sourceEgressAllowed:false};
function view(evidence,revision=2){return {id:sourceState.runId,project_id:sourceState.projectId,engine_version:3,server_advance:false,objective:plan.objective,research:{plan,revision,tasks:[],evidence}};}
test('same-material and archived parent contracts are rejected before loading data',async()=>{
  let read=0;await assert.rejects(inspectRevisionParent({kind:'same-material',caseId:'sparse',batch:'same-material-bound-test',execution:'test',manifestSha256:pin,processSha256:pin,terminalSha256:pin},{readResult:async()=>{read++;}}),/NATIVE_CONFIRMED/);assert.equal(read,0);
  await assert.rejects(inspectRevisionParent({kind:'legacy',caseId:'sparse'}),/RESULT_SOURCE/);
});
test('correction input stays bound to approved evidence and explicit non-testimony provenance',()=>{
  assert.equal(validateRevisionAction({kind:'correction',input:correction},parent).input,correction);
  for(const patch of [{runId:'other'},{sourceSnapshotId:'other'},{expectedRevision:2},{provenance:{...correction.provenance,containsPrivateMaterial:true}},{items:[{...correction.items[0],evidenceId:'unknown'}]}])assert.throws(()=>validateRevisionAction({kind:'correction',input:{...correction,...patch}},parent));
});
test('synthetic experiment input is the existing exact authorized material, not a new fixture',()=>{
  assert.equal(validateRevisionAction(manifest.action,parent).input,material);
  assert.throws(()=>validateRevisionAction({kind:'experiment_result',input:{...material,result:{...material.result,observations:'A real participant paid'}}},parent),/EXACT_SYNTHETIC/);
  assert.throws(()=>validateRevisionAction(manifest.action,{sourceState:{...sourceState,caseId:'consumer'}}));
});
test('synthetic authorization retains separate explicit private exception and fixed gateway',()=>{
  const checked={manifest,manifestSha256:pin};
  const authorization={schemaVersion:1,protocol:'synthetic_experiment_result_revision_v1',authorized:true,authority:{kind:'direct_human_user_approval',reference:'synthetic-offline-test-only'},grantedAt:'2026-10-15T00:00:00.000Z',batch:manifest.batch,manifestSha256:pin,parentContractSha256:pin,inputSha256:manifest.inputSha256,target:TARGET,retryScope:'unchanged_production_bounded_per_call_retries_and_explicit_resume_same_material',sourceEgressAllowed:false,allowedPrivateMaterial:'exact_registered_synthetic_result_only',artifactMode:'experiment'};
  assert.equal(validateRevisionAuthorization(authorization,checked),authorization);
  for(const patch of [{sourceEgressAllowed:true},{inputSha256:sha('other')},{allowedPrivateMaterial:'all_private'},{target:{...TARGET,model:'other'}}])assert.throws(()=>validateRevisionAuthorization({...authorization,...patch},checked));
});
test('private results are never promoted to public and exactly one authorized result is required',()=>{
  const binding={resultId:'result',experimentId:'experiment',experimentVersion:2};
  const evidence={id:'e-result',sourceId:'manual',kind:'manual',method:'user_submitted_experiment',externalId:'result',parentId:'experiment',url:'experiment:experiment/results/result',title:material.cardReady.title,text:material.result.observations,language:'en',completeness:'partial',hypothesisIds:['h1'],metadata:{resultId:'result',experimentId:'experiment',experimentVersion:2,resultKind:'self_report',private:true,userAttested:true,directFeedbackVerified:false,paymentVerified:false,independentlyVerified:false,marketVerified:false,marketIndependentlyVerified:false,marketAttribution:'unknown',provenanceAttestation:'not_confirmed_as_first_hand',metrics:material.result.metrics,sources:material.result.sources,limitations:material.result.limitations}};
  assert.equal(assertRevisionEvidence(view([evidence]),manifest,binding).private,true);
  assert.throws(()=>assertRevisionEvidence(view([evidence,evidence]),manifest,binding),/SINGLE_PRIVATE/);
  assert.throws(()=>assertRevisionEvidence(view([{...evidence,metadata:{...evidence.metadata,paymentVerified:true}}]),manifest,binding),/PROMOTION/);
  assert.throws(()=>assertRevisionEvidence(view([evidence]),{...manifest,action:{kind:'correction',input:correction}},binding),/UNAUTHORIZED_PRIVATE/);
});
test('unknown process or physical/logical in-flight work cannot authorize replay',()=>{
  const receipt={closedAt:'2026-10-15T00:00:00.000Z',signal:null,exitCode:1,childStarted:true,childPid:123,workerPid:124};
  assert.throws(()=>assertClosedRevisionAttempt({...receipt,closedAt:null},{closed:true},[]),/UNKNOWN_PROCESS/);
  assert.throws(()=>assertClosedRevisionAttempt(receipt,{closed:false},[]),/UNKNOWN_INFLIGHT/);
  assert.throws(()=>assertClosedRevisionAttempt(receipt,{closed:true},[{started:{commandSha256:pin}}]),/UNKNOWN_INFLIGHT/);
});
test('logical action ledger rejects interrupted, altered and orphan receipts',async()=>{
  const folder=await mkdtemp(path.join(os.tmpdir(),'n2c-revision-ledger-'));await mkdir(path.join(folder,'steps'));
  const command={action:'draftCorrections'},start={number:1,command,commandSha256:digest(command)};
  await writeFile(path.join(folder,'steps/000001.started.json'),JSON.stringify(start),{flag:'wx'});
  await assert.rejects(readRevisionSteps(folder),/UNKNOWN_INFLIGHT/);
  await writeFile(path.join(folder,'steps/000001.finished.json'),JSON.stringify({number:1,commandSha256:sha('changed')}),{flag:'wx'});
  await assert.rejects(readRevisionSteps(folder),/RECEIPT_CHANGED/);
});
