import type {ResearchEvaluation} from '../types';
import {boundHash} from './bound-evaluation-identity';
export const SEPARATE_AUDIT_MARKER='## 核验记录索引 / Audit record index';
/** Stored evaluation/snapshot remains authoritative. This is a lossless export,
 * never another evaluation, model approval or deletion of withheld history. */
export function researchAuditBundle(evaluation:ResearchEvaluation){
  const seal=evaluation.boundEvaluation;if(!seal)throw Error('BOUND_AUDIT_BUNDLE_REQUIRED');
  return {protocol:'separate-research-audit-v1' as const,compileHash:seal.compileHash,boundEvaluation:seal,semanticReviewSummary:evaluation.semanticReviewSummary||null};
}
export function renderResearchAuditIndex(evaluation:ResearchEvaluation){
  const bundle=researchAuditBundle(evaluation),counts=Object.fromEntries(['pass','needs_revision','uncertain','failed'].map(status=>[status,bundle.boundEvaluation.reviews.filter(r=>r.status===status).length]));
  return [SEPARATE_AUDIT_MARKER,`报告展示协议：separate-audit-v1；结论指纹：${bundle.compileHash}；完整核验包 SHA-256：${boundHash(bundle)}。`,
    `本轮判断 ${bundle.boundEvaluation.statements.length} 条：pass ${counts.pass}，needs_revision ${counts.needs_revision}，uncertain ${counts.uncertain}，failed ${counts.failed}。历史解释审核 ${bundle.semanticReviewSummary?.audits.length||0} 条。数量表示处理记录，不是正确率或人工验收。`,
    '完整原稿、绑定原文、模型审核、技术失败及限制保存在同一研究版本的 evaluation.boundEvaluation 与 evaluation.semanticReviewSummary，并随快照 JSON 提供。未通过候选没有进入上方事实或背景结论；拆分展示不会改写或删除这些记录。按 statementId 或原文 evidence ID 可回查；历史版本保留原报告。'].join('\n\n');
}
