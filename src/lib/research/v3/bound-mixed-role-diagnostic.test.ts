/** Versioned representation regression; synthetic review decisions only.
 * Not the actual R2 whitespace failure or a real research quality review. */
import {expect,it,vi} from 'vitest';
vi.mock('@/lib/ai/provider',()=>({getAiClient(){throw Error('NO_MODEL_DIAGNOSTIC');}}));
vi.mock('@/lib/db',()=>({prisma:new Proxy({},{get(){throw Error('NO_DB_DIAGNOSTIC');}})}));
import {prepareBoundEvaluation} from './bound-evaluation-prepare';
import {compileBoundEvaluation} from './bound-evaluation-compile';
import {assertBoundEvaluation} from './bound-evaluation-compile';
import {boundRoleCitations,BOUND_CITATION_ROLE_POLICY} from './bound-citations';
import {validateEvaluationReferences,independentEvidenceCount} from '../evaluator';
import {renderResearchReport} from './artifacts';
import {semanticReviewUnits} from './semantic-review';
import {recordSemanticReviewBatchFailure,ISOLATED_REVIEW_FAILURE_POLICY} from './semantic-review-failure';
import {ResearchModelError} from '../model';
import {fixtureReviewedClaims} from './semantic-review.fixtures';
import {boundHash,sealBoundWork} from './bound-evaluation-identity';
import {BOUND_LOCATOR_PROTOCOL,registerBoundStatement,normalizeBoundLocatorCheck,type BoundLocatorCheck} from './bound-evaluation-locators';
import {boundStatementReviewIdentity} from './bound-evaluation-review';
import {PROPOSITION_AUDIENCE_ROLE_POLICY} from './audience-policy';
import type {BoundEvaluationInput} from './bound-evaluation-types';
function result(sameQuote:boolean,policy=true,withFailedQuote=false,secondRole:'oppose'|'context'='oppose'){
 const plan:BoundEvaluationInput['plan']={objective:'Synthetic mixed quotations',targetUsers:'Synthetic users',hypotheses:[{id:'h',question:'Does this workflow have friction?',importance:'core',requiresDirectFeedback:true}],markets:[{language:'en',priority:1}],sourceIds:['web'],tasks:[],assumptions:[]};
 const quotes=sameQuote?['Sometimes this workflow helps, sometimes not.','Sometimes this workflow helps, sometimes not.']:['This workflow costs me time.','This workflow saves me time.'];
 const evidence:BoundEvaluationInput['evidence']=[{id:'same-source',sourceId:'web',url:'https://example.invalid/synthetic',text:quotes.join('\n'),kind:'discussion',language:'en',retrievedAt:'2026-10-15T00:00:00.000Z',method:'synthetic',completeness:'full',independentKey:'one-upstream',contentHash:boundHash(quotes),hypothesisIds:['h']}];
 const claims=quotes.map((quote,i)=>({hypothesisId:'h',language:'en' as const,semanticKey:'synthetic-'+i,statement:quote,stance:i?secondRole:'support' as const,citations:[{evidenceId:'same-source',quote}],evidenceIds:['same-source'],independentKeys:['one-upstream'],limitations:[],relation:'new' as const}));
 const input:BoundEvaluationInput={userId:'synthetic',reviewScope:{runId:'synthetic',revision:1},plan,evidence,claims:fixtureReviewedClaims({plan,evidence,claims}),gaps:[],...(policy?{citationRolePolicy:BOUND_CITATION_ROLE_POLICY}:{})};
 if(withFailedQuote){input.reviewFailurePolicy=ISOLATED_REVIEW_FAILURE_POLICY;input.claims.push({...claims[0],id:'failed-interpretation',semanticKey:'failed-interpretation'});const units=semanticReviewUnits(input),batch=units.filter(u=>u.claim.id==='failed-interpretation');const failure=new ResearchModelError('Synthetic malformed review','INVALID_MODEL_OUTPUT',{attempts:[1,2].map(i=>({finishReason:'stop',outputTokens:1,outputCharacters:4,failureKind:'json_parse',jsonFailure:'duplicate_keys',responseSha256:boundHash(i)}))});input.claims=recordSemanticReviewBatchFailure({claims:input.claims,batch,scope:input.reviewScope,policy:ISOLATED_REVIEW_FAILURE_POLICY,payload:{synthetic:true},error:failure})!.claims;}
 const work=prepareBoundEvaluation(input);
 work.statements=work.selections.map((s,i)=>({id:'s'+i,hypothesisId:'h',market:s.market,kind:'fact',role:s.role,text:s.quote,selectionRefs:[s.ref],bindings:[s]}));
 work.reviews=work.statements.map((s,i)=>{const unit=registerBoundStatement(s,i),check:BoundLocatorCheck={statementRef:unit.statementRef,atomic:true,assertions:unit.fragments.map(f=>({fragmentRef:f.fragmentRef,assessment:'supported',quoteRefs:unit.originals.flatMap(o=>o.quotes.map(q=>q.quoteRef))})),applicability:{hypothesisFit:'direct',audienceFit:'match',actor:'preserved',market:'preserved',role:'preserved',modality:'preserved',counterevidence:'addressed'},reason:'Synthetic exact-role approval only; never approved as context.',limitations:[]};return {...boundStatementReviewIdentity(s),protocol:BOUND_LOCATOR_PROTOCOL,status:'pass',reason:check.reason,limitations:[],policyHash:boundHash({protocol:'locator-v2',hypothesis:plan.hypotheses[0],audiencePolicy:PROPOSITION_AUDIENCE_ROLE_POLICY}),locatorUnit:unit,locatorCheck:check,check:normalizeBoundLocatorCheck(s,unit,check)};});
 work.scopeAssessments=[{scopeId:work.scopes[0].id,status:'conflicted',statementIds:work.statements.map(s=>s.id),gaps:[]}];work.gapReviews=[{scopeId:work.scopes[0].id,hypothesisResolved:false,gaps:[]}];
 const complete=sealBoundWork({...work,status:'completed',stage:'completed',tasks:work.tasks.map(t=>({...t,status:'completed'})),aggregate:{sufficiency:'insufficient',opportunity:'uncertain',statementIds:work.statements.map(s=>s.id)}});
 return {evaluation:compileBoundEvaluation(input,complete).evaluation,input};
}
it.each([false,true])('preserves archived unmarked same-source projection without silently rewriting old reports (same quote=%s)',same=>{
 const {evaluation}=result(same,false),h=evaluation.hypotheses[0];
 expect(evaluation.boundEvaluation.statements.map(s=>s.role).sort()).toEqual(['oppose','support']);
 expect(evaluation.semanticReviewSummary!.audits.every(a=>a.quoteFidelity?.effectiveRole!=='context')).toBe(true);
 expect(h.supportingEvidenceIds).toEqual([]);expect(h.opposingEvidenceIds).toEqual([]);expect(h.contextCitations!.length).toBe(same?1:2);
 expect(h.rationale).toContain('Counterevidence');expect(h.status).toBe('insufficient');
});
it.each([false,true])('never invents context permission and renders each exact approved role (same quote=%s)',same=>{
 const {evaluation,input}=result(same),h=evaluation.hypotheses[0];
 expect(h.contextCitations).toEqual([]);expect(h.supportingEvidenceIds).toEqual(['same-source']);expect(h.opposingEvidenceIds).toEqual(['same-source']);expect(h.citations).toHaveLength(same?1:2);
 const roles=boundRoleCitations(evaluation,input.plan,input.evidence)!;expect(roles.map(c=>c.role).sort()).toEqual(['oppose','support']);expect(new Set(roles.map(c=>c.statementId)).size).toBe(2);
 expect(independentEvidenceCount(input.evidence)).toBe(1);expect(evaluation.sufficiency).toBe('insufficient');
 assertBoundEvaluation(evaluation,input.plan,input.evidence);
 const report=renderResearchReport(input.plan,evaluation,input.evidence);expect(report).toContain('### 支持 / Supporting');expect(report).toContain('### 反对 / Opposing');expect(report).not.toContain('### 背景材料 / Context only');
});
it.each([false,true])('keeps technical failure unknown without borrowing another quote or role on the same document (same quote=%s)',same=>{
 const {evaluation,input}=result(same,true,true);expect(evaluation.semanticReviewSummary!.semanticReviewFailures!.failedCitationUnits).toBe(1);expect(evaluation.hypotheses[0].status).toBe('insufficient');expect(evaluation.opportunity).toBe('uncertain');
 expect(()=>validateEvaluationReferences(evaluation,input.plan,input.evidence)).not.toThrow();
 const failure=evaluation.semanticReviewSummary!.semanticReviewFailures!.audits[0];
 for(const audit of evaluation.semanticReviewSummary!.audits)if(audit.quote===failure.quote&&audit.quoteFidelity?.effectiveRole==='support')audit.quoteFidelity.effectiveRole='context';
 expect(()=>validateEvaluationReferences(evaluation,input.plan,input.evidence)).toThrow();
});
it.each(['context_projection','omitted_opposition','quote','market','role'] as const)('rejects mixed-source projection or permission tampering: %s',kind=>{
 const {evaluation,input}=result(false);
 if(kind==='context_projection')evaluation.hypotheses[0].contextCitations=evaluation.hypotheses[0].citations;
 if(kind==='omitted_opposition')evaluation.hypotheses[0].opposingEvidenceIds=[];
 if(kind==='quote')evaluation.boundEvaluation.statements[0].bindings[0].quote=evaluation.boundEvaluation.statements[1].bindings[0].quote;
 if(kind==='market')input.evidence[0].language='zh';
 if(kind==='role')evaluation.boundEvaluation.statements[0].bindings[0].role='context';
 expect(()=>validateEvaluationReferences(evaluation,input.plan,input.evidence)).toThrow();
});
it('shows the specific context interpretation and market without denying a separately reviewed support interpretation of the same quote',()=>{
 const {evaluation,input}=result(true,true,false,'context');
 const report=renderResearchReport(input.plan,evaluation,input.evidence),context=evaluation.boundEvaluation.statements.find(s=>s.role==='context')!;
 expect(report).toContain('### 支持 / Supporting');expect(report).toContain('### 背景材料 / Context only');
 expect(report).toContain(`背景角色来源：已审核判断 ${context.id}；市场 en`);expect(report).toContain('该背景角色属于此解释');
 expect(report).not.toContain('以下原文只用于理解背景，不构成此假设的支持');
});
