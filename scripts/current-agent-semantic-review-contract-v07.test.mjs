/** Pure synthetic fixtures only. No external request or real model review. */
import test from "node:test";
import assert from "node:assert/strict";
import {buildIndependentReviewUnits,validateIndependentUnitReview} from "./current-agent-semantic-review-contract-v07.mjs";

const make=()=>({objective:"Is developer workflow friction recurrent?",audience:"Developers",plan:{targetUsers:"Maintainers of small open-source projects",markets:[{language:"en",priority:1}],hypotheses:[{id:"h-fixture",question:"What friction exists?",importance:"core"}],assumptions:[]},report:"# Fixture report\n\nOne report of friction [evidence:original-fixture]. Payment remains unknown.",evaluation:{hypotheses:[{hypothesisId:"h-fixture",status:"insufficient",rationale:"One public report",gaps:["No payment proof"],supportingEvidenceIds:["original-fixture"],opposingEvidenceIds:[],citations:[{evidenceId:"original-fixture",quote:"Repeated friction"}]}],sufficiency:"insufficient",opportunity:"uncertain",summary:"No population inference",marketFindings:[],conflicts:[],unknowns:[],nextActions:[]},evidence:[{id:"original-fixture",sourceId:"github",url:"https://github.com/example/project/issues/1",text:"Repeated friction in a specific developer workflow.",kind:"discussion",language:"en",method:"official_api",completeness:"full",independentKey:"one",hypothesisIds:["h-fixture"]}]});
const appendixMarker="## AI 论断核验记录 / AI interpretation review (not human verification)";
const appendVerifiedAppendix=packet=>{packet.evaluation.semanticReviewSummary={reviewedCitationUnits:1,totalCitationUnits:1,pendingCitationUnits:0,audits:[]};packet.report+=`\n\n${appendixMarker}\n\n已生成 AI 审核 1 / 1 项引用单元；待审核 0 项。\nExcluded fixture appendix`;return packet;};
const pass=unit=>({status:"pass",summary:"No issue in this partial synthetic unit.",findings:[],coverage:{passageRefs:Object.keys(unit.registry),limitations:[]}});

test("variable corpus and hypothesis counts create bounded partial units without changing inputs",()=>{
  const packet=make(),before=JSON.stringify(packet),built=buildIndependentReviewUnits(packet);
  assert.equal(built.manifest.sourceOriginalCount,1);assert.equal(built.units.length,2);assert.equal(JSON.stringify(packet),before);
  assert.ok(built.units.every(unit=>unit.bytes.length<=96_000));
  assert.ok(built.units.every(unit=>JSON.parse(unit.bytes).model==="gpt-6-luna"));
  assert.ok(JSON.parse(built.units[0].bytes).messages[0].content.includes("JSON"));
  assert.equal(built.manifest.qualityAcceptance,false);
});
test("long originals retain every character through exact overlapping registered spans",()=>{
  const packet=make();packet.evidence[0].text+="中英😀".repeat(5000);
  const {units}=buildIndependentReviewUnits(packet),parts=units.filter(unit=>unit.context.kind==="material_census").flatMap(unit=>Object.values(unit.registry));
  let cursor=0,recovered="";
  for(const p of parts){assert.equal(packet.evidence[0].text.slice(p.start,p.end),p.text);assert.ok(p.start<=cursor);recovered+=p.text.slice(cursor-p.start);cursor=p.end;}
  assert.equal(recovered,packet.evidence[0].text);assert.equal(cursor,packet.evidence[0].text.length);
  assert.ok(parts.every(p=>!/[\uDC00-\uDFFF]/.test(p.text[0])));
});
test("appendix exclusion is explicit, not mistaken for full report coverage",()=>{
  const packet=appendVerifiedAppendix(make());
  const built=buildIndependentReviewUnits(packet);assert.equal(built.manifest.reportAppendixExcluded,true);
  assert.ok(built.units.every(unit=>!unit.bytes.includes(Buffer.from("Excluded fixture appendix"))));
});
test("ambiguous, quoted, missing or forged appendix boundaries never silently truncate the report",()=>{
  const duplicate=appendVerifiedAppendix(make());duplicate.report=`${duplicate.report}\n${appendixMarker}\n`;assert.throws(()=>buildIndependentReviewUnits(duplicate),/BOUNDARY_AMBIGUOUS/);
  const quoted=make();quoted.report+=`\n> ${appendixMarker}\nA decisive counterexample follows.`;assert.throws(()=>buildIndependentReviewUnits(quoted),/BOUNDARY_AMBIGUOUS/);
  const forged=make();forged.report+=`\n${appendixMarker}\nFake appendix`;assert.throws(()=>buildIndependentReviewUnits(forged),/BOUNDARY_UNVERIFIED/);
  const missing=appendVerifiedAppendix(make());missing.report="The appendix heading was lost.";assert.throws(()=>buildIndependentReviewUnits(missing),/BOUNDARY_MISSING/);
  const collision=appendVerifiedAppendix(make());collision.evidence[0].text+=`\n${appendixMarker}\n`;assert.throws(()=>buildIndependentReviewUnits(collision),/SOURCE_MARKER_COLLISION/);
  const incorrectCounts=appendVerifiedAppendix(make());incorrectCounts.evaluation.semanticReviewSummary.totalCitationUnits=2;assert.throws(()=>buildIndependentReviewUnits(incorrectCounts),/BOUNDARY_UNVERIFIED/);
});
test("every unit carries the actual plan audience and explicitly background-only citation use",()=>{
  const packet=make();packet.evaluation.hypotheses[0].contextCitations=[{evidenceId:packet.evidence[0].id,quote:"specific developer workflow"}];
  const built=buildIndependentReviewUnits(packet);
  for(const unit of built.units){assert.equal(unit.context.audience,"Developers");assert.equal(unit.context.targetUsers,packet.plan.targetUsers);assert.deepEqual(unit.context.conclusion.hypotheses[0].contextCitations,[{evidenceId:"original-fixture",quote:"specific developer workflow",usage:"background_only_not_support_or_opposition"}]);}
  delete packet.plan.targetUsers;assert.throws(()=>buildIndependentReviewUnits(packet),/TARGET_USERS_REQUIRED/);
});
test("unknown references and non-exact original quotations fail before any request",()=>{
  const packet=make();packet.report+=" [evidence:not-present]";assert.throws(()=>buildIndependentReviewUnits(packet),/UNKNOWN_REPORT_REFERENCE/);
  const changed=make();changed.evaluation.hypotheses[0].citations[0].quote="fabricated";assert.throws(()=>buildIndependentReviewUnits(changed),/ORIGINAL_CITATION_MISMATCH/);
});
test("private, imported and local-network materials are not eligible",()=>{
  for(const change of [{kind:"manual"},{kind:"survey"},{method:"private_interview"},{metadata:{requiresPrivateAuthorization:true}},{url:"http://127.0.0.1/private"},{url:"http://[::1]/private"}]){
    const packet=make();Object.assign(packet.evidence[0],change);assert.throws(()=>buildIndependentReviewUnits(packet),/PRIVATE_OR_INVALID|NONPUBLIC/);
  }
});
test("a request-byte guard never silently truncates scope or sources",()=>assert.throws(()=>buildIndependentReviewUnits(make(),{maxRequestBytes:1000}),/NO_TRUNCATION/));
test("valid structure and exact backfill never certify semantic or human acceptance",()=>{
  const unit=buildIndependentReviewUnits(make()).units[0],value=pass(unit),out=validateIndependentUnitReview(value,unit);
  assert.equal(out.qualityAcceptance,false);assert.equal(out.humanReview,"not_performed");assert.equal(out.coverageSelfReported,true);assert.equal(out.unitScope,"partial");
});
test("findings retain server-registered exact original passages",()=>{
  const unit=buildIndependentReviewUnits(make()).units[0],value=pass(unit);value.status="needs_revision";
  value.findings=[{kind:"generalization",hypothesisIds:["h-fixture"],passageRefs:["e0_0"],explanation:"A single expression cannot establish prevalence."}];
  const out=validateIndependentUnitReview(value,unit);assert.equal(out.findings[0].quotes[0].text,make().evidence[0].text);
});
test("foreign refs, hypotheses, incomplete coverage and false pass are rejected",()=>{
  const unit=buildIndependentReviewUnits(make()).units[0];
  const bad=pass(unit);bad.coverage.passageRefs=[];assert.throws(()=>validateIndependentUnitReview(bad,unit),/COVERAGE/);
  for(const [hypothesis,ref] of [["foreign","e0_0"],["h-fixture","foreign"]]){
    const value=pass(unit);value.status="needs_revision";value.findings=[{kind:"context",hypothesisIds:[hypothesis],passageRefs:[ref],explanation:"Unknown context"}];assert.throws(()=>validateIndependentUnitReview(value,unit),/OUT_OF_SCOPE/);
  }
  const limited=pass(unit);limited.coverage.limitations=["Partial context"];assert.throws(()=>validateIndependentUnitReview(limited,unit),/INCONSISTENT/);
});
test("insufficient evidence can legitimately pass unit review; empty material census still declares no originals",()=>{
  const packet=make();packet.evidence=[];packet.report="No usable originals. Payment and pain remain unknown.";packet.evaluation.hypotheses[0].citations=[];packet.evaluation.hypotheses[0].supportingEvidenceIds=[];
  const {units,manifest}=buildIndependentReviewUnits(packet);assert.equal(manifest.sourceOriginalCount,0);assert.deepEqual(Object.keys(units[0].registry),[]);
  assert.equal(validateIndependentUnitReview(pass(units[0]),units[0]).status,"pass");
});
test("identical short reviews retain separate product and repository identity hints",()=>{
  const packet=make();packet.evidence[0].title="App A";packet.evidence[0].parentId="app:a";packet.evidence[0].metadata={app_id:"a",country:"us",marketVerified:true};
  packet.evidence.push({...packet.evidence[0],id:"second-product",title:"App B",url:"https://github.com/example/other/issues/1",parentId:"app:b",metadata:{app_id:"b",country:"us",marketVerified:true}});
  const originals=buildIndependentReviewUnits(packet).units.filter(u=>u.context.kind==="material_census").flatMap(u=>u.context.passages);
  assert.equal(originals.length,2);assert.equal(originals[0].text,originals[1].text);assert.notEqual(originals[0].evidenceId,originals[1].evidenceId);
  assert.deepEqual(originals.map(p=>[p.title,p.parentId,p.sourceIdentityHints.app_id]),[["App A","app:a","a"],["App B","app:b","b"]]);
});
