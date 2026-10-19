import { describe, expect, it } from "vitest";
import { boundStepAudit } from "./bound-step-audit";
import { boundAuditSourceReferences, captureStepAuditSources } from "./step-audit-sources";
import type { BoundEvaluationWork, BoundSelection, BoundStatementReview } from "./bound-evaluation-types";
import type { EvidenceRecord } from "../types";

const selection = (id:string,ref="b0"):BoundSelection => ({ref,evidenceId:id,hypothesisId:"h1",market:{language:"en"},role:"context",quote:`original ${id}`,sourceRef:id,reviewIdentity:"review",contentHash:`hash-${id}`,textSha256:"text",quoteSha256:"quote",context:{before:"",after:""},source:{sourceId:"web",url:`https://example.invalid/${id}`,kind:"article",retrievedAt:"2026-01-01T00:00:00Z",completeness:"full",language:"en",independentKey:id}});
function work(id:string):BoundEvaluationWork{return {protocol:"bound-statements-v1",inputFingerprint:id,checkpointHash:id,status:"working",stage:"draft",sequence:0,scopes:[],selections:[selection(id)],tasks:[],statements:[],reviews:[],draftAudits:[],reviewAudits:[],scopeAssessments:[],gapReviews:[],scopeAudits:[],semanticReviewSummary:{reviewer:"ai",protocolVersion:1,totalCitationUnits:0,reviewedCitationUnits:0,pendingCitationUnits:0,limitations:[],audits:[]}};}
const review=(statementId:string):BoundStatementReview=>({statementId,statementSha256:"s",bindingsSha256:"b",status:"pass",reason:"synthetic",limitations:[]});

describe("server-owned step audit source provenance",()=>{
  it("does not authorize an unused old registry when no body is written",()=>{
    const old=work("excluded-old");
    expect(boundAuditSourceReferences(boundStepAudit(old,old,[]),old,old)).toEqual([]);
  });
  it("initialized checkpoint depends on its actual body, not the superseded hash",()=>{
    const before=work("excluded-old"),after=work("active-new"),audit=boundStepAudit(before,after,[]);
    expect(audit).toHaveProperty("supersededCheckpointHash",before.checkpointHash);
    expect(boundAuditSourceReferences(audit,before,after).map(r=>r.evidenceId)).toEqual(["active-new"]);
  });
  it("delta review and exact reused original retain their distinct source bindings",()=>{
    const before=work("current"),current={id:"s1",kind:"fact" as const,role:"context" as const,text:"synthetic",selectionRefs:["b0"],hypothesisId:"h1",market:{language:"en" as const},bindings:[selection("current")]};
    before.statements=[current];
    const after=structuredClone(before);after.sequence=1;after.checkpointHash="changed";
    after.reviews=[{...review("s1"),reuse:{protocol:"confirmed-scope-review-reuse-v1",receiptHash:"receipt",scopeDependencyHash:"dep",source:{snapshotId:"old",snapshotHash:"snap",revision:1,compileHash:"compile",scopeId:"scope"},originalStatement:{...current,id:"old-statement",bindings:[selection("old-revision-source")]},originalReview:review("old-statement"),selectionMapping:[{from:"b0",to:"b0"}]}}];
    expect(new Set(boundAuditSourceReferences(boundStepAudit(before,after,[]),before,after).map(r=>r.evidenceId))).toEqual(new Set(["current","old-revision-source"]));
  });
  it("uses server task registration, not model-invented IDs inside raw response",()=>{
    const before=work("actual"),after=structuredClone(before);after.sequence=1;after.checkpointHash="next";
    after.tasks=[{id:"draft-1",kind:"draft",selectionRefs:["b0"],status:"completed"}];
    after.draftAudits=[{taskId:"draft-1",inputHash:"input",response:{evidenceId:"unrelated-excluded",statementIds:["invented"]},statementIds:[],usage:[]}];
    expect(boundAuditSourceReferences(boundStepAudit(before,after,[]),before,after).map(r=>r.evidenceId)).toEqual(["actual"]);
    after.tasks=[];
    expect(()=>boundAuditSourceReferences(boundStepAudit(before,after,[]),before,after)).toThrow("STEP_AUDIT_TASK_MISSING");
  });
  it("keeps actual original quotes in initialized semantic audit dependencies",()=>{
    const after=work("current");after.semanticReviewSummary.audits=[{hypothesisId:"h1",evidenceId:"excluded-in-audit",quote:"original old text",originalStatement:"old interpretation",audienceFit:"uncertain",grounding:"qualified",role:"context",reason:"old",limitations:[],model:"synthetic",reviewedAt:"2026-01-01T00:00:00Z"}];
    expect(boundAuditSourceReferences(boundStepAudit(undefined,after,[]),undefined,after)).toContainEqual({evidenceId:"excluded-in-audit",quote:"original old text"});
  });
  it("captures immutable identity and memory version, not a pointer to mutable metadata",()=>{
    const original={id:"input",contentHash:"hash",metadata:{memory:{versionId:"original-version"}}} as EvidenceRecord;
    const captured=captureStepAuditSources([original]);original.contentHash="changed";original.metadata={excluded:true};
    expect(captured).toEqual([{evidenceId:"input",contentHash:"hash",memoryVersionId:"original-version"}]);
  });
});
