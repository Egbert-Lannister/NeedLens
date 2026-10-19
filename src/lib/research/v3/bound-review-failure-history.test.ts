/** Fixed actual failed responses; offline replay, never a new research/model verdict. */
import {readFileSync} from "node:fs";
import {createHash} from "node:crypto";
import path from "node:path";
import {beforeEach,expect,it,vi} from "vitest";
const provider=vi.hoisted(()=>({request:vi.fn(),usage:vi.fn()}));
vi.mock("@/lib/ai/provider",()=>({getAiClient:async()=>({client:{chat:{completions:{create:provider.request}}},model:"offline-fixed-response",label:"offline"})}));
vi.mock("@/lib/db",()=>({prisma:{researchUsage:{create:provider.usage}}}));
import {boundLocatorReviewPayload,reviewBoundStatements,assertBoundStatementReview} from "./bound-evaluation-review";
import {assertBoundReviewFailureBatch} from "./bound-review-failure";
import {ISOLATED_REVIEW_FAILURE_POLICY} from "./semantic-review-failure";
import {ResearchModelError} from "../model";
import type {BoundEvaluationWork,BoundReviewInput} from "./bound-evaluation-types";
const dir=path.resolve("prisma/backups/verification/bench-v07/acceptance-runtime-20261015-r3/sparse-engine3/2026-10-15T13-22-22-029Z-f5f52fa6");
function pinned(file:string,sha:string){const b=readFileSync(path.join(dir,file));expect(createHash("sha256").update(b).digest("hex")).toBe(sha);return JSON.parse(b.toString());}
function fixture(policy=true){
  const row=pinned("database-ValidationRun.json","f6fc4cc1b7b204a25b4a00bb2879388729d28c967542f07faf76cb347cdc3970")[0],state=JSON.parse(row.researchState),work=state.evaluationWork as BoundEvaluationWork;
  const plan=JSON.parse(pinned("database-ResearchPlan.json","66323a5ffdc2089905b3e5508f38f03dcff693017e60daa6ba72b2f1b631f670")[0].data);
  const task=work.tasks.find(t=>t.id==="h3m1-draft-0-review-1")!,scope=work.scopes.find(s=>s.id===task.scopeId)!;
  const input:BoundReviewInput={userId:"offline-public-replay",objective:plan.objective,targetUsers:plan.targetUsers,reviewProtocol:work.reviewProtocol,audiencePolicy:work.audiencePolicy,
    hypothesis:plan.hypotheses.find((h:{id:string})=>h.id===scope.hypothesisId),market:scope.market,technicalFailures:scope.technicalFailures,
    selections:work.selections.filter(s=>scope.selectionRefs.includes(s.ref)),statements:work.statements.filter(s=>task.statementIds!.includes(s.id)),counterevidence:work.selections.filter(s=>scope.selectionRefs.includes(s.ref)&&s.role==="oppose"),
    ...(policy?{reviewFailurePolicy:ISOLATED_REVIEW_FAILURE_POLICY,failureScope:{runId:"offline-public-replay",revision:1,inputFingerprint:work.inputFingerprint,taskId:task.id}}:{})};
  const request=pinned("calls/000274.request.json","7a72c1d788cdb73503d36dc3efbaba51e2958a30d434f5cfdc4bd36facb1c421");
  const repairRequest=pinned("calls/000275.request.json","0f30a88fa9eb2176b2b1085a1edf5aa17f622340560a4b5671f2fd7088038208");
  const first=pinned("calls/000274.response.raw.json","7950e4d6390308f2ae70f6516f6cec49ef913615aabdaed8ba78a3f51a77b17c"),second=pinned("calls/000275.response.raw.json","9ea3244aa3f73efcd8faa216ae3065a710667b25660c5f3ec23a7532ef9a8a3f");
  const payload=boundLocatorReviewPayload(input).payload;
  expect(payload).toEqual(JSON.parse(request.messages[1].content));expect(JSON.parse(repairRequest.messages[1].content).originalInput).toEqual(payload);
  return {input,payload,first,second};
}
beforeEach(()=>{provider.request.mockReset();provider.usage.mockReset().mockResolvedValue({});});
it("keeps both complete real R3 locator responses rejected and records only an identity-bound technical failure",async()=>{
  const {input,payload,first,second}=fixture(),before=structuredClone(input);
  expect(JSON.parse(first.choices[0].message.content).checks).toHaveLength(2);expect(JSON.parse(first.choices[0].message.content).statementRef).toBe("s2");
  expect(JSON.parse(second.choices[0].message.content).checks).toHaveLength(2);expect(input.statements).toHaveLength(3);
  provider.request.mockResolvedValueOnce(first).mockResolvedValueOnce(second);
  const result=await reviewBoundStatements(input);expect(provider.request).toHaveBeenCalledTimes(2);expect(input).toEqual(before);
  expect(result.audit.complete).toBe(false);expect(result.reviews.map(r=>r.status)).toEqual(["failed","failed","failed"]);
  expect(result.audit.reviewedStatementIds).toEqual([]);expect(result.audit.technicalFailure?.attempts).toHaveLength(2);
  expect(()=>assertBoundReviewFailureBatch(input,payload,result.audit,result.reviews)).not.toThrow();
  for(const statement of input.statements)expect(()=>assertBoundStatementReview(statement,result.reviews.find(r=>r.statementId===statement.id)!,input)).not.toThrow();
  expect(result.reviews.every(r=>r.technicalFailure&&!("check" in r))).toBe(true);
});
it("retains legacy blocked eligibility; no marker means no failure receipt",async()=>{
  const {input,first,second}=fixture(false);provider.request.mockResolvedValueOnce(first).mockResolvedValueOnce(second);
  const result=await reviewBoundStatements(input);expect(result.audit.complete).toBe(false);expect(result.audit.technicalFailure).toBeUndefined();expect(result.reviews.every(r=>!r.technicalFailure)).toBe(true);
});
it("rejects cross-execution, policy, statement, batch or source identity reuse",async()=>{
  const {input,payload,first,second}=fixture();provider.request.mockResolvedValueOnce(first).mockResolvedValueOnce(second);const result=await reviewBoundStatements(input);
  const statement=input.statements[0],record=result.reviews[0];
  for(const changed of [{...input,reviewFailurePolicy:undefined},{...input,failureScope:{...input.failureScope!,revision:2}},{...input,failureScope:{...input.failureScope!,inputFingerprint:"f".repeat(64)}}])expect(()=>assertBoundStatementReview(statement,record,changed)).toThrow();
  expect(()=>assertBoundStatementReview({...statement,text:statement.text+" altered"},record,input)).toThrow();
  expect(()=>assertBoundReviewFailureBatch({...input,userId:"different-owner"},payload,result.audit,result.reviews)).toThrow();
  const orphan=structuredClone(result);orphan.reviews.pop();expect(()=>assertBoundReviewFailureBatch(input,payload,orphan.audit,orphan.reviews)).toThrow();
});
it("does not convert transport/control/incomplete diagnostics to content failure",async()=>{
  const {input}=fixture();
  for(const error of [new Error("STALE_EXECUTION"),new ResearchModelError("not two definite replies","INVALID_MODEL_OUTPUT"),new ResearchModelError("timeout","MODEL_TIMEOUT")]){
    provider.request.mockRejectedValueOnce(error);await expect(reviewBoundStatements(input)).rejects.toBe(error);
  }
});
