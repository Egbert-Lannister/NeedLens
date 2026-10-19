import type { EvidenceRecord } from "../types";
import type { BoundEvaluationWork, BoundSelection, BoundStatement, BoundStatementReview } from "./bound-evaluation-types";
import type { boundStepAudit } from "./bound-step-audit";

/** Server-selected input identity, not permission. Keep the original memory
 * version even if the input later becomes excluded or its metadata changes. */
export type StepAuditInputSource = { evidenceId: string; contentHash: string; memoryVersionId?: string };
export function captureStepAuditSources(records: readonly EvidenceRecord[]): StepAuditInputSource[] {
  return records.map(record => {
    const memoryVersionId = (record.metadata?.memory as { versionId?: string } | undefined)?.versionId;
    return { evidenceId: record.id, contentHash: record.contentHash, ...(memoryVersionId ? { memoryVersionId } : {}) };
  });
}
export type StepAuditSourceReference = { evidenceId: string; contentHash?: string; quote?: string };
type Audit = ReturnType<typeof boundStepAudit>;

/** Only inspect the server-created envelope/registries, never IDs in raw model
 * responses or diagnostic prose. A superseded hash does not copy old bodies. */
export function boundAuditSourceReferences(audit: Audit, before?: BoundEvaluationWork, after?: BoundEvaluationWork): StepAuditSourceReference[] {
  if (!audit) return [];
  const refs: StepAuditSourceReference[] = [];
  const binding = (source: BoundSelection) => { refs.push({ evidenceId: source.evidenceId, contentHash: source.contentHash, quote: source.quote }); };
  const statement = (value: BoundStatement) => { value.bindings.forEach(binding); };
  const review = (value: BoundStatementReview) => {
    if (value.reuse) { statement(value.reuse.originalStatement); review(value.reuse.originalReview); }
  };
  const work = "checkpoint" in audit ? audit.checkpoint : after || before;
  const requireWork = () => { if (!work) throw Error("STEP_AUDIT_SOURCE_REGISTRY_MISSING"); return work; };
  const selected = (ids: readonly string[]) => {
    const registry = requireWork();
    for (const ref of ids) { const source = registry.selections.find(s => s.ref === ref); if (!source) throw Error("STEP_AUDIT_SOURCE_REF_MISSING"); binding(source); }
  };
  const statements = (ids: readonly string[]) => {
    const registry = requireWork();
    for (const id of ids) { const value = registry.statements.find(s => s.id === id); if (!value) throw Error("STEP_AUDIT_STATEMENT_MISSING"); statement(value); }
  };
  const task = (id: string) => {
    const registry = requireWork(), entry = registry.tasks.find(t => t.id === id);
    if (!entry) throw Error("STEP_AUDIT_TASK_MISSING");
    selected(entry.selectionRefs || []); statements(entry.statementIds || []);
    if (entry.scopeId) {
      const scope = registry.scopes.find(s => s.id === entry.scopeId);
      if (!scope) throw Error("STEP_AUDIT_SCOPE_MISSING");
      selected(scope.selectionRefs);
    }
    if (entry.kind === "aggregate") registry.statements.forEach(statement);
  };
  if ("checkpoint" in audit) {
    const checkpoint = audit.checkpoint;
    checkpoint.selections.forEach(binding); checkpoint.statements.forEach(statement); checkpoint.reviews.forEach(review);
    for (const prior of checkpoint.semanticReviewSummary.audits) refs.push({ evidenceId: prior.evidenceId, quote: prior.quote });
    for (const failure of checkpoint.semanticReviewSummary.semanticReviewFailures?.audits || []) refs.push({ evidenceId: failure.evidenceId, quote: failure.quote });
  } else if (audit.statements) {
    if (!audit.reviews || !audit.draftAudits || !audit.reviewAudits || !audit.scopeAudits) throw Error("STEP_AUDIT_DELTA_MISSING");
    audit.statements.forEach(statement); audit.reviews.forEach(review);
    statements(audit.reviews.map(value => value.statementId));
    for (const value of audit.draftAudits) task(value.taskId);
    for (const value of audit.reviewAudits) statements(value.reviewedStatementIds);
    for (const value of audit.scopeAudits) task(value.taskId);
    if (audit.aggregateAudit) statements(audit.aggregate?.statementIds || []);
  }
  return refs;
}
