/** Synthetic-only packet contracts; no active parent, provider, key or production DB access. */
import {test} from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {mkdtemp,mkdir,readFile,writeFile,readdir,rm,symlink} from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import {BATCH,REVIEW_SCOPE,REVIEW_INSTRUCTIONS,assertVerifiedStage,buildStagePacket,loadVerifiedInputs,recheckArtifacts,assertOutputDirectories,writePacketFiles,parseArguments} from "./prepare-source-projection-review-v07.mjs";
import {KIND,SCOPE,INPUT_POLICY,root,draftReport} from "./source-projection-replay-v07.mjs";
import {corpusFixture} from "./source-projection-replay-v07.fixtures.mjs";
import {renderFrozenDraft} from "./verify-source-projection-replay-v07.mjs";
import {mapNarrative} from "./prepare-terminal-report-review-v07.mjs";
const sha=value=>createHash("sha256").update(value).digest("hex");
const serial=value=>JSON.stringify(value,null,2)+"\n";
const clone=structuredClone;

function bundle(){
  const corpus=corpusFixture({semanticReviewFingerprint:()=>sha("fixed-synthetic-fingerprint")});
  const {plan,evidence,claims}=corpus.input,e=evidence[0],c=claims[0],r=c.semanticReview.citations[0];
  r.reason="Known-fallible reason: an unsupported automatic mechanism. Do not hide this.";
  r.limitations=["Original AI limitation may be wrong."];
  r.model="IDENTITY_LABEL_RETAINED";
  const summary={reviewer:"ai",protocolVersion:1,totalCitationUnits:1,reviewedCitationUnits:1,pendingCitationUnits:0,limitations:["Cache identity is not semantic accuracy."],audits:[{hypothesisId:c.hypothesisId,evidenceId:e.id,quote:c.citations[0].quote,originalStatement:c.statement,...Object.fromEntries(Object.entries(r).filter(([key])=>key!=="citationIndex"))}]};
  const evaluation={evaluationInputPolicy:INPUT_POLICY,sufficiency:"insufficient",opportunity:"uncertain",summary:"Context does not demonstrate demand.",hypotheses:[{hypothesisId:plan.hypotheses[0].id,status:"insufficient",supportingEvidenceIds:[],opposingEvidenceIds:[],rationale:"Only background material.",gaps:["Requires first-hand evidence."],citations:[],contextCitations:clone(c.citations)}],marketFindings:[{language:"en",summary:"Only English background was retained.",evidenceIds:[]}],conflicts:[],unknowns:["Payment is unverified."],nextActions:["Ask for direct user evidence."],needsUserEvidence:true,needsPublicEvidence:true,suggestedTasks:[],semanticReviewSummary:summary};
  const rendered=renderFrozenDraft(root,corpus,evaluation);
  return {corpus,evaluation,report:draftReport(rendered.report)};
}
function verifiedFixture(){
  const rootArtifactHashes=Object.fromEntries(["manifest.json","execution-exclusive.json","input.json","projection.json","execution-finished.json","child-closed.json","launch.json"].map(n=>[n,sha(n)]));
  const artifactHashes=Object.fromEntries(["research.db","report.md","stage-closure.json","evaluation.json","gaps.json","collection-disclosure.json","result.json"].map(n=>[n,sha(n)]));
  return {batch:BATCH,kind:KIND,status:"stage_completed_pending_independent_review",stageCompleted:true,researchCompleted:false,conclusionConfirmed:false,semanticAcceptance:false,scope:SCOPE,evaluationInputPolicy:INPUT_POLICY,
    manifestSha256:rootArtifactHashes["manifest.json"],executionExclusiveSha256:rootArtifactHashes["execution-exclusive.json"],inputSha256:rootArtifactHashes["input.json"],projectionSha256:rootArtifactHashes["projection.json"],finalDatabaseSha256:artifactHashes["research.db"],reportSha256:artifactHashes["report.md"],rootArtifactHashes,artifactHashes,needsPublicEvidence:true,
    checks:Object.fromEntries(["parentClosed","parentUnchanged","currentCacheFingerprints","inputAndRuntime","launchAuthority","freshDatabase","exactUsageIds","rawAndParsedRequestBytes","savedResponseReplay","draftFullReportRerender"].map(k=>[k,true]))};
}

test("closed stage is eligible but never becomes completed or approved research",()=>{assertVerifiedStage(verifiedFixture());const {packet,provenance}=buildStagePacket(bundle(),"a".repeat(24));assert.equal(packet.scope,REVIEW_SCOPE);assert.equal(packet.stage.humanConfirmations,0);assert.equal(packet.stage.researchCompleted,false);assert.equal(packet.stage.conclusionConfirmed,false);assert.equal(packet.stage.semanticAcceptance,false);assert.equal(packet.stage.needsPublicEvidence,true);assert.deepEqual(packet.instructions,REVIEW_INSTRUCTIONS);assert.equal(provenance.packetSha256,sha(serial(packet)));assert.equal(provenance.scopeAndInstructionsSha256,sha(JSON.stringify({scope:packet.scope,stage:packet.stage,instructions:packet.instructions})));});
for(const [name,mutate] of [
  ["active stage",v=>v.status="running"],
  ["failed stage",v=>v.status="failed_not_accepted"],
  ["complete research mislabel",v=>v.researchCompleted=true],
  ["confirmation mislabel",v=>v.conclusionConfirmed=true],
  ["quality mislabel",v=>v.semanticAcceptance=true],
  ["missing saved response replay",v=>delete v.checks.savedResponseReplay],
  ["no parent closure",v=>v.checks.parentClosed=false],
  ["missing artifact closure",v=>delete v.artifactHashes["stage-closure.json"]],
  ["wrong report hash",v=>v.reportSha256=sha("other")],
  ["wrong input protocol",v=>v.evaluationInputPolicy="old"],
])test(`gate rejects ${name} before reading any path`,async()=>{const v=verifiedFixture();mutate(v);assert.throws(()=>assertVerifiedStage(v));await assert.rejects(loadVerifiedInputs(v,"a-path-that-does-not-exist"),error=>error.code?.startsWith("STAGE_REVIEW_")===true);});

test("all original texts, literal quotes and report sections survive structural mapping",()=>{
  const input=bundle(),before=JSON.stringify(input),{packet,provenance}=buildStagePacket(input,"b".repeat(24));
  assert.equal(JSON.stringify(input),before);
  assert.equal(packet.evidence[0].text,input.corpus.input.evidence[0].text);
  assert.equal(packet.citations[0].quote,input.evaluation.hypotheses[0].contextCitations[0].quote);
  const maps={evidence:new Map(Object.entries(provenance.idMaps.evidence).map(([short,raw])=>[raw,short])),hypothesis:new Map(Object.entries(provenance.idMaps.hypothesis).map(([short,raw])=>[raw,short]))};
  assert.equal(packet.report,mapNarrative(input.report,maps,packet.citations.map(c=>c.quote)));
  assert.equal(packet.report.split("\n").length,input.report.split("\n").length);
  assert.ok(packet.report.includes("Collection disclosure"));assert.ok(packet.report.includes("未经用户确认"));assert.ok(packet.report.includes("IDENTITY_LABEL_RETAINED"));
  assert.equal(packet.blinding.narrativeAnonymityGuaranteed,false);assert.equal(packet.blinding.rawAIIdentityMetadataRetained,true);assert.equal(packet.blinding.machineIdentityFieldsRemoved,false);
});
test("all raw audit values are retained, including errors, model identity and cache metadata",()=>{
  const input=bundle(),{packet,provenance}=buildStagePacket(input),raw=input.corpus.input.claims[0],out=packet.aiAudit.claimReviews[0];
  assert.deepEqual(out.semanticReview,raw.semanticReview);assert.equal(out.originalUnverifiedStatement,raw.statement);assert.deepEqual(out.originalClaimLimitations,raw.limitations);
  const audit=input.evaluation.semanticReviewSummary.audits[0],exported=packet.aiAudit.summary.audits[0];
  for(const [key,value] of Object.entries(audit))if(!["hypothesisId","evidenceId"].includes(key))assert.deepEqual(exported[key],value);
  assert.equal(provenance.idMaps.evidence[exported.evidenceId],audit.evidenceId);assert.equal(provenance.idMaps.hypothesis[exported.hypothesisId],audit.hypothesisId);assert.equal(provenance.idMaps.claims[out.claimRef],raw.id);
  assert.ok(JSON.stringify(packet).includes("unsupported automatic mechanism"));assert.equal(packet.coverage.reviewedCitationUnits,1);assert.equal(packet.coverage.fullRawAIReviewValuesIncluded,true);
});
for(const [name,mutate] of [
  ["missing draft preamble",v=>v.report=v.report.split("---\n\n").at(-1)],
  ["pending audit unit",v=>v.evaluation.semanticReviewSummary.pendingCitationUnits=1],
  ["missing raw audit",v=>v.evaluation.semanticReviewSummary.audits=[]],
  ["altered audit quotation",v=>v.evaluation.semanticReviewSummary.audits[0].quote="Invented quote"],
  ["missing cached review",v=>v.corpus.input.claims[0].semanticReview.citations=[]],
  ["unknown audit evidence",v=>v.evaluation.semanticReviewSummary.audits[0].evidenceId="missing"],
])test(`builder rejects ${name}`,()=>{const v=bundle();mutate(v);assert.throws(()=>buildStagePacket(v));});

async function fixture(t){
  const temporary=await mkdtemp(path.join(os.tmpdir(),"source-projection-review-")),source=path.join(temporary,"source"),output=path.join(source,"output"),destination=path.join(temporary,"public"),privateDirectory=path.join(temporary,"private");await mkdir(output,{recursive:true});
  t.after(async()=>{const actual=await import("node:fs/promises").then(f=>f.realpath(temporary)),temp=await import("node:fs/promises").then(f=>f.realpath(os.tmpdir()));assert.equal(path.dirname(actual),temp);assert.ok(path.basename(actual).startsWith("source-projection-review-"));await rm(actual,{recursive:true,force:false,maxRetries:4,retryDelay:100});});
  const input=bundle(),verified=verifiedFixture();
  for(const name of Object.keys(verified.rootArtifactHashes)){const value=name==="input.json"?serial(input.corpus):serial({fixture:name});await writeFile(path.join(source,name),value,{flag:"wx"});verified.rootArtifactHashes[name]=sha(value);}
  for(const name of Object.keys(verified.artifactHashes)){const value=name==="report.md"?input.report:name==="evaluation.json"?serial(input.evaluation):serial({fixture:name});await writeFile(path.join(output,name),value,{flag:"wx"});verified.artifactHashes[name]=sha(value);}
  Object.assign(verified,{manifestSha256:verified.rootArtifactHashes["manifest.json"],executionExclusiveSha256:verified.rootArtifactHashes["execution-exclusive.json"],inputSha256:verified.rootArtifactHashes["input.json"],projectionSha256:verified.rootArtifactHashes["projection.json"],finalDatabaseSha256:verified.artifactHashes["research.db"],reportSha256:verified.artifactHashes["report.md"]});
  return {temporary,source,output,destination,privateDirectory,input,verified};
}
test("loads only hash-bound source artifacts and rechecks the complete output inventory",async t=>{const f=await fixture(t);const loaded=await loadVerifiedInputs(f.verified,f.source);assert.deepEqual(loaded,f.input);await recheckArtifacts(f.verified,f.source);await writeFile(path.join(f.output,"extra.json"),"{}");await assert.rejects(recheckArtifacts(f.verified,f.source),/STAGE_REVIEW_OUTPUT_INVENTORY_CHANGED/);});
test("changed input or raw report bytes fail closed",async t=>{const f=await fixture(t);await writeFile(path.join(f.output,"report.md"),f.input.report+" ");await assert.rejects(loadVerifiedInputs(f.verified,f.source),/STAGE_REVIEW_VERIFIED_ARTIFACT_CHANGED/);await writeFile(path.join(f.output,"report.md"),f.input.report);await writeFile(path.join(f.source,"input.json"),serial({...f.input.corpus,changed:true}));await assert.rejects(loadVerifiedInputs(f.verified,f.source),/STAGE_REVIEW_VERIFIED_ARTIFACT_CHANGED/);});
test("traversal keys and physically escaped artifacts cannot be read",async t=>{const f=await fixture(t);f.verified.rootArtifactHashes["../outside.json"]=sha("outside");await assert.rejects(recheckArtifacts(f.verified,f.source),/STAGE_REVIEW_ARTIFACT_PATH_INVALID/);});
test("write-once packet and private provenance are separate and hash all new stage instructions",async t=>{const f=await fixture(t),built=buildStagePacket(f.input,"c".repeat(24)),args={destination:f.destination,privateDirectory:f.privateDirectory,sourceDirectories:[f.source],...built};const result=await writePacketFiles(args);assert.equal(result.humanConfirmations,0);assert.deepEqual(await readdir(f.destination),[path.basename(result.packetPath)]);assert.notEqual(path.dirname(result.packetPath),path.dirname(result.provenancePath));assert.equal(sha(await readFile(result.packetPath)),built.provenance.packetSha256);assert.equal(JSON.parse(await readFile(result.provenancePath)).scopeAndInstructionsSha256,built.provenance.scopeAndInstructionsSha256);await assert.rejects(writePacketFiles(args),{code:"EEXIST"});});
test("post-hash instructions or scope changes reject before creating publication directories",async t=>{const f=await fixture(t),built=buildStagePacket(f.input);built.packet.instructions.push("Fake approval.");await assert.rejects(writePacketFiles({destination:f.destination,privateDirectory:f.privateDirectory,sourceDirectories:[f.source],...built}),/STAGE_REVIEW_PACKET_CHANGED_BEFORE_PUBLICATION/);await assert.rejects(readdir(f.destination),{code:"ENOENT"});});
test("public, private, parent and output source directories must not overlap",async t=>{const f=await fixture(t);for(const [a,b,sources] of [[f.source,f.privateDirectory,[f.source]],[f.destination,f.destination,[f.source]],[f.destination,path.join(f.destination,"private"),[f.source]],[f.destination,f.privateDirectory,[f.temporary]]])await assert.rejects(assertOutputDirectories(a,b,sources),/STAGE_REVIEW_DIRECTORY_OVERLAP/);});
test("junction aliases cannot place provenance inside the public packet directory",async t=>{const f=await fixture(t);await mkdir(f.destination);const alias=path.join(f.temporary,"public-alias");await symlink(f.destination,alias,process.platform==="win32"?"junction":"dir");await assert.rejects(assertOutputDirectories(f.destination,path.join(alias,"private"),[f.source]),/STAGE_REVIEW_DIRECTORY_OVERLAP/);await rm(alias);});
test("explicit CLI scope cannot select another batch or a run mode",()=>{assert.deepEqual(parseArguments(["--prepare",`--batch=${BATCH}`,"--destination=chosen"]),{destination:"chosen"});for(const args of [[],["--run",`--batch=${BATCH}`,"--destination=chosen"],["--prepare","--batch=other","--destination=chosen"],["--prepare",`--batch=${BATCH}`,"--destination="],["--prepare",`--batch=${BATCH}`,"--destination=chosen","--prepare"]])assert.throws(()=>parseArguments(args),/STAGE_REVIEW_ARGUMENTS_REJECTED/);});
