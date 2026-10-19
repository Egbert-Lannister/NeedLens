/** Fixed historical-label accounting replay. Read-only unless --write creates NEW reports.
 * All TS functions are transpiled in memory; imports are pinned/allowlisted and
 * researchJson is a throwing stub. This never imports the current semantic policy.
 */

import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {DatabaseSync} from 'node:sqlite';
import {fileURLToPath} from 'node:url';
import {isDeepStrictEqual} from 'node:util';
import {inspectDatabase} from './continue-benchmark-v07.mjs';
import {verifyAuditLedger} from './summarize-versioned-repair-v07.mjs';
const req=createRequire(import.meta.url),ts=req('typescript');
const hash=x=>createHash('sha256').update(typeof x==='string'||Buffer.isBuffer(x)?x:JSON.stringify(x)).digest('hex');
export const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const MODULE_HASHES={
  "prisma/backups/verification/bench-v07/provider-versioned-repair-20260929-specific-r1/snapshot/src/lib/research/evidence.ts": "af1ef7503fc7a9ed0c439fb515231f37b062ead738eb78269439c3eb1d3f3241",
  "prisma/backups/verification/bench-v07/provider-versioned-repair-20260929-specific-r1/snapshot/src/lib/research/v3/claims.ts": "2eb4445edfa92affc3d1e4da549614c738f8e8c471bea66631aa0de869540b35",
  "prisma/backups/verification/bench-v07/provider-versioned-repair-20260929-specific-r1/snapshot/src/lib/research/v3/types.ts": "7835f3dda6baa603603262baa30c33679e53fdcae822cfe26982b8fc7e2d8154",
  "prisma/backups/verification/bench-v07/provider-versioned-repair-20260929-specific-r1/snapshot/src/lib/research/v3/semantic-review.ts": "4d7f02c84635b73c5aa596b6df39af0824901d39a640f13a55865456634f3325",
  "src/lib/research/v3/claims.ts": "d944437b7db65e99e1bac70212f79cf7ae5fbbd91c7329d63b789353a2ddb678",
  "src/lib/research/evidence.ts": "af1ef7503fc7a9ed0c439fb515231f37b062ead738eb78269439c3eb1d3f3241",
  "src/lib/research/v3/types.ts": "7835f3dda6baa603603262baa30c33679e53fdcae822cfe26982b8fc7e2d8154",
  "src/lib/research/v3/information-progress.ts": "22352fb79349c9ef48b4de9733a5cf1154f2f5382f3cb87e61b018c5456024a8",
  "prisma/backups/verification/bench-v07/provider-versioned-repair-20260929-specific-r1/snapshot/src/lib/research/v3/information-gain.ts": "cc8eabc7291d54c3eb9551fa837a6bc913f8809625ffe4da65ef99a22f3ae5a2"
};
export function assertPinnedDigest(actual,expected){if(actual!==expected)throw Error('Pinned replay input or module changed');}
export const PINNED_DATABASE='534ede62b33f65cd8b1d3038989f913b053bc7e7a2eee6f9ab8553f1c7715524';
export async function replayInformationProgress(){
const root=ROOT,dir=path.join(root,'prisma/backups/verification/bench-v07/probe-full-continuation-20261003-r1/specific-engine3'),frozen=path.join(root,'prisma/backups/verification/bench-v07/provider-versioned-repair-20260929-specific-r1/snapshot');
const modules=new Map(),moduleHashes={};
function load(p){
 p=path.resolve(p);if(modules.has(p))return modules.get(p).exports;
 if(!p.startsWith(root+path.sep))throw Error('outside root');
 const source=fs.readFileSync(p,'utf8'),name=path.relative(root,p).replaceAll('\\','/');
 if(!Object.hasOwn(MODULE_HASHES,name))throw Error('Unregistered replay module');
 assertPinnedDigest(hash(source),MODULE_HASHES[name]);moduleHashes[name]=hash(source);
 const out=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const m={exports:{}};modules.set(p,m);
 const local=r=>{
  if(r==='../model')return {researchJson:()=>{throw Error('NO_API_CALLS_PERMITTED');}};
  if(r.startsWith('.'))return load(path.resolve(path.dirname(p),r)+'.ts');
  if(!['node:crypto','zod'].includes(r))throw Error('unexpected module: '+r);return req(r);
 };
 new Function('require','module','exports',out)(local,m,m.exports);return m.exports;
}
const oldEvidence=load(path.join(frozen,'src/lib/research/evidence.ts')),oldClaims=load(path.join(frozen,'src/lib/research/v3/claims.ts')),oldSemantic=load(path.join(frozen,'src/lib/research/v3/semantic-review.ts'));
const newClaims=load(path.join(root,'src/lib/research/v3/claims.ts')),progress=load(path.join(root,'src/lib/research/v3/information-progress.ts')),gain=load(path.join(frozen,'src/lib/research/v3/information-gain.ts'));
if(oldSemantic.SEMANTIC_POLICY_REVISION!=='2026-09-29-source-bound-v2')throw Error('wrong old policy');
if(moduleHashes[path.relative(root,path.join(frozen,'src/lib/research/v3/semantic-review.ts')).replaceAll('\\','/')]!=='4d7f02c84635b73c5aa596b6df39af0824901d39a640f13a55865456634f3325')throw Error('old semantic hash mismatch');
const database=path.join(dir,'research.db'),batch=path.dirname(dir),read=f=>JSON.parse(fs.readFileSync(f,'utf8')),fileHash=f=>hash(fs.readFileSync(f));
const pinnedFiles={
 'research.db':PINNED_DATABASE,
 'metrics.json':'c852ab26a044afa7a606c0284d79e965cf3f88a9f146a29192b4e35df2706aff',
 'final-checkpoint.json':'fdb5fa2d419f7535df39aa070995a4a7a72595fe4ed6676199f43390f596dfe5',
 'original-checkpoint.json':'75742175f856f861b6d98add3b6afaebe0c814e9af20e2185499406d0c6e7a60',
 'review-audits/audit-index.json':'881ab17555a8d8a8699040c8d042b77901a99809f22ff9eec8a48def09c46b7b'
};
for(const [f,h]of Object.entries(pinnedFiles))assertPinnedDigest(fileHash(path.join(dir,f)),h);
assertPinnedDigest(fileHash(path.join(batch,'manifest.json')),'9e23f103ca88c6e5f92667b7c544ba35345e3072f62666d5417e72b13b880316');
const metrics=read(path.join(dir,'metrics.json')),manifest=read(path.join(batch,'manifest.json')),children=read(path.join(batch,'child-results.json')).results.filter(c=>c.caseId==='specific');
const arm=manifest.arms.filter(a=>a.caseId==='specific'&&a.directory==='specific-engine3');
if(children.length!==1||children[0].exitCode!==1||arm.length!==1||metrics.status!=='failed_not_accepted'||metrics.integrityFailure!==null||metrics.finalDatabaseSha256!==PINNED_DATABASE)throw Error('Registered closed failed arm required');
const final=read(path.join(dir,'final-checkpoint.json')),initial=read(path.join(dir,'original-checkpoint.json')),checkpoint=inspectDatabase(database);
// node:sqlite rows have null prototypes; compare their JSON checkpoint values.
if(!isDeepStrictEqual(JSON.parse(JSON.stringify(checkpoint)),final)||final.run.id!==arm[0].runId||final.run.status!=='failed'||final.run.leaseToken!==null||final.run.leaseUntil!==null||!isDeepStrictEqual(metrics.ledgerOrigin,arm[0].ledgerOrigin))throw Error('Closed database/checkpoint/lineage mismatch');
const closure=await verifyAuditLedger(path.join(dir,'review-audits'),{lineage:metrics.ledgerOrigin,closure:metrics.auditClosure,initialReviews:initial.retainedReviews,finalReviews:final.retainedReviews,expectedSummary:metrics.audit});
if(!isDeepStrictEqual(closure,metrics.ledgerChecks))throw Error('Ledger closure declaration mismatch');
const closedInput={kind:'closed_failed_isolated_database',path:path.relative(root,database).replaceAll('\\','/'),sha256:PINNED_DATABASE,manifestSha256:fileHash(path.join(batch,'manifest.json')),closedChild:children[0],closedChildSha256:hash(children[0]),pinnedFiles,closure};
const queryStartedAt=new Date().toISOString(),db=new DatabaseSync(path.join(dir,'research.db'),{readOnly:true});let rows;
try{
 db.exec('BEGIN');const run=db.prepare('SELECT id,researchState FROM ValidationRun').get(),state=JSON.parse(run.researchState),scope=[run.id,state.revision];
 rows={run,state,evidence:db.prepare('SELECT * FROM ResearchEvidence WHERE runId=? AND revision=?').all(...scope),claims:db.prepare('SELECT id,data,createdAt FROM ResearchClaimV3 WHERE runId=? AND revision=? ORDER BY createdAt ASC').all(...scope),evaluations:db.prepare('SELECT * FROM ResearchEvaluation WHERE runId=? AND revision=? ORDER BY round ASC').all(...scope),plan:db.prepare('SELECT data FROM ResearchPlan WHERE runId=? AND revision=? ORDER BY version DESC LIMIT 1').get(...scope),gaps:db.prepare('SELECT data FROM ResearchGapV3 WHERE runId=? AND revision=?').all(...scope)};
 db.exec('ROLLBACK');
}finally{db.close();}
const queryEndedAt=new Date().toISOString(),rowsSha256=hash(rows),plan=JSON.parse(rows.plan.data),gaps=rows.gaps.map(x=>JSON.parse(x.data));
const auditFiles=fs.readdirSync(path.join(dir,'review-audits')).filter(f=>/-review-version-/.test(f)).sort();
const auditIndex=new Map(),auditObjects=[];let audits=0,validCanonicalProofs=0;
for(const f of auditFiles){
 const bytes=fs.readFileSync(path.join(dir,'review-audits',f),'utf8'),v=JSON.parse(bytes);
 auditObjects.push({file:f,sha256:hash(bytes),value:v});if(v.reviewHash!==hash(v.review))throw Error('audit review hash mismatch');
 if(v.canonicalProof){
  const units=oldSemantic.semanticReviewUnits(v.canonicalProof),u=units.find(u=>u.fingerprint===v.fingerprint&&u.review&&hash(u.review)===v.reviewHash&&v.key===u.claim.id+':'+u.citationIndex);
  if(!u)throw Error('canonical proof failed '+f);validCanonicalProofs++;
 }
 const k=v.fingerprint+':'+v.reviewHash;
 if(!auditIndex.has(k))auditIndex.set(k,[]);auditIndex.get(k).push({file:f,sha256:hash(bytes),hasCanonicalProof:!!v.canonicalProof});audits++;
}
let state={revision:1,round:1,informationKeys:[],informationProgress:progress.createInformationProgress(),lastEvidenceCount:0,noProgressRounds:0},oldSet=new Set(),priorFactUnits=new Set(),priorReviewedKeys=new Set(),allUsedAuditFiles=new Map(),rounds=[],roundInputs=[];
for(const row of rows.evaluations.filter(x=>x.round<=3)){
 const evidence=oldEvidence.readEvidence(rows.evidence.filter(e=>e.createdAt<=row.createdAt));
 const claims=rows.claims.filter(c=>c.createdAt<=row.createdAt).map(c=>({...JSON.parse(c.data),id:c.id}));
 for(const c of claims)if(c.semanticReview)c.semanticReview={...c.semanticReview,citations:c.semanticReview.citations.filter(r=>Date.parse(r.reviewedAt)<=row.createdAt)};
 const input={plan,evidence,claims,corrections:rows.state.corrections},currentCacheFactual=oldSemantic.reviewedFactualClaims(input),evaluation=JSON.parse(row.data);
 const fixedAudits=evaluation.semanticReviewSummary.audits.filter(a=>['support','oppose'].includes(a.role));
 const factual=fixedAudits.map(a=>{
  const matches=claims.filter(c=>c.hypothesisId===a.hypothesisId&&c.statement===a.originalStatement&&c.citations.some(q=>q.evidenceId===a.evidenceId&&q.quote===a.quote));
  if(matches.length!==1)throw Error('historical claim match not unique');
  const c=matches[0],e=evidence.find(e=>e.id===a.evidenceId);
  if(!e||!e.text.includes(a.quote))throw Error('historical original mismatch');
  return {...c,statement:a.groundedStatement,stance:a.role,citations:[{evidenceId:a.evidenceId,quote:a.quote}],evidenceIds:[e.id],independentKeys:[e.independentKey]};
 });
 const historicalAuditsVerified=fixedAudits.map(a=>{
  const matches=auditObjects.filter(({value:v})=>v.canonicalProof?.claims.some(c=>c.hypothesisId===a.hypothesisId&&c.statement===a.originalStatement&&c.citations.some(q=>q.evidenceId===a.evidenceId&&q.quote===a.quote))&&Object.entries(v.review).filter(([k])=>k!=='citationIndex').every(([k,v])=>JSON.stringify(a[k])===JSON.stringify(v)));
  const currentClaim=claims.find(c=>c.hypothesisId===a.hypothesisId&&c.statement===a.originalStatement&&c.citations.some(q=>q.evidenceId===a.evidenceId&&q.quote===a.quote));
  const original=evidence.find(e=>e.id===a.evidenceId);
  const canonical=matches.find(m=>m.value.canonicalProof.claims.some(c=>c.hypothesisId===currentClaim.hypothesisId&&c.statement===currentClaim.statement&&c.semanticKey===currentClaim.semanticKey&&c.relation===currentClaim.relation&&c.language===currentClaim.language&&(c.region||'')===(currentClaim.region||''))&&m.value.canonicalProof.evidence.some(e=>['id','text','sourceId','independentKey','contentHash','language','market'].every(k=>e[k]===original[k])));
  if(!canonical)throw Error('historical factual audit lacks exact canonical original/claim proof');
  if(canonical)allUsedAuditFiles.set(canonical.file,canonical.sha256);
  return {hypothesis:a.hypothesisId,evidenceId:a.evidenceId,quoteSha256:hash(a.quote),canonicalProof:!!canonical};
 });

 const reviewedUnits=oldSemantic.semanticReviewUnits(input).filter(u=>u.review);
 let missing=0,withoutProof=0;for(const u of reviewedUnits){const refs=auditIndex.get(u.fingerprint+':'+hash(u.review));if(!refs){missing++;continue;}const ref=refs.find(r=>r.hasCanonicalProof)||refs[0];if(!ref.hasCanonicalProof)withoutProof++;allUsedAuditFiles.set(ref.file,ref.sha256);}
 if(missing||withoutProof)throw Error('Stored review cache lacks immutable canonical audit proof');
 const oldFacts=oldClaims.informationKeys(factual,evidence);
 const newUnits=newClaims.factInformationUnits(factual,evidence);

 // Current gaps only supply scope to state milestones. NO historical answered-gap inference.
 const milestoneKeys=gain.evaluationInformationKeys(evaluation,gaps.map(g=>({...g,status:'open'})),evidence);
 const oldNow=[...oldFacts,...milestoneKeys],oldAdded=oldNow.filter(k=>!oldSet.has(k));for(const k of oldNow)oldSet.add(k);
 const beforeKeys=new Set(state.informationProgress.facts.credits.map(c=>c.key));
 const next=progress.advanceInformationProgress({...state,round:row.round},newUnits,milestoneKeys,false,plan.hypotheses.flatMap(h=>plan.markets.map(m=>({hypothesisId:h.id,...m}))));
 const newCreditKeys=new Set(next.informationProgress.facts.credits.filter(c=>!beforeKeys.has(c.key)).map(c=>c.upstreamFactKey));
 const factualDetails=factual.map(c=>{const e=evidence.find(e=>e.id===c.citations[0].evidenceId);const u=newClaims.factInformationUnits([c],evidence)[0];return {hypothesis:c.hypothesisId,language:c.language,semanticKey:c.semanticKey,role:c.stance,relation:c.relation,evidenceId:e.id,url:e.url,source:e.independentKey,unitSha256:hash(c),originalSha256:hash(e.text),quoteSha256:hash(c.citations[0].quote),upstreamFactKey:u?.upstreamFactKey,contentFactKey:u?.contentFactKey,newProtocolCredit:!!u&&newCreditKeys.has(u.upstreamFactKey),firstReviewedUnit:!priorReviewedKeys.has(c.id+':'+c.citations[0].evidenceId)};});
 for(const c of factual)priorReviewedKeys.add(c.id+':'+c.citations[0].evidenceId);
 const newMaterial=newUnits.filter(u=>!priorFactUnits.has(u.upstreamFactKey+':'+u.contentFactKey));for(const u of newUnits)priorFactUnits.add(u.upstreamFactKey+':'+u.contentFactKey);
 rounds.push({round:row.round,evaluationCreatedAt:new Date(row.createdAt).toISOString(),storedOldDelta:row.newEvidenceCount,inputSha256:hash({evidence,factual,evaluation}),currentCacheFactualUnits:currentCacheFactual.length,historicalAuditsVerified,evidence:evidence.length,claims:claims.length,reviewedCitationUnits:reviewedUnits.length,factualUnits:factual.length,missingAudit:missing,auditWithoutCanonicalProof:withoutProof,oldFactsCurrent:oldFacts.length,oldDeltaRebuilt:oldAdded.length,milestones:milestoneKeys,oldAddedKeys:row.round===3?oldAdded:[],oldCumulativeSha256:hash([...oldSet].sort()),newProtocolDelta:next.creditedDelta,newProtocolFactsAdded:next.informationProgress.facts.credits.length-state.informationProgress.facts.credits.length,newProtocolTotal:next.informationKeys.length,newFactMaterialUnits:newMaterial.length,newProtocolCreditDetails:row.round===3?factualDetails.filter(d=>d.newProtocolCredit):[],firstReviewedFactualDetails:row.round===3?factualDetails.filter(d=>d.firstReviewedUnit):[]});
 roundInputs.push({input,factual,newUnits,milestoneKeys,row,oldCumulative:[...oldSet]});
 state={...state,...next};
}
const after2=roundInputs[1],at3=roundInputs[2];
const legacy={revision:1,round:3,informationKeys:after2.oldCumulative,lastEvidenceCount:after2.oldCumulative.length,noProgressRounds:0};
const migration=progress.advanceInformationProgress(legacy,at3.newUnits,at3.milestoneKeys,true,plan.hypotheses.flatMap(h=>plan.markets.map(m=>({hypothesisId:h.id,...m}))));

const r2=roundInputs[1],r3=roundInputs[2],oldPrior=new Set(r2.oldCumulative);
const falseRecounts=r3.factual.flatMap(c=>{
 const oldNow=oldClaims.informationKeys([c],r3.input.evidence)[0];
 const prior=r2.factual.find(p=>p.id===c.id&&p.citations[0].evidenceId===c.citations[0].evidenceId);
 if(!prior||oldPrior.has(oldNow))return [];
 const oldBefore=oldClaims.informationKeys([prior],r2.input.evidence)[0],beforeUnit=newClaims.factInformationUnits([prior],r2.input.evidence)[0],afterUnit=newClaims.factInformationUnits([c],r3.input.evidence)[0];
 const result={hypothesis:c.hypothesisId,semanticKey:c.semanticKey,role:c.stance,evidenceId:c.citations[0].evidenceId,oldBefore,oldAfter:oldNow,newIdentityUnchanged:JSON.stringify(beforeUnit)===JSON.stringify(afterUnit),quoteUnchanged:prior.citations[0].quote===c.citations[0].quote};
 if(!oldPrior.has(oldBefore)||!result.newIdentityUnchanged||!result.quoteUnchanged)throw Error('false recount reconstruction mismatch');return [result];
});
if(rounds.map(r=>r.oldDeltaRebuilt).join(',')!=='22,3,8'||rounds.map(r=>r.newProtocolDelta).join(',')!=='22,3,4'||falseRecounts.length!==4||hash([...oldSet].sort())!==hash([...rows.state.informationKeys].sort()))throw Error('expected accounting replay failed');
const compactRounds=rounds.map(({round,evaluationCreatedAt,storedOldDelta,inputSha256,factualUnits,currentCacheFactualUnits,oldDeltaRebuilt,oldCumulativeSha256,newProtocolDelta,newProtocolFactsAdded,newProtocolTotal,newProtocolCreditDetails,historicalAuditsVerified})=>({round,evaluationCreatedAt,storedOldDelta,inputSha256,factualUnits,currentCacheFactualUnits,oldDeltaRebuilt,oldCumulativeSha256,newProtocolDelta,newProtocolFactsAdded,newProtocolTotal,historicalCanonicalProofCount:historicalAuditsVerified.filter(a=>a.canonicalProof).length,newCreditDetails:newProtocolCreditDetails.map(({hypothesis,semanticKey,role,evidenceId,originalSha256,quoteSha256})=>({hypothesis,semanticKey,role,evidenceId,originalSha256,quoteSha256}))}));
const result={label:'Fixed historical audit-label accounting comparison ONLY; not current-policy semantic acceptance',queryStartedAt,queryEndedAt,closedInput,rowsSha256,moduleHashes,auditFilesRead:audits,validCanonicalProofs,auditUsedManifestSha256:hash([...allUsedAuditFiles].sort()),auditUsedFiles:Object.fromEntries([...allUsedAuditFiles].sort()),rounds:compactRounds,falseRecounts,oldFinalKeysMatchStored:true,oldFinalTotal:oldSet.size,newFinalTotal:state.informationKeys.length,migrationAtRound3:{newInformationCount:migration.audit.newInformationCount,creditedDelta:migration.creditedDelta,observedNoProgressRounds:migration.informationProgress.observedNoProgressRounds,archivedOldKeys:migration.informationProgress.legacy.informationKeys.length,legacyMilestoneExclusions:migration.audit.legacyMilestoneExclusionCount,basisSha256:migration.audit.basisSha256,legacyStateSha256:migration.audit.legacyStateSha256,baselineFactCredits:migration.informationProgress.facts.credits.length,oldKeysPreserved:hash(migration.informationProgress.legacy.informationKeys)===hash(legacy.informationKeys)}};
assertPinnedDigest(fileHash(database),PINNED_DATABASE);
result.previousReadOnlyObservation={kind:'active_database_short_consistency_view_not_frozen',queryStartedAt:'2026-10-03T10:01:02.964Z',queryEndedAt:'2026-10-03T10:01:02.992Z',rowsSha256:'4df3bf0d15d7342db61b8d6ba3bc9ae7574e079848fceda68cbdae810e548aec'};
result.limitations=[
 'Offline engineering accounting comparison under each saved historical AI review label. Not a current-policy semantic review, human acceptance, or completed research report.',
 'The source arm failed during round 4. Its successful round 1-3 evaluation records and previous failures remain untouched.',
 'Historical gap snapshots are unavailable. Current gap rows supply hypothesis/market scope only; their statuses are forced open for replay, so no historical answered-gap milestone is fabricated.',
 'Round 1 has two historical factual labels later changed by rereview; current cached labels cannot reconstruct it. Each saved evaluation audit is matched uniquely to the original claim and immutable canonical proof, preserving its historical role.',
 'No model calls, network requests, source gathering, database writes, frozen source changes, or new-policy cache acceptance occur.',
 'Compatibility migration has unknown delta (null). creditedDelta=0 is a database compatibility placeholder, not a measured zero.'
];
assertReplayOutcome(result);return result;
}
export function assertReplayOutcome(r){
 if(r.rounds.map(x=>x.oldDeltaRebuilt).join(',')!=='22,3,8'||r.rounds.map(x=>x.newProtocolDelta).join(',')!=='22,3,4'||r.oldFinalTotal!==33||r.newFinalTotal!==29||!r.oldFinalKeysMatchStored||r.falseRecounts.length!==4||r.falseRecounts.some(x=>!x.newIdentityUnchanged||!x.quoteUnchanged)||r.rounds.some(x=>x.historicalCanonicalProofCount!==x.factualUnits))throw Error('Historical accounting replay mismatch');
 if(r.migrationAtRound3.newInformationCount!==null||r.migrationAtRound3.creditedDelta!==0||r.migrationAtRound3.observedNoProgressRounds!==0||r.migrationAtRound3.archivedOldKeys!==25||r.migrationAtRound3.legacyMilestoneExclusions!==5||!r.migrationAtRound3.oldKeysPreserved)throw Error('Migration baseline must remain unknown with old history intact');
}

export function renderReplayReport(r){
 const rows=r.rounds.map(x=>'| '+[x.round,x.oldDeltaRebuilt,x.newProtocolDelta,x.newProtocolTotal].join(' | ')+' |');
 return [
 '# 信息增量历史回放：离线工程验证',
 '',
 '本报告由 \`scripts/replay-information-progress-v07.mjs --write\` 自动生成；使用各轮保存的历史 AI 审核标签，不是新语义政策研究、语义质量验收或用户验收。来源运行在第 4 轮失败，失败记录保持不变。',
 '',
 '## 可复现命令',
 '',
 '\`\`\`powershell',
 'node scripts/replay-information-progress-v07.mjs',
 'node scripts/replay-information-progress-v07.mjs --json',
 'node --test scripts/replay-information-progress-v07.test.mjs',
 '\`\`\`',
 '',
 '\`--write\` 仅首次创建本 Markdown 与同名 JSON；已有文件时拒绝覆盖。默认命令只读，不调用模型或网络，不修改数据库。TypeScript 函数在内存转译；算法模块逐一校验固定 SHA，模型入口为主动抛错的桩函数。',
 '',
 '## 结果',
 '',
 '| 轮次 | 旧算法／原记录增量 | 新账本从第一轮构建 | 新账本累计 |',
 '|---|---:|---:|---:|',
 ...rows,
 '',
 '旧算法累计 '+r.oldFinalTotal+' 个 key 与数据库完整一致。新算法累计 '+r.newFinalTotal+'：第三轮消除了 4 个旧事实身份漂移造成的重复信用，保留 4 个真正首次出现的历史审核单元。这里“事实”仅指当时 AI 授予 factual role 的计数单元，不保证解释正确。',
 '',
 '### 第三轮消除的重复项',
 '',
 ...r.falseRecounts.map(x=>'- \`'+x.hypothesis+' / '+x.role+' / '+x.semanticKey+'\`，证据 \`'+x.evidenceId+'\`。原引用与新账本身份均保持不变。'),
 '',
 '### 第三轮保留的新增项',
 '',
 ...r.rounds[2].newCreditDetails.map(x=>'- \`'+x.hypothesis+' / '+x.role+' / '+x.semanticKey+'\`，证据 \`'+x.evidenceId+'\`，原文 SHA-256 \`'+x.originalSha256+'\`。'),
 '',
 '## 兼容迁移不能当作从头重算',
 '',
 '如果从第二轮旧账本切入第三轮：\`newInformationCount=null\`，数据库 \`creditedDelta=0\` 仅兼容占位，不是实测零；新协议连续无新增计数为 0。旧 '+r.migrationAtRound3.archivedOldKeys+' 个 key 完整归档，'+r.migrationAtRound3.legacyMilestoneExclusions+' 个严格识别的旧 milestone 仅作历史排除，不作为当前结论。不能把离线 fresh 回放的 +4 冒充线上迁移轮已测得 +4。',
 '',
 '## 输入与检查',
 '',
 '- 本次绑定关闭失败库：\`'+r.closedInput.path+'\`。',
 '- 数据库 SHA-256：\`'+r.closedInput.sha256+'\`；回放前后均检查。',
 '- 核对单独的 specific closed-child entry、最终 checkpoint 与数据库一致，以及全部 '+r.closedInput.closure.writeOnceAuditFiles+' 个审计事件的哈希、谱系、失效／重新审核关系、最终闭合声明。不会要求其他案例结束，也不锁定仍会新增旁支的整个 child-results 文件。',
 '- 审计闭合 SHA-256：\`'+r.closedInput.closure.closureSha256+'\`。',
 '- SQL 读取范围：同一 Run/revision 的 plan、evidence、claims、evaluations、gaps 及研究状态。只读事务时间：\`'+r.queryStartedAt+'\` 至 \`'+r.queryEndedAt+'\`，随后关库并在内存计算。',
 '- 全部读取行 SHA-256：\`'+r.rowsSha256+'\`。',
 '- 各轮历史事实标签与原始论断、原文及不可变 canonicalProof 精确匹配数：'+r.rounds.map(x=>x.historicalCanonicalProofCount+'/'+x.factualUnits).join('、')+'。旧审核模块固定为 \`4d7f02c84635b73c5aa596b6df39af0824901d39a640f13a55865456634f3325\`，从未加载当前新审核政策。',
 '- 所用审计文件清单 SHA-256：\`'+r.auditUsedManifestSha256+'\`。同名 JSON 保存文件级哈希、模块哈希、引用身份及逐轮明细，不输出原文、密钥或完整模型回答。',
 '',
 '| 轮次 | 时间截点（UTC） | 计数输入 SHA-256 |',
 '|---|---|---|',
 ...r.rounds.map(x=>'| '+x.round+' | '+x.evaluationCreatedAt+' | \`'+x.inputSha256+'\` |'),
 '',
 '## 先前活动库观察与限制',
 '',
 '首次诊断采用活动库短只读一致性视图（\`'+r.previousReadOnlyObservation.queryStartedAt+'\`—\`'+r.previousReadOnlyObservation.queryEndedAt+'\`），不称为冻结关闭库。当时读取行哈希 \`'+r.previousReadOnlyObservation.rowsSha256+'\`；本次另绑定关闭库字节哈希和完整审计闭合，未改写先前口径。',
 '',
 ...r.limitations.map(s=>'- '+s),
 ''
 ].join('\n');
}
export function writeNewReportPair(jsonPath,markdownPath,result){
 if(fs.existsSync(jsonPath)||fs.existsSync(markdownPath))throw Error('Report already exists; refusing overwrite');
 fs.writeFileSync(jsonPath,JSON.stringify(result,null,2)+'\n',{flag:'wx'});
 fs.writeFileSync(markdownPath,renderReplayReport(result),{flag:'wx'});
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const flags=process.argv.slice(2);if(flags.some(f=>!['--json','--write'].includes(f)))throw Error('Only --json and --write are supported');
 const result=await replayInformationProgress();
 result.scriptSha256=hash(fs.readFileSync(fileURLToPath(import.meta.url)));
 result.runtime={node:process.version,typescript:ts.version};
 if(flags.includes('--write')){
  const base=path.join(ROOT,'docs/benchmark-v07/information-progress-replay-20261003');
  writeNewReportPair(base+'.json',base+'.md',result);
 }
 console.log(JSON.stringify(flags.includes('--json')?result:{kind:'offline_historical_accounting_verification',oldDeltas:result.rounds.map(r=>r.oldDeltaRebuilt),newDeltas:result.rounds.map(r=>r.newProtocolDelta),oldTotal:result.oldFinalTotal,newTotal:result.newFinalTotal,migrationDelta:result.migrationAtRound3.newInformationCount,semanticAcceptance:false,wroteNewReports:flags.includes('--write')}));
}
