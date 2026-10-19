/** Synthetic engineering fixtures only: never reads the active parent or invokes a provider. */
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readFile } from "node:fs/promises";
import { validateCurrentCache, summarizeUsage, validateProjection, validateRequest, validateAttempts, validateDatabase, assertClosed, assertClosure, parseArguments, replaySavedEvaluation, renderFrozenDraft, formatProjectionSummary, BATCH, POLICY, INPUT_POLICY, MODEL_SYSTEM_SUFFIX, sha, internal } from "./verify-source-projection-replay-v07.mjs";
import { reviewFingerprint } from "./verify-semantic-fidelity-v07.mjs";
import { expectedEmptyTables } from "./verify-semantic-fidelity-v07.mjs";

function inputFixture(){
  const evidence=[{id:"e1",sourceId:"github",url:"https://example.invalid/original",author:"Original account",text:"Opening. Exact original. Closing.",kind:"discussion",language:"en",method:"fixture",completeness:"full",retrievedAt:"2026-10-03",contentHash:sha("text"),independentKey:"source-1",hypothesisIds:["h1"]}];
  const claims=[{hypothesisId:"h1",language:"en",semanticKey:"fact",statement:"Original fallible claim",stance:"support",limitations:["Old AI limitation"],relation:"new",citations:[{evidenceId:"e1",quote:"Exact original."}],evidenceIds:["e1"],independentKeys:["source-1"]}];
  const input={plan:{objective:"An unchanged question",targetUsers:"People",hypotheses:[{id:"h1",question:"What happens?",importance:"core",requiresDirectFeedback:false}],markets:[{language:"en",priority:1}],sourceIds:["github"],tasks:[],assumptions:[]},evidence,claims,corrections:[]};
  claims[0].semanticReview={protocolVersion:1,policyRevision:POLICY,fingerprint:reviewFingerprint(input,claims[0],POLICY),citations:[{citationIndex:0,audienceFit:"uncertain",grounding:"qualified",role:"context",groundedStatement:"Fallible narrowing",reason:"Fallible explanation",limitations:[],model:"old-same-policy",reviewedAt:"2026-10-03T00:00:00.000Z"}]};
  return input;
}
const target={adapterModelLabel:"gpt-5.5@gateway"};
test("failed-stage summary never claims an absent draft was verified",()=>{
  const result=formatProjectionSummary({status:"failed_not_accepted",stageCompleted:false,usage:{calls:2,totalTokens:63360},cacheUnitsReused:206,needsPublicEvidence:null,checks:{savedResponseReplay:false,draftFullReportRerender:false}});
  assert.match(result,/No accepted evaluation or verified draft was produced/);assert.match(result,/unknown \(evaluation unavailable\)/);assert.doesNotMatch(result,/full unconfirmed draft was rerendered/);
});
test("completed-stage summary keeps verification separate from semantic acceptance",()=>{
  const result=formatProjectionSummary({status:"stage_completed_pending_independent_review",stageCompleted:true,usage:{calls:1,totalTokens:5},cacheUnitsReused:1,needsPublicEvidence:true,checks:{savedResponseReplay:true,draftFullReportRerender:true}});
  assert.match(result,/full unconfirmed draft was rerendered/);assert.match(result,/Semantic acceptance: false/);assert.match(result,/Needs further public evidence: true/);
});
function row(){return {id:"new-usage",purpose:"research_v3_evaluation",model:target.adapterModelLabel,status:"success",inputTokens:3,outputTokens:2,totalTokens:5,durationMs:10,estimatedCostUsd:null,createdAt:"2026-10-03T00:00:00.000Z"};}

test("same-policy eligibility is a structural/cache check, never semantic acceptance",()=>{
  const input=inputFixture(),before=JSON.stringify(input),result=validateCurrentCache(input);
  assert.equal(result.eligibleUnits,1);assert.equal(result.pendingUnits,0);assert.equal(result.semanticAcceptance,false);assert.equal(JSON.stringify(input),before);
});
for(const [name,mutate,code] of [
  ["author changes",x=>x.evidence[0].author="Different account","PROJECTION_CACHE_POLICY_OR_FINGERPRINT_CHANGED"],
  ["old policy",x=>x.claims[0].semanticReview.policyRevision="2026-10-03-source-fidelity-v3","PROJECTION_CACHE_POLICY_OR_FINGERPRINT_CHANGED"],
  ["new correction",x=>x.corrections.push({hypothesisId:"h1",evidenceId:"e1",kind:"interpretation",reason:"Reinterpret"}),"PROJECTION_CACHE_POLICY_OR_FINGERPRINT_CHANGED"],
  ["changed objective",x=>x.plan.objective="Another question","PROJECTION_CACHE_POLICY_OR_FINGERPRINT_CHANGED"],
  ["missing unit",x=>x.claims[0].semanticReview.citations=[],"PROJECTION_CACHE_PENDING_UNIT"],
  ["duplicate unit",x=>x.claims[0].semanticReview.citations.push({...x.claims[0].semanticReview.citations[0]}),"PROJECTION_CACHE_SCHEMA_INVALID"],
  ["unsupported paraphrase",x=>x.claims[0].semanticReview.citations[0].grounding="unsupported","PROJECTION_CACHE_SCHEMA_INVALID"],
  ["context cannot become factual by label",x=>x.claims[0].semanticReview.citations[0].role="support","PROJECTION_CACHE_SCHEMA_INVALID"],
  ["revoked only original",x=>x.evidence[0].metadata={excluded:true},"PROJECTION_CACHE_EMPTY"],
  ["duplicate evidence ID",x=>x.evidence.push({...x.evidence[0]}),"PROJECTION_DUPLICATE_EVIDENCE_ID"],
])test(`rejects ${name}`,()=>{const x=inputFixture();mutate(x);assert.throws(()=>validateCurrentCache(x),{code});});
test("valid unsupported cache stays reviewable but does not mean usable fact",()=>{
  const x=inputFixture();x.claims[0].semanticReview.citations[0].grounding="unsupported";delete x.claims[0].semanticReview.citations[0].groundedStatement;
  assert.equal(validateCurrentCache(x).units[0].grounding,"unsupported");
});
test("usage remains unknown cost and has no inherited calls even for zero tokens",()=>{
  const usage=summarizeUsage([{...row(),inputTokens:0,outputTokens:0,totalTokens:0}],target);assert.equal(usage.estimatedCostUsd,null);assert.equal(usage.costStatus,"gateway_price_unknown");assert.equal(usage.inheritedCalls,0);
});
for(const [name,mutate] of [
  ["old semantic calls",r=>r.purpose="research_v3_semantic_review"],
  ["invented zero cost",r=>r.estimatedCostUsd=0],
  ["another model",r=>r.model="other"],
  ["negative token count",r=>r.inputTokens=-1],
])test(`usage rejects ${name}`,()=>{const r=row();mutate(r);assert.throws(()=>summarizeUsage([r],target),{code:"PROJECTION_USAGE_INVALID"});});
test("usage IDs cannot be counted twice",()=>assert.throws(()=>summarizeUsage([row(),row()],target),{code:"PROJECTION_USAGE_DUPLICATE_ID"}));

function projectionFixture(){
  const input=inputFixture(),e=input.evidence[0],payload={evaluationInputPolicy:INPUT_POLICY,activeHypothesisRefs:["h0"],frozenFindings:[],previous:null,gaps:[{status:"open"}],sources:[{ref:"s0",sourceId:e.sourceId,url:e.url,author:e.author,language:e.language,contentHash:e.contentHash,independentKey:e.independentKey}],citationCatalog:[{ref:"q0",sourceRef:"s0",hypothesisRefs:["h0"],quote:"Exact original.",before:"Opening. ",after:" Closing."}],findingGroups:{h0:{claims:[{ref:"c0",hypothesisRef:"h0",language:"en",stance:"context",semanticReview:{reviewer:"ai",role:"context",audienceFit:"uncertain",grounding:"qualified"},refs:["q0"]}],selections:[]}}};
  return {corpus:{input},projection:{userId:"fixture-owner",purpose:"research_v3_evaluation",system:"Registered original evidence only.",payload}};
}
test("checks projected classification scope and exact original context independently",()=>{const f=projectionFixture();assert.equal(validateProjection(f.corpus,f.projection,"fixture-owner").projectedClassificationUnits,1);});
for(const [name,mutate,code] of [
  ["old finding freeze",p=>p.frozenFindings.push({}),"PROJECTION_LEGACY_FINDINGS_REUSED"],
  ["old overall verdict",p=>p.previous={sufficiency:"sufficient"},"PROJECTION_LEGACY_FINDINGS_REUSED"],
  ["old gap limitation",p=>p.gaps[0].limitation="Old AI reasoning","PROJECTION_LEGACY_GAP_JUDGMENT_REUSED"],
  ["review reason",p=>p.findingGroups.h0.claims[0].semanticReview.reason="Hidden reasoning","PROJECTION_FREE_REVIEW_FIELDS_PRESENT"],
  ["claim paraphrase",p=>p.findingGroups.h0.claims[0].statement="New fact","PROJECTION_FREE_REVIEW_FIELDS_PRESENT"],
  ["invented original context",p=>p.citationCatalog[0].after="Invented.","PROJECTION_ORIGINAL_QUOTE_OR_CONTEXT_CHANGED"],
  ["unsupported claim handle",p=>p.findingGroups.h0.claims[0].semanticReview.grounding="unsupported","PROJECTION_CLASSIFICATION_NOT_REGISTERED"],
])test(`projection rejects ${name}`,()=>{const f=projectionFixture();mutate(f.projection.payload);assert.throws(()=>validateProjection(f.corpus,f.projection,"fixture-owner"),{code});});

function requestFixture(){
  const {projection}=projectionFixture(),target={gatewayDeclaredModel:"fixture-model"},body={model:target.gatewayDeclaredModel,messages:[{role:"system",content:projection.system+MODEL_SYSTEM_SUFFIX},{role:"user",content:JSON.stringify(projection.payload)}],response_format:{type:"json_object"},temperature:0.2},raw=JSON.stringify(body,null,2);
  return {projection,target,raw,parsedFile:JSON.stringify(body,null,2),repairSuffix:" Registered repair.",request:{kind:"initial_or_transport_retry",rawRequestBodySha256:sha(raw),parsedRequestSha256:sha(JSON.stringify(body)),registeredInputSha256:sha(JSON.stringify(projection.payload)),systemSha256:sha(body.messages[0].content),userMessageSha256:sha(body.messages[1].content)}};
}
test("raw pretty JSON and compact parsed body have separate valid hashes",()=>{const f=requestFixture();assert.notEqual(f.request.rawRequestBodySha256,f.request.parsedRequestSha256);assert.equal(validateRequest(f).kind,"initial_or_transport_retry");});
test("rejects compact raw bytes even if their saved hash is self-consistent",()=>{const f=requestFixture();f.raw=JSON.stringify(JSON.parse(f.raw));f.request.rawRequestBodySha256=sha(f.raw);assert.throws(()=>validateRequest(f),{code:"PROJECTION_REQUEST_RAW_PARSED_DIFFER"});});
test("rejects semantically equal but differently serialized initial input",()=>{
  const f=requestFixture(),body=JSON.parse(f.raw);body.messages[1].content=JSON.stringify(f.projection.payload,null,2);f.raw=JSON.stringify(body,null,2);f.parsedFile=f.raw;f.request.rawRequestBodySha256=sha(f.raw);f.request.parsedRequestSha256=sha(JSON.stringify(body));f.request.userMessageSha256=sha(body.messages[1].content);
  assert.throws(()=>validateRequest(f),{code:"PROJECTION_INITIAL_SERIALIZATION_CHANGED"});
});
test("uses actual SDK body bytes with a synthetic fetch, no network or real credential",async()=>{
  const {default:OpenAI}=await import("openai");const f=requestFixture();let actual;
  const client=new OpenAI({apiKey:"offline-dummy",organization:null,project:null,baseURL:"https://example.invalid/v1",maxRetries:0,fetch:async(_url,options)=>{actual=options.body;return new Response(JSON.stringify({id:"fixture",object:"chat.completion",choices:[{finish_reason:"stop",message:{role:"assistant",content:"{}"}}],usage:{prompt_tokens:1,completion_tokens:1,total_tokens:2}}),{status:200,headers:{"Content-Type":"application/json"}});}});
  await client.chat.completions.create(JSON.parse(f.raw));assert.equal(actual,f.raw);assert.equal(validateRequest({...f,raw:actual}).kind,"initial_or_transport_retry");
});

const contract={KIND:"fixture_kind",SCOPE:"Fixed corpus, not research completion",AUTHORITY:"fixture authority",owner:"fixture-owner",PROJECT_ID:"fixture-project",RUN_ID:"fixture-run"};
function closureFixture(){const manifest={batch:BATCH,kind:contract.KIND,sourceSha256:sha("source"),semanticAcceptance:false,researchCompleted:false,scope:contract.SCOPE},manifestSha256=sha("manifest"),binding={launchId:"00000000-0000-4000-8000-000000000000",manifestSha256},authority={batch:BATCH,kind:contract.KIND,...binding,authority:contract.AUTHORITY,sourceSha256:manifest.sourceSha256},launch={batch:BATCH,...binding,startedAt:"2026-10-03T00:00:00Z"},child={batch:BATCH,...binding,childExitObserved:true,exitCode:0,failure:null,closedAt:"2026-10-03T01:00:00Z"},execution={batch:BATCH,...binding,childExitObserved:true,exitCode:0,failure:null,sourceAndRuntimeVerified:true,researchCompleted:false,semanticAcceptance:false,finishedAt:"2026-10-03T01:00:00Z"};return {manifest,manifestSha256,binding,authority,launch,child,execution};}
test("root closure proves only a closed stage, not quality",()=>{const f=closureFixture();assert.deepEqual(assertClosed(f.authority,f.launch,f.child,f.execution,f.manifest,f.manifestSha256,contract),f.binding);});
for(const [name,mutate] of [
  ["active child",f=>f.child.childExitObserved=false],
  ["missing child exit",f=>f.child.exitCode=null],
  ["wrong launch",f=>f.launch.launchId="different"],
  ["unapproved authority",f=>f.authority.authority="implicit"],
  ["fake research completion",f=>f.execution.researchCompleted=true],
  ["fake semantic acceptance",f=>f.manifest.semanticAcceptance=true],
  ["success with failure",f=>f.child.failure={code:"FAILED"}],
])test(`closure rejects ${name}`,()=>{const f=closureFixture();mutate(f);assert.throws(()=>assertClosed(f.authority,f.launch,f.child,f.execution,f.manifest,f.manifestSha256,contract));});
test("nonzero closed child is preserved as failure, not completed stage",()=>{const f=closureFixture();for(const value of [f.child,f.execution]){value.exitCode=1;value.failure={code:"FAILED"};}assertClosed(f.authority,f.launch,f.child,f.execution,f.manifest,f.manifestSha256,contract);});
test("artifact closure rejects an appended or modified file",()=>{const f=closureFixture(),files={"metrics.json":sha("metrics"),"stage-closure.json":sha("closure")},closure={batch:BATCH,...f.binding,integrityVerified:true,closureFailures:[],researchCompleted:false,semanticAcceptance:false,files:{"metrics.json":sha("metrics")}};assertClosure(closure,files,f.binding);assert.throws(()=>assertClosure(closure,{...files,"extra.json":sha("extra")},f.binding),{code:"PROJECTION_STAGE_ARTIFACT_HASH_CHANGED"});});
test("CLI rejects unknown, duplicate, missing and conflicting modes",()=>{assert.deepEqual(parseArguments(["--snapshot",`--batch=${BATCH}`]),{write:false});for(const args of [["--snapshot"],["--snapshot","--snapshot",`--batch=${BATCH}`],["--write","--snapshot",`--batch=${BATCH}`],["--run",`--batch=${BATCH}`]])assert.throws(()=>parseArguments(args),{code:"PROJECTION_VERIFY_ARGUMENTS_REJECTED"});});

function databaseFixture(){
  const corpus={input:inputFixture()},manifest={parentBatch:"closed-parent",inputSha256:sha("input")},tables=["User","Project","ValidationRun","ResearchUsage","ResearchSnapshot","ResearchEvaluation"],emptyCounts=Object.fromEntries(expectedEmptyTables(tables).map(k=>[k,0]));
  const database={tableNames:[...tables,...Object.keys(emptyCounts).filter(k=>!tables.includes(k)),"ResearchMemoryFts_data","ResearchMemoryFts_config"],users:[{id:contract.owner}],credentialRows:0,projects:[{id:contract.PROJECT_ID,userId:contract.owner,ideaDescription:corpus.input.plan.objective}],runs:[{id:contract.RUN_ID,projectId:contract.PROJECT_ID,objective:corpus.input.plan.objective,engineVersion:3,serverAdvance:0,status:"running",currentStage:"evaluating",leaseToken:null,leaseUntil:null,researchState:JSON.stringify({revision:1,stageReplayOnly:true,parentBatch:manifest.parentBatch,inputSha256:manifest.inputSha256,conclusionConfirmed:false})}],emptyCounts,usage:[]};
  return {corpus,manifest,tables,database,initial:structuredClone(database),usage:[]};
}
test("fresh database scope tolerates native SQLite null-prototype rows",()=>{const f=databaseFixture();f.database.users=f.database.users.map(v=>Object.assign(Object.create(null),v));validateDatabase(f.database,f.initial,f.corpus,f.manifest,contract,f.tables,f.usage);});
for(const [name,mutate] of [
  ["snapshot write",f=>f.database.emptyCounts.ResearchSnapshot=1],
  ["evaluation write",f=>f.database.emptyCounts.ResearchEvaluation=1],
  ["credential storage",f=>f.database.credentialRows=1],
  ["completed product status",f=>f.database.runs[0].status="completed"],
  ["live lease",f=>f.database.runs[0].leaseToken="lease"],
  ["inherited usage",f=>f.initial.usage.push(row())],
  ["unregistered table",f=>f.database.tableNames.push("UnknownEvidence")],
])test(`database rejects ${name}`,()=>{const f=databaseFixture();mutate(f);assert.throws(()=>validateDatabase(f.database,f.initial,f.corpus,f.manifest,contract,f.tables,f.usage));});

function accountingFixture(){
  const req=requestFixture(),usage=[{...row(),model:"fixture-model"}],text="{}",raw=JSON.stringify({choices:[{finish_reason:"stop",message:{content:text}}],usage:{prompt_tokens:3,completion_tokens:2,total_tokens:5}}),attempt={attempt:1,purpose:"research_v3_evaluation",startedAt:"2026-10-03T00:00:00Z",networkStarted:true,httpStatus:200,responseFile:"attempts/0001-response.raw.json",responseSha256:sha(raw),responseBytes:Buffer.byteLength(raw),usageId:usage[0].id};
  return {attempts:[attempt],guards:[{attempt:1,purpose:attempt.purpose,startedAt:attempt.startedAt,networkStarted:false}],requests:[{...req,request:{...req.request,attempt:1,rawBodyBytes:Buffer.byteLength(req.raw),parsedBodyFileSha256:sha(req.parsedFile)}}],responses:[{attempt:1,raw}],usageBindings:[{attempt:1,usageId:usage[0].id,usageRowSha256:sha(JSON.stringify(usage[0]))}],usage,corpus:{historicalUsage:[]},projection:req.projection,target:req.target,repairTemplates:{suffix:req.repairSuffix,instruction:"frozen",narrativeSlots:"frozen"},trace:{protocol:"candidate-before-accounting-v1",repairPolicy:"registered-string-leaves-v1",calls:[{status:"success",responseSha256:sha(text)}],failures:[]},complete:true};
}
test("one successful response is tied to actual request, usage and validation trace",()=>assert.equal(validateAttempts(accountingFixture()).structuredResponseCalls,1));
for(const [name,mutate,code] of [
  ["success with no request",f=>{f.attempts[0].networkStarted=false;f.requests=[];delete f.attempts[0].responseFile;delete f.attempts[0].httpStatus;f.responses=[];},"PROJECTION_SUCCESS_WITHOUT_NETWORK_PROOF"],
  ["success with 429",f=>f.attempts[0].httpStatus=429,"PROJECTION_RESPONSE_PROOF_CHANGED"],
  ["success after transport failure",f=>f.attempts[0].transportFailure={code:"FAILED"},"PROJECTION_SUCCESS_WITHOUT_NETWORK_PROOF"],
  ["inherited ID",f=>f.corpus.historicalUsage.push({id:f.usage[0].id}),"PROJECTION_HISTORICAL_USAGE_REUSED"],
  ["changed response",f=>f.responses[0].raw="{}","PROJECTION_RESPONSE_PROOF_CHANGED"],
  ["fake trace response",f=>f.trace.calls[0].responseSha256=sha("other"),"PROJECTION_TRACE_RESPONSE_NOT_FOUND"],
  ["fake usage binding",f=>f.usageBindings[0].usageRowSha256=sha("other"),"PROJECTION_USAGE_BINDING_CHANGED"],
  ["self-consistent inflated tokens",f=>{f.usage[0].inputTokens++;f.usageBindings[0].usageRowSha256=sha(JSON.stringify(f.usage[0]));},"PROJECTION_RESPONSE_USAGE_DIFFERS"],
])test(`accounting rejects ${name}`,()=>{const f=accountingFixture();mutate(f);assert.throws(()=>validateAttempts(f),{code});});
test("a pre-network failure remains failed with zero physical network requests",()=>{const f=accountingFixture();f.complete=false;f.usage[0].status="failed";f.usageBindings[0].usageRowSha256=sha(JSON.stringify(f.usage[0]));f.attempts[0].networkStarted=false;delete f.attempts[0].responseFile;delete f.attempts[0].httpStatus;f.requests=[];f.responses=[];f.trace={...f.trace,calls:[],finalFailure:"transport_or_guard"};assert.equal(validateAttempts(f).networkRequests,0);});

test("saved synthetic response executes the real pure evaluator and deterministic renderer without network/DB",async()=>{
  const runner=await import("./source-projection-replay-v07.mjs"),root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),".."),input={userId:runner.owner,...inputFixture()},corpus={input,disclosureInput:{plan:input.plan,evidence:input.evidence,tasks:[]}};
  const projection=await runner.captureProjection(root,input),p=projection.payload,output={findings:Object.fromEntries(p.activeHypothesisRefs.map(h=>[h,{status:"insufficient",selectionRefs:p.findingGroups[h].selections.map(s=>s.ref),rationale:"Only background is available.",gaps:[]}])),sufficiency:"partial",opportunity:"uncertain",summary:"No verified demand conclusion.",markets:p.goal.markets.map(m=>({marketRef:m.ref,summary:"Background only.",refs:[]})),conflicts:[],unknowns:[],nextActions:[],needsUserEvidence:true,needsPublicEvidence:true,gapUpdates:[],paymentRefs:[],oppositionDismissals:[]},text=JSON.stringify(output),response=JSON.stringify({choices:[{finish_reason:"stop",message:{content:text}}],usage:{prompt_tokens:3,completion_tokens:2,total_tokens:5}}),body={model:runner.TARGET.gatewayDeclaredModel,messages:[{role:"system",content:projection.system+MODEL_SYSTEM_SUFFIX},{role:"user",content:JSON.stringify(p)}],response_format:{type:"json_object"},temperature:0.2};
  const replay=await replaySavedEvaluation(root,corpus,{calls:[{status:"success",responseSha256:sha(text)}]},[{attempt:1}],[{attempt:1,raw:response}],[{request:{attempt:1},raw:JSON.stringify(body,null,2)}],runner.TARGET);
  assert.equal(replay.evaluation.evaluationInputPolicy,INPUT_POLICY);assert.equal(replay.evaluation.needsPublicEvidence,true);const rendered=renderFrozenDraft(root,corpus,replay.evaluation);assert.ok(rendered.report.includes("Exact original."));assert.ok(rendered.report.includes("No verified demand conclusion."));
});

test("real candidate/registered-field repair is replayable from saved requests and responses only",async()=>{
  const runner=await import("./source-projection-replay-v07.mjs"),fixtures=await import("./source-projection-replay-v07.fixtures.mjs"),root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),".."),corpus=fixtures.corpusFixture({semanticReviewFingerprint:(i,c)=>reviewFingerprint(i,c,POLICY)}),requests=[],responses=[];
  const provider={getAiClient:async()=>({model:runner.TARGET.gatewayDeclaredModel,label:runner.TARGET.adapterModelLabel,client:{chat:{completions:{create:async body=>{
    const attempt=requests.length+1,submitted=JSON.parse(body.messages[1].content);requests.push({request:{attempt},raw:JSON.stringify(body,null,2)});
    const output=submitted.mode==="registered_field_repair"?{action:"replace",replacements:Object.fromEntries(submitted.registeredFields.map(f=>[f.ref,[]]))}:{...fixtures.answer(submitted),paymentRefs:["q0"]};
    const response={choices:[{finish_reason:"stop",message:{content:JSON.stringify(output)}}],usage:{prompt_tokens:2,completion_tokens:3,total_tokens:5}};responses.push({attempt,raw:JSON.stringify(response)});return response;
  }}}}})};
  const original=await internal.executeFrozenEvaluator(root,corpus.input,provider);
  assert.equal(requests.length,2);assert.equal(original.evaluation.modelRepairAudit.mergedValidation,"passed");assert.deepEqual(original.evaluation.modelValidationTrace.calls.map(c=>c.status),["failed","success"]);
  const projection=await runner.captureProjection(root,corpus.input),templates=runner.repairTemplates(await readFile(path.join(root,"src/lib/research/model.ts"),"utf8")),usage=original.evaluation.modelValidationTrace.calls.map((c,i)=>({...row(),id:`repair-${i}`,model:runner.TARGET.adapterModelLabel,status:c.status,inputTokens:2,outputTokens:3,totalTokens:5})),proofs=requests.map((r,i)=>{const checked=runner.validateModelRequest(r.raw,projection,templates),parsedFile=JSON.stringify(checked.payload,null,2)+"\n";return {raw:r.raw,parsedFile,request:{attempt:i+1,...checked.proof,rawBodyBytes:Buffer.byteLength(r.raw),parsedBodyFileSha256:sha(parsedFile)}};}),attempts=responses.map((r,i)=>({attempt:i+1,purpose:"research_v3_evaluation",startedAt:"2026-10-03T00:00:00Z",networkStarted:true,httpStatus:200,usageId:usage[i].id,responseFile:`attempts/${String(i+1).padStart(4,"0")}-response.raw.json`,responseSha256:sha(r.raw),responseBytes:Buffer.byteLength(r.raw)})),account={attempts,guards:attempts.map(a=>({attempt:a.attempt,purpose:a.purpose,startedAt:a.startedAt,networkStarted:false})),requests:proofs,responses,usage,usageBindings:usage.map((r,i)=>({attempt:i+1,usageId:r.id,usageRowSha256:sha(JSON.stringify(r))})),corpus,projection,target:runner.TARGET,repairTemplates:templates,trace:JSON.parse(JSON.stringify(original.evaluation.modelValidationTrace)),complete:true};
  assert.equal(validateAttempts(account).registeredRepairRequests,1);
  const forgedAudit=structuredClone(account);forgedAudit.trace.repairAudit.draftSha256=sha("unrelated draft");assert.throws(()=>validateAttempts(forgedAudit),{code:"PROJECTION_REPAIR_AUDIT_CHANGED"});
  const repeatedSuccess=structuredClone(account);repeatedSuccess.usage[0].status="success";repeatedSuccess.usageBindings[0].usageRowSha256=sha(JSON.stringify(repeatedSuccess.usage[0]));assert.throws(()=>validateAttempts(repeatedSuccess),{code:"PROJECTION_SUCCESS_CALL_SEQUENCE_CHANGED"});
  const postFailure=structuredClone(account);postFailure.complete=false;postFailure.trace.finalFailure="post_validation";assert.equal(validateAttempts(postFailure).physicalCalls,2);
  const replay=await replaySavedEvaluation(root,corpus,original.evaluation.modelValidationTrace,[{attempt:1},{attempt:2}],responses,requests,runner.TARGET);
  assert.deepEqual(replay.evaluation,JSON.parse(JSON.stringify(original.evaluation)));assert.deepEqual(replay.gaps,JSON.parse(JSON.stringify(original.gaps)));
  const forged=structuredClone(requests),body=JSON.parse(forged[1].raw);body.messages[1].content=body.messages[1].content.replace("registered-string-leaves-v1","forged-policy");forged[1].raw=JSON.stringify(body,null,2);
  await assert.rejects(replaySavedEvaluation(root,corpus,original.evaluation.modelValidationTrace,[{attempt:1},{attempt:2}],responses,forged,runner.TARGET));
});
test("same-realm replay forbids real global fetch and always restores it",async()=>{
  const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),".."),previous=globalThis.fetch,runner=await import("./source-projection-replay-v07.mjs"),input={userId:runner.owner,...inputFixture()},provider={getAiClient:async()=>{await globalThis.fetch("https://example.invalid/forbidden");}};
  await assert.rejects(internal.executeFrozenEvaluator(root,input,provider));assert.equal(globalThis.fetch,previous);
});
