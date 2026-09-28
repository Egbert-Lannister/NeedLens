// Explicit isolated UI fixture; cannot target the normal application database.
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
const url = process.env.DATABASE_URL || '';
if (!/^file:\.\/backups\/verification-[\w-]+\/test\.db$/.test(url)) throw new Error('Set DATABASE_URL to an isolated verification database only.');
const db = new PrismaClient({ datasourceUrl: url });
try {
  const email = 'ui-smoke@example.invalid';
  const user = await db.user.upsert({ where: { email }, create: { email, passwordHash: await bcrypt.hash('Local-test-only-2026!', 10) }, update: {} });
  const project = await db.project.create({ data: { userId: user.id, title: 'UI QA — disposable research fixtures', ideaDescription: '界面验收测试：这是合成测试数据，不是实际需求结论。' } });
  const plan = { objective: project.ideaDescription, targetUsers: 'QA fixture', markets: [{ language: 'zh', priority: 1 }], sourceIds: ['web'], hypotheses: [{ id: 'h1', question: '能否显示可编辑计划和证据不足结论？', importance: 'core', requiresDirectFeedback: false }], tasks: [{ id: 't1', kind: 'discover', sourceId: 'web', query: '需求验证', language: 'zh', hypothesisIds: ['h1'], rationale: 'QA only: test plan rendering' }], assumptions: ['仅用于界面验收，不是产品研究。'] };
  const evaluation = { hypotheses: [{ hypothesisId: 'h1', status: 'insufficient', supportingEvidenceIds: [], opposingEvidenceIds: [], rationale: 'QA: no evidence provided', gaps: ['No source data'], citations: [] }], sufficiency: 'insufficient', opportunity: 'uncertain', summary: '仅为界面测试：没有证据，因此结论未知。', marketFindings: [{ language: 'zh', summary: '未采集', evidenceIds: [] }], conflicts: [], unknowns: ['付费意愿未知'], nextActions: ['收集一手材料'], needsUserEvidence: true, suggestedTasks: [] };
  const artifacts = { report: '# UI QA report\n\n合成验收数据；证据不足，不能推断没有需求。', actionPlan: '# 下一步\n\n收集真实材料后再判断。', mode: 'report' };
  const state = { revision: 1, inputKind: 'question', markets: plan.markets, sourceIds: ['web'], answers: {}, messages: [], questions: [], planVersion: 1, round: 1, noProgressRounds: 0, lastEvidenceCount: 0, stopReason: 'user_evidence_required', sourceStatuses: [] };
  const pending = await db.validationRun.create({ data: { projectId: project.id, engineVersion: 2, serverAdvance: false, objective: 'QA：计划确认', status: 'awaiting_plan', currentStage: 'planning', researchState: JSON.stringify(state) } });
  await db.researchPlan.create({ data: { runId: pending.id, revision: 1, version: 1, data: JSON.stringify(plan) } });
  const final = await db.validationRun.create({ data: { projectId: project.id, engineVersion: 2, serverAdvance: false, objective: 'QA：结论确认和试验版选择', status: 'awaiting_approval', currentStage: 'reporting', approvalStatus: 'requested', researchState: JSON.stringify(state) } });
  await db.researchPlan.create({ data: { runId: final.id, revision: 1, version: 1, data: JSON.stringify(plan), approvedAt: new Date() } });
  await db.researchEvaluation.create({ data: { runId: final.id, revision: 1, round: 1, data: JSON.stringify(evaluation), newEvidenceCount: 0 } });
  await db.researchSnapshot.create({ data: { runId: final.id, revision: 1, plan: JSON.stringify(plan), evidence: '[]', evaluation: JSON.stringify(evaluation), report: artifacts.report, artifacts: JSON.stringify(artifacts) } });
  console.log(JSON.stringify({ projectId: project.id, planRunId: pending.id, conclusionRunId: final.id, email }));
} finally { await db.$disconnect(); }
