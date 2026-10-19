// Offline guards only: no fixture preparation, DB, service or model request.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import path from 'node:path';
import ts from 'typescript';
import {BATCH,PORT,PROJECT,RUN,paths,environment,assertMilestone} from './ui-quote-failure-acceptance-v07.mjs';
import {EMPTY_ENV} from './ui-memory-move-acceptance-v07.mjs';

test('fixed new isolated target, no inherited key or endpoint',()=>{
  const p=paths(process.cwd()),env=environment({...process.env,OPENAI_API_KEY:'secret',UNKNOWN_TOKEN:'secret',NODE_OPTIONS:'unsafe'},p);
  assert.equal(BATCH,'verification-v07-ui-quote-failure-20261004-r1');assert.equal(PORT,3069);assert.equal(PROJECT,'ui-quote-failure-project');assert.equal(RUN,'ui-quote-failure-run');
  assert.equal(p.database,path.resolve('prisma/backups',BATCH,'ui.db'));assert.equal(env.DATABASE_URL,`file:${p.database.replaceAll('\\','/')}`);
  assert.equal(env.UNKNOWN_TOKEN,undefined);for(const key of EMPTY_ENV)assert.equal(env[key],'');assert.equal(env.NEXTAUTH_URL,'http://localhost:3069');assert.equal(env.N2C_FIXTURE_LOOPBACK_ONLY,'1');assert(!env.NODE_OPTIONS.includes('\\'));
});
test('exact preloader starts in local Node and blocks before external transport',()=>{
  const env=environment(process.env,paths(process.cwd()));
  const code=`const a=require('node:assert/strict');a.throws(()=>fetch('https://synthetic.invalid/never-connect'),/SYNTHETIC_UI_EXTERNAL_NETWORK_BLOCKED/);a.throws(()=>require('node:dns').lookup('synthetic.invalid'),/SYNTHETIC_UI_EXTERNAL_NETWORK_BLOCKED/);process.stdout.write('PASS');`;
  assert.equal(execFileSync(process.execPath,['--eval',code],{env,encoding:'utf8',windowsHide:true,timeout:10000}),'PASS');
});
const history={ResearchSnapshot:[{id:'old-snapshot',sha256:'unchanged'}]};
const failure={revision:1,status:'check_failed'};
function state(retried=false){
  const claim={id:'old',revision:1,data:{quoteFidelityFailures:[failure],quoteFidelityChecks:[],semanticReview:{synthetic:true},citations:[{evidenceId:'old-e'}]}};
  const evidence={id:'old-e',revision:1,contentHash:'a',data:{text:'Synthetic only'}};
  const plan={revision:1,data:'approved unchanged',approvedAt:1};
  return {history:structuredClone(history),revision:retried?2:1,status:retried?'running':'completed',stage:retried?'analyzing':'complete',approvalStatus:retried?'pending':'approved',claims:[claim,...(retried?[{...structuredClone(claim),id:'new',revision:2,data:{...structuredClone(claim.data),citations:[{evidenceId:'new-e'}]}}]:[])],evidence:[evidence,...(retried?[{...structuredClone(evidence),id:'new-e',revision:2}]:[])],plans:[plan,...(retried?[{...plan,revision:2}]:[])],revisions:retried?[{revision:2,parentRevision:1,kind:'quote_check_retry',data:{sameApprovedScope:true}}]:[]};
}
test('accepts initial synthetic failure and same-scope pending new revision',()=>{
  assertMilestone(state(),{history},'initial');assertMilestone(state(true),{history},'retried');
  assert.throws(()=>assertMilestone(state(),{history},'retried'));assert.throws(()=>assertMilestone(state(true),{history},'initial'));
});
test('rejects rewritten history, resigned failure, invented phase2 pass and expanded plan',()=>{
  for(const edit of [s=>s.history.ResearchSnapshot[0].sha256='changed',s=>s.claims[1].data.quoteFidelityFailures[0].revision=2,s=>s.claims[1].data.quoteFidelityChecks.push({verdict:'passed'}),s=>s.plans[1].data='expanded',s=>s.revisions[0].data.sameApprovedScope=false,s=>s.evidence[1].data.text='changed']){
    const s=state(true);edit(s);assert.throws(()=>assertMilestone(s,{history},'retried'));
  }
});
test('worker/config transpile; envDir is exactly false; prepare has no retry call',()=>{
  const config=readFileSync(new URL('./ui-quote-failure-acceptance-v07.config.ts',import.meta.url),'utf8');
  const worker=readFileSync(new URL('./ui-quote-failure-acceptance-v07.worker.test.ts',import.meta.url),'utf8');
  for(const [fileName,text] of [['fixture.config.ts',config],['fixture.worker.ts',worker]])assert.equal(ts.transpileModule(text,{fileName,reportDiagnostics:true,compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).diagnostics?.length,0);
  const tree=ts.createSourceFile('config.ts',config,ts.ScriptTarget.Latest,true),values=[];
  const visit=node=>{if(ts.isPropertyAssignment(node)&&node.name.getText(tree)==='envDir')values.push(node.initializer.kind);ts.forEachChild(node,visit);};visit(tree);assert.deepEqual(values,[ts.SyntaxKind.FalseKeyword]);
  assert.match(worker,/it\.skipIf\(process\.env\.V07_UI_QUOTE_PREPARE!=="1"\)/);assert.doesNotMatch(worker,/mutateResearchInsights|advanceResearchRun|reviewRegisteredQuoteFidelityBatch/);
});
