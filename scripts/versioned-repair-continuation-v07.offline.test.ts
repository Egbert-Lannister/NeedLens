import {describe,it,expect,vi,afterEach} from "vitest";
import {mkdtemp,readdir,readFile,writeFile,rm} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {FROZEN_ROOT,sha,fileHash} from "./continue-benchmark-v07.mjs";
import {VersionedReviewAudit,assertAppendOnly,unitProjection,SEMANTIC_SHA} from "./versioned-review-audit-v07.mjs";
import {readVersionedSource,readReviewInput,assertVersionedHistory,TIMEOUT_MS} from "./versioned-repair-continuation-v07.mjs";
import {readRepairSource} from "./repair-provider-continuation-v07.mjs";
const dirs:string[]=[];
afterEach(async()=>{for(const dir of dirs.splice(0)) {if(!path.resolve(dir).startsWith(path.resolve(os.tmpdir())+path.sep))throw Error("unsafe temp cleanup");await rm(dir,{recursive:true,force:true});}});
async function setup() {
  const semantic=await vi.importActual<typeof import("../src/lib/research/v3/semantic-review")>(path.join(FROZEN_ROOT,"src/lib/research/v3/semantic-review.ts"));
  const dir=await mkdtemp(path.join(os.tmpdir(),"n2c-versioned-audit-"));dirs.push(dir);
  const record=(id:string,text:string)=>({id,text,title:"Original",url:`https://example.com/${id}`,sourceId:"v2ex",externalId:id,kind:"post",language:"en",market:"",hypothesisIds:["h1"],contentHash:sha(text),independentKey:id,method:"api",completeness:"full",retrievedAt:"2026-09-29T00:00:00.000Z",metadata:{languageVerified:true}});
  const input:any={plan:{objective:"Test demand",targetUsers:"People",hypotheses:[{id:"h1",statement:"A need"}],markets:[{language:"en"}],sourceIds:["v2ex"],assumptions:[]},corrections:[],evidence:[record("e1","alpha context beta"),record("e2","gamma")],claims:[{id:"c1",hypothesisId:"h1",language:"en",semanticKey:"k1",statement:"A claim",stance:"context",citations:[{evidenceId:"e1",quote:"alpha"},{evidenceId:"e1",quote:"beta"}],evidenceIds:["e1"],independentKeys:["e1"],limitations:[],relation:"new"}]};
  const review=(index:number,model="old/provider")=>({citationIndex:index,audienceFit:"uncertain",grounding:"qualified",role:"context",groundedStatement:"An attributed observation",reason:"Context only",limitations:[],model,reviewedAt:"2026-09-29T00:00:00.000Z"});
  input.claims[0].semanticReview={protocolVersion:1,policyRevision:semantic.SEMANTIC_POLICY_REVISION,fingerprint:semantic.semanticReviewFingerprint(input,input.claims[0]),citations:[review(0),review(1)]};
  const audit=new VersionedReviewAudit(path.join(dir,"audits"),semantic,{fixture:true});
  const complete=(next:any,indices=[0,1])=>{next.claims[0].semanticReview={protocolVersion:1,policyRevision:semantic.SEMANTIC_POLICY_REVISION,fingerprint:semantic.semanticReviewFingerprint(next,next.claims[0]),citations:indices.map(i=>review(i,"new/gateway"))};};
  return {semantic,dir,input,audit,complete};
}
describe("versioned review audit offline",()=>{
  it("pins actual policy module and explicit five minute per-call limit",async()=>{expect(await fileHash(path.join(FROZEN_ROOT,"src/lib/research/v3/semantic-review.ts"))).toBe(SEMANTIC_SHA);expect(TIMEOUT_MS).toBe(300000);});
  it("does not rerun a still-valid unchanged unit",async()=>{const {audit,input}=await setup();await audit.seed(input,input);await expect(audit.beforeSemanticCall(input)).rejects.toThrow("NO_PENDING_SEMANTIC_UNITS");expect(audit.summary().archivedReviewUnits).toBe(2);});
  it("archives all siblings before dispatch and retains old bytes after legitimate re-review",async()=>{
    const {audit,input,complete,dir}=await setup();await audit.seed(input,input);const next=structuredClone(input);next.claims[0].limitations.push("New limitation");
    await audit.beforeSemanticCall(next);const files=await readdir(path.join(dir,"audits")),events=await Promise.all(files.map(async f=>JSON.parse(await readFile(path.join(dir,"audits",f),"utf8"))));
    expect(events.filter(e=>e.type==="invalidation")).toHaveLength(2);expect(events.filter(e=>e.type==="review-version")).toHaveLength(2);expect(files.filter(f=>f.includes("dispatch"))[0].startsWith("00005-")).toBe(true);
    const oldBytes=await readFile(path.join(dir,"audits",files[0]),"utf8");complete(next);await audit.observe(next);expect(audit.summary().pendingInvalidations).toBe(0);expect(await readFile(path.join(dir,"audits",files[0]),"utf8")).toBe(oldBytes);
    await expect(audit.beforeSemanticCall(next)).rejects.toThrow("NO_PENDING_SEMANTIC_UNITS");
  });
  it("allows explicit redundant re-review for citation-only append, including another same-original quote",async()=>{
    const {audit,input,semantic}=await setup();input.evidence[0].text="alpha context beta delta";input.evidence[0].contentHash=sha(input.evidence[0].text);input.claims[0].semanticReview.fingerprint=semantic.semanticReviewFingerprint(input,input.claims[0]);await audit.seed(input,input);
    const next=structuredClone(input);next.claims[0].citations.push({evidenceId:"e1",quote:"delta"});await audit.beforeSemanticCall(next);
    expect(audit.summary().pendingInvalidations).toBe(2);const grant=[...audit.pending.values()][0];const event=JSON.parse(await readFile(path.join(audit.directory,grant.archive.file),"utf8"));
    expect(event).toMatchObject({reason:"coarse_claim_fingerprint_invalidated_by_citation_append",actualUnitInputChanged:false,redundantReReview:true,auditEventIsNotEvidence:true,reviewItselfAddsNoOriginalMaterial:true});
  });
  it("rejects changed statement, stance, plan, original, deleted quote and nonappend limitations",async()=>{
    const {input}=await setup();for(const mutate of [(v:any)=>v.claims[0].statement="Other",(v:any)=>v.claims[0].stance="support",(v:any)=>v.plan.objective="Other",(v:any)=>v.evidence[0].text="changed",(v:any)=>v.claims[0].citations.shift()]){const next=structuredClone(input);mutate(next);expect(()=>assertAppendOnly(input,next,"c1")).toThrow();}
    input.claims[0].limitations=["Keep"];const next=structuredClone(input);next.claims[0].limitations=["Replace"];expect(()=>assertAppendOnly(input,next,"c1")).toThrow();
  });
  it("rejects coarse fingerprint mismatch without an actual allowed append",async()=>{const {input,audit}=await setup();await audit.seed(input,input);const next=structuredClone(input);next.claims[0].semanticReview.fingerprint="tampered";await expect(audit.observe(next)).rejects.toThrow("CACHE_GRANULARITY_MISMATCH");});
  it("rejects duplicate or unavailable appended quote even together with new limitations",async()=>{for(const citation of [{evidenceId:"e1",quote:"alpha"},{evidenceId:"e2",quote:"not in original"}]) {const {input,audit}=await setup();await audit.seed(input,input);const next=structuredClone(input);next.claims[0].limitations.push("Changed");next.claims[0].citations.push(citation);await expect(audit.observe(next)).rejects.toThrow("CITATION_APPEND_NOT_NEW_AUTHORIZED_QUOTE");}});
  it("rejects pending grant fingerprint drift even with unchanged projection",async()=>{
    const {input,audit}=await setup();await audit.seed(input,input);const next=structuredClone(input);next.claims[0].citations.push({evidenceId:"e2",quote:"gamma"});next.claims[0].evidenceIds.push("e2");next.claims[0].independentKeys.push("e2");await audit.beforeSemanticCall(next);
    next.claims[0].citations.push({evidenceId:"e1",quote:"context"});await expect(audit.observe(next)).rejects.toThrow("PENDING_REVIEW_INPUT_CHANGED");
  });
  it("versions successive legitimate extraction appends before any dispatch",async()=>{const {input,audit}=await setup();await audit.seed(input,input);const next=structuredClone(input);next.claims[0].limitations.push("First");await audit.observe(next);const originalGrant=audit.pending.get("c1:0");next.claims[0].limitations.push("Second");await audit.observe(next);const latest=audit.pending.get("c1:0"),event=JSON.parse(await readFile(path.join(audit.directory,latest.archive.file),"utf8"));expect(event.previousInvalidation).toEqual(originalGrant.archive);expect(latest.projectionHash).not.toBe(originalGrant.projectionHash);await expect(audit.beforeSemanticCall(next)).resolves.toBeDefined();});
  it("clones immutable proofs rather than aliasing mutable caller inputs",async()=>{const {input,audit}=await setup();await audit.seed(input,input);input.claims[0].statement="mutated in place";await expect(audit.observe(input)).rejects.toThrow("NON_APPEND_CLAIM_CHANGE");});
  it("requires fingerprint and projection matched dispatch before storing new review",async()=>{const {input,audit,complete}=await setup();await audit.seed(input,input);const next=structuredClone(input);next.claims[0].limitations.push("Changed");await audit.observe(next);complete(next);await expect(audit.observe(next)).rejects.toThrow("REVIEW_CHANGED_WITHOUT_AUTHORIZED_DISPATCH");});
  it("protects subsequent new successful audit versions, not just initial ones",async()=>{const {input,audit,complete}=await setup();await audit.seed(input,input);const next=structuredClone(input);next.claims[0].limitations.push("Changed");await audit.beforeSemanticCall(next);complete(next);await audit.observe(next);next.claims[0].semanticReview.citations[0].model="tampered";await expect(audit.observe(next)).rejects.toThrow("UNCHANGED_UNIT_REVIEW_OVERWRITTEN");});
  it("rejects archive tampering and duplicate seed directory",async()=>{const {input,audit}=await setup();await audit.seed(input,input);const [file]=audit.files.keys();await writeFile(path.join(audit.directory,file),"tampered");await expect(audit.observe(input)).rejects.toThrow("REVIEW_ARCHIVE_CHANGED");await expect(audit.seed(input,input)).rejects.toThrow();});
  it("writes a final write-once archive index for later independent verification",async()=>{const {input,audit}=await setup();await audit.seed(input,input);const closure=await audit.close();expect(closure.integrityVerified).toBe(true);expect(await fileHash(path.join(audit.directory,"audit-index.json"))).toBe(closure.sha256);await expect(audit.close()).rejects.toThrow();});
  it("rejects replacing an ancestor review during initial seeding",async()=>{const {input,audit}=await setup();const next=structuredClone(input);next.claims[0].semanticReview.citations[0].model="overwritten";await expect(audit.seed(input,next)).rejects.toThrow("ANCESTOR_REVIEW_CHANGED_WITHOUT_ARCHIVE");});
  it("binds quote context and effective corrections, not unstable uN numbering",async()=>{const {input,semantic}=await setup();const unit=semantic.semanticReviewUnits(input)[0],projection=unitProjection(input,unit);expect(projection.unit.unitRef).toBe("u0");const next=structuredClone(input);next.corrections=[{hypothesisId:"h1",evidenceId:"e1",kind:"interpretation",reason:"Review this"}];expect(unitProjection(next,unit).corrections).toHaveLength(1);expect(unitProjection(next,unit)).not.toEqual(projection);});
  it("retains all source evidence and usage, even unreviewed originals",()=>{const tables=["ResearchUsage","ResearchPlan","ResearchEvidence","ResearchProcessedEvidenceV3","ResearchSnapshot"];const before:any={run:{id:"r",projectId:"p",revision:1,engineVersion:3},hashes:Object.fromEntries(tables.map(t=>[t,[{id:"old",hash:"stable"}]]))};const after=structuredClone(before);after.hashes.ResearchEvidence=[];expect(()=>assertVersionedHistory(before,after)).toThrow("IMMUTABLE_HISTORY_CHANGED_ResearchEvidence");});
  it.each(["consumer","sparse","specific"])("actual closed %s r1 uses original r5 proofs without source writes or API",async(caseId)=>{
    const {semantic,audit}=await setup();const source=await readVersionedSource(caseId),ancestor=await readRepairSource(caseId);const evidence=await vi.importActual<typeof import("../src/lib/research/evidence")>(path.join(FROZEN_ROOT,"src/lib/research/evidence.ts"));
    const normalize=(database:string)=>{const input=readReviewInput(database);return {...input,evidence:evidence.readEvidence(input.evidenceRows)};};const current=normalize(source.database),original=normalize(ancestor.database);
    const summary=await audit.seed(original,current);expect(summary.archivedReviewUnits).toBe(({consumer:53,sparse:299,specific:63} as Record<string,number>)[caseId]);expect(summary.pendingInvalidations).toBeGreaterThan(0);await audit.beforeSemanticCall(current);expect(semantic.selectSemanticReviewBatch(current).length).toBeGreaterThan(0);await readVersionedSource(caseId,source.hashes);console.log("OFFLINE_AUDIT_PROOF",JSON.stringify({caseId,...summary}));
  });
});
