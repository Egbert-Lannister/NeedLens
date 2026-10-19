/** Independent permission-boundary contract tests. No live DB or model. */
import { beforeEach, describe, expect, it, vi } from "vitest";
const h=vi.hoisted(()=>({
  run:{id:"run",projectId:"project",engineVersion:3,researchState:"{}"},
  owner:"owner",snapshot:null as null|{id:string;runId:string;revision:number;createdAt:Date;approvedAt:Date|null;plan:string;evidence:string;evaluation:string;report:string;artifacts:string|null},
  links:[] as Array<{evidenceId:string;versionId:string}>,denied:new Set<string>(),checks:[] as Array<{tx:unknown;userId:string;projectId:string;versionId:string}>,queries:[] as unknown[],snapshotReads:0,
}));
vi.mock("@/lib/db",()=>{const tx={
  validationRun:{findFirst:async({where}:{where:{id:string;projectId:string;engineVersion:number;project:{userId:string}}})=>{h.queries.push(where);return where.id===h.run.id&&where.projectId===h.run.projectId&&where.engineVersion===h.run.engineVersion&&where.project.userId===h.owner?h.run:null;}},
  researchSnapshot:{findFirst:async({where}:{where:{id:string;runId:string}})=>{h.snapshotReads++;return h.snapshot?.id===where.id&&h.snapshot.runId===where.runId?h.snapshot:null;}},
  researchEvidenceLink:{findMany:async({where}:{where:{evidenceId:{in:string[]}}})=>h.links.filter(link=>where.evidenceId.in.includes(link.evidenceId))},
};return {prisma:{$transaction:async<T>(operation:(transaction:typeof tx)=>Promise<T>)=>operation(tx)}};});
vi.mock("../memory/query",()=>({assertMemoryVersionAccess:async(tx:unknown,userId:string,projectId:string,versionId:string)=>{h.checks.push({tx,userId,projectId,versionId});if(h.denied.has(versionId))throw Object.assign(Error("Stored material is no longer authorized"),{code:"MEMORY_ACCESS_REVOKED",status:403});return {};}}));
import { exportResearchSnapshot } from "./snapshot-export";
beforeEach(()=>{h.run={id:"run",projectId:"project",engineVersion:3,researchState:"{}"};h.owner="owner";h.snapshot={id:"snapshot-old",runId:"run",revision:1,createdAt:new Date("2026-10-01T00:00:00.000Z"),approvedAt:new Date("2026-10-02T00:00:00.000Z"),plan:JSON.stringify({objective:"Saved original objective"}),evidence:JSON.stringify([{id:"e1",text:"Saved original evidence",metadata:{memory:{versionId:"memory-v1"}}}]),evaluation:JSON.stringify({summary:"Saved judgment, not a recomputed conclusion",boundEvaluation:{compileHash:"f".repeat(64),statements:[{id:"withheld",text:"Saved withheld candidate"}],reviews:[{statementId:"withheld",status:"needs_revision"}]},semanticReviewSummary:{audits:[{claimId:"old-claim"}]}}),report:"Saved report bytes\r\n",artifacts:JSON.stringify({report:"Saved report bytes\r\n",prd:"Saved unvalidated PRD"})};h.links=[];h.denied=new Set();h.checks=[];h.queries=[];h.snapshotReads=0;});
describe("saved snapshot export authorization",()=>{
  it("exports the saved historical snapshot, withheld candidate and audit without current claim reconstruction",async()=>{
    h.run.researchState=JSON.stringify({revision:9,scopeBatchPolicy:"new-policy"});
    const result=await exportResearchSnapshot("owner","project","run","snapshot-old");
    expect(result.revision).toBe(1);expect(result.report).toBe("Saved report bytes\r\n");expect(result.plan.objective).toBe("Saved original objective");expect(result.artifacts.prd).toBe("Saved unvalidated PRD");
    expect(result.audit?.boundEvaluation).toEqual(JSON.parse(h.snapshot!.evaluation).boundEvaluation);expect(result.audit?.semanticReviewSummary).toEqual({audits:[{claimId:"old-claim"}]});expect(result.approvedAt).toBe("2026-10-02T00:00:00.000Z");
    expect(h.checks.map(c=>c.versionId)).toEqual(["memory-v1"]);expect(h.checks[0]).toMatchObject({userId:"owner",projectId:"project"});
  });
  it.each([["foreign-owner","project","run"],["owner","foreign-project","run"],["owner","project","foreign-run"]])("rejects wrong owner/project/run before reading snapshot (%s,%s,%s)",async(userId,projectId,runId)=>{
    await expect(exportResearchSnapshot(userId,projectId,runId,"snapshot-old")).rejects.toMatchObject({code:"NOT_FOUND",status:404});expect(h.snapshotReads).toBe(0);expect(h.checks).toHaveLength(0);
  });
  it("rejects a snapshot from another run without revealing its contents",async()=>{
    h.snapshot!.runId="another-run";await expect(exportResearchSnapshot("owner","project","run","snapshot-old")).rejects.toMatchObject({code:"NOT_FOUND",status:404});expect(h.checks).toHaveLength(0);
  });
  it.each(["run","evaluation"])("blocks an explicitly purged %s before source or bundle export",async target=>{
    if(target==="run")h.run.researchState=JSON.stringify({purged:true});else h.snapshot!.evaluation=JSON.stringify({purged:true});
    await expect(exportResearchSnapshot("owner","project","run","snapshot-old")).rejects.toMatchObject({code:"SOURCE_PURGED",status:410});expect(h.checks).toHaveLength(0);
  });
  it("revoked metadata-only materials block even a previously approved snapshot",async()=>{
    h.denied.add("memory-v1");await expect(exportResearchSnapshot("owner","project","run","snapshot-old")).rejects.toMatchObject({code:"MEMORY_ACCESS_REVOKED",status:403});
  });
  it("checks original evidence links even without embedded memory metadata and deduplicates version checks",async()=>{
    h.snapshot!.evidence=JSON.stringify([{id:"e1",text:"Saved source without embedded memory"},{id:"e2",text:"Another source",metadata:{memory:{versionId:"memory-v2"}}}]);
    h.links=[{evidenceId:"e1",versionId:"memory-v1"},{evidenceId:"e2",versionId:"memory-v2"}];h.denied.add("memory-v1");
    await expect(exportResearchSnapshot("owner","project","run","snapshot-old")).rejects.toMatchObject({code:"MEMORY_ACCESS_REVOKED"});
    h.denied.clear();h.checks=[];await exportResearchSnapshot("owner","project","run","snapshot-old");expect(h.checks.map(c=>c.versionId).sort()).toEqual(["memory-v1","memory-v2"]);expect(h.checks[0].tx).toBe(h.checks[1].tx);
  });
  it("keeps old non-bound snapshots readable without inventing an audit bundle or approval",async()=>{
    h.snapshot!.evaluation=JSON.stringify({summary:"Legacy saved result"});h.snapshot!.approvedAt=null;h.snapshot!.artifacts=null;
    const result=await exportResearchSnapshot("owner","project","run","snapshot-old");expect(result.audit).toBeNull();expect(result.approvedAt).toBeNull();expect(result.artifacts).toBeNull();
  });
});
