/** One recoverable native logical action. No model/DB-state substitution.
 * Every invocation requires a runtime boundary callback and the formal modules.
 * This driver never launches, retries, buys, contacts, or expands source scope. */
import assert from 'node:assert/strict';
import {readFile,readdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {REVISION_ACTION_PROTOCOL,readRevisionHistory,assertRevisionEvidence,assertHistoryPreserved,auditSyntheticConclusion,validateRevisionAuthorization} from './research-revision-action-v07.mjs';
import {OWNER,sha} from './current-agent-acceptance-v07.mjs';
const hash=v=>sha(JSON.stringify(v));
const save=(file,value)=>writeFile(file,JSON.stringify(value,null,2)+'\n',{flag:'wx'});
export async function readRevisionSteps(folder){
  const names=(await readdir(path.join(folder,'steps'))).sort(),steps=[];
  for(const name of names.filter(n=>/^\d{6}\.started\.json$/.test(n))){const stem=name.slice(0,6);assert(+stem===steps.length+1,'REVISION_STEP_SEQUENCE');assert(names.includes(stem+'.finished.json'),'REVISION_UNKNOWN_INFLIGHT_NO_REPLAY');const started=JSON.parse(await readFile(path.join(folder,'steps',name))),finished=JSON.parse(await readFile(path.join(folder,'steps',stem+'.finished.json')));assert(started.number===+stem&&finished.number===+stem&&finished.commandSha256===started.commandSha256&&hash(started.command)===started.commandSha256,'REVISION_STEP_RECEIPT_CHANGED');steps.push({started,finished});}
  assert(names.every(n=>/^\d{6}\.(started|finished)\.json$/.test(n)&&steps.some(s=>String(s.started.number).padStart(6,'0')===n.slice(0,6))),'REVISION_ORPHAN_STEP_RECEIPT');return steps;
}
/** Returns a visible stop instead of inventing model/source results. */
export async function nextRevisionAction({checked,authorization,modules,db,boundary,approval,expectedStepsSha256}){
  assert(typeof boundary==='function','REVISION_RUNTIME_BOUNDARY_REQUIRED');await boundary();validateRevisionAuthorization(authorization,checked);
  const {manifest:m,folder}=checked,source=m.parent.sourceState;
  assert(m.protocol===REVISION_ACTION_PROTOCOL&&modules.controller&&modules.request&&modules.revisions,'REVISION_FORMAL_MODULES_REQUIRED');
  const steps=await readRevisionSteps(folder);assert(expectedStepsSha256===hash(steps),'REVISION_STEPS_CHANGED');
  const finished=steps.at(-1)?.finished;
  assert(!finished?.error,'REVISION_FAILED_LOGICAL_ACTION_NO_IMPLICIT_REPLAY');
  let view=await modules.controller.getResearchRun(source.runId),binding=finished?.binding;
  assertRevisionEvidence(view,m,binding);assertHistoryPreserved(source.history,readRevisionHistory(path.join(folder,'research.db'),source));
  const done=steps.map(s=>s.started.action),base=source.revision,input=m.action.input,key=label=>`${m.batch}:${label}`;
  let action,command,invoke;
  if(m.action.kind==='correction'&&!done.includes('draftCorrections')){action='draftCorrections';command={action,expectedRevision:base,idempotencyKey:key(action),items:input.items};}
  else if(m.action.kind==='correction'&&!done.includes('applyCorrections')){action='applyCorrections';const draft=steps.find(s=>s.started.action==='draftCorrections')?.finished.result?.draftId;assert(draft,'REVISION_DRAFT_RECEIPT_REQUIRED');command={action,expectedRevision:base,idempotencyKey:key(action),draftId:draft};}
  else if(m.action.kind==='experiment_result'&&!done.includes('experimentDraft')){action='experimentDraft';command={action:'saveExperiment',expectedRevision:base,idempotencyKey:key(action),expectedExperimentVersion:0,card:input.cardDraft,thresholdsConfirmed:false};}
  else if(m.action.kind==='experiment_result'&&!done.includes('experimentReady')){action='experimentReady';const draft=steps.find(s=>s.started.action==='experimentDraft')?.finished.result;assert(draft?.experimentId&&draft.version===1,'REVISION_EXPERIMENT_DRAFT_REQUIRED');command={action:'saveExperiment',expectedRevision:base,idempotencyKey:key(action),experimentId:draft.experimentId,expectedExperimentVersion:1,card:input.cardReady,thresholdsConfirmed:true};}
  else if(m.action.kind==='experiment_result'&&!done.includes('submitExperimentResult')){action='submitExperimentResult';const ready=steps.find(s=>s.started.action==='experimentReady')?.finished.result;assert(ready?.experimentId&&ready.version===2,'REVISION_EXPERIMENT_READY_REQUIRED');command={action,expectedRevision:base,idempotencyKey:key(action),experimentId:ready.experimentId,experimentVersion:2,language:input.language,directObservationConfirmed:false,result:input.result};}
  else {
    assert(view.research.revision===base+1,'REVISION_NATIVE_CREATION_REQUIRED');
    if(view.status==='completed')return {status:'completed_pending_independent_review',view,stepsSha256:hash(steps),qualityAcceptance:false};
    if(['failed','paused','cancelled','clarifying','awaiting_plan'].includes(view.status))return {status:'operator_attention',reason:view.status,view,stepsSha256:hash(steps),resumable:false};
    if(['executing','replanning'].includes(view.current_stage))return {status:'limited_delivery',reason:'source_egress_not_authorized',view,stepsSha256:hash(steps)};
    const row=await db.validationRun.findUniqueOrThrow({where:{id:source.runId}});
    if(view.status==='awaiting_approval'){
      if(!approval)return {status:'awaiting_explicit_conclusion_approval',snapshotId:view.research.snapshotId,stepsSha256:hash(steps),view};
      assert(approval.snapshotId===view.research.snapshotId&&approval.revision===base+1&&approval.approved===true&&approval.actor==='isolated_engineering_test_operator','REVISION_EXACT_CONCLUSION_APPROVAL_REQUIRED');
      if(binding){const material=assertRevisionEvidence(view,m,binding);auditSyntheticConclusion(view.research.evaluation,material.evidenceId,input.cardReady.hypothesisIds[0]);}
      action='approve';command={snapshot_id:approval.snapshotId,approved:true,mode:m.action.kind==='experiment_result'?'experiment':'report'};
      invoke=()=>modules.controller.approveResearchConclusion(source.runId,{snapshotId:approval.snapshotId,approved:true,mode:command.mode});
    }else{action='advance';command={};invoke=()=>modules.controller.advanceResearchRun(source.runId);}
    command={...command,expectedRevision:base+1,expectedUpdatedAt:row.updatedAt.toISOString(),idempotencyKey:key(`${action}:${steps.length+1}`)};
    const fn=invoke;invoke=()=>modules.request.researchMutation(row,OWNER,action,command,fn,()=>modules.controller.getResearchRun(source.runId));
  }
  const number=steps.length+1,stem=String(number).padStart(6,'0'),commandSha256=hash(command),before=hash(steps);
  await boundary();assert.equal(hash(await readRevisionSteps(folder)),before,'REVISION_STEPS_CHANGED_BEFORE_CALL');
  await save(path.join(folder,'steps',stem+'.started.json'),{number,action,command,commandSha256,startedAt:new Date().toISOString(),parentSnapshotId:source.snapshotId});
  // Unknown exceptions deliberately leave started without finished. The host
  // must inspect closure; it may never infer a safe retry from a missing receipt.
  let result;
  if(invoke)result=await invoke();else{
    const first=await modules.revisions.mutateResearchInsights(OWNER,source.runId,command,source.projectId),beforeReplay=await db.researchMemoryOperation.count({where:{userId:OWNER,scope:`research-insights:${source.runId}`}});
    const replay=await modules.revisions.mutateResearchInsights(OWNER,source.runId,command,source.projectId);
    assert.deepEqual(replay.result,first.result,'REVISION_IDEMPOTENCY_RESULT_CHANGED');assert.equal(await db.researchMemoryOperation.count({where:{userId:OWNER,scope:`research-insights:${source.runId}`}}),beforeReplay,'REVISION_IDEMPOTENCY_EXTRA_OPERATION');result=first.result;
    if(action==='submitExperimentResult')binding={resultId:result.resultId,experimentId:result.experimentId,experimentVersion:2};
  }
  await boundary();view=await modules.controller.getResearchRun(source.runId);assertRevisionEvidence(view,m,binding);assertHistoryPreserved(source.history,readRevisionHistory(path.join(folder,'research.db'),source));
  await save(path.join(folder,'steps',stem+'.finished.json'),{number,action,commandSha256,finishedAt:new Date().toISOString(),result:invoke?{status:view.status,revision:view.research.revision,snapshotId:view.research.snapshotId}:result,...(binding?{binding}:{}),historyPreserved:true,viewIdentity:{runId:view.id,projectId:view.project_id,revision:view.research.revision,status:view.status}});
  return {status:'advanced',action,view,binding,stepsSha256:hash(await readRevisionSteps(folder)),qualityAcceptance:false};
}
