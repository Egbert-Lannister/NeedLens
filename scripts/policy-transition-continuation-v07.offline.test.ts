/** Offline engineering checks, never API or semantic-quality acceptance. */
/* eslint-disable @typescript-eslint/no-explicit-any -- Tests mutate isolated protocol fixtures intentionally. */
import {describe,it,expect,vi,beforeAll,afterAll} from "vitest";
import {mkdtemp,rm,readFile,writeFile,copyFile} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {root,readFieldSource,readParentArchives,captureTransition,fieldControllerInput,assertFieldControllerSelection,fileHash,sha,inspectTransition,assertTransitionHistory,assertTransitionPurpose,safeModelDiagnostics,parseArguments,recordTransitionLaunch,acquireWorkerAuthority,SOURCE_BATCH} from "./policy-transition-continuation-v07.mjs";
import {PolicyTransitionAudit,verifyTransitionLedger,expectedSemanticInput,validateSemanticRequest,keyOf,POLICY,OLD_POLICY,OLD_SHA,same} from "./policy-transition-review-audit-v07.mjs";
import {unitProjection} from "./versioned-review-audit-v07.mjs";
import {batchPath} from "./replay-evaluation-v07.mjs";
const model=vi.hoisted(()=>({json:vi.fn()}));
vi.mock("../src/lib/research/model",()=>({researchJson:model.json}));
const TARGET={endpoint:"https://sytokens.cn/v1",gatewayDeclaredModel:"gpt-5.5",adapterModelLabel:"openai/gpt-5.5"};
let old:any,current:any,temp:string;
const noNetwork=vi.spyOn(globalThis,"fetch").mockImplementation(async()=>{throw Error("OFFLINE_NETWORK_FORBIDDEN");});
beforeAll(async()=>{temp=await mkdtemp(path.join(os.tmpdir(),"n2c-policy-transition-"));const oldPath=path.join(root,"prisma/backups/verification/bench-v07/provider-versioned-repair-20260929-r1/snapshot/src/lib/research/v3/semantic-review.ts");expect(await fileHash(oldPath)).toBe(OLD_SHA);old=await vi.importActual<any>(oldPath);current=await vi.importActual<any>(path.join(root,"src/lib/research/v3/semantic-review.ts"));});
afterAll(async()=>{expect(noNetwork).not.toHaveBeenCalled();noNetwork.mockRestore();if(!path.resolve(temp).startsWith(path.resolve(os.tmpdir())+path.sep))throw Error("UNSAFE_TEMP_CLEANUP");await rm(temp,{recursive:true,force:true});});
const h={id:"h",question:"Does the described workflow address pain?",importance:"core",requiresDirectFeedback:false};
function inputFixture(){
  const evidence=[0,1].map(i=>({id:`e${i}`,sourceId:"v2ex",externalId:`${i}`,url:`https://example.invalid/t/${i}`,author:`account${i}`,title:"Original title",text:`A quoted description of workflow ${i}.`,kind:"discussion",language:"en",retrievedAt:"2026-10-03",method:"fixture",completeness:"full",independentKey:`discussion${i}`,contentHash:sha(`text${i}`),hypothesisIds:["h"],metadata:{languageVerified:true}}));
  const plan={objective:"Investigate workflow",targetUsers:"Developers",markets:[{language:"en",priority:1}],hypotheses:[h],sourceIds:["v2ex"],tasks:[],assumptions:[]};
  const claims=evidence.map((e,i)=>({id:`c${i}`,hypothesisId:"h",language:"en",semanticKey:`fact${i}`,statement:e.text,stance:"support",citations:[{evidenceId:e.id,quote:e.text}],evidenceIds:[e.id],independentKeys:[e.independentKey],limitations:[],relation:"new"}));
  const input:any={plan,evidence,claims,corrections:[]};
  for(const c of claims as any[])c.semanticReview={protocolVersion:1,policyRevision:OLD_POLICY,fingerprint:old.semanticReviewFingerprint(input,c),citations:[review(0)]};return input;
}
function review(index:number){return {citationIndex:index,audienceFit:"match",grounding:"explicit",role:"support",groundedStatement:"Attributed source describes its workflow.",reason:"An explicit description, not independently verified behavior.",limitations:[],model:"openai/gpt-5.5",reviewedAt:"2026-10-03T00:00:00.000Z"};}
function options(input:any){const parentArchives=new Map(old.semanticReviewUnits(input).map((u:any)=>{const projection=JSON.parse(JSON.stringify(unitProjection(input,u))),canonicalProof={plan:input.plan,corrections:input.corrections,claims:[u.claim],evidence:input.evidence.filter((e:any)=>u.claim.citations.some((c:any)=>c.evidenceId===e.id))};return [keyOf(u),{archive:{file:`parent-${u.claim.id}`,sha256:sha(u.claim.id)},event:{reviewHash:sha(JSON.stringify(u.review)),review:u.review,fingerprint:u.fingerprint,projection,canonicalProof}}];}));
  return {oldSemantic:old,semantic:current,lineage:{batch:"fixture",caseId:"consumer"},semanticSha256:sha("offline-new-module"),target:TARGET,parentArchives};}
function rawRequest(expected:any){return JSON.stringify({model:TARGET.gatewayDeclaredModel,messages:[{role:"system",content:"Frozen fixture system"},{role:"user",content:JSON.stringify(expected)}],response_format:{type:"json_object"},temperature:0.2});}
function usage(id:string,status="success"){return {id,runId:"r",revision:1,purpose:"research_v3_semantic_review",model:TARGET.adapterModelLabel,status,inputTokens:20,outputTokens:10,totalTokens:30,durationMs:1,estimatedCostUsd:null,createdAt:1791000000000};}
async function makeAudit(name:string){const input=inputFixture(),opts=options(input),directory=path.join(temp,name),audit=new PolicyTransitionAudit(directory,opts);await audit.seed(input);return {input,opts,directory,audit};}
async function newReview(audit:any,input:any,id:string){const selected=current.selectSemanticReviewBatch(input),dispatch=await audit.beforeSemanticCall(input);await audit.request(dispatch,rawRequest(expectedSemanticInput(input,selected)));await audit.recordUsage(dispatch,usage(id));const changed=structuredClone(input);for(const u of selected){const c=changed.claims[u.claimIndex];c.semanticReview={protocolVersion:1,policyRevision:POLICY,fingerprint:u.fingerprint,citations:[review(u.citationIndex)]};}await audit.observe(changed);return changed;}

describe("new policy transition contract",()=>{
  it("restricts model purposes to the registered controller phase and report-only delivery",()=>{
    expect(()=>assertTransitionPurpose({status:"running",stage:"analyzing"},"research_v3_semantic_review")).not.toThrow();
    for(const [status,stage,purpose]of [["paused","analyzing","research_claims"],["running","reporting","research_v3_handoff"],["running","evaluating","memory_applicability"],["running","analyzing","research_v3_evaluation"]])expect(()=>assertTransitionPurpose({status,stage},purpose)).toThrow();
  });
  it("never trusts arbitrary lookalike model diagnostic text or source IDs",()=>{
    const raw={attempts:[{failureKind:"schema",message:"SECRET_BODY",issues:[{code:"custom",path:["private-original","rationale"],narrative:{reason:"citation_scope",path:["findings","h0","rationale"],reference:"private-id",allowedRefs:["q0","SECRET_KEY"]}}]}],validationTrace:{protocol:"candidate-before-accounting-v1",repairPolicy:"registered-string-leaves-v1",raw:"SECRET_BODY",calls:[{status:"success",responseSha256:sha("response")}]}};
    const safe=safeModelDiagnostics("error Diagnostics: "+JSON.stringify(raw));expect(JSON.stringify(safe)).not.toMatch(/SECRET|private-/);expect(safe?.attempts[0].issues[0].path).toEqual(["[key]","rationale"]);
  });
  it("requires explicit consumer source, exact registered policy, approved SHA and timeout",()=>{
    const args=["--prepare","--freeze-approved","--batch=offline-policy-only","--case=consumer",`--source=${SOURCE_BATCH}`,"--timeout-ms=300000",`--policy=${POLICY}`,"--endpoint=https://sytokens.cn/v1","--model=gpt-5.5",`--expected-source-sha256=${sha("source")}`,`--expected-semantic-sha256=${sha("new")}`];expect(parseArguments(args).prepare).toBe(true);
    for(const field of ["--freeze-approved",`--expected-source-sha256=${sha("source")}`,`--policy=${POLICY}`])expect(()=>parseArguments(args.filter(a=>a!==field))).toThrow();expect(()=>parseArguments(args.map(a=>a==="--case=consumer"?"--case=specific":a))).toThrow();expect(()=>parseArguments(args.map(a=>a.startsWith("--expected-semantic")?`--expected-semantic-sha256=${OLD_SHA}`:a))).toThrow();
    for(const extra of ["--retry-failed","--freeze-approved","--case=consumer","--prepare=true","--ignored=value"])expect(()=>parseArguments([...args,extra])).toThrow("TRANSITION_UNKNOWN_OR_DUPLICATE_ARGUMENT");
  });
  it("archives every old review and proof, invalidates under new policy, and seeds zero new cache/API",async()=>{
    const {audit,input,opts,directory}=await makeAudit("seed");expect(audit.summary()).toMatchObject({historicalArchivedUnits:2,newPolicyReviewedUnits:0,pendingInvalidations:2,requests:0,importApiCalls:0});expect(current.semanticReviewUnits(input).every((u:any)=>!u.review)).toBe(true);
    const closure=await audit.close();expect(await verifyTransitionLedger(directory,opts,{closure,initialInput:input,finalInput:input,newUsage:[]})).toMatchObject({historicalArchivedUnits:2,newPolicyReviewedUnits:0});
    const names=[...audit.files.keys()].filter(f=>f.includes("historical-review-archive"));for(const name of names){const e=JSON.parse(await readFile(path.join(directory,name),"utf8"));expect(e.policy).toBe(OLD_POLICY);expect(e.apiCalls).toBe(0);expect(e.canonicalProof).toBeDefined();expect(e.parentArchive.sha256).toMatch(/^[a-f0-9]{64}$/);}
  });
  it("rejects a self-consistent alternate parent context even when its review bytes are identical",async()=>{
    const input=inputFixture(),opts=options(input),parent:any=opts.parentArchives.get("c0:0"),historical=parent.event;
    historical.canonicalProof=structuredClone(historical.canonicalProof);historical.canonicalProof.plan.objective="Different but internally valid historical question";
    const claim=historical.canonicalProof.claims[0];claim.semanticReview.fingerprint=old.semanticReviewFingerprint(historical.canonicalProof,claim);
    const unit=old.semanticReviewUnits(historical.canonicalProof)[0];expect(unit.review).toBeDefined();expect(unit.review).toEqual(old.semanticReviewUnits(input)[0].review);
    historical.fingerprint=unit.fingerprint;historical.projection=JSON.parse(JSON.stringify(unitProjection(historical.canonicalProof,unit)));
    const audit=new PolicyTransitionAudit(path.join(temp,"wrong-parent-context"),opts);await expect(audit.seed(input)).rejects.toThrow("TRANSITION_CURRENT_PARENT_CONTEXT_MISMATCH");
  });
  it("binds request author, byte order, and all registered semantic input before paid transport",()=>{
    const input=inputFixture(),batch=current.selectSemanticReviewBatch(input),expected=expectedSemanticInput(input,batch),raw=rawRequest(expected),proof=validateSemanticRequest(raw,expected,TARGET);expect(proof.rawRequestSha256).toBe(sha(raw));expect(proof.observedOriginalInputSha256).toBe(sha(JSON.stringify(expected)));expect(expected.units[0].sourceContext.author).toBe("account0");
    for(const mutate of [(v:any)=>v.units[0].sourceContext.author="wrong",(v:any)=>delete v.units[0].sourceContext.author,(v:any)=>v.units[0].unitRef="u99",(v:any)=>v.semanticPolicyRevision=OLD_POLICY]){const value=structuredClone(expected);mutate(value);expect(()=>validateSemanticRequest(rawRequest(value),expected,TARGET)).toThrow();}
    const reordered={units:expected.units,...expected};expect(same(reordered,expected)).toBe(true);expect(()=>validateSemanticRequest(rawRequest(reordered),expected,TARGET)).toThrow("TRANSITION_TEMPLATE_SERIALIZATION_CHANGED");
    const spaced=JSON.stringify(JSON.parse(raw),null,2);expect(validateSemanticRequest(spaced,expected,TARGET).rawRequestSha256).not.toBe(proof.rawRequestSha256);
  });
  it("matches actual production semantic input serialization including author and correction placement",async()=>{
    const input=inputFixture(),batch=current.selectSemanticReviewBatch(input),expected=expectedSemanticInput(input,batch);let received:any;
    model.json.mockImplementation(async(_user:any,_purpose:any,_system:any,payload:any)=>{received=payload;throw Error("OFFLINE_CAPTURE_ONLY");});
    await expect(current.reviewClaimBatch({...input,userId:"fixture"})).rejects.toThrow("OFFLINE_CAPTURE_ONLY");expect(JSON.stringify(received)).toBe(JSON.stringify(expected));
  });
  it("replays all replacements with exact successful dispatch, new-policy fingerprints and usage IDs",async()=>{
    const {audit,input,opts,directory}=await makeAudit("complete");let next=await newReview(audit,input,"u1");next=await newReview(audit,next,"u2");const closure=await audit.close();const check=await verifyTransitionLedger(directory,opts,{closure,initialInput:input,finalInput:next,newUsage:[usage("u1"),usage("u2")]});expect(check).toMatchObject({newPolicyReviewedUnits:2,pendingInvalidations:0,usageRows:2,semanticAcceptance:false});
    await expect(verifyTransitionLedger(directory,opts,{closure,initialInput:input,finalInput:next,newUsage:[usage("u1")]})).rejects.toThrow("TRANSITION_LEDGER_USAGE_MISMATCH");
    const changed=structuredClone(next);changed.claims[0].semanticReview.citations[0].reason="tampered";await expect(verifyTransitionLedger(directory,opts,{closure,initialInput:input,finalInput:changed,newUsage:[usage("u1"),usage("u2")]})).rejects.toThrow();
  });
  it.each(["no-dispatch","no-request","failed-usage"])("rejects %s before treating replacement as a reviewed version",async mode=>{
    const {audit,input}=await makeAudit(mode),batch=current.selectSemanticReviewBatch(input);if(mode!=="no-dispatch"){const d=await audit.beforeSemanticCall(input);if(mode!=="no-request")await audit.request(d,rawRequest(expectedSemanticInput(input,batch)));await audit.recordUsage(d,usage("bad","failed"));}
    const changed=structuredClone(input),u=batch[0];changed.claims[u.claimIndex].semanticReview={protocolVersion:1,policyRevision:POLICY,fingerprint:u.fingerprint,citations:[review(u.citationIndex)]};await expect(audit.observe(changed)).rejects.toThrow("TRANSITION_REVIEW_WITHOUT_SUCCESSFUL_DISPATCH");
  });
  it("rejects input mutation and append-only invalidation reuses no previously valid new-policy review",async()=>{
    const {audit,input}=await makeAudit("append");let next=await newReview(audit,input,"a1");const changed=structuredClone(next);changed.claims[0].limitations.push("Additional limitation.");await audit.observe(changed);expect(audit.pending.has("c0:0")).toBe(true);expect(current.semanticReviewUnits(changed).find((u:any)=>keyOf(u)==="c0:0").review).toBeUndefined();next=await newReview(audit,changed,"a2");expect(audit.latest.get("c0:0").policy).toBe(POLICY);
    const wrong=structuredClone(next);wrong.evidence[0].author="Changed original";await expect(audit.observe(wrong)).rejects.toThrow("REVIEW_ORIGINAL_CHANGED");
  });
  it("keeps failed transport usage and permits a bounded separate dispatch without pretending a review was saved",async()=>{
    const {audit,input,opts,directory}=await makeAudit("failed-network");const d=await audit.beforeSemanticCall(input);await audit.request(d,rawRequest(expectedSemanticInput(input,current.selectSemanticReviewBatch(input))));await audit.recordUsage(d,usage("failed","failed"));await audit.observe(input);const closure=await audit.close();expect(await verifyTransitionLedger(directory,opts,{closure,initialInput:input,finalInput:input,newUsage:[usage("failed","failed")]})).toMatchObject({newPolicyReviewedUnits:0,requests:1,pendingInvalidations:2});
  });
  it("detects event tampering and refuses an overwrite instead of repairing history",async()=>{
    const {audit,input,opts,directory}=await makeAudit("tamper");const closure=await audit.close();await expect(audit.close()).rejects.toMatchObject({code:"EEXIST"});const file=[...audit.files.keys()].find(f=>f.includes("historical-review-archive"))!;await writeFile(path.join(directory,file),"{}");await expect(verifyTransitionLedger(directory,opts,{closure,initialInput:input,finalInput:input,newUsage:[]})).rejects.toThrow("TRANSITION_LEDGER_FILE_CHANGED");
  });
  it("retains safe launch failure and closed child even when final verification fails",async()=>{
    const dir=path.join(temp,"launch");await import("node:fs/promises").then(fs=>fs.mkdir(dir));await expect(recordTransitionLaunch(dir,{caseId:"consumer"},async()=>{throw Object.assign(Error("private secret"),{code:"EACCES"});},async()=>{throw Object.assign(Error("private runtime"),{code:"RUNTIME_CHANGED"});})).rejects.toThrow();const text=await readFile(path.join(dir,"child-results.json"),"utf8"),value=JSON.parse(text);expect(value.results[0]).toEqual({caseId:"consumer",exitCode:null,launchFailure:{code:"EACCES"},verificationFailure:{code:"RUNTIME_CHANGED"}});expect(text).not.toMatch(/private|secret/);
  });
  it("requires an exact launcher marker and atomically excludes a second worker",async()=>{
    const batch=`offline-policy-authority-${sha(temp).slice(0,12)}`,dir=batchPath(batch),manifest={batch,snapshotRoot:path.join(dir,"snapshot"),runId:"r",sourceSha256:sha("source")},launchId="11111111-1111-1111-1111-111111111111";await import("node:fs/promises").then(fs=>fs.mkdir(dir));try{await writeFile(path.join(dir,"manifest.json"),JSON.stringify(manifest));
    await writeFile(path.join(dir,"execution-exclusive.json"),JSON.stringify({launchId,runId:"r",sourceSha256:manifest.sourceSha256,semanticPolicy:POLICY,authority:"explicit --execute-approved",manifestSha256:await fileHash(path.join(dir,"manifest.json"))}));
    await expect(acquireWorkerAuthority(dir,manifest,undefined)).rejects.toThrow("TRANSITION_WORKER_NOT_AUTHORIZED_BY_LAUNCHER");const result=await acquireWorkerAuthority(dir,manifest,launchId);expect(result.workerSha256).toMatch(/^[a-f0-9]{64}$/);await expect(acquireWorkerAuthority(dir,manifest,launchId)).rejects.toMatchObject({code:"EEXIST"});}finally{if(path.resolve(dir)!==batchPath(batch))throw Error("UNSAFE_CLEANUP");await rm(dir,{recursive:true,force:true});}
  });
  it("verifies actual 127-review closed source and all history, using only a temp clone and zero API",async()=>{
    const source=await readFieldSource("consumer"),hash=await fileHash(source.database),modules={evidence:await vi.importActual<any>(path.join(root,"src/lib/research/evidence.ts")),claims:await vi.importActual<any>(path.join(root,"src/lib/research/v3/claims.ts")),semantic:current,types:await vi.importActual<any>(path.join(root,"src/lib/research/v3/types.ts"))};
    const clone=path.join(temp,"read-only-clone.db");await copyFile(source.database,clone);const before=inspectTransition(clone),stored=captureTransition(clone,modules),parentArchives=await readParentArchives(source);expect(before.retainedReviews).toHaveLength(127);expect(before.counts.ResearchEvaluation).toBe(4);expect(stored.units).toHaveLength(127);expect(stored.units.every((u:any)=>!u.review)).toBe(true);
    const client=await vi.importActual<any>(path.join(root,"node_modules/@prisma/client/default.js")),db=new client.PrismaClient({datasourceUrl:`file:${clone.replaceAll("\\","/")}`});try{assertFieldControllerSelection(stored.input,await fieldControllerInput(db,before.run.id,modules),current);}finally{await db.$disconnect();}
    const directory=path.join(temp,"actual-archives"),opts={oldSemantic:old,semantic:current,lineage:{batch:"offline-actual",caseId:"consumer"},semanticSha256:await fileHash(path.join(root,"src/lib/research/v3/semantic-review.ts")),target:source.target,parentArchives},audit=new PolicyTransitionAudit(directory,opts);await audit.seed(stored.input);await audit.observe(stored.input);const closure=await audit.close();expect(await verifyTransitionLedger(directory,opts,{closure,initialInput:stored.input,finalInput:stored.input,newUsage:[]})).toMatchObject({historicalArchivedUnits:127,pendingInvalidations:127,newPolicyReviewedUnits:0,historicalApiCalls:0});assertTransitionHistory(before,inspectTransition(clone));
    const mutation=structuredClone(before);mutation.hashes.ResearchEvaluation[0].hash="changed";expect(()=>assertTransitionHistory(before,mutation)).toThrow("TRANSITION_HISTORY_CHANGED_ResearchEvaluation");expect(await fileHash(clone)).toBe(hash);expect(await fileHash(source.database)).toBe(hash);
  });
  it("actual 127-review current-parent exact binding is rechecked without repeating ancestor-chain traversal",async()=>{
    // This is an additional link check after the separate full-source test, not
    // a substitute claim that this shorter check verified the entire ancestor chain.
    const directory=path.join(root,"prisma/backups/verification/bench-v07",SOURCE_BATCH,"consumer-engine3"),database=path.join(directory,"research.db"),checkpoint=JSON.parse(await readFile(path.join(directory,"final-checkpoint.json"),"utf8")),metrics=JSON.parse(await readFile(path.join(directory,"metrics.json"),"utf8"));
    expect(await fileHash(database)).toBe(metrics.finalDatabaseSha256);
    const modules={evidence:await vi.importActual<any>(path.join(root,"src/lib/research/evidence.ts")),claims:await vi.importActual<any>(path.join(root,"src/lib/research/v3/claims.ts")),semantic:current,types:await vi.importActual<any>(path.join(root,"src/lib/research/v3/types.ts"))},stored=captureTransition(database,modules),parentArchives=await readParentArchives({directory,checkpoint,hashes:{database:metrics.finalDatabaseSha256}});
    const audit=new PolicyTransitionAudit(path.join(temp,"actual-exact-link"),{oldSemantic:old,semantic:current,lineage:{batch:"offline-link-only",caseId:"consumer"},semanticSha256:await fileHash(path.join(root,"src/lib/research/v3/semantic-review.ts")),target:TARGET,parentArchives});await audit.seed(stored.input);expect(audit.summary()).toMatchObject({historicalArchivedUnits:127,pendingInvalidations:127,newPolicyReviewedUnits:0,importApiCalls:0});expect(await fileHash(database)).toBe(metrics.finalDatabaseSha256);
  });
});
