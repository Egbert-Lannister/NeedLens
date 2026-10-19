import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { assertV3ConfigurationDelta, assertV3VerificationSeal, assertV3VerificationRecord, assertV3PlanArm, v3RuntimeArguments, isolatedNextConfig, SECURITY_DELTA, TESTED_CANDIDATE } from "./comparison-v3-runtime-v07.mjs";
import { ROOT, sha } from "./current-agent-acceptance-v07.mjs";
import { ACCESS_PROFILE, PLAN_KIND, comparisonArms } from "./prepare-baseline-comparison-v07.mjs";
const json = async file => JSON.parse(await readFile(file, "utf8"));
const config = async () => ({ originalPackage: await json(path.join(ROOT, "package.json")), originalLock: await json(path.join(ROOT, "package-lock.json")), candidatePackage: await json(path.join(ROOT, TESTED_CANDIDATE, "package.json")), candidateLock: await json(path.join(ROOT, TESTED_CANDIDATE, "package-lock.json")) });
test("actual reviewed QA candidate differs only in the two manifest fields and exact three lock entries", async () => {
  const c = await config(), before = JSON.stringify(c);
  assert.deepEqual(assertV3ConfigurationDelta(c.originalPackage, c.originalLock, c.candidatePackage, c.candidateLock, SECURITY_DELTA).changedLockEntries, ["", "node_modules/deepmerge-ts", "node_modules/undici"]);
  assert.equal(JSON.stringify(c), before);
  assert.doesNotThrow(() => assertV3ConfigurationDelta(c.originalPackage, c.originalLock, c.originalPackage, c.originalLock, "unchanged"));
});
test("security contract rejects arbitrary upgrade, integrity, metadata and root-input drift", async () => {
  const c = await config();
  for (const alter of [
    x => x.candidatePackage.scripts.build = "other command",
    x => x.candidatePackage.overrides["deepmerge-ts"] = "8.0.2",
    x => x.candidatePackage.dependencies.next = "16.0.0",
    x => x.candidateLock.packages["node_modules/undici"].integrity = "invented",
    x => x.candidateLock.packages["node_modules/undici"].resolved = "https://other.invalid/package",
    x => x.candidateLock.packages["node_modules/deepmerge-ts"].hasInstallScript = true,
    x => x.candidateLock.packages["node_modules/@prisma/config"].version = "6.20.0",
    x => x.candidateLock.packages["node_modules/next"].version = "16.0.0",
    x => x.originalPackage.dependencies.undici = "7.30.0",
  ]) { const changed = structuredClone(c); alter(changed); assert.throws(() => assertV3ConfigurationDelta(changed.originalPackage, changed.originalLock, changed.candidatePackage, changed.candidateLock, SECURITY_DELTA)); }
  assert.throws(() => assertV3ConfigurationDelta(c.originalPackage, c.originalLock, c.candidatePackage, c.candidateLock, "unchanged"));
});
test("freeze CLI has separate source/root-input/candidate-output pins and cannot install, prepare or execute", () => {
  const args = ["--freeze-v3-runtime", "--batch=fresh-comparison-20261004-r1", "--configuration=" + SECURITY_DELTA, "--isolated-build-tracing=runtime-root", ...["plan", "source", "root-package", "root-lock", "candidate-package", "candidate-lock", "root-next-config", "candidate-next-config"].map(k => "--expected-" + k + "-sha256=" + "a".repeat(64))];
  assert.equal(v3RuntimeArguments(args).mode, SECURITY_DELTA);
  for (const altered of [args.filter(a => !a.startsWith("--expected-root-package-")), args.filter(a => !a.startsWith("--expected-candidate-lock-")), [...args, "--execute-authorized"], [...args, "--install-v3-runtime"], args.map(a => a.startsWith("--batch=") ? "--batch=current-production-20261004-r5" : a)]) assert.throws(() => v3RuntimeArguments(altered));
});
test("v3 fresh arm cannot borrow a prior-history run or widen the fixed access contract", () => {
  const plan = { kind: PLAN_KIND, batch: "fresh-comparison-20261004-r1", fairness: { completedArms: 0, priorR5R6Included: false }, accessProfile: ACCESS_PROFILE, accessProfileSha256: sha(JSON.stringify(ACCESS_PROFILE)), arms: comparisonArms() }, options = { caseId: "consumer", batch: plan.batch };
  assert.equal(assertV3PlanArm(plan, options).engine, 3);
  for (const changed of [{ ...plan, fairness: { ...plan.fairness, priorR5R6Included: true } }, { ...plan, arms: plan.arms.map(a => ({ ...a, resumedHistoryAllowed: true })) }, { ...plan, accessProfile: { ...ACCESS_PROFILE, browserSidecar: true } }]) assert.throws(() => assertV3PlanArm(changed, options));
});
test("runtime seal requires independent identity plus all real verification records, never offline install claims", () => {
  const expected = { runtimeManifestSha256: "a".repeat(64), sourceSha256: "b".repeat(64), packageSha256: "c".repeat(64), lockSha256: "d".repeat(64) };
  const checks = Object.fromEntries(["ownNpmCi", "prismaEngines", "ownPrismaGenerated", "onlineProductionAudit", "nativeGuardSmoke", "typecheck", "regression", "build"].map(name => [name, { passed: true, record: name + ".json", recordSha256: "e".repeat(64) }]));
  const seal = { ...expected, kind: "independent_v3_runtime_verified_v1", rootDependenciesUsed: false, databaseMaterialCopied: false, checks, dependenciesIdentitySha256: "f".repeat(64), networkResearchCalls: 0, qualityAcceptance: false };
  assert.doesNotThrow(() => assertV3VerificationSeal(seal, expected));
  for (const changed of [{ rootDependenciesUsed: true }, { lockSha256: "e".repeat(64) }, { qualityAcceptance: true }, { checks: { ...checks, ownNpmCi: { ...checks.ownNpmCi, passed: false } } }, { checks: { ...checks, build: { ...checks.build, record: "../other.json" } } }]) assert.throws(() => assertV3VerificationSeal({ ...seal, ...changed }, expected));
});
test("isolated tracing is a separately selected exact one-line transformation, never copied QA config", async () => {
  const source = await readFile(path.join(ROOT, "next.config.ts"), "utf8"), candidate = isolatedNextConfig(source, "runtime-root");
  assert.equal(candidate.replace((source.includes("\r\n") ? "\r\n" : "\n") + "  outputFileTracingRoot: process.cwd(),", ""), source);
  assert.equal(isolatedNextConfig(source, "unchanged"), source);
  assert.throws(() => isolatedNextConfig(candidate, "runtime-root")); assert.throws(() => isolatedNextConfig(source, "auto"));
});
test("audit receipt requires raw valid online zero-finding JSON and own process provenance", () => {
  const source = path.resolve(ROOT, "prisma/backups/verification/bench-v07/synthetic-not-created/v3-runtime/source");
  const row = { cwd: source, exitCode: 0, signal: null, args: ["npm-cli.js", "audit", "--omit=dev", "--json", "--registry=https://registry.npmjs.org", "--offline=false"], stdout: JSON.stringify({ auditReportVersion: 2, metadata: { vulnerabilities: { total: 0 } } }), stderr: "", sanitizedEnvironment: true, inheritedResearchCredentials: false };
  assert.doesNotThrow(() => assertV3VerificationRecord("onlineProductionAudit", row, source));
  for (const change of [{ cwd: ROOT }, { exitCode: 1 }, { stdout: JSON.stringify({ error: "network", metadata: { vulnerabilities: { total: 0 } } }) }, { stdout: "{}" }, { inheritedResearchCredentials: true }, { args: row.args.filter(a => a !== "--offline=false") }]) assert.throws(() => assertV3VerificationRecord("onlineProductionAudit", { ...row, ...change }, source));
});
