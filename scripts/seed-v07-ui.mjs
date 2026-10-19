// Deliberately synthetic UI fixtures, never an effectiveness benchmark or user research.
import { PrismaClient } from '@prisma/client';
import { hash } from 'bcryptjs';
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
const folder=path.resolve(process.env.V07_UI_FIXTURE_FOLDER || 'prisma/backups/verification-v07-ui');
const allowedRoot=path.resolve('prisma/backups');
if (!folder.startsWith(`${allowedRoot}${path.sep}verification-v07-ui`)) throw new Error('UI fixtures must remain in the named verification backup namespace');
mkdirSync(folder,{recursive:true});
process.env.DATABASE_URL=`file:${path.join(folder,'ui.db').replaceAll('\\','/')}`;
const initialize=new PrismaClient({datasourceUrl:process.env.DATABASE_URL});await initialize.$executeRawUnsafe('PRAGMA user_version = 0');await initialize.$disconnect();
execFileSync(process.execPath,[path.resolve('node_modules/prisma/build/index.js'),'migrate','deploy'],{env:process.env,stdio:'inherit',windowsHide:true});
const db=new PrismaClient({datasourceUrl:process.env.DATABASE_URL});
try{
  await db.user.upsert({where:{id:'v07-ui-owner'},create:{id:'v07-ui-owner',email:'v07-ui@example.invalid',name:'UI fixture only',passwordHash:await hash('Need2Code-Local-QA-Only!',10)},update:{}});
  await db.project.upsert({where:{id:'v07-ui-project'},create:{id:'v07-ui-project',userId:'v07-ui-owner',title:'工程界面夹具：收藏转行动',ideaDescription:'UI测试数据，不是真实需求验证',targetUsers:'合成测试用户'},update:{}});
  const plan={objective:'工程界面夹具：验证纠错、实验卡片和版本历史',targetUsers:'合成测试用户（不是实际受访者）',markets:[{language:'zh',priority:1},{language:'en',priority:1}],sourceIds:['web'],hypotheses:[{id:'h1',question:'[夹具] 收藏后难以复习是否为反复痛点？',importance:'core',requiresDirectFeedback:true},{id:'h2',question:'[Fixture] Would an explicit action step help?',importance:'supporting',requiresDirectFeedback:false}],tasks:[],assumptions:['Synthetic UI fixture only; not real market evidence.']};
  const records=[{id:'ui-evidence-zh',sourceId:'manual',externalId:'ui-zh',url:'manual:ui-fixture-zh',text:'[合成夹具] 我经常收藏文章，但之后没有复习。',kind:'manual',retrievedAt:new Date().toISOString(),language:'zh',method:'engineering_fixture',completeness:'full',independentKey:'manual:fixture-zh',contentHash:'fixture-zh',hypothesisIds:['h1'],metadata:{private:true,fixture:true}},{id:'ui-evidence-en',sourceId:'manual',externalId:'ui-en',url:'manual:ui-fixture-en',text:'[Synthetic fixture] I already use a weekly reminder; another tool may not help.',kind:'manual',retrievedAt:new Date().toISOString(),language:'en',method:'engineering_fixture',completeness:'full',independentKey:'manual:fixture-en',contentHash:'fixture-en',hypothesisIds:['h2'],metadata:{private:true,fixture:true}}];
  const evaluation={hypotheses:[{hypothesisId:'h1',status:'insufficient',supportingEvidenceIds:['ui-evidence-zh'],opposingEvidenceIds:[],rationale:'工程夹具只能用于测试引用与纠错操作，不是真实市场结论。',gaps:['需要真实目标用户材料'],citations:[{evidenceId:'ui-evidence-zh',quote:records[0].text}]},{hypothesisId:'h2',status:'insufficient',supportingEvidenceIds:[],opposingEvidenceIds:['ui-evidence-en'],rationale:'Synthetic counterexample demonstrates opposing citations, not a market verdict.',gaps:['Need actual observations'],citations:[{evidenceId:'ui-evidence-en',quote:records[1].text}]}],sufficiency:'insufficient',opportunity:'uncertain',summary:'[UI工程夹具] 真实研究结论仍未知。',marketFindings:[{language:'zh',summary:'仅合成夹具',evidenceIds:['ui-evidence-zh']},{language:'en',summary:'Synthetic fixture only',evidenceIds:['ui-evidence-en']}],conflicts:[],unknowns:['真实需求与支付均未验证'],nextActions:['收集真实材料；当前数据仅用于UI工程验收'],needsUserEvidence:true,suggestedTasks:[]};
  const state={revision:1,inputKind:'idea',markets:plan.markets,sourceIds:plan.sourceIds,answers:{},messages:[],questions:[],planVersion:1,round:1,noProgressRounds:0,lastEvidenceCount:0,stopReason:'user_evidence_required',sourceStatuses:[],snapshotId:'ui-snapshot-r1'};
  await db.validationRun.upsert({where:{id:'v07-ui-run'},create:{id:'v07-ui-run',projectId:'v07-ui-project',objective:plan.objective,engineVersion:3,serverAdvance:false,status:'awaiting_approval',currentStage:'reporting',approvalStatus:'requested',researchState:JSON.stringify(state)},update:{}});
  await db.researchPlan.upsert({where:{id:'ui-plan-r1'},create:{id:'ui-plan-r1',runId:'v07-ui-run',revision:1,version:1,data:JSON.stringify(plan),approvedAt:new Date()},update:{}});
  for(const e of records)await db.researchEvidence.upsert({where:{id:e.id},create:{id:e.id,runId:'v07-ui-run',revision:1,dedupeKey:e.id,contentHash:e.contentHash,independentKey:e.independentKey,sourceId:e.sourceId,kind:e.kind,url:e.url,data:JSON.stringify(e),hypothesisIds:JSON.stringify(e.hypothesisIds)},update:{}});
  await db.researchEvaluation.upsert({where:{id:'ui-evaluation-r1'},create:{id:'ui-evaluation-r1',runId:'v07-ui-run',revision:1,round:1,newEvidenceCount:0,data:JSON.stringify(evaluation)},update:{}});
  await db.researchSnapshot.upsert({where:{id:'ui-snapshot-r1'},create:{id:'ui-snapshot-r1',runId:'v07-ui-run',revision:1,plan:JSON.stringify(plan),evidence:JSON.stringify(records),evaluation:JSON.stringify(evaluation),report:'# UI工程夹具\n\n不是真实需求验证报告。'},update:{}});
  const card={template:'interview',title:'[工程夹具] 最近一次收藏后发生了什么？',hypothesisIds:['h1'],audience:'测试对象条件示例，非真实招募',recruitment:'请用户自行确认招募条件，应用不外联',steps:['回顾一次最近的收藏行为','询问之后是否复习'],questions:['当时想完成什么？'],metrics:[{name:'重复痛点',definition:'用户描述具体场景',decisionRule:'至少3例（建议阈值待确认）',proposed:true}],risks:['回忆偏差'],materials:['用户自愿提供的记录'],features:[{name:'记录收藏后的行动',hypothesisId:'h1',kind:'experiment',measurement:'是否发生可观察的后续行动'}],limitations:['工程夹具，不是真实验证计划']};
  await db.researchExperimentV3.upsert({where:{id:'ui-experiment'},create:{id:'ui-experiment',runId:'v07-ui-run',revision:1,data:JSON.stringify(card)},update:{}});
  await db.researchExperimentVersionV3.upsert({where:{experimentId_version:{experimentId:'ui-experiment',version:1}},create:{experimentId:'ui-experiment',runId:'v07-ui-run',revision:1,version:1,status:'draft',data:JSON.stringify(card)},update:{}});
  // A separate fixture lets result submission and corrections be tested without a paid model call.
  for(const prefix of ['result','editor']){
  const experimentRun=prefix==='result'?'v07-ui-experiment-run':'v07-ui-editor-run';
  const experimentPlan={...plan,objective:prefix==='result'?'工程界面夹具：独立验证实验结果回填':'工程界面夹具：未保存编辑保护'};
  const experimentRecords=records.map(e=>({...e,id:`${prefix}-${e.id}`}));
  const experimentEvaluation=JSON.parse(JSON.stringify(evaluation).replaceAll('ui-evidence-',`${prefix}-ui-evidence-`));
  await db.validationRun.upsert({where:{id:experimentRun},create:{id:experimentRun,projectId:'v07-ui-project',objective:experimentPlan.objective,engineVersion:3,serverAdvance:false,status:'awaiting_approval',currentStage:'reporting',approvalStatus:'requested',researchState:JSON.stringify({...state,snapshotId:`${prefix}-ui-snapshot-r1`})},update:{}});
  await db.researchPlan.upsert({where:{id:`${prefix}-ui-plan-r1`},create:{id:`${prefix}-ui-plan-r1`,runId:experimentRun,revision:1,version:1,data:JSON.stringify(experimentPlan),approvedAt:new Date()},update:{}});
  for(const e of experimentRecords)await db.researchEvidence.upsert({where:{id:e.id},create:{id:e.id,runId:experimentRun,revision:1,dedupeKey:e.id,contentHash:e.contentHash,independentKey:e.independentKey,sourceId:e.sourceId,kind:e.kind,url:e.url,data:JSON.stringify(e),hypothesisIds:JSON.stringify(e.hypothesisIds)},update:{}});
  await db.researchEvaluation.upsert({where:{id:`${prefix}-ui-evaluation-r1`},create:{id:`${prefix}-ui-evaluation-r1`,runId:experimentRun,revision:1,round:1,newEvidenceCount:0,data:JSON.stringify(experimentEvaluation)},update:{}});
  await db.researchSnapshot.upsert({where:{id:`${prefix}-ui-snapshot-r1`},create:{id:`${prefix}-ui-snapshot-r1`,runId:experimentRun,revision:1,plan:JSON.stringify(experimentPlan),evidence:JSON.stringify(experimentRecords),evaluation:JSON.stringify(experimentEvaluation),report:'# UI工程夹具\n\n实验回填工程验证，不是真实研究。'},update:{}});
  await db.researchExperimentV3.upsert({where:{id:`${prefix}-ui-experiment`},create:{id:`${prefix}-ui-experiment`,runId:experimentRun,revision:1,status:'ready',data:JSON.stringify(card)},update:{}});
  await db.researchExperimentVersionV3.upsert({where:{experimentId_version:{experimentId:`${prefix}-ui-experiment`,version:1}},create:{experimentId:`${prefix}-ui-experiment`,runId:experimentRun,revision:1,version:1,status:'ready',thresholdsConfirmedAt:new Date(),data:JSON.stringify(card)},update:{}});
  }
  console.log('UI fixture ready: http://localhost:3057/projects/v07-ui-project ; isolated db only.');
}finally{await db.$disconnect();}
