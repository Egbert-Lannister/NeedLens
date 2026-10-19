/** Exact frozen response replay. No new model judgment, writeback, or acceptance. */
import {it,expect,vi} from 'vitest';
import {readFileSync,readdirSync,lstatSync,realpathSync,existsSync,mkdirSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import path from 'node:path';
const transport=vi.hoisted(()=>({call:vi.fn()}));
vi.mock('@/lib/db',()=>({prisma:new Proxy({},{get(){throw Error('NO_DATABASE_HISTORY_REPLAY');}})}));
vi.mock('@/lib/ai/provider',()=>({getAiClient:()=>{throw Error('NO_MODEL_HISTORY_REPLAY');}}));
vi.mock('../model',async original=>({...await original<typeof import('../model')>(),researchJson:transport.call}));
import {nextBoundEvaluation,assertBoundEvaluation} from './bound-evaluation';
import {renderResearchReport} from './artifacts';
import {validateEvaluationReferences} from '../evaluator';

it('replays the exact R2 final response while preserving quote bytes, failed audits, and insufficient/uncertain delivery',async()=>{
 const execution=path.resolve('prisma/backups/verification/bench-v07/same-material-bound-20261015-r2-sparse/executions/2026-10-15T12-49-28-942Z-bdcdce6d');
 const pins={
  'session.json':'011f13e5521ebb53c89e6a695c4d5e719eb498797bba17a1bb7354dc5d8116d3',
  'checkpoint.json':'0f8d33d045ab7ea22aa42e969c31bf83757bf1a57b5fc96c5bdc41bc79eeba90',
  'calls/000054.response.raw.json':'b1dc2f66b6404bd1e51b6aa50c027546743790a5c0a2795fca3e5dd6552b5069',
  'steps/000068.finished.json':'de3b44bfdf940f936d7cd53166d10e04001fc2ae4e8ce15e929514610dbdacf2',
 };
 const read=(name:keyof typeof pins)=>{const bytes=readFileSync(path.join(execution,name));expect(createHash('sha256').update(bytes).digest('hex')).toBe(pins[name]);return JSON.parse(bytes.toString());};
 const session=read('session.json'),work=read('checkpoint.json'),raw=read('calls/000054.response.raw.json'),step=read('steps/000068.finished.json');
 const response=JSON.parse(raw.choices[0].message.content),before=JSON.stringify(work),inputBefore=JSON.stringify(session.input);
 transport.call.mockImplementation(async(_user,purpose,_system,_input,schema)=>{expect(purpose).toBe('research_v3_bound_aggregate');return {data:schema.parse(response),usage:step.responseAudit[0].usage};});
 const result=await nextBoundEvaluation(session.input,work),evaluation=result.evaluation!;
 expect(transport.call).toHaveBeenCalledTimes(1);expect(result.work.status).toBe('completed');
 expect(evaluation.sufficiency).toBe('insufficient');expect(evaluation.opportunity).toBe('uncertain');
 expect(evaluation.semanticReviewSummary).toEqual(work.semanticReviewSummary);
 expect(evaluation.semanticReviewSummary!.audits.filter(a=>a.quoteFidelityFailure)).toHaveLength(76);
 expect(evaluation.boundEvaluation.reviews).toEqual(work.reviews);expect(evaluation.boundEvaluation.statements).toEqual(work.statements);
 const affected=evaluation.semanticReviewSummary!.audits.find(a=>a.quoteFidelityFailure&&createHash('sha256').update(a.quote).digest('hex')==='67dbc67b38086986edab64a43f302708cda84b67a25a3a21ccc44d53414b6306')!;
 expect(affected.quote.length-affected.quote.trimStart().length).toBe(1);
 const finding=evaluation.hypotheses.find(h=>h.hypothesisId===affected.hypothesisId)!;
 expect(finding.status).toBe('insufficient');expect(finding.contextCitations).toContainEqual({evidenceId:affected.evidenceId,quote:affected.quote});
 assertBoundEvaluation(evaluation,session.input.plan,session.input.evidence);validateEvaluationReferences(evaluation,session.input.plan,session.input.evidence);
 const report=renderResearchReport(session.input.plan,evaluation,session.input.evidence);
 expect(report).toContain('Statement-to-original audit');expect(report).toContain('failed technically');
 // A different successful interpretation/quote on the same document cannot
 // supply permission for this exact failed quote. No source-level laundering.
 const forged=structuredClone(evaluation);
 for(const audit of forged.semanticReviewSummary!.audits)if(audit.hypothesisId===affected.hypothesisId&&audit.evidenceId===affected.evidenceId&&audit.quote===affected.quote&&audit.quoteFidelity?.verdict==='passed')audit.quote=affected.quote.trimStart();
 expect(()=>validateEvaluationReferences(forged,session.input.plan,session.input.evidence)).toThrow();
 const wrong=structuredClone(evaluation);wrong.hypotheses.find(h=>h.hypothesisId===affected.hypothesisId)!.contextCitations!.find(c=>c.evidenceId===affected.evidenceId&&c.quote===affected.quote)!.quote='Invented quotation absent from the original.';
 expect(()=>validateEvaluationReferences(wrong,session.input.plan,session.input.evidence)).toThrow('Background citation does not occur');
 expect(JSON.stringify(work)).toBe(before);expect(JSON.stringify(session.input)).toBe(inputBefore);
 for(const name of Object.keys(pins) as Array<keyof typeof pins>)read(name);
 // Explicit engineering artifact export only; normal regression is read-only.
 // Require a brand-new direct child of this candidate's verification folder.
 const requested=process.env.N2C_FINALIZATION_ARTIFACT_DIR;
 if(requested){
  const candidate=path.resolve('prisma/backups/verification/remediation-candidate-20261015-r1'),parent=realpathSync(path.join(candidate,'verification')),out=path.resolve(requested);
  expect(path.dirname(out).toLowerCase()).toBe(parent.toLowerCase());expect(path.basename(out)).toMatch(/^[a-z0-9][a-z0-9-]+$/);expect(existsSync(out)).toBe(false);
  const sha=(bytes:string|Buffer)=>createHash('sha256').update(bytes).digest('hex'),inventory:Array<{path:string;sha256:string}>=[];
  const walk=(folder:string)=>{for(const entry of readdirSync(folder,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))){const file=path.join(folder,entry.name);expect(lstatSync(file).isSymbolicLink()).toBe(false);if(entry.isDirectory())walk(file);else if(entry.isFile())inventory.push({path:path.relative(candidate,file).replaceAll('\\','/'),sha256:sha(readFileSync(file))});}};
  walk(path.join(candidate,'src'));
  mkdirSync(out);
  const savedEvaluation=JSON.stringify(evaluation,null,2)+'\n';
  writeFileSync(path.join(out,'replayed-evaluation.json'),savedEvaluation,{flag:'wx'});writeFileSync(path.join(out,'report.md'),report,{flag:'wx'});
  writeFileSync(path.join(out,'receipt.json'),JSON.stringify({kind:'offline_exact_response_replay_not_new_research',generatedAt:new Date().toISOString(),sourceExecution:execution,pins,
   candidateSourceInventory:inventory,candidateSourceInventorySha256:sha(JSON.stringify(inventory)),reportSha256:sha(report),evaluationSha256:sha(savedEvaluation),
   replayedAggregateResponses:1,newModelCalls:0,databaseReads:0,databaseWrites:0,technicalFailures:76,sufficiency:evaluation.sufficiency,opportunity:evaluation.opportunity,
   limitation:'Exact previously recorded aggregate response passed through current candidate formal compiler and renderer. Not a new research run, new model judgment, human review, or full v0.7 acceptance.'},null,2)+'\n',{flag:'wx'});
 }
},30000);
