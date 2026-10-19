import test from "node:test";
import assert from "node:assert/strict";
import { BATCH } from "./summarize-policy-transition-v07.mjs";
import { sha } from "./continue-benchmark-v07.mjs";
import { home } from "./continue-benchmark-v07.mjs";
import { assertSeparateReviewDirectories } from "./prepare-terminal-report-review-v07.mjs";
import { mkdtemp,mkdir,realpath,symlink,unlink,rm } from "node:fs/promises";
import path from "node:path";
import { parseArguments,validateExportSummary,validateBoundSnapshot } from "./prepare-policy-terminal-review-v07.mjs";

const flags=["closedChildVerified","runtimeAndParentsVerified","authorityVerified","originalAndFinalHistoryVerified","finalDatabaseVerified","policyInvalidationVerified","fullLedgerReplayVerified","requestProofsVerified","usageIdPartitionVerified","artifactHashesVerified"];
function fixture(){
  const snapshot={id:"snapshot",revision:1,approvedAt:123,plan:JSON.stringify({objective:"question"}),evaluation:JSON.stringify({sufficiency:"insufficient"}),evidence:JSON.stringify([{id:"original",text:"完整原文"}]),report:"# 未验证报告\n真实原文不得改写。"};
  snapshot.artifacts=JSON.stringify({mode:"report",report:snapshot.report});
  const summary={batch:BATCH,status:"terminal_verified_accounting",terminal:true,accepted:false,semanticAcceptance:false,fairSameConfigurationComparison:false,integrity:Object.fromEntries(flags.map(k=>[k,true])),audit:{historicalArchivedUnits:127,sourcePolicyNotReusable:true,semanticAcceptance:false},reviewCoverage:{initialNewPolicyCacheUnits:0,oldPolicyCacheReused:0},outcome:"completed_pending_semantic_review",childExitCode:0,report:{reportPresent:true,snapshotConfirmedByTestOperator:true,reportSha256:sha(snapshot.report),snapshotBinding:{snapshotId:snapshot.id,planSha256:sha(snapshot.plan),evaluationSha256:sha(snapshot.evaluation),evidenceSha256:sha(snapshot.evidence)}}};
  return {snapshot,summary};
}
test("only an explicit registered batch and destination are accepted",()=>{
  assert.deepEqual(parseArguments([`--batch=${BATCH}`,"--destination=approved-dir"]),{destination:"approved-dir"});
  for(const args of [[],[`--batch=${BATCH}`],["--batch=other","--destination=x"],[`--batch=${BATCH}`,"--destination="],[`--batch=${BATCH}`,"--destination=x","--write"]])assert.throws(()=>parseArguments(args));
});
test("verified completed report exports original content without granting acceptance",()=>{
  const {snapshot,summary}=fixture();validateExportSummary(summary);
  assert.deepEqual(validateBoundSnapshot(snapshot,summary),{plan:JSON.parse(snapshot.plan),evaluation:JSON.parse(snapshot.evaluation),evidence:JSON.parse(snapshot.evidence),report:snapshot.report});
  assert.equal(summary.accepted,false);
});
for(const [name,mutate]of [
  ["unverified snapshot",s=>{s.status="snapshot_unverified";}],
  ["failed outcome",s=>{s.outcome="failed_not_accepted";}],
  ["nonzero child",s=>{s.childExitCode=1;}],
  ["missing integrity flag",s=>{s.integrity.fullLedgerReplayVerified=false;}],
  ["unconfirmed report",s=>{s.report.snapshotConfirmedByTestOperator=false;}],
  ["semantic acceptance claim",s=>{s.semanticAcceptance=true;}],
])test(`rejects ${name}`,()=>{const {summary}=fixture();mutate(summary);assert.throws(()=>validateExportSummary(summary));});
for(const [name,mutate]of [
  ["another snapshot",s=>{s.id="different";}],
  ["another revision",s=>{s.revision=2;}],
  ["unapproved snapshot",s=>{s.approvedAt=null;}],
  ["changed plan",s=>{s.plan=JSON.stringify({objective:"other"});}],
  ["changed evaluation",s=>{s.evaluation=JSON.stringify({sufficiency:"sufficient"});}],
  ["changed original",s=>{s.evidence=JSON.stringify([{id:"original",text:"修改原文"}]);}],
  ["rewritten report",s=>{s.report+=" invented";}],
  ["non-report artifacts",s=>{s.artifacts=JSON.stringify({mode:"mvp",report:s.report,prd:"unapproved"});}],
  ["different artifact report",s=>{s.artifacts=JSON.stringify({mode:"report",report:"other"});}],
])test(`rejects ${name}`,()=>{const {snapshot,summary}=fixture();mutate(snapshot);assert.throws(()=>validateBoundSnapshot(snapshot,summary));});

test("a directory alias cannot co-locate a review packet with its private map",async()=>{
  const base=await mkdtemp(path.join(home,".policy-review-alias-test-")),privateDir=path.join(base,"private"),publicDir=path.join(base,"public"),alias=path.join(base,"alias");let linkCreated=false;
  try{
    await mkdir(privateDir);await mkdir(publicDir);
    await assertSeparateReviewDirectories(publicDir,privateDir);
    await assert.rejects(()=>assertSeparateReviewDirectories(base,privateDir),/PROVENANCE_MUST_BE_OUTSIDE_BLIND_DIRECTORY/);
    await symlink(privateDir,alias,process.platform==="win32"?"junction":"dir");linkCreated=true;
    await assert.rejects(()=>assertSeparateReviewDirectories(alias,privateDir),/PROVENANCE_MUST_BE_OUTSIDE_BLIND_DIRECTORY/);
  }finally{
    // Only this newly-created test directory can be removed. Unlink the alias
    // first, and resolve/check the target before any recursive cleanup.
    if(linkCreated)await unlink(alias);
    const actual=await realpath(base),parent=await realpath(home);
    assert.equal(path.dirname(actual),parent);assert.ok(path.basename(actual).startsWith(".policy-review-alias-test-"));
    await rm(actual,{recursive:true,force:true});
  }
});
