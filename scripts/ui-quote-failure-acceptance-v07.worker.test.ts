// Synthetic fixture preparation ONLY. No network/model call and no retry command.
import {it,expect} from "vitest";
import assert from "node:assert/strict";
import path from "node:path";
import {writeFileSync,lstatSync,realpathSync} from "node:fs";
import {createHash} from "node:crypto";
import type {EvidenceInput,ResearchPlan,ResearchEvaluation} from "../src/lib/research/types";
import {prisma} from "../src/lib/db";
import {evidenceIdentity,readEvidence} from "../src/lib/research/evidence";
import {mergeClaim} from "../src/lib/research/v3/claims";
import {fixtureReviewedClaims} from "../src/lib/research/v3/semantic-review.fixtures";
import {semanticReviewSummary} from "../src/lib/research/v3/semantic-review";
import {selectQuoteFidelityBatch,quoteFidelityPayload} from "../src/lib/research/v3/quote-fidelity";
import {recordQuoteFidelityBatchFailure} from "../src/lib/research/v3/quote-fidelity-failure";
import {ResearchModelError} from "../src/lib/research/model";
import {getResearchInsights} from "../src/lib/research/v3/revisions";

it.skipIf(process.env.V07_UI_QUOTE_PREPARE!=="1")("prepares synthetic failure via production recorder, never invokes retry",async()=>{
  const folder=path.resolve("prisma/backups/verification-v07-ui-quote-failure-20261004-r1"),database=path.join(folder,"ui.db");
  assert.equal(process.env.DATABASE_URL,`file:${database.replaceAll("\\","/")}`);assert.equal(process.env.V07_UI_FIXTURE_FOLDER,folder);assert.equal(process.env.N2C_FIXTURE_LOOPBACK_ONLY,"1");assert(!lstatSync(database).isSymbolicLink());assert.equal(realpathSync(folder),folder);
  for(const [key,value] of Object.entries(process.env))if(/API_KEY|ACCESS_TOKEN|COOKIE|SIDECAR_TOKEN|GITHUB_TOKEN|SECRET$/.test(key)&&key!=="NEXTAUTH_SECRET")assert(!value,`Unexpected credential: ${key}`);
  const owner="v07-ui-owner",projectId="ui-quote-failure-project",runId="ui-quote-failure-run",scope={runId,revision:1};
  const plan:ResearchPlan={objective:"[Synthetic quote failure] Verify UI retry revision only",targetUsers:"Synthetic test operator, not real study participants",markets:[{language:"en",priority:1}],hypotheses:[{id:"h1",question:"Can this synthetic citation remain unknown after a technical check failure?",importance:"core",requiresDirectFeedback:false}],sourceIds:["manual"],tasks:[],assumptions:["Engineering fixture only; no model, external source or real conclusion."]};
  const text="[Synthetic quote failure] This material was authored only for a local UI test. It is not evidence of demand, payment or user behavior.";
  const input:EvidenceInput={sourceId:"manual",externalId:"synthetic-ui-quote-failure",url:"manual:synthetic-ui-quote-failure",title:"[Synthetic] Not a collected source",text,kind:"manual",language:"en",retrievedAt:"2026-10-04T00:00:00.000Z",method:"engineering_fixture",completeness:"full",metadata:{synthetic:true,private:true,neverCollected:true,languageVerified:true,paymentVerified:false}};
  try{
    expect(await prisma.user.count()).toBe(1);expect((await prisma.user.findUniqueOrThrow({where:{id:owner}})).email).toBe("v07-ui@example.invalid");
    await prisma.$transaction(async tx=>{
      await tx.project.create({data:{id:projectId,userId:owner,title:"[Synthetic] Technical quote-check retry",ideaDescription:plan.objective,targetUsers:plan.targetUsers}});
      await tx.validationRun.create({data:{id:runId,projectId,objective:plan.objective,engineVersion:3,serverAdvance:false,status:"completed",currentStage:"complete",approvalStatus:"approved",createdAt:new Date("2026-10-03T23:58:00Z"),startedAt:new Date("2026-10-03T23:59:00Z"),completedAt:new Date("2026-10-04T00:00:00Z"),researchState:JSON.stringify({revision:1,inputKind:"question",markets:plan.markets,sourceIds:plan.sourceIds,answers:{},messages:[],questions:[],planVersion:1,round:1,noProgressRounds:0,lastEvidenceCount:1,stopReason:"user_evidence_required",sourceStatuses:[],snapshotId:"ui-quote-failure-snapshot"})}});
      await tx.researchPlan.create({data:{...scope,version:1,data:JSON.stringify(plan),approvedAt:new Date("2026-10-03T23:59:00Z")}});
      const row=await tx.researchEvidence.create({data:{id:"ui-quote-failure-evidence",...scope,...evidenceIdentity(input),sourceId:input.sourceId,kind:input.kind,url:input.url,data:JSON.stringify(input),hypothesisIds:'["h1"]'}});
      const evidence=readEvidence([row]),claim=mergeClaim(undefined,{id:"ui-quote-failure-claim",hypothesisId:"h1",language:"en",semanticKey:"synthetic-only",statement:text,stance:"context",citations:[{evidenceId:row.id,quote:text}],evidenceIds:[row.id],independentKeys:[row.independentKey],limitations:["Synthetic engineering fixture; not a real review"],relation:"new"});
      const claims=fixtureReviewedClaims({plan,evidence,claims:[claim]}).map(c=>({...c,quoteFidelityChecks:[]})),reviewInput={plan,evidence,claims,reviewScope:scope};
      const batch=selectQuoteFidelityBatch(reviewInput);expect(batch).toHaveLength(1);
      const attempts=[1,2].map(i=>({finishReason:"stop",failureKind:"schema" as const,outputTokens:0,outputCharacters:0,responseSha256:createHash("sha256").update(`SYNTHETIC_NO_RESPONSE_${i}`).digest("hex")}));
      const error=new ResearchModelError("Synthetic test metadata only; no actual model requests","INVALID_MODEL_OUTPUT",{attempts});
      const failed=recordQuoteFidelityBatchFailure({claims,scope,batch,payload:quoteFidelityPayload(reviewInput,batch),error});expect(failed?.technicalFailedUnits).toBe(1);assert(failed);
      const stored=failed.claims[0];await tx.researchClaimV3.create({data:{id:claim.id,...scope,hypothesisId:"h1",language:"en",semanticKey:stored.storageKey!,statement:stored.statement,data:JSON.stringify(stored)}});
      const summary=semanticReviewSummary({...reviewInput,claims:failed.claims});expect(summary.quoteFidelity).toMatchObject({technicalFailed:1,pending:0,passed:0});
      const evaluation:ResearchEvaluation={hypotheses:[{hypothesisId:"h1",status:"insufficient",supportingEvidenceIds:[],opposingEvidenceIds:[],citations:[],rationale:"Synthetic technical failure is not a semantic verdict. This hypothesis remains unknown.",gaps:["Synthetic technical check is unresolved"]}],sufficiency:"insufficient",opportunity:"uncertain",summary:"Synthetic engineering fixture, not a real research result",marketFindings:[],conflicts:[],unknowns:["No real study was conducted"],nextActions:["Use the local UI new-version retry button only"],needsUserEvidence:true,suggestedTasks:[],semanticReviewSummary:summary};
      await tx.researchEvaluation.create({data:{...scope,round:1,newEvidenceCount:0,data:JSON.stringify(evaluation)}});
      const report="# Synthetic engineering fixture\n\nNo model request, real source, participant, or semantic acceptance. Technical failure leaves the question unknown.";
      await tx.researchSnapshot.create({data:{id:"ui-quote-failure-snapshot",...scope,plan:JSON.stringify(plan),evidence:JSON.stringify(evidence),evaluation:JSON.stringify(evaluation),report,artifacts:JSON.stringify({report,actionPlan:"Click retry in UI; do not Continue model execution"}),approvedAt:new Date("2026-10-04T00:00:00Z")}});
    });
    const insights=await getResearchInsights(owner,runId,projectId);expect(insights.revision).toBe(1);expect(insights.semanticReviewSummary?.quoteFidelity).toMatchObject({technicalFailed:1,pending:0,passed:0});expect(await prisma.researchUsage.count({where:{runId}})).toBe(0);
    writeFileSync(path.join(folder,"prepare-proof.json"),JSON.stringify({syntheticOnly:true,realModelCalls:0,productionRead:"getResearchInsights",insights:{revision:insights.revision,quoteFidelity:insights.semanticReviewSummary?.quoteFidelity},observedAt:new Date().toISOString()},null,2)+"\n",{flag:"wx"});
  }finally{await prisma.$disconnect();}
});
