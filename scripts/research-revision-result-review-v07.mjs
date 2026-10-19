/** Thin registered native-revision entry point. The public CLI remains public;
 * all execution, retry slots, response validation and ledger code is shared. */
import assert from 'node:assert/strict';
import {readFile,lstat,realpath} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {ROOT} from './current-agent-acceptance-v07.mjs';
import {safeFailure,reviewExitCode} from './current-agent-semantic-review-v07.mjs';
import {readRevisionResult,validateRevisionResultSource,assertRevisionResultInactive} from './research-revision-result-reader-v07.mjs';
import {buildResultReviewUnits} from './research-result-semantic-contract-v07.mjs';
import {REVISION_UNIT_PROTOCOL} from './research-revision-result-contract-v07.mjs';
import {prepareResultReview,verifyResultReview,runResultReview,resultReviewArguments,reviewDependencies,REVISION_REVIEW_PROTOCOL} from './research-result-semantic-review-v07.mjs';
export const REVISION_SOURCE_CONTRACT=Object.freeze({protocol:REVISION_REVIEW_PROTOCOL,validateSource:validateRevisionResultSource,build:(packet,revisionContract)=>{assert(revisionContract?.protocol===REVISION_UNIT_PROTOCOL,'REVISION_REVIEW_INTERNAL_CONTRACT_REQUIRED');return buildResultReviewUnits(packet,{revisionContract});},boundary:(manifest,options)=>assertRevisionResultInactive(manifest.source,options)});
export const revisionReviewDependencies=workspaceRoot=>reviewDependencies(workspaceRoot,{internalProtocol:REVISION_REVIEW_PROTOCOL});
export const revisionReviewOptions=Object.freeze({reader:readRevisionResult,dependencies:revisionReviewDependencies,sourceContract:REVISION_SOURCE_CONTRACT});
export const prepareRevisionReview=(options,deps={})=>prepareResultReview(options,{...revisionReviewOptions,...deps,sourceContract:REVISION_SOURCE_CONTRACT});
export const verifyRevisionReview=(options,deps={})=>verifyResultReview(options,{...revisionReviewOptions,...deps,sourceContract:REVISION_SOURCE_CONTRACT});
export const runRevisionReview=(options,deps={})=>runResultReview(options,{...revisionReviewOptions,...deps,sourceContract:REVISION_SOURCE_CONTRACT});
export async function main(args=process.argv.slice(2)){
  const a=resultReviewArguments(args);let source;
  if(a.registration){assert(!path.isAbsolute(a.registration)&&a.registration.endsWith('.json')&&!a.registration.split(/[\\/]/).some(p=>p==='..'||p.startsWith('.env')),'REVISION_REVIEW_REGISTRATION_PATH');const f=path.resolve(ROOT,a.registration),r=path.relative(ROOT,f);assert(r&&!r.startsWith('..')&&!path.isAbsolute(r),'REVISION_REVIEW_REGISTRATION_PATH');const s=await lstat(f);assert(s.isFile()&&!s.isSymbolicLink()&&s.nlink===1&&(await realpath(f)).toLowerCase()===f.toLowerCase(),'REVISION_REVIEW_REGISTRATION_ALIAS');source=JSON.parse(await readFile(f,'utf8'));validateRevisionResultSource(source);}
  if(a.mode==='inspect'){const input=await readRevisionResult(source),built=REVISION_SOURCE_CONTRACT.build(input.packet,input.reviewContract);console.log(JSON.stringify({status:'inspected_read_only_no_network',source,identity:input.identity,packetSha256:input.packetSha256,units:built.units.length,artifactCoverage:built.manifest.artifacts,privateMaterial:input.proof.privateMaterial,qualityAcceptance:false}));return;}
  if(a.mode==='prepare'){const p=await prepareRevisionReview({...a,source});console.log(JSON.stringify({status:'prepared_no_credentials_or_network',destination:p.destination,manifestSha256:p.manifestSha256,units:p.manifest.units.length}));return;}
  if(a.mode==='check'){const p=await verifyRevisionReview(a);console.log(JSON.stringify({status:'verified_read_only_no_network',manifestSha256:p.manifestSha256,units:p.units.length}));return;}
  const result=await runRevisionReview({...a,executeAuthorized:true,resume:a.mode==='resume'});process.exitCode=reviewExitCode(result);
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))main().catch(error=>{console.error(JSON.stringify(safeFailure(error)));process.exitCode=1;});
