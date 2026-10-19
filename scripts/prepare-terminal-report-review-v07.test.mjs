import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,mkdir,readFile,writeFile,rm,readdir} from "node:fs/promises";
import {createHash} from "node:crypto";
import {DatabaseSync} from "node:sqlite";
import {createRequire} from "node:module";
import {runInThisContext} from "node:vm";
import ts from "typescript";
import path from "node:path";
import {inspectDatabase,owner} from "./continue-benchmark-v07.mjs";
import {benchHome,canonicalCheckpoint,isolatedPath,neutralMetadata,registeredTerminalArm,reportAppendixCitations,mapNarrative,buildNeutralTerminalPacket,readTerminalResearch,prepareTerminalReportReview} from "./prepare-terminal-report-review-v07.mjs";

const hash=value=>createHash("sha256").update(value).digest("hex");
const evidenceId="openai/gpt-5.5:private-evidence",hypothesisId="engine3:private-hypothesis";
const renderedEvidenceId="evidence_fixture_1";
const quote="原文第一行\nliteral [evidence:not-a-citation]";
test("SQLite row prototype normalization retains every field and does not JSON-coerce values",()=>{
  const db=new DatabaseSync(":memory:");
  try {
    const row=db.prepare("SELECT 'usage1' id, 'fixture' model, 12 totalTokens, NULL estimatedCostUsd").get();
    assert.equal(Object.getPrototypeOf(row),null);
    const actual={run:{status:"completed"},usage:[row]},saved=JSON.parse(JSON.stringify(actual));
    assert.notDeepEqual(actual,saved);assert.deepEqual(canonicalCheckpoint(actual),saved);
    assert.equal(Object.getPrototypeOf(row),null);assert.equal(actual.usage[0],row);
    for(const value of [undefined,NaN,Infinity]) {
      const changed={...actual,usage:[{...row,totalTokens:value}]};
      assert.notDeepEqual(canonicalCheckpoint(changed),saved);
    }
    assert.notDeepEqual(canonicalCheckpoint({...actual,usage:[{...row,extra:undefined}]}),saved);
    assert.notDeepEqual(canonicalCheckpoint({...actual,usage:[{...row,totalTokens:13}]}),saved);
    assert.notDeepEqual(canonicalCheckpoint({...actual,usage:[]}),saved);
    assert.throws(()=>canonicalCheckpoint({...actual,usage:[new Date(0)]}),/INVALID_CHECKPOINT_USAGE_ROWS/);
  }finally{db.close();}
});
function sample() {
  const evidence={id:evidenceId,sourceId:"v2ex",externalId:"deepseek-runtime-external",parentId:"openai-runtime-parent",independentKey:"engine3/group/topic1",contentHash:"engine3/original-hash",url:"https://v2ex.com/t/100",title:"真实讨论",text:`完整开头。${quote}\nThis source discusses ChatGPT as a product. 完整结尾。`,translation:"Separate translation, not original quotation.",kind:"discussion",author:"source-author",language:"zh",market:"CN",method:"public_native_api",completeness:"partial",publishedAt:"2023-01-01",retrievedAt:"2026-09-29",hypothesisIds:[hypothesisId],metadata:{model:"HIDDEN_RUNTIME_MODEL",engineVersion:3,provider:{key:"DO_NOT_COPY"},marketVerified:false,languageVerified:true,speakerRole:"user"}};
  const plan={objective:"验证反复痛点",targetUsers:"收藏内容的用户",hypotheses:[{id:hypothesisId,question:"是否存在痛点",importance:"core",requiresDirectFeedback:false}],markets:[{language:"zh",region:"CN",priority:1}],assumptions:["未确认支付意愿"],tasks:[],sourceIds:["v2ex"]};
  const evaluation={sufficiency:"partial",opportunity:"uncertain",summary:`部分证据 [evidence:${evidenceId}]`,hypotheses:[{hypothesisId,status:"supported",supportingEvidenceIds:[evidenceId],opposingEvidenceIds:[],rationale:`原文表明问题 [evidence:${evidenceId}]`,gaps:["支付未知"],citations:[{evidenceId,quote}],contextCitations:[]}],marketFindings:[{language:"zh",region:"CN",summary:`地域尚未证实 [evidence:${evidenceId}]`,evidenceIds:[evidenceId]}],conflicts:[],unknowns:["没有支付观察"],nextActions:["用户自行访谈"],needsUserEvidence:true,needsPublicEvidence:false,semanticReviewSummary:{model:"HIDDEN_REVIEWER",protocolVersion:3,audits:[{model:"HIDDEN_RUNTIME_MODEL"}]}};
  const report=`# 研究报告\n\n判断保留不确定性 [evidence:${evidenceId}]。\n\n## Evidence references / 原始证据\n\n- **[evidence:${evidenceId}]** — v2ex; zh; discussion; partial; [source](<https://v2ex.com/t/100>)\n  > ${quote.replace(/\n/g,"\n  > ")}\n`;
  return {plan,evaluation,evidence:[evidence],report};
}

async function realV3Renderer() {
  // Execute the real renderer, not a hand-copied template. Non-rendering/model
  // dependencies are offline stubs; this checks serialization, not model quality.
  const require=createRequire(import.meta.url);
  const load=async(file,imports)=>{
    const source=await readFile(new URL(file,import.meta.url),"utf8"),moduleRecord={exports:{}};
    const compiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
    runInThisContext(`(function(require,module,exports){${compiled}\n})`)(name=>{assert.ok(Object.hasOwn(imports,name),`Unexpected renderer fixture import: ${name}`);return imports[name];},moduleRecord,moduleRecord.exports);
    return moduleRecord.exports;
  };
  const provenance=await load("../src/lib/research/v3/report-source-provenance.ts",{});
  const imports={
    zod:require("zod"),"../model":{researchJson:()=>{throw Error("No API in renderer fixture");}},"../artifacts":{},"../evidence-context":{},"./planning":{stripTask:task=>task},
    "../evaluator":{validateEvaluationReferences:(evaluation,plan,evidence)=>{assert.ok(plan);for(const h of evaluation.hypotheses)for(const c of [...h.citations,...h.contextCitations])assert.ok(evidence.find(e=>e.id===c.evidenceId)?.text.includes(c.quote));}},
    "./report-source-provenance":provenance,
    "./collection-disclosure":{renderCollectionDisclosure:()=>{throw Error("Collection disclosure is outside this renderer fixture");}},
  };
  return (await load("../src/lib/research/v3/artifacts.ts",imports)).renderResearchReport;
}

async function renderedV3Sample(newline="\n") {
  const input=sample(),q=`  Leading spaces${newline}${newline}> Original marker${newline}literal [evidence:not-a-citation] ${evidenceId}  `;
  // Live renderer IDs use the machine-token contract. Keep the legacy/private
  // ID in q and sample() so exact-quote and anonymization coverage is unchanged.
  const first=input.evidence[0];first.id=renderedEvidenceId;first.text=`Opening.${q}${newline}Closing.`;
  const machineReference=text=>text.replaceAll(`[evidence:${evidenceId}]`,`[evidence:${renderedEvidenceId}]`);
  input.evaluation.summary=machineReference(input.evaluation.summary);
  input.evaluation.marketFindings=input.evaluation.marketFindings.map(f=>({...f,summary:machineReference(f.summary),evidenceIds:f.evidenceIds.map(id=>id===evidenceId?renderedEvidenceId:id)}));
  const opposing={...first,id:"other-opposing",text:"An explicit contrary observation."},background={...first,id:"other-context",text:"Only contextual material."};
  input.evidence.push(opposing,background);const h=input.evaluation.hypotheses[0];h.status="conflicted";h.opposingEvidenceIds=[opposing.id];h.citations=[{evidenceId:first.id,quote:q},{evidenceId:opposing.id,quote:opposing.text}];h.contextCitations=[{evidenceId:background.id,quote:background.text}];
  h.supportingEvidenceIds=[first.id];h.rationale=machineReference(h.rationale);
  input.evaluation.suggestedTasks=[];
  input.evaluation.semanticReviewSummary={reviewer:"ai",protocolVersion:1,totalCitationUnits:1,reviewedCitationUnits:1,pendingCitationUnits:0,limitations:["Semantic policy revision: fixture-policy."],audits:[{hypothesisId,evidenceId:first.id,quote:q,originalStatement:"Fallible interpretation",groundedStatement:"Qualified fixture interpretation",audienceFit:"uncertain",role:"context",grounding:"qualified",reason:"Fixture only",limitations:[],model:"preserved-fixture-model",reviewedAt:"2026-10-03"}]};
  input.report=(await realV3Renderer())(input.plan,input.evaluation,input.evidence);
  return {input,q};
}

for(const newline of ["\n","\r\n"])test(`real v3 support/opposition/context/audit blocks retain exact originals (${JSON.stringify(newline)})`,async()=>{
  const {input,q}=await renderedV3Sample(newline),citations=reportAppendixCitations(input.report,input.evidence);
  assert.deepEqual(citations,[input.evaluation.hypotheses[0].citations[0],input.evaluation.hypotheses[0].citations[1],input.evaluation.hypotheses[0].contextCitations[0],{evidenceId:renderedEvidenceId,quote:q}]);
  const {packet}=buildNeutralTerminalPacket(input);
  assert.equal(packet.coverage.reportAppendixQuotes,4);assert.equal(packet.coverage.reportReferencedOriginals,3);
  assert.equal(packet.evidence[0].text,input.evidence[0].text);assert.equal(packet.citations[0].quote,q);
  assert.ok(packet.report.includes("> "+q.replace(/\n/g,"\n> ")));assert.ok(packet.report.includes(q));
  assert.ok(packet.report.includes("literal [evidence:not-a-citation]"));assert.ok(packet.report.includes(evidenceId+"  "));
  assert.ok(packet.report.includes("模型: preserved-fixture-model"));assert.equal(packet.blinding.narrativeAnonymityGuaranteed,false);
  assert.equal(packet.report.split("\n").length,input.report.split("\n").length);
});

test("v3 registered headers reject unknown IDs, changed whitespace, altered quotes and malformed blocks",async()=>{
  const {input}=await renderedV3Sample();
  for(const report of [input.report.replace("### 支持 / Supporting [evidence:"+renderedEvidenceId+"]","### 支持 / Supporting [evidence:unknown]"),input.report.replace(">   Leading spaces",">   Leading  spaces"),input.report.replace("> An explicit contrary observation.","> A fabricated observation."),input.report.replace("原文引用 [evidence:"+renderedEvidenceId+"]:\n\n> ","原文引用 [evidence:"+renderedEvidenceId+"]:\n\nnot-a-quote ")])assert.throws(()=>reportAppendixCitations(report,input.evidence),/REPORT_(APPENDIX_QUOTE_NOT_EXACT|REGISTERED_QUOTE_BLOCK_MALFORMED)/);
  assert.throws(()=>buildNeutralTerminalPacket({...input,report:input.report+"\nUnregistered [evidence:unknown]"}),/REPORT_REFERENCE_WITHOUT_EXACT_APPENDIX_QUOTE/);
});

test("neutral packet removes runtime/raw IDs while preserving whole originals, quotes and judgments",()=>{
  const input=sample(),{packet,provenance}=buildNeutralTerminalPacket(input,"a".repeat(24)),text=JSON.stringify(packet);
  for(const token of [evidenceId,hypothesisId,"HIDDEN_RUNTIME_MODEL","HIDDEN_REVIEWER","DO_NOT_COPY","deepseek-runtime-external","openai-runtime-parent","engine3/group/topic1","engine3/original-hash"])assert.equal(text.includes(token),false,token);
  assert.equal(packet.evidence[0].text,input.evidence[0].text);assert.equal(packet.evidence[0].translation,input.evidence[0].translation);
  assert.equal(packet.citations[0].quote,quote);assert.equal(packet.evaluation.hypotheses[0].citations[0].quote,quote);
  assert.match(packet.report,/\[evidence:r1\]/);assert.match(packet.report,/literal \[evidence:not-a-citation\]/);
  assert.equal(packet.evaluation.opportunity,"uncertain");assert.equal(packet.evaluation.hypotheses[0].status,"supported");
  assert.deepEqual(packet.evidence[0].metadata,{languageVerified:true,marketVerified:false,speakerRole:"user"});
  assert.equal(provenance.idMaps.evidence.r1,evidenceId);assert.equal(provenance.idMaps.hypothesis.h1,hypothesisId);
  assert.equal(provenance.originalTextHashes.r1,hash(input.evidence[0].text));assert.equal(provenance.packetSha256,hash(JSON.stringify(packet,null,2)+"\n"));
});
test("metadata uses an explicit scalar whitelist, not arbitrary nested objects",()=>{
  assert.deepEqual(neutralMetadata({marketVerified:true,paymentVerified:false,model:"private",engine:3,storefront:{engine:3},replyRelation:"root",speakerRole:["model"]}),{marketVerified:true,paymentVerified:false,replyRelation:"root"});
});
test("preserved report labels are disclosed as a blinding limitation, never silently edited",()=>{
  const input=sample();input.report+="\nSemantic policy revision: policy-example. Reviewed by model-example.\n";
  const {packet}=buildNeutralTerminalPacket(input);assert.match(packet.report,/Reviewed by model-example/);assert.equal(packet.blinding.narrativeAnonymityGuaranteed,false);assert.equal(packet.blinding.narrativeLabelsRemoved,false);assert.match(packet.instructions,/not guaranteed label-free/);
});
test("array and singleton manifests require exactly one complete registered arm",()=>{
  const arm={caseId:"developer",directory:"developer-engine3",runId:"run1"};assert.deepEqual(registeredTerminalArm({arms:[arm]},arm.directory),arm);assert.deepEqual(registeredTerminalArm(arm,arm.directory),arm);
  for(const manifest of [{...arm,runId:undefined},{arms:null},{arms:[arm,arm]},{arms:[arm,{...arm,caseId:"consumer"}]},{arms:[arm,{...arm,directory:"other"}]}])assert.throws(()=>registeredTerminalArm(manifest,arm.directory));
  assert.throws(()=>registeredTerminalArm(arm,"other"),/ARM_NOT_REGISTERED/);
});
test("structural references map consistently but literal originals are never rewritten",()=>{
  const maps={evidence:new Map([[evidenceId,"r1"]]),hypothesis:new Map([[hypothesisId,"h1"]])};
  const text=`[hypothesis:${hypothesisId}] [evidence:${evidenceId}] ${quote}`;
  assert.equal(mapNarrative(text,maps,[quote]),`[hypothesis:h1] [evidence:r1] ${quote}`);
  assert.throws(()=>mapNarrative("[evidence:unknown]",maps),/UNKNOWN_STRUCTURAL_REFERENCE/);
});
test("bare hypothesis headings map once without cascades, URL rewriting or quote rewriting",()=>{
  const maps={evidence:new Map([["r2","r1"],["r1","r2"]]),hypothesis:new Map([["H1","h1"]])};
  assert.equal(mapNarrative("## H1: r2 / r1; https://example.com/H1. Literal H1.",maps,["Literal H1."]),"## h1: r1 / r2; https://example.com/H1. Literal H1.");
  assert.throws(()=>mapNarrative("[evidence:unknown]",{evidence:new Map(),hypothesis:new Map()}),/UNKNOWN_STRUCTURAL_REFERENCE/);
});
test("rendered CRLF quotations recover the exact original newline representation",()=>{
  const input=sample();input.evidence[0].text=input.evidence[0].text.replace(/\n/g,"\r\n");input.evaluation.hypotheses[0].citations[0].quote=quote.replace(/\n/g,"\r\n");
  const {packet}=buildNeutralTerminalPacket(input);assert.equal(packet.citations[0].quote,quote.replace(/\n/g,"\r\n"));assert.equal(packet.evidence[0].text,input.evidence[0].text);
});
test("duplicate grouping is neutralized without losing equality or actual parent relationships",()=>{
  const input=sample(),second={...input.evidence[0],id:"other-runtime-evidence",externalId:"openai-runtime-parent",parentId:undefined};input.evidence.push(second);
  const {packet}=buildNeutralTerminalPacket(input);
  assert.equal(packet.evidence[0].savedIndependenceGroup,packet.evidence[1].savedIndependenceGroup);
  assert.equal(packet.evidence[0].savedContentGroup,packet.evidence[1].savedContentGroup);
  assert.equal(packet.evidence[0].sourceParentRef,packet.evidence[1].sourceRecordRef);
});
test("unknown IDs, altered quotes, excluded material and duplicate IDs fail closed",()=>{
  for(const mutate of [v=>v.evaluation.hypotheses[0].citations[0].quote="Invented quote",v=>v.evaluation.hypotheses[0].supportingEvidenceIds=["unknown"],v=>v.evidence.push(v.evidence[0]),v=>v.evidence[0].metadata.excluded=true,v=>v.report=v.report.replace("原文第一行","Altered quote"),v=>v.report+="\nUnknown [evidence:made-up]"]){const input=sample();mutate(input);assert.throws(()=>buildNeutralTerminalPacket(input));}
});
test("no source references may bypass an exact appended original quotation",()=>{
  const input=sample();input.report=`Reported fact [evidence:${evidenceId}]`;
  assert.throws(()=>buildNeutralTerminalPacket(input),/REPORT_REFERENCE_WITHOUT_EXACT_APPENDIX_QUOTE/);
  const parsed=reportAppendixCitations(sample().report,sample().evidence);assert.deepEqual(parsed,[{evidenceId,quote}]);
});
test("a genuine empty-evidence report remains inconclusive, not a successful citation check",()=>{
  const input=sample();input.evidence=[];input.report="证据不足，不能判断是否存在需求。";input.evaluation={...input.evaluation,summary:"证据不足",hypotheses:[{hypothesisId,status:"insufficient",supportingEvidenceIds:[],opposingEvidenceIds:[],rationale:"未知",gaps:["缺少一手反馈"],citations:[]}],marketFindings:[]};
  const {packet}=buildNeutralTerminalPacket(input);assert.equal(packet.coverage.zeroCitationsIsNotSuccessfulCitationValidation,true);assert.equal(packet.coverage.reportReferencedOriginals,0);
});

async function fixture(t) {
  const batch=await mkdtemp(path.join(benchHome,"offline-terminal-review-")),arm=path.join(batch,"consumer-engine3"),dbPath=path.join(arm,"research.db"),privateFiles=[];
  await mkdir(arm);t.after(async()=>{for(const file of privateFiles){if(!path.resolve(file).startsWith(path.resolve(benchHome)+path.sep))throw Error("Unsafe fixture cleanup");await rm(file,{force:true});}if(!path.resolve(batch).startsWith(path.resolve(benchHome)+path.sep))throw Error("Unsafe fixture cleanup");await rm(batch,{recursive:true,force:true});});
  const input=sample(),db=new DatabaseSync(dbPath);
  db.exec(`CREATE TABLE User(id TEXT,llmProvider TEXT,llmApiKey TEXT,llmBaseUrl TEXT,llmModel TEXT,tavilyApiKey TEXT,firecrawlApiKey TEXT,githubToken TEXT);
CREATE TABLE Project(id TEXT,userId TEXT);
CREATE TABLE ValidationRun(id TEXT,projectId TEXT,status TEXT,currentStage TEXT,engineVersion INTEGER,serverAdvance INTEGER,leaseToken TEXT,leaseUntil INTEGER,objective TEXT,researchState TEXT);
CREATE TABLE ResearchPlan(id TEXT,runId TEXT,revision INTEGER,version INTEGER,data TEXT,approvedAt INTEGER);
CREATE TABLE ResearchTask(id TEXT,runId TEXT,status TEXT);
CREATE TABLE ResearchEvidence(id TEXT,runId TEXT,revision INTEGER,data TEXT,contentHash TEXT,independentKey TEXT,hypothesisIds TEXT);
CREATE TABLE ResearchClaimV3(id TEXT,runId TEXT,revision INTEGER,data TEXT);
CREATE TABLE ResearchProcessedEvidenceV3(id TEXT,runId TEXT,evidenceId TEXT);
CREATE TABLE ResearchUsage(id TEXT,runId TEXT,model TEXT);
CREATE TABLE ResearchSnapshot(id TEXT,runId TEXT,revision INTEGER,plan TEXT,evidence TEXT,evaluation TEXT,report TEXT,artifacts TEXT,approvedAt INTEGER);
CREATE TABLE ResearchEvaluation(id TEXT,runId TEXT,revision INTEGER,round INTEGER,data TEXT);`);
  db.prepare("INSERT INTO User(id) VALUES (?)").run(owner);db.prepare("INSERT INTO Project VALUES ('project',?)").run(owner);
  db.prepare("INSERT INTO ValidationRun VALUES ('run','project','completed','completed',3,0,NULL,NULL,?,?)").run(input.plan.objective,JSON.stringify({revision:1,round:5,snapshotId:"snapshot"}));
  db.prepare("INSERT INTO ResearchPlan VALUES ('plan','run',1,1,?,1)").run(JSON.stringify(input.plan));
  for(const record of input.evidence){const {id,contentHash,independentKey,hypothesisIds,...data}=record;db.prepare("INSERT INTO ResearchEvidence VALUES (?,'run',1,?,?,?,?)").run(id,JSON.stringify(data),contentHash,independentKey,JSON.stringify(hypothesisIds));}
  db.prepare("INSERT INTO ResearchEvaluation VALUES ('evaluation','run',1,5,?)").run(JSON.stringify(input.evaluation));
  db.prepare("INSERT INTO ResearchUsage VALUES ('usage1','run','fixture-model')").run();
  db.prepare("INSERT INTO ResearchSnapshot VALUES ('snapshot','run',1,?,?,?,?,?,1)").run(JSON.stringify(input.plan),JSON.stringify(input.evidence),JSON.stringify(input.evaluation),input.report,JSON.stringify({report:input.report,mode:"report"}));db.close();
  const metrics={caseId:"consumer",kind:"fixture_final",status:"completed_pending_semantic_review",stage:"completed",runStatus:"completed",failure:null,blindId:"b".repeat(12),sufficiency:input.evaluation.sufficiency,opportunity:input.evaluation.opportunity,model:"HIDDEN_RUNTIME_MODEL"};
  const put=async(file,value)=>writeFile(path.join(arm,file),JSON.stringify(value,null,2)+"\n");
  await writeFile(path.join(batch,"manifest.json"),JSON.stringify({batch:path.basename(batch),kind:metrics.kind,arms:[{caseId:"consumer",directory:"consumer-engine3",runId:"run"}]}));
  await writeFile(path.join(batch,"child-results.json"),JSON.stringify({kind:metrics.kind,results:[{caseId:"consumer",exitCode:0}]}));
  await put("metrics.json",metrics);await put("final-checkpoint.json",inspectDatabase(dbPath));await put(`blind-${metrics.blindId}.json`,{blindId:metrics.blindId,caseId:"consumer",report:input.report,evaluation:input.evaluation,evidence:input.evidence});
  const mutateDb=fn=>{const connection=new DatabaseSync(dbPath);try{fn(connection);}finally{connection.close();}};
  return {batch,arm,dbPath,input,metrics,put,mutateDb,privateFiles};
}
test("actual isolated SQLite final snapshot is read-only and packet/provenance are separated",async t=>{
  const f=await fixture(t),before=hash(await readFile(f.dbPath)),read=await readTerminalResearch(f.arm);assert.equal(read.report,f.input.report);assert.equal(hash(await readFile(f.dbPath)),before);
  const result=await prepareTerminalReportReview(f.arm,path.join(f.batch,"blind-only"));f.privateFiles.push(result.provenancePath);
  const packet=parse(await readFile(result.packetPath)),provenance=parse(await readFile(result.provenancePath));
  assert.deepEqual(await readdir(path.dirname(result.packetPath)),[path.basename(result.packetPath)]);assert.equal(packet.opaqueId,provenance.opaqueId);
  assert.equal(provenance.model,"HIDDEN_RUNTIME_MODEL");assert.equal(JSON.stringify(packet).includes("HIDDEN_RUNTIME_MODEL"),false);
  assert.equal(result.packetSha256,hash(await readFile(result.packetPath)));assert.equal(hash(await readFile(f.dbPath)),before);
});
test("singleton manifest has the same closed-child and DB identity protections",async t=>{
  const f=await fixture(t),manifest={batch:path.basename(f.batch),kind:f.metrics.kind,caseId:"consumer",directory:"consumer-engine3",runId:"run"};
  await writeFile(path.join(f.batch,"manifest.json"),JSON.stringify(manifest));assert.equal((await readTerminalResearch(f.arm)).report,f.input.report);
  await writeFile(path.join(f.batch,"manifest.json"),JSON.stringify({...manifest,runId:"foreign"}));await assert.rejects(readTerminalResearch(f.arm),/ISOLATED_RUN_OWNER_MISMATCH/);
  await writeFile(path.join(f.batch,"manifest.json"),JSON.stringify(manifest));await writeFile(path.join(f.batch,"child-results.json"),JSON.stringify({kind:f.metrics.kind,results:[{caseId:"other",exitCode:0}]}));await assert.rejects(readTerminalResearch(f.arm),/TERMINAL_CHILD_OR_CASE_MISMATCH/);
});
const parse=bytes=>JSON.parse(bytes);
test("in-progress, failed, unclosed and empty-report runs are not final reports",async t=>{
  const f=await fixture(t);
  await f.put("metrics.json",{...f.metrics,status:"failed_not_accepted",failure:{code:"failed"}});await assert.rejects(readTerminalResearch(f.arm),/COMPLETED_REPORT_RUN_REQUIRED/);
  await f.put("metrics.json",f.metrics);await writeFile(path.join(f.batch,"child-results.json"),JSON.stringify({kind:f.metrics.kind,results:[]}));await assert.rejects(readTerminalResearch(f.arm),/TERMINAL_CHILD_OR_CASE_MISMATCH/);
  await writeFile(path.join(f.batch,"child-results.json"),JSON.stringify({kind:f.metrics.kind,results:[{caseId:"consumer",exitCode:0}]}));
  f.mutateDb(db=>db.exec("UPDATE ResearchSnapshot SET report='',artifacts='{}'"));await f.put("final-checkpoint.json",inspectDatabase(f.dbPath));await assert.rejects(readTerminalResearch(f.arm),/SAVED_CONFIRMED_FINAL_REPORT_REQUIRED/);
});
test("metrics, retained checkpoint, saved packet and original source mismatches are rejected",async t=>{
  const f=await fixture(t),checkpoint=inspectDatabase(f.dbPath);
  await f.put("metrics.json",{...f.metrics,sufficiency:"sufficient"});await assert.rejects(readTerminalResearch(f.arm),/METRIC_EVALUATION_MISMATCH/);await f.put("metrics.json",f.metrics);
  await f.put("final-checkpoint.json",{...checkpoint,run:{...checkpoint.run,status:"running"}});await assert.rejects(readTerminalResearch(f.arm),/COMPLETED_REPORT_RUN_REQUIRED/);await f.put("final-checkpoint.json",checkpoint);
  await f.put(`blind-${f.metrics.blindId}.json`,{blindId:f.metrics.blindId,caseId:"consumer",report:"Tampered",evaluation:f.input.evaluation});await assert.rejects(readTerminalResearch(f.arm),/SAVED_PACKET_REPORT_OR_EVALUATION_MISMATCH/);
  await f.put(`blind-${f.metrics.blindId}.json`,{blindId:f.metrics.blindId,caseId:"consumer",report:f.input.report,evaluation:f.input.evaluation});
  f.mutateDb(db=>{const row=db.prepare("SELECT data FROM ResearchEvidence").get(),data=parse(row.data);data.text="Changed original";db.prepare("UPDATE ResearchEvidence SET data=?").run(JSON.stringify(data));});await f.put("final-checkpoint.json",inspectDatabase(f.dbPath));await assert.rejects(readTerminalResearch(f.arm),/SNAPSHOT_ORIGINAL_CONTENT_MISMATCH/);
});

test("nonempty SQLite usage fields, missing rows and other checkpoint changes still fail closed",async t=>{
  const f=await fixture(t),saved=parse(await readFile(path.join(f.arm,"final-checkpoint.json")));
  assert.equal(saved.usage.length,1);
  for(const mutate of [v=>v.usage[0].model="changed-model",v=>v.usage.pop(),v=>v.usage.push({...v.usage[0],id:"extra"}),v=>v.counts.ResearchUsage++,v=>v.hashes.ResearchUsage[0].hash="changed",v=>v.run.objectiveHash="changed"]) {
    const changed=structuredClone(saved);mutate(changed);await f.put("final-checkpoint.json",changed);
    await assert.rejects(readTerminalResearch(f.arm),/FINAL_CHECKPOINT_DATABASE_MISMATCH/);
  }
  await f.put("final-checkpoint.json",saved);
  f.mutateDb(db=>db.exec("UPDATE ResearchUsage SET model='database-changed'"));
  await assert.rejects(readTerminalResearch(f.arm),/FINAL_CHECKPOINT_DATABASE_MISMATCH/);
});
test("files outside the isolated benchmark tree are rejected before reading",async()=>{
  await assert.rejects(isolatedPath(path.join(rootFromHome(),".env")),/ONLY_ISOLATED_BENCH_PATHS_ALLOWED/);
  await assert.rejects(readTerminalResearch(path.dirname(benchHome)),/ONLY_ISOLATED_BENCH_PATHS_ALLOWED/);
});
function rootFromHome(){return path.resolve(benchHome,"../../../../");}
