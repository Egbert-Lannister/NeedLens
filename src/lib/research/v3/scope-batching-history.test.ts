/** Fixed archived R5 schedule projection. No model generation, acceptance claim,
 * original DB writes, or implication that hypothetical outputs equal real ones. */
import {describe,it,expect,vi} from "vitest";
import {DatabaseSync} from "node:sqlite";
import {createHash} from "node:crypto";
import {readFileSync,mkdirSync,writeFileSync} from "node:fs";
import path from "node:path";
const mock=vi.hoisted(()=>({call:vi.fn(()=>{throw Error("PROJECTION_FORBIDS_MODEL");})}));
vi.mock("../model",()=>({researchJson:mock.call}));
import {readEvidence} from "../evidence";
import {selectAnalysisBatch,prepareAnalysisChunks,type AnalysisScopeInput} from "./analysis-scope";
import {semanticReviewUnits,type SemanticReviewInput,type SemanticReviewUnit} from "./semantic-review";
import {currentSemanticReviewFailure} from "./semantic-review-failure";
import {currentQuoteFidelityFailure} from "./quote-fidelity-failure";
import {currentQuoteFidelity} from "./quote-fidelity-policy";
import {SCOPE_BATCH_POLICY,sameQuoteScopeBatch} from "./scope-batching";
import type {ResearchClaim} from "./types";
import type {ResearchPlan} from "../types";
const root=path.resolve(import.meta.dirname,"../../../.."),batch="acceptance-runtime-20261015-r5";
const sha=(b:Buffer|string)=>createHash("sha256").update(b).digest("hex");
const enabled=process.env.N2C_SCOPE_BATCH_PROJECTION==="1";
const receiptDir=path.join(root,"prisma/backups/verification/scope-batching-20261016",`projection-${Date.now()}`);
function analysis(input:AnalysisScopeInput){const done=new Set(input.processedKeys),keys:string[]=[],calls=[];let originalCharacters=0;
  for(let guard=0;guard<10000;guard++){const work=selectAnalysisBatch({...input,processedKeys:done});if(!work.length)return {logicalCalls:calls.length,pendingWorkKeys:keys.length,workKeysSha256:sha(JSON.stringify([...keys].sort())),originalCharacters,maxOriginalCharacters:Math.max(0,...calls.map(c=>c.originalCharacters)),maxHypotheses:Math.max(0,...calls.map(c=>c.hypotheses)),calls};
    const chunks=prepareAnalysisChunks(work,input.scopeBatchPolicy),characters=chunks.reduce((n,c)=>n+c.text.length,0);originalCharacters+=characters;
    calls.push({workKeys:work.map(w=>w.key),hypotheses:new Set(work.map(w=>w.hypothesisId)).size,chunks:chunks.length,originalCharacters:characters});
    for(const w of work){expect(done.has(w.key)).toBe(false);done.add(w.key);keys.push(w.key);}
  }throw Error("Projection queue did not drain");
}
function review(pending:SemanticReviewUnit[],limit:number,multiplex:boolean){let queue=[...pending],calls=0;const unitKeys=[];
  while(queue.length){const first=queue[0],batch=multiplex?sameQuoteScopeBatch(queue,limit):queue.filter(u=>u.claim.hypothesisId===first.claim.hypothesisId&&u.claim.language===first.claim.language&&(u.claim.region||"")===(first.claim.region||"")&&u.record.id===first.record.id&&u.claim.citations[u.citationIndex].quote===first.claim.citations[first.citationIndex].quote).slice(0,limit);expect(batch.length).toBeGreaterThan(0);calls++;const keys=new Set(batch.map(u=>`${u.claimIndex}:${u.citationIndex}:${u.fingerprint}`));unitKeys.push(...keys);queue=queue.filter(u=>!keys.has(`${u.claimIndex}:${u.citationIndex}:${u.fingerprint}`));}
  return {logicalCalls:calls,units:unitKeys.length,unitKeysSha256:sha(JSON.stringify(unitKeys.sort()))};
}
describe.skipIf(!enabled)("fixed R5 pending-work offline projection",()=>{
  it.each(["consumer","developer","specific","sparse"])("preserves every existing work/unit for %s",caseId=>{
    const base=path.join(root,"prisma/backups/verification/bench-v07",batch),manifest=readFileSync(path.join(base,"manifest.json"));
    expect(sha(manifest)).toBe("f63c257e22d9ae9f37d902bdd597d0071190c926c6499463029e7ced4af394a4");
    const file=path.join(base,`${caseId}-engine3/research.db`),before=sha(readFileSync(file)),snapshot=JSON.parse(readFileSync(path.join(root,"prisma/backups/verification/interruption-independent-20261016-r1/snapshot.json"),"utf8"));
    const sealed=snapshot.batches.find((b:{batch:string})=>b.batch===batch).cases.find((c:{caseId:string})=>c.caseId===caseId);expect(before).toBe(sealed.database.files["research.db"].sha256);
    const db=new DatabaseSync(file,{readOnly:true});let evidence,run,plan,claims,processed;
    try{db.exec("PRAGMA query_only=ON; BEGIN");run=db.prepare("SELECT * FROM ValidationRun").get()!;const id=String(run.id);
      plan=JSON.parse(String(db.prepare("SELECT data FROM ResearchPlan WHERE runId=? ORDER BY version DESC LIMIT 1").get(id)!.data)) as ResearchPlan;
      evidence=readEvidence(db.prepare("SELECT * FROM ResearchEvidence WHERE runId=? ORDER BY rowid").all(id) as never);
      claims=db.prepare("SELECT id,data FROM ResearchClaimV3 WHERE runId=? ORDER BY createdAt,rowid").all(id).map(r=>({...JSON.parse(String(r.data)),id:String(r.id)}) as ResearchClaim);
      processed=db.prepare("SELECT evidenceId FROM ResearchProcessedEvidenceV3 WHERE runId=?").all(id).map(r=>String(r.evidenceId));db.exec("COMMIT");
    }finally{db.close();}
    const state=JSON.parse(String(run.researchState)),input:AnalysisScopeInput={userId:"benchmark-v07-isolated-owner",runId:String(run.id),revision:state.revision,plan,evidence,processedKeys:processed,corrections:state.corrections,hypothesisIds:state.dirtyHypothesisIds};
    const oldAnalysis=analysis(input),newAnalysis=analysis({...input,scopeBatchPolicy:SCOPE_BATCH_POLICY});
    expect(newAnalysis.pendingWorkKeys).toBe(oldAnalysis.pendingWorkKeys);expect(newAnalysis.workKeysSha256).toBe(oldAnalysis.workKeysSha256);expect(newAnalysis.maxOriginalCharacters).toBeLessThanOrEqual(8000);expect(newAnalysis.maxHypotheses).toBeLessThanOrEqual(3);
    const reviewInput:SemanticReviewInput={plan,evidence,claims,corrections:state.corrections,reviewScope:{runId:String(run.id),revision:state.revision},audiencePolicy:state.audiencePolicy,textPolicy:state.textPolicy,reviewFailurePolicy:state.reviewFailurePolicy};
    const units=semanticReviewUnits(reviewInput),phase1=units.filter(u=>!u.review&&!currentSemanticReviewFailure(u,reviewInput.reviewScope,reviewInput.reviewFailurePolicy)),phase2=units.filter(u=>u.review&&!currentQuoteFidelity(u)&&!currentQuoteFidelityFailure(u,reviewInput.reviewScope));
    const semantic={before:review(phase1,8,false),after:review(phase1,8,true)},fidelity={before:review(phase2,4,false),after:review(phase2,4,true)};
    expect(semantic.before.unitKeysSha256).toBe(semantic.after.unitKeysSha256);expect(fidelity.before.unitKeysSha256).toBe(fidelity.after.unitKeysSha256);
    expect(sha(readFileSync(file))).toBe(before);expect(mock.call).not.toHaveBeenCalled();
    mkdirSync(receiptDir,{recursive:true});writeFileSync(path.join(receiptDir,caseId+".json"),JSON.stringify({kind:"fixed_archived_pending_schedule_projection_not_actual_run",createdAt:new Date().toISOString(),caseId,batch,databaseSha256:before,sourceSha256:sealed.identity.sourceSha256,scopeBatchPolicy:SCOPE_BATCH_POLICY,sourceDatabaseUnchanged:true,physicalModelCalls:0,qualityAcceptance:false,limitations:["Logical calls only; no prediction of model outputs, repairs, network retries, elapsed time, tokens or quality.","Only existing pending extraction work and claim-citation units are counted; future claims/reviews/replanning are unknown.","Archived approved plan, materials, completed work and reviews are read-only, not relabeled or changed."],analysis:{before:oldAnalysis,after:newAnalysis},semantic,fidelity},null,2)+"\n",{flag:"wx"});
    console.log("SCOPE_BATCH_PROJECTION",JSON.stringify({caseId,output:receiptDir,analysis:[oldAnalysis.logicalCalls,newAnalysis.logicalCalls],semantic:[semantic.before.logicalCalls,semantic.after.logicalCalls],fidelity:[fidelity.before.logicalCalls,fidelity.after.logicalCalls]}));
  },120000);
});
