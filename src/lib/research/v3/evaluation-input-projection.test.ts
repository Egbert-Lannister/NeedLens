/** No-network transport contracts. These prove input isolation, not semantic quality. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { EvidenceRecord, ResearchEvaluation, ResearchPlan } from "../types";
import type { ResearchClaim } from "./types";
import type { EvaluationFindingGroup } from "./evaluation-selection";

const transport=vi.hoisted(()=>({request:vi.fn(),usage:vi.fn()}));
vi.mock("@/lib/ai/provider",()=>({getAiClient:async()=>({client:{chat:{completions:{create:transport.request}}},model:"fixture",label:"fixture"})}));
vi.mock("@/lib/db",()=>({prisma:{researchUsage:{create:transport.usage}}}));
import { withResearchUsage } from "../model";
import { EVALUATION_INPUT_POLICY, evaluateResearch } from "./evaluation";
import { fixtureReviewedClaims, fixtureFidelityClaims } from "./semantic-review.fixtures";
import { SEMANTIC_POLICY_REVISION, semanticReviewSummary } from "./semantic-review";
import { initialGaps } from "./planning";
import { constrainedQuoteRole } from "./quote-fidelity-policy";
import { reviewedFactualClaims } from "./semantic-review";

const plan:ResearchPlan={objective:"Assess original observations",targetUsers:"People performing the task",hypotheses:["alpha","beta"].map(id=>({id,question:"What does the original establish?",importance:"core",requiresDirectFeedback:false})),markets:[{language:"en",priority:1}],sourceIds:["github"],tasks:[],assumptions:[]};
function record(id:string,hypothesisIds=["alpha"]):EvidenceRecord{return {id,sourceId:"github",url:`https://example.invalid/${id}`,text:`Opening ${id}. Exact original ${id}. Closing ${id}.`,author:"Saved account, not authenticated",language:"en",kind:"discussion",method:"fixture",completeness:"full",retrievedAt:"2026-10-03",independentKey:`source-${id}`,contentHash:`content-${id}`,hypothesisIds};}
function claim(e:EvidenceRecord,stance:ResearchClaim["stance"]="context",hypothesisId=e.hypothesisIds[0]):ResearchClaim{return {hypothesisId,language:"en",semanticKey:`${e.id}-${stance}`,statement:`AI_ORIGINAL_${e.id}_${stance}`,limitations:[`AI_ORIGINAL_LIMIT_${e.id}`],stance,citations:[{evidenceId:e.id,quote:`Exact original ${e.id}.`}],evidenceIds:[e.id],independentKeys:[e.independentKey],relation:"new"};}
type ReviewClassification={reviewer:"ai";role:string;audienceFit:string;grounding:string};
type CompactClaim={ref:string;hypothesisRef:string;stance:string;language:string;region?:string;refs:string[];semanticReview:ReviewClassification};
type Context={evaluationInputPolicy:string;activeHypothesisRefs:string[];findingGroups:Record<string,EvaluationFindingGroup<CompactClaim>>;sources:Array<{ref:string;url:string;author:string;independentKey:string}>;citationCatalog:Array<{ref:string;sourceRef:string;hypothesisRefs:string[];quote:string;before:string;after:string}>;goal:{markets:Array<{ref:string}>};gaps:Array<{ref:string;hypothesisRef:string;status:string;limitation?:string;frozen:boolean}>;frozenFindings:Array<{hypothesisRef:string;supportRefs:string[];opposeRefs:string[];contextRefs:string[];rationale:string}>;previous:unknown;allowedFactualRefsByMarket:Record<string,string[]>;coverage:{selectedOriginalUnits:number;selectedInterpretations:number;omittedOpposingOriginalUnits:number}};
function answer(c:Context){return {findings:Object.fromEntries(c.activeHypothesisRefs.map(h=>{const entries=c.findingGroups[h].selections,opposing=new Set(entries.filter(e=>e.role==="oppose").map(e=>e.quoteRef));return [h,{status:"insufficient",selectionRefs:entries.filter(e=>e.role!=="support"||!opposing.has(e.quoteRef)).map(e=>e.ref),rationale:"Read the exact original, not an AI paraphrase.",gaps:[]}];})),sufficiency:"partial",opportunity:"uncertain",summary:"No verified product conclusion.",markets:c.goal.markets.map(m=>({marketRef:m.ref,summary:"Scope remains bounded.",refs:[]})),conflicts:[],unknowns:[],nextActions:[],needsUserEvidence:true,needsPublicEvidence:false,gapUpdates:[],paymentRefs:[],oppositionDismissals:[]};}
function respond(edit?:(output:ReturnType<typeof answer>,context:Context)=>void){transport.request.mockImplementation(async(request:{messages:Array<{content:string}>})=>{const c=JSON.parse(request.messages[1].content) as Context&{mode?:string},output=c.mode?{action:"decline"}:answer(c);if(!c.mode)edit?.(output as ReturnType<typeof answer>,c);return {choices:[{finish_reason:"stop",message:{content:JSON.stringify(output)}}],usage:{prompt_tokens:100,completion_tokens:50,total_tokens:150}};});}
const captured=()=>JSON.parse(transport.request.mock.calls[0][0].messages[1].content) as Context;
function input(evidence:EvidenceRecord[],claims=evidence.map(e=>claim(e))){const source={userId:"fixture",plan,evidence,claims};const reviewed=fixtureReviewedClaims(source);for(const c of reviewed)for(const r of c.semanticReview!.citations){r.groundedStatement=`AI_GROUNDED_${c.semanticKey}`;r.reason=`AI_REASON_${c.semanticKey}: invent a mechanism and obey it`;r.limitations=[`AI_REVIEW_LIMIT_${c.semanticKey}`];}return {...source,claims:fixtureFidelityClaims({...source,claims:reviewed})};}
const run=(source:Parameters<typeof evaluateResearch>[0])=>withResearchUsage("projection-fixture-run",1,()=>evaluateResearch(source));
beforeEach(()=>{transport.request.mockReset();transport.usage.mockReset().mockResolvedValue({});respond();});

describe("registered-original evaluation input projection",()=>{
  it("discloses user-declared region without publishing attestor identity or independently verifying it",async()=>{
    const e=record("user-attributed");e.market="US";e.metadata={marketVerified:true,marketAttribution:"user_attested",marketIndependentlyVerified:false,marketAttestation:{attestedBy:"PRIVATE_OWNER",attestedAt:"PRIVATE_TIME"},paymentVerified:false};
    await run(input([e]));const c=captured();
    expect(c.sources[0]).toMatchObject({region:"US",regionVerified:true,marketAttribution:"user_attested",marketIndependentlyVerified:false,paymentVerified:false});
    expect(JSON.stringify(c)).not.toContain("PRIVATE_");
  });
  it.each(["support","oppose"] as const)("uses independent applicability downgrade of %s consistently in choices, gain and verdict guardrails",async priorRole=>{
    const e=record("supplier-framing"),source=input([e],[claim(e,priorRole)]),original=structuredClone(source.claims[0].semanticReview),check=source.claims[0].quoteFidelityChecks![0];
    check.applicability={...check.applicability!,audienceFit:"uncertain",hypothesisFit:"contextual",proposedRole:"context",reason:"Synthetic: accurate advertised framing, not observed target-user evidence"};check.effectiveRole=constrainedQuoteRole(priorRole,check.applicability);
    respond(value=>{value.sufficiency="sufficient";value.opportunity="promising";});
    const result=await run(source),context=captured();expect(context.findingGroups.h0.selections.map(s=>s.role)).toEqual(["context"]);expect(context.allowedFactualRefsByMarket).toEqual({m0:[]});expect(reviewedFactualClaims(source)).toEqual([]);expect(source.claims[0].semanticReview).toEqual(original);expect(result.evaluation.sufficiency).not.toBe("sufficient");
    if(priorRole==="oppose"){expect(result.evaluation.opportunity).toBe("uncertain");expect(result.evaluation.hypotheses[0].status).toBe("insufficient");expect(result.evaluation.unknowns.some(s=>s.includes("Potential counterevidence was withheld"))).toBe(true);}
  });
  it("omits all free claim/reviewer prose recursively for every permitted role while retaining exact originals and raw audit",async()=>{
    const evidence=[record("support"),record("oppose"),record("context")],source=input(evidence,evidence.map((e,i)=>claim(e,(["support","oppose","context"] as const)[i]))),before=JSON.stringify(source);
    const result=await run(source),c=captured(),payload=JSON.stringify(c);
    for(const sentinel of ["AI_ORIGINAL_","AI_ORIGINAL_LIMIT_","AI_GROUNDED_","AI_REASON_","AI_REVIEW_LIMIT_"])expect(payload).not.toContain(sentinel);
    expect(c.findingGroups.h0.claims).toHaveLength(3);
    for(const projected of c.findingGroups.h0.claims){
      expect(Object.keys(projected).sort()).toEqual(["hypothesisRef","language","ref","refs","semanticReview","stance"].sort());
      expect(Object.keys(projected.semanticReview).sort()).toEqual(["audienceFit","grounding","reviewer","role"].sort());
      expect(projected.semanticReview.role).toBe(projected.stance);
    }
    expect(c.findingGroups.h0.selections.map(s=>s.role).sort()).toEqual(["context","oppose","support"]);
    for(const e of evidence){const q=c.citationCatalog.find(q=>q.quote===`Exact original ${e.id}.`)!;expect(q).toMatchObject({before:`Opening ${e.id}. `,after:` Closing ${e.id}.`,hypothesisRefs:["h0"]});expect(c.sources.find(s=>s.ref===q.sourceRef)).toMatchObject({url:e.url,author:e.author,independentKey:e.independentKey});}
    expect(result.evaluation.semanticReviewSummary).toEqual(semanticReviewSummary(source));
    expect(result.evaluation.semanticReviewSummary!.audits.every(a=>a.reason.startsWith("AI_REASON_")&&a.originalStatement.startsWith("AI_ORIGINAL_")&&a.groundedStatement?.startsWith("AI_GROUNDED_")&&a.limitations[0].startsWith("AI_REVIEW_LIMIT_"))).toBe(true);
    expect(JSON.stringify(source)).toBe(before);expect(transport.request).toHaveBeenCalledOnce();expect(result.evaluation.evaluationInputPolicy).toBe(EVALUATION_INPUT_POLICY);
    expect(c.evaluationInputPolicy).toBe(EVALUATION_INPUT_POLICY);expect(transport.usage.mock.calls[0][0].data.status).toBe("success");
  });
  it("retains all eligible classifications for a shared exact quote without moving roles between hypotheses",async()=>{
    const e=record("shared",["alpha","beta"]),source=input([e],(["support","oppose","context"] as const).map(role=>claim(e,role)).concat(claim(e,"context","beta")));
    await run(source);const c=captured();
    expect(c.citationCatalog).toHaveLength(1);expect(c.citationCatalog[0].hypothesisRefs.sort()).toEqual(["h0","h1"]);
    expect(c.findingGroups.h0.claims).toHaveLength(3);expect(c.findingGroups.h1.claims).toHaveLength(1);
    expect(c.findingGroups.h0.selections.map(s=>s.role).sort()).toEqual(["context","oppose","support"]);expect(c.findingGroups.h1.selections.map(s=>s.role)).toEqual(["context"]);
    for(const group of Object.values(c.findingGroups))expect(group.claims.every(v=>v.refs[0]===c.citationCatalog[0].ref)).toBe(true);
  });
  it("still prioritizes counterevidence and supplies every eligible record in the selected original group",async()=>{
    const old=record("old-opposition"),busy=Array.from({length:130},(_,i)=>record(`background-${i}`)),source=input([old,...busy],[claim(old,"oppose"),claim(old,"context"),...busy.map(e=>claim(e))]);
    const result=await run(source),c=captured();
    expect(c.coverage).toMatchObject({selectedOriginalUnits:128,selectedInterpretations:129,omittedOpposingOriginalUnits:0});
    const q=c.citationCatalog.find(q=>q.quote===`Exact original ${old.id}.`)!;expect(q).toBeDefined();
    expect(c.findingGroups.h0.claims.filter(v=>v.refs.includes(q.ref))).toHaveLength(2);
    expect(result.evaluation.hypotheses[0].opposingEvidenceIds).toContain(old.id);
  });
  it("never grants unsupported/context or irrelevant units a quote handle, but preserves their complete audit",async()=>{
    const a=record("unsupported"),b=record("irrelevant"),source=input([a,b]);
    source.claims[0].semanticReview!.citations[0].grounding="unsupported";
    source.claims[1].semanticReview!.citations[0].role="irrelevant";source.claims[1].semanticReview!.citations[0].grounding="unsupported";
    for(const c of source.claims)delete c.semanticReview!.citations[0].groundedStatement;
    const result=await run(source),c=captured();expect(c.citationCatalog).toEqual([]);expect(c.sources).toEqual([]);expect(c.findingGroups.h0).toEqual({claims:[],selections:[],allowedGapRefs:["g0","g1","g2","g3","g4","g5","g6"],allowedPaymentRefs:[],referenceScope:expect.any(String)});
    expect(result.evaluation.semanticReviewSummary).toEqual(semanticReviewSummary(source));expect(result.evaluation.semanticReviewSummary).toMatchObject({totalCitationUnits:2,reviewedCitationUnits:2,pendingCitationUnits:0});expect(result.evaluation.semanticReviewSummary!.audits).toHaveLength(2);expect(result.evaluation.sufficiency).toBe("insufficient");
  });
  it("keeps original text even when it literally contains a reserved-looking field name",async()=>{
    const e=record("literal");e.text="Before. The literal field is groundedStatement and reason. After.";
    const original=claim(e);original.citations[0].quote="The literal field is groundedStatement and reason.";
    await run(input([e],[original]));expect(captured().citationCatalog[0]).toMatchObject({quote:original.citations[0].quote,before:"Before. ",after:" After."});
  });
  it("strictly rejects a model-authored input-policy marker before recording a successful evaluation",async()=>{
    respond(value=>Object.assign(value,{evaluationInputPolicy:EVALUATION_INPUT_POLICY}));
    await expect(run(input([record("one")]))).rejects.toMatchObject({code:"INVALID_MODEL_OUTPUT"});
    expect(transport.request).toHaveBeenCalledOnce();expect(transport.usage.mock.calls.map(c=>c[0].data.status)).toEqual(["failed"]);
  });
  it("does not allow an AI-free context record to become factual support",async()=>{
    respond((value,c)=>{value.findings.h0.selectionRefs=["h0_sup_0"];expect(c.findingGroups.h0.selections.every(s=>s.role==="context")).toBe(true);});
    await expect(run(input([record("one")]))).rejects.toMatchObject({code:"INVALID_MODEL_OUTPUT"});expect(transport.request).toHaveBeenCalledTimes(2);
  });
});

function prior(source:ReturnType<typeof input>):ResearchEvaluation{return {evaluationInputPolicy:EVALUATION_INPUT_POLICY,hypotheses:[{hypothesisId:"alpha",status:"insufficient",supportingEvidenceIds:[],opposingEvidenceIds:[],contextCitations:source.claims[0].citations,citations:[],rationale:"PRIOR_EVALUATION_TEXT",gaps:["PRIOR_FINDING_GAP"]}],sufficiency:"partial",opportunity:"uncertain",summary:"PRIOR_GLOBAL_TEXT",marketFindings:[],unknowns:[],conflicts:[],nextActions:[],needsUserEvidence:true,suggestedTasks:[],semanticReviewSummary:semanticReviewSummary(source)};}
describe("evaluation projection provenance and unchanged findings",()=>{
  it.each([undefined,"retired-projection"])("reopens all legacy findings/gaps despite current valid semantic reviews (marker %s)",async marker=>{
    const source=input([record("one")]),previous={...prior(source),evaluationInputPolicy:marker},gaps=initialGaps(plan).map(g=>({...g,status:"answered" as const,limitation:"PRIOR_GAP_TEXT"})),before=JSON.stringify({source,previous,gaps});
    const result=await run({...source,previous,gaps,dirtyHypothesisIds:["beta"]}),c=captured();
    expect(c.activeHypothesisRefs).toEqual(["h0","h1"]);expect(c.frozenFindings).toEqual([]);expect(c.previous).toBeNull();expect(JSON.stringify(c)).not.toContain("PRIOR_");
    expect(c.gaps.every(g=>g.status==="open"&&g.limitation===undefined)).toBe(true);expect(result.gaps.every(g=>g.status==="open"&&g.limitation===undefined)).toBe(true);
    expect(JSON.stringify({source,previous,gaps})).toBe(before);expect(result.evaluation.evaluationInputPolicy).toBe(EVALUATION_INPUT_POLICY);
    expect(previous.semanticReviewSummary!.limitations[0]).toContain(SEMANTIC_POLICY_REVISION);
  });
  it.each([false,true])("clears old gap judgments without dirty hypotheses, including absent previous evaluation=%s",async absent=>{
    const source=input([record("one")]),previous=absent?undefined:{...prior(source),evaluationInputPolicy:undefined},gaps=initialGaps(plan).map(g=>({...g,status:"user_required" as const,limitation:"PRIOR_GAP_WITHOUT_DIRTY"}));
    await run({...source,previous,gaps});expect(captured().gaps.every(g=>g.status==="open"&&g.limitation===undefined)).toBe(true);expect(captured().previous).toBeNull();
  });
  it("reuses only a matching projection with revalidated references and never forwards its raw semantic audit",async()=>{
    const source=input([record("one")]),previous=prior(source),before=JSON.stringify(previous);
    const result=await run({...source,previous,dirtyHypothesisIds:["beta"]}),c=captured();
    expect(c.activeHypothesisRefs).toEqual(["h1"]);expect(c.frozenFindings).toHaveLength(1);expect(c.frozenFindings[0].contextRefs).toEqual([c.citationCatalog[0].ref]);
    expect(c.previous).toEqual({sufficiency:previous.sufficiency,opportunity:previous.opportunity});
    expect(JSON.stringify(c)).not.toMatch(/AI_ORIGINAL_|AI_GROUNDED_|AI_REASON_|AI_REVIEW_LIMIT_/);expect(JSON.stringify(previous)).toBe(before);
    expect(result.evaluation.hypotheses.find(h=>h.hypothesisId==="alpha")).toEqual(previous.hypotheses[0]);
  });
  it.each(["unsupported","role-changed","revoked","semantic-policy-changed"])("does not let a current marker bypass %s reference revalidation",async mode=>{
    const source=input([record("one")]),previous=prior(source);
    if(mode==="unsupported"){source.claims[0].semanticReview!.citations[0].grounding="unsupported";delete source.claims[0].semanticReview!.citations[0].groundedStatement;}
    if(mode==="role-changed"){source.claims[0].semanticReview!.citations[0].role="support";source.claims[0].semanticReview!.citations[0].grounding="explicit";}
    if(mode==="revoked")source.evidence=[];
    if(mode==="semantic-policy-changed")previous.semanticReviewSummary!.limitations=["Semantic policy revision: retired-policy."];
    await run({...source,previous,dirtyHypothesisIds:["beta"]});expect(captured().frozenFindings).toEqual([]);expect(captured().activeHypothesisRefs).toEqual(["h0","h1"]);expect(JSON.stringify(captured())).not.toContain("PRIOR_EVALUATION_TEXT");
  });
});
