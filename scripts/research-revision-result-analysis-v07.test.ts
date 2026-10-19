/** Exact formal producer functions, not a handwritten analysis registry. */
import {expect,it,vi} from 'vitest';
vi.mock('@/lib/research/model',()=>({researchJson:()=>{throw Error('OFFLINE_MODEL_FORBIDDEN');}}));
import {createHash} from 'node:crypto';
import {evidenceIdentity,readEvidence} from '@/lib/research/evidence';
import {selectAnalysisBatch,registerAnalysis} from '@/lib/research/v3/analysis-scope';
import {buildResultReviewUnits,expectedBoundAuditParts} from './research-result-semantic-contract-v07.mjs';
import {REVISION_UNIT_PROTOCOL} from './research-revision-result-contract-v07.mjs';
import {syntheticMaterial,PROTOCOL,RETRY_SCOPE} from './experiment-result-contract-v07.mjs';
import {OWNER,TARGET,FIXTURES,objectiveFor} from './current-agent-acceptance-v07.mjs';
const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex'),pin='a'.repeat(64);
function nativeFixture(candidate=false){
  const plan:any={objective:objectiveFor('sparse'),targetUsers:FIXTURES.sparse.audience,sourceIds:['github'],markets:[{language:'en',priority:1},{language:'zh',priority:1}],hypotheses:[{id:'h1',question:'What does this fictional input say?',importance:'core',requiresDirectFeedback:false}],tasks:[],assumptions:[]};
  const sourceState={caseId:'sparse',runId:'native-analysis-engineering-run',projectId:'native-analysis-engineering-project',revision:1,snapshotId:'engineering-parent',plan};
  const input=syntheticMaterial(sourceState,'h1'),binding={resultId:'c'+'1'.repeat(24),experimentId:'c'+'2'.repeat(24),experimentVersion:2};
  const original:any={sourceId:'manual',externalId:binding.resultId,parentId:binding.experimentId,url:`experiment:${binding.experimentId}/results/${binding.resultId}`,title:input.cardReady.title,text:input.result.observations,kind:'manual',language:'en',retrievedAt:'2026-10-15T00:00:00.000Z',method:'user_submitted_experiment',completeness:'partial',metadata:{experimentId:binding.experimentId,experimentVersion:2,resultId:binding.resultId,resultKind:'self_report',userAttested:true,marketVerified:false,marketIndependentlyVerified:false,marketAttribution:'unknown',directFeedbackVerified:false,provenanceAttestation:'not_confirmed_as_first_hand',independentlyVerified:false,paymentVerified:false,private:true,metrics:input.result.metrics,sources:input.result.sources,limitations:[...input.result.limitations,'User-submitted evidence; payment and source authenticity have not been independently verified.','No geographic market was supplied; language and the approved plan do not establish a region.']}};
  const identity=evidenceIdentity(original),[normalized]=readEvidence([{id:'c'+'3'.repeat(24),data:JSON.stringify(original),contentHash:identity.contentHash,independentKey:identity.independentKey,hypothesisIds:'["h1"]'}]);
  const scope={userId:OWNER,runId:sourceState.runId,revision:2,plan,evidence:[normalized],processedKeys:[],corrections:[]};
  const works=selectAnalysisBatch(scope);expect(works).toHaveLength(1);
  // registerAnalysis accepts only verbatim candidates inside the actual work.
  // This optional engineering candidate is not model output or semantic proof.
  const candidates:any[]=candidate?[{hypothesisId:'h1',language:'en',citations:[{evidenceId:normalized.id,quote:works[0].chunk.text}],stance:'context'}]:[];
  const registered=registerAnalysis(normalized,works,candidates);
  // Match the controller's persisted JSON followed by formal readEvidence.
  const {id,contentHash,independentKey,hypothesisIds,...stored}=registered;
  const [evidence]=readEvidence([{id,data:JSON.stringify(stored),contentHash,independentKey,hypothesisIds:JSON.stringify(hypothesisIds)}]);
  const evaluation:any={hypotheses:[{hypothesisId:'h1',status:'insufficient',rationale:'Synthetic input is not empirical evidence.',gaps:['No real participant'],supportingEvidenceIds:[],opposingEvidenceIds:[],citations:[],contextCitations:[]}],sufficiency:'insufficient',opportunity:'uncertain',summary:'No real validation.',marketFindings:[],conflicts:[],unknowns:['No verified payment'],nextActions:['Confirm a real experiment'],boundEvaluation:{protocol:'bound-statements-v1',compileHash:pin,statements:[],reviews:[]}};
  const report='# Synthetic engineering fixture\n\n'+expectedBoundAuditParts(evaluation.boundEvaluation).map((x:any)=>x.text).join('\n\n');
  const packet:any={caseId:'sparse',objective:plan.objective,audience:plan.targetUsers,plan,evidence:[evidence],evaluation,report,artifacts:{report,prd:'UNVALIDATED engineering proposal',prompt:'UNVALIDATED engineering proposal'}};
  const authorizationPins={batch:'revision-action-analysis-engineering',manifestSha256:pin,parentContractSha256:pin,inputSha256:hash(input)};
  const authorization={schemaVersion:1,protocol:PROTOCOL,authorized:true,authority:{kind:'direct_human_user_approval',reference:'SYNTHETIC ENGINEERING AUTHORIZATION ONLY'},grantedAt:'2026-10-15T00:00:00Z',...authorizationPins,target:TARGET,retryScope:RETRY_SCOPE,sourceEgressAllowed:false,allowedPrivateMaterial:'exact_registered_synthetic_result_only',artifactMode:'experiment'};
  const contract:any={protocol:REVISION_UNIT_PROTOCOL,actionKind:'experiment_result',sourceState,input,inputSha256:hash(input),binding,authorization,authorizationPins};
  return {packet,contract,works,evidence};
}
it.each([false,true])('accepts actual normalized/registerAnalysis JSON unchanged (candidate=%s), never as facts',candidate=>{
  const f=nativeFixture(candidate),before=JSON.stringify(f),built=buildResultReviewUnits(f.packet,{revisionContract:f.contract});
  const passages=built.units.flatMap((u:any)=>Object.values(u.registry)).filter((p:any)=>p.evidenceId===f.evidence.id) as any[];
  expect(passages.length).toBeGreaterThan(0);
  for(const p of passages){expect(p.revisionProvenance.analysisBookkeepingOnly).toBe(true);expect(p.revisionProvenance.metadata).toEqual(f.evidence.metadata);expect(p.revisionProvenance.paymentVerified).toBe(false);expect(p.revisionProvenance.private).toBe(true);}
  expect(JSON.stringify(f)).toBe(before);
});
const mutateCases:Array<[string,(l:any,f:ReturnType<typeof nativeFixture>)=>void]>=[
  ['free ledger prose',l=>l.privateNote='UNREGISTERED_PRIVATE_LEDGER_CANARY'],
  ['free registration prose',l=>l.registrations[0].reason='UNREGISTERED_PRIVATE_LEDGER_CANARY'],
  ['wrong protocol',l=>l.protocol='private-ledger'],
  ['foreign collection hypothesis',l=>l.collectionHypothesisIds=['private-other']],
  ['foreign registered hypothesis',l=>l.registrations[0].hypothesisId='private-other'],
  ['wrong source language',l=>l.registrations[0].language='zh'],
  ['invented geographic market',l=>l.registrations[0].region='CN'],
  ['source digest mismatch',l=>l.registrations[0].sourceDigest=pin],
  ['plan digest mismatch',l=>l.registrations[0].planDigest=pin],
  ['key free text',l=>l.registrations[0].key='analysis-v1:PRIVATE'],
  ['duplicate keys',l=>l.registrations.push({...l.registrations[0]})],
  ['unknown outcome',l=>l.registrations[0].outcome='verified_payment'],
  ['count contradicts outcome',l=>l.registrations[0].claimCount=1],
  ['unsafe count',l=>{l.registrations[0].outcome='candidate_claims';l.registrations[0].claimCount=Number.MAX_SAFE_INTEGER+1;}],
  ['changed plan assumption',(_l,f)=>f.packet.plan.assumptions=['Unregistered assumption']],
];
it.each(mutateCases)('rejects %s without stripping original fields',(name,mutate)=>{void name;const f=nativeFixture();mutate(f.evidence.metadata!.researchAnalysisV1,f);const before=JSON.stringify(f);expect(()=>buildResultReviewUnits(f.packet,{revisionContract:f.contract})).toThrow();expect(JSON.stringify(f)).toBe(before);});
it('does not accept a native private ledger through the old public path',()=>{const f=nativeFixture();expect(()=>buildResultReviewUnits(f.packet)).toThrow(/PRIVATE/);});
