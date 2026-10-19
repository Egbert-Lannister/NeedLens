import test from "node:test";
import assert from "node:assert/strict";
import { REVIEW_KIND, assertUnexpandedPlan, assertScopeAuthorization, planReviewArguments } from "./baseline-plan-review-v07.mjs";
import { baselineArmArguments } from "./baseline-arm-runner-v07.mjs";
import { OWNER, SOURCES, objectiveFor, sha } from "./current-agent-acceptance-v07.mjs";
const plan = () => ({ objective: "Planner paraphrase of fixed research question", targetUsers: "Same fixed-case target audience", markets: [{ language: "zh", priority: 1 }, { language: "en", priority: 1 }], sourceIds: [...SOURCES], tasks: [{ sourceId: "github" }] });
const checkpoint = () => ({ caseId: "developer", engine: 2, owner: OWNER, runId: "run1", projectId: "project1", armManifestSha256: "a".repeat(64), databaseSha256: "b".repeat(64), runFileSha256: "c".repeat(64), planDataSha256: "d".repeat(64), sourceMetricsSha256: "e".repeat(64), sourceResultSha256: "f".repeat(64), planId: "plan1", planVersion: 1, revision: 1, sourceExecution: "execution", closedAt: "2026-10-04T16:00:00Z", plan: plan(), fixtureObjectiveSha256: sha(objectiveFor("developer")) });
const review = () => ({ ...checkpoint(), plan: undefined, kind: REVIEW_KIND, actor: "root_engineering_operator", confirmedSemanticallySameScope: true, noTargetMarketSourceExpansion: true, humanQualityAcceptance: false, rationale: "Engineering operator checked original wording and fixed case: semantic scope is unchanged.", reviewedAt: "2026-10-04T17:00:00Z" });
test("explicit semantic attestation binds the unchanged original plan and every closed checkpoint identity", () => {
  assert.doesNotThrow(() => assertScopeAuthorization(review(), checkpoint()));
  for (const field of ["caseId", "runId", "projectId", "armManifestSha256", "databaseSha256", "runFileSha256", "planDataSha256", "planId", "planVersion", "revision", "sourceExecution", "sourceMetricsSha256", "sourceResultSha256"]) {
    assert.throws(() => assertScopeAuthorization({ ...review(), [field]: "changed" }, checkpoint()), /PLAN_REVIEW_BOUND_CHECKPOINT_CHANGED/);
  }
  for (const changed of [{ actor: "model" }, { confirmedSemanticallySameScope: false }, { noTargetMarketSourceExpansion: false }, { humanQualityAcceptance: true }, { rationale: "yes" }, { reviewedAt: "2026-10-04T15:00:00Z" }, { owner: "other" }]) assert.throws(() => assertScopeAuthorization({ ...review(), ...changed }, checkpoint()));
  assert.doesNotThrow(() => assertScopeAuthorization({ ...review(), engine: 3 }, { ...checkpoint(), engine: 3 }));
  assert.throws(() => assertScopeAuthorization({ ...review(), engine: 3 }, checkpoint()), /PLAN_REVIEW_BOUND_CHECKPOINT_CHANGED/);
});
test("semantic review cannot authorize source, language, region, priority or task-source expansion", () => {
  assert.doesNotThrow(() => assertUnexpandedPlan(plan()));
  for (const changed of [
    { markets: [{ language: "en", priority: 1 }] },
    { markets: [{ language: "zh", priority: 2 }, { language: "en", priority: 1 }] },
    { markets: [{ language: "zh", priority: 1, region: "CN" }, { language: "en", priority: 1 }] },
    { sourceIds: [...SOURCES, "linkedin"] }, { sourceIds: [] }, { tasks: [{ sourceId: "linkedin" }] },
  ]) assert.throws(() => assertUnexpandedPlan({ ...plan(), ...changed }));
});
test("recording review is a separately explicit non-executing action with four hash pins", () => {
  const args = ["--record-plan-review", "--approve-same-scope", "--batch=fresh-comparison-20261004-r1", "--case=developer", "--reason=Reviewed native planner paraphrase; same audience and research question.", ...["arm", "db", "run", "plan"].map(k => "--expected-" + k + "-sha256=" + "a".repeat(64))];
  assert.equal(planReviewArguments(args).sourceExecution, "execution");
  for (const altered of [args.filter(a => a !== "--approve-same-scope"), args.filter(a => !a.startsWith("--expected-db-")), [...args, "--execute-authorized"], args.map(a => a.startsWith("--reason=") ? "--reason=yes" : a)]) assert.throws(() => planReviewArguments(altered));
});
test("inspection never doubles as approval and requires a reviewed arm identity", () => {
  const args = ["--inspect-plan-review", "--batch=fresh-comparison-20261004-r1", "--case=developer", "--expected-arm-sha256=" + "a".repeat(64)];
  assert.equal(planReviewArguments(args).mode, "inspect");
  assert.equal(planReviewArguments([...args, "--engine=3"]).engine, 3);
  assert.throws(() => planReviewArguments([...args, "--engine=1"]));
  for (const altered of [[...args, "--approve-same-scope"], [...args, "--record-plan-review"], args.filter(a => !a.startsWith("--expected-arm-"))]) assert.throws(() => planReviewArguments(altered));
});
test("only engine2 accepts separately pinned reviewed-plan continuation; fresh execute cannot silently become resume", () => {
  const args = ["--resume-reviewed-plan", "--execute-authorized", "--batch=fresh-comparison-20261004-r1", "--case=developer", "--engine=2", "--expected-arm-sha256=" + "a".repeat(64), "--review=operator-reviews/review-test.json", "--expected-review-sha256=" + "b".repeat(64)];
  assert.equal(baselineArmArguments(args).mode, "resume_plan");
  for (const altered of [args.filter(a => a !== "--execute-authorized"), args.filter(a => !a.startsWith("--expected-review-")), args.map(a => a === "--engine=2" ? "--engine=1" : a), args.map(a => a.startsWith("--review=") ? "--review=../outside.json" : a), args.map(a => a === "--resume-reviewed-plan" ? "--execute-arm" : a)]) assert.throws(() => baselineArmArguments(altered));
});
