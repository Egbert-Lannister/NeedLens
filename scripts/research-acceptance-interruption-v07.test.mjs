import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {DatabaseSync} from 'node:sqlite';
import path from 'node:path';
import {inspectInterruptedProcess,interruptedRequestLedger,copyConsistentDatabase,publicMaterialChain,verifyPriorRequestProjection} from './research-acceptance-interruption-contract-v07.mjs';
import {claimInterruptedParent,projectionEnvironment,sealAllBeforeProjecting,assertExactInterruptionProjection} from './research-acceptance-interruption-v07.mjs';
import {sha,fileHash} from './research-acceptance-runtime-contract-v07.mjs';
test('Windows hidden-process signal cannot substitute for authoritative CIM absence',async()=>{
  let probes=0;const result=await inspectInterruptedProcess(1,'2020-01-01T00:00:00Z',{platform:'win32',isAlive:()=>{probes++;return false;},birth:async()=>null});assert.equal(result.naturalCloseProven,false);assert.equal(result.basis,'authoritative_windows_cim');assert.equal(probes,0);
  await assert.rejects(()=>inspectInterruptedProcess(1,'2020-01-01T00:00:00Z',{platform:'win32',isAlive:()=>false,birth:async()=>{throw Error('CIM_UNAVAILABLE');}}),/CIM_UNAVAILABLE/);
  await assert.rejects(()=>inspectInterruptedProcess(1,'2020-01-01T00:00:00Z',{platform:'win32',birth:async()=>'2019-01-01T00:00:00Z'}),/STILL_ALIVE/);
  const reused=await inspectInterruptedProcess(1,'2020-01-01T00:00:00Z',{platform:'win32',birth:async()=>'2021-01-01T00:00:00Z'});assert.equal(reused.status,'pid_reused_after_original_last_observation');assert.equal(reused.naturalCloseProven,false);
});
test('all same-payload physical HTTP retries count before an unknown tail',async()=>{
  const files=new Map(),digest='a'.repeat(64);for(let n=1;n<=3;n++){const stem=String(n).padStart(6,'0'),started={number:n,outcome:'started',requestSha256:digest,startedAt:`2020-01-01T00:00:0${n}Z`,purpose:'synthetic'};files.set(stem+'.started.json',started);files.set(stem+'.request.json',{});if(n<3){files.set(stem+'.finished.json',{...started,outcome:'http_response',httpStatus:n===1?429:503,endedAt:`2020-01-01T00:00:0${n}Z`,responseSha256:'b'.repeat(64),usageKnown:false});files.set(stem+'.response.raw.json',{});}}
  const ledger=await interruptedRequestLedger('unused',{list:async()=>[...files.keys()],read:async f=>files.get(path.basename(f)),hash:async f=>f.endsWith('.response.raw.json')?'b'.repeat(64):digest});assert.equal(ledger.priorPhysicalAttempts,3);assert.equal(ledger.remainingPhysicalAttempts,0);assert.equal(ledger.unknownRequests,1);assert.equal(ledger.naturalClosure,false);
  files.delete('000002.finished.json');await assert.rejects(()=>interruptedRequestLedger('unused',{list:async()=>[...files.keys()],read:async f=>files.get(path.basename(f)),hash:async f=>f.endsWith('.response.raw.json')?'b'.repeat(64):digest}),/NONTAIL_UNKNOWN/);
});
test('wire formatting and logical fingerprints are distinct; full request and sequence semantics remain exact',()=>{
  const request={model:'synthetic-model',messages:[{role:'system',content:'Synthetic instruction'},{role:'user',content:JSON.stringify({units:[{id:'a'},{id:'b'}]})}],response_format:{type:'json_object'},temperature:0.2};
  for(const space of [undefined,2,4]){
    const wire=Buffer.from(JSON.stringify(request,null,space)),proof=verifyPriorRequestProjection(wire,sha(wire),structuredClone(request));
    assert.equal(proof.wireRequestSha256,sha(wire));assert.equal(proof.logicalRequestSha256,sha(JSON.stringify(request)));assert.equal(proof.completeRequestObjectEqual,true);
  }
  const wire=Buffer.from(JSON.stringify(request,null,2)),changed=mutate=>{const next=structuredClone(request);mutate(next);return next;};
  const variants=[changed(x=>x.model='other-model'),changed(x=>x.messages[1].content='Different content'),changed(x=>x.messages[1].role='assistant'),changed(x=>x.messages.reverse()),changed(x=>x.messages[1].content=JSON.stringify({units:[{id:'b'},{id:'a'}]})),changed(x=>x.temperature=0),changed(x=>delete x.response_format),changed(x=>x.extra='unregistered')];
  for(const next of variants)assert.throws(()=>verifyPriorRequestProjection(wire,sha(wire),next),/FROZEN_REQUEST_RECONSTRUCTION_MISMATCH/);
  assert.throws(()=>verifyPriorRequestProjection(wire,'0'.repeat(64),request),/OLD_WIRE_BYTES_CHANGED/);
});
test('missing raw visibility is accepted only through exact owned public document version; private flags deny',()=>{
  const input={id:'e',text:'Synthetic public record',title:'Synthetic',kind:'user_comment',sourceId:'v2ex',url:'https://example.invalid/topic/1',metadata:{}},content=x=>sha(JSON.stringify({text:x.text,title:x.title,author:x.author,parentId:x.parentId,publishedAt:x.publishedAt,translation:x.translation,deleted:x.metadata?.deleted===true})),row={id:'e',data:JSON.stringify(input)},link={evidenceId:'e',projectId:'p',versionId:'v'},version={id:'v',documentId:'d',data:JSON.stringify(input),contentHash:content(input)},document={id:'d',userId:'u',originProjectId:'p',visibility:'public',kind:'evidence',deletedAt:null};
  assert.equal(publicMaterialChain(row,link,version,document,{ownerId:'u',projectId:'p'}).versionId,'v');
  for(const changed of [{...document,visibility:'private'},{...document,userId:'another'},{...document,deletedAt:'now'}])assert.throws(()=>publicMaterialChain(row,link,version,changed,{ownerId:'u',projectId:'p'}),/PUBLIC_DOCUMENT_AUTHORITY/);
  assert.throws(()=>publicMaterialChain({...row,data:JSON.stringify({...input,metadata:{private:true}})},link,version,document,{ownerId:'u',projectId:'p'}),/PRIVATE_EVIDENCE_FORBIDDEN/);
  assert.throws(()=>publicMaterialChain({...row,data:JSON.stringify({...input,text:'changed'})},link,version,document,{ownerId:'u',projectId:'p'}),/CONTENT_CHANGED/);
});
test('consistent SQLite backup uses a pinned copy and leaves original bytes untouched',async()=>{
  const folder=await mkdtemp(path.join(tmpdir(),'n2c-interruption-contract-')),file=path.join(folder,'source.db'),db=new DatabaseSync(file);db.exec('CREATE TABLE record (id INTEGER PRIMARY KEY, value TEXT); INSERT INTO record VALUES(1,\'synthetic\')');db.close();const pin=await fileHash(file);
  const copied=await copyConsistentDatabase({sourceFiles:{'research.db':{file,sha256:pin}},destination:path.join(folder,'copy')});assert.equal(await fileHash(file),pin);assert.equal(copied.originalDatabaseWrites,0);const read=new DatabaseSync(copied.database,{readOnly:true});assert.equal(read.prepare('SELECT value FROM record').get().value,'synthetic');read.close();
  await assert.rejects(()=>copyConsistentDatabase({sourceFiles:{'research.db':{file,sha256:'0'.repeat(64)}},destination:path.join(folder,'changed')}),/CHANGED_BEFORE_COPY/);
  await assert.rejects(()=>copyConsistentDatabase({sourceFiles:{'research.db':{file,sha256:pin},'research.db-journal':{file,sha256:pin}},destination:path.join(folder,'journal')}),/HOT_ROLLBACK/);
});
test('public platform snippets require exact completed public-search provenance; login bodies and asserted-public guesses deny',()=>{
  const input={text:'Synthetic public search snippet',title:'Synthetic',kind:'search_snippet',sourceId:'xiaohongshu',url:'https://www.xiaohongshu.com/explore/synthetic',method:'site_search:tavily',completeness:'snippet'},content=x=>sha(JSON.stringify({text:x.text,title:x.title,author:x.author,parentId:x.parentId,publishedAt:x.publishedAt,translation:x.translation,deleted:false})),row={id:'e',runId:'r',revision:1,data:JSON.stringify(input)},link={evidenceId:'e',projectId:'p',versionId:'v'},version={id:'v',documentId:'d',data:JSON.stringify(input),contentHash:content(input)},document={id:'d',userId:'u',originProjectId:'p',visibility:'public',kind:'evidence',deletedAt:null},task={id:'t',runId:'r',revision:1,status:'completed',completedAt:1,spec:JSON.stringify({kind:'discover',sourceId:'xiaohongshu'}),result:JSON.stringify({status:'available',candidates:[{sourceId:input.sourceId,url:input.url,title:input.title,snippet:input.text,discoveryMethod:input.method}]})},context={ownerId:'u',projectId:'p',tasks:[task],sourceConfiguration:{browserSessions:false,privateMaterials:false}};
  assert.equal(publicMaterialChain(row,link,version,document,context).publicDiscovery.taskId,'t');
  for(const change of [{tasks:[]},{sourceConfiguration:{browserSessions:true,privateMaterials:false}},{tasks:[{...task,runId:'another'}]},{tasks:[{...task,revision:2}]},{tasks:[{...task,status:'running'}]},{tasks:[{...task,result:JSON.stringify({status:'available',candidates:[{sourceId:input.sourceId,url:input.url,title:input.title,snippet:'Different content',discoveryMethod:input.method}]})}]}])assert.throws(()=>publicMaterialChain(row,link,version,document,{...context,...change}),/PRIVATE_EVIDENCE_FORBIDDEN/);
  for(const method of ['browser_session','cookie_import','authenticated_page']){const body={...input,kind:'user_post',method,completeness:'full'};assert.throws(()=>publicMaterialChain({...row,data:JSON.stringify(body)},link,{...version,data:JSON.stringify(body),contentHash:content(body)},document,context),/PRIVATE_EVIDENCE_FORBIDDEN/);}
  const disguised={...input,sourceId:'web',canonicalUrl:'https://example.invalid/public'};assert.throws(()=>publicMaterialChain({...row,data:JSON.stringify(disguised)},link,{...version,data:JSON.stringify(disguised),contentHash:content(disguised)},document,context),/PRIVATE_EVIDENCE_FORBIDDEN/);
});
test('cross-batch parent claim is single-use and cannot be erased by normal completion',async()=>{
  const workspaceRoot=await mkdtemp(path.join(tmpdir(),'n2c-interruption-claim-')),base=path.join(workspaceRoot,'prisma/backups/verification/bench-v07');await mkdir(base,{recursive:true});
  const parent={folder:path.join(base,'old'),manifestSha256:'a'.repeat(64),caseId:'consumer',execution:'old-execution'},input={workspaceRoot,parent,childFolder:path.join(base,'new-a'),caseId:'consumer',execution:'new-execution',manifestSha256:'b'.repeat(64)};
  const result=await claimInterruptedParent(input);assert.equal(await fileHash(result.file),result.sha256);await assert.rejects(()=>claimInterruptedParent({...input,childFolder:path.join(base,'new-b')}),/PARENT_ALREADY_CLAIMED/);assert.equal(await fileHash(result.file),result.sha256);
});
test('offline projection environment does not inherit credentials, model or browser configuration',()=>{
  const env=projectionEnvironment({specFile:'spec.json',helperFolder:'helpers',systemEnv:{PATH:'synthetic-path',OPENAI_API_KEY:'do-not-copy',XHS_COOKIE:'do-not-copy',DATABASE_URL:'do-not-copy',NODE_OPTIONS:'do-not-copy',HTTPS_PROXY:'do-not-copy'}});assert.equal(env.PATH,'synthetic-path');for(const key of ['OPENAI_API_KEY','XHS_COOKIE','DATABASE_URL','HTTPS_PROXY'])assert.equal(env[key],undefined);assert.match(env.NODE_OPTIONS,/xhs-offline-no-env/);assert.equal(env.N2C_INTERRUPTION_PROJECTION,'1');
});
test('launch preparation rejects old coverage-only proofs and every expanded or reordered successor',()=>{
  const p={protocol:'reviewed-source-transition-v2',exactPriorWork:true,sourceTaskKeys:['old-a','old-b'],successorTaskKeys:['old-a','old-b'],logicalTaskKey:'a',targetRequestSha256:'b',mappingSha256:'c',registrationReplayIdempotent:true,resumePreservesExactRequest:true,registration:{protocol:'exact-inflight-work-v1',status:'ready',taskKeys:['old-a','old-b'],logicalTaskKey:'a',requestSha256:'b',mappingSha256:'c'}};
  assertExactInterruptionProjection(p);
  assert.throws(()=>assertExactInterruptionProjection({...p,protocol:'reviewed-source-transition-v1',allPriorWorkCovered:true}),/EXACT_WORK_PROTOCOL_REQUIRED/);
  for(const successorTaskKeys of [['old-a','old-b','new'],['old-b','old-a'],['old-a']])assert.throws(()=>assertExactInterruptionProjection({...p,successorTaskKeys}),/EXACT_OLD_WORK_REQUIRED/);
  assert.throws(()=>assertExactInterruptionProjection({...p,registration:{...p.registration,status:'registered'}}),/EXACT_WORK_PROTOCOL_REQUIRED/);
});
test('all parent checkpoints seal before any projection; first projection failure retains every completed seal',async()=>{
  const events=[],cases=['consumer','developer','specific','sparse'];
  await assert.rejects(()=>sealAllBeforeProjecting(cases,async id=>{events.push('sealed:'+id);},async id=>{events.push('project:'+id);throw Error('SYNTHETIC_FIRST_PROJECTION_FAILURE');}),/SYNTHETIC_FIRST_PROJECTION_FAILURE/);
  assert.deepEqual(events,[...cases.map(id=>'sealed:'+id),'project:consumer']);
  const failed=[];await assert.rejects(()=>sealAllBeforeProjecting(cases,async id=>{failed.push('sealed:'+id);if(id==='developer')throw Error('SYNTHETIC_SEAL_FAILURE');},async id=>{failed.push('project:'+id);}),/SYNTHETIC_SEAL_FAILURE/);assert(failed.every(event=>event.startsWith('sealed:')));
});
