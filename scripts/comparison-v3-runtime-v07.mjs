/** Fresh v3 isolation skeleton. Freeze is offline; never installs or reuses root node_modules. */
import { cp, copyFile, lstat, mkdir, readFile, readdir, realpath, stat, writeFile } from "node:fs/promises";
import { isDeepStrictEqual } from "node:util";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ROOT, OWNER, FIXTURES, SOURCES, TARGET, objectiveFor, treeDigest, sha, fileHash, ensure, writeNew, safeFailure } from "./current-agent-acceptance-v07.mjs";
import { ACCESS_PROFILE, PLAN_KIND, inspectBaselineDependencies } from "./prepare-baseline-comparison-v07.mjs";
import { RUNNER_FILES } from "./baseline-arm-runner-v07.mjs";
export const V3_RUNTIME_KIND = "fresh_comparison_independent_v3_runtime_v1";
export const V3_ARM_KIND = "fresh_comparison_independent_v3_arm_v1";
export const SECURITY_DELTA = "isolated_undici7291_prisma6193_deepmerge802_v1";
export const SOURCE_FILES = ["prisma/schema.prisma", "package.json", "package-lock.json", "tsconfig.json", "next.config.ts", "next-env.d.ts", "vitest.config.ts", "eslint.config.mjs", "postcss.config.mjs"];
export const TESTED_CANDIDATE = "prisma/backups/verification/prisma-deepmerge-compat-v07/appcopy-20261004-r1/app";
export const verificationFiles = () => [...RUNNER_FILES, "comparison-v3-install-v07.mjs", "comparison-v3-network-guard-v07.cjs", "comparison-v3-native-paths-v07.config.mjs", "comparison-v3-native-paths-v07.test.ts"];
const HOME = "prisma/backups/verification/bench-v07";
const hash = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const json = async file => JSON.parse(await readFile(file, "utf8"));
const exists = async file => stat(file).then(() => true).catch(e => { if (e.code === "ENOENT") return false; throw e; });
const exact = async file => { ensure(!(await lstat(file)).isSymbolicLink() && (await realpath(file)).toLowerCase() === path.resolve(file).toLowerCase(), "V3_RUNTIME_PATH_ALIAS"); return file; };
const equal = (a, b, code) => ensure(isDeepStrictEqual(a, b), code);
export function isolatedNextConfig(original, mode) {
  ensure(["unchanged", "runtime-root"].includes(mode), "V3_BUILD_TRACING_MODE_REQUIRED");
  if (mode === "unchanged") return original;
  const anchor = "const nextConfig: NextConfig = {";
  ensure(original.split(anchor).length === 2 && !original.includes("outputFileTracingRoot"), "V3_UNREVIEWED_NEXT_CONFIGURATION");
  return original.replace(anchor, anchor + (original.includes("\r\n") ? "\r\n" : "\n") + "  outputFileTracingRoot: process.cwd(),");
}

/** Compare complete manifests, not source-only hashes. Never mutate either input object. */
export function assertV3ConfigurationDelta(originalPackage, originalLock, candidatePackage, candidateLock, mode) {
  ensure(["unchanged", SECURITY_DELTA].includes(mode), "V3_CONFIGURATION_MODE_REQUIRED");
  if (mode === "unchanged") {
    equal(originalPackage, candidatePackage, "V3_UNREVIEWED_PACKAGE_CHANGE");
    equal(originalLock, candidateLock, "V3_UNREVIEWED_LOCK_CHANGE");
    return { mode, changedLockEntries: [] };
  }
  ensure(originalPackage.dependencies?.undici === "^7.29.0" && !Object.hasOwn(originalPackage.overrides || {}, "@prisma/config@6.19.3"), "V3_SECURITY_BASELINE_PACKAGE_CHANGED");
  const expectedPackage = structuredClone(originalPackage);
  expectedPackage.dependencies.undici = "7.29.1";
  expectedPackage.overrides = { ...expectedPackage.overrides, "@prisma/config@6.19.3": { "deepmerge-ts": "8.0.2" } };
  equal(candidatePackage, expectedPackage, "V3_SECURITY_UNRELATED_MANIFEST_CHANGE");
  ensure(originalLock.packages?.["node_modules/undici"]?.version === "7.29.0" && originalLock.packages?.["node_modules/deepmerge-ts"]?.version === "7.1.5" && originalLock.packages?.["node_modules/@prisma/config"]?.version === "6.19.3", "V3_SECURITY_BASELINE_LOCK_CHANGED");
  const expectedLock = structuredClone(originalLock);
  expectedLock.packages[""].dependencies.undici = "7.29.1";
  const entries = {
    "node_modules/undici": { version: "7.29.1", resolved: "https://registry.npmjs.org/undici/-/undici-7.29.1.tgz", integrity: "sha512-RYONW2MeafgYlkVOKYKkA/Ag7BmXqgIWCa8t1m0JcxrQg9pI9lEqRhAOruOBCbAohOa/gkCF+iPi9hrgvTzu6Q==", node: ">=20.18.1" },
    "node_modules/deepmerge-ts": { version: "8.0.2", resolved: "https://registry.npmjs.org/deepmerge-ts/-/deepmerge-ts-8.0.2.tgz", integrity: "sha512-uqbvqLUMrc6p0MO+WBRtTxY55hmyh94WRwI5a++PZe54X+bfVh59FSN7uWCBCW1CCVjzjnrwzfI8zidE2obMMw==", node: ">=16.9.0" },
  };
  for (const [name, required] of Object.entries(entries)) {
    const candidate = candidateLock.packages?.[name]; ensure(candidate && candidate.version === required.version && candidate.resolved === required.resolved && candidate.integrity === required.integrity && candidate.engines?.node === required.node && !candidate.link, "V3_SECURITY_VERSION_OR_INTEGRITY_CHANGED");
    const allowed = name.endsWith("deepmerge-ts") ? ["version", "resolved", "integrity", "engines", "funding"] : ["version", "resolved", "integrity"];
    const unchanged = value => Object.fromEntries(Object.entries(value).filter(([key]) => !allowed.includes(key)));
    equal(unchanged(candidate), unchanged(originalLock.packages[name]), "V3_SECURITY_UNEXPECTED_PACKAGE_METADATA");
    expectedLock.packages[name] = candidate;
  }
  equal(candidateLock, expectedLock, "V3_SECURITY_UNRELATED_RESOLUTION_CHANGE");
  return { mode, changedLockEntries: ["", "node_modules/deepmerge-ts", "node_modules/undici"], packageChanges: ["dependencies.undici", "overrides.@prisma/config@6.19.3"] };
}

export function v3RuntimeArguments(args) {
  const values = {}, seen = new Set();
  for (const arg of args) {
    const m = /^--([a-z0-9-]+)(?:=(.*))?$/.exec(arg); ensure(m && !seen.has(m[1]), "V3_RUNTIME_ARGUMENT_INVALID"); seen.add(m[1]);
    if (m[1] === "freeze-v3-runtime") ensure(m[2] === undefined, "V3_RUNTIME_FLAG_VALUE");
    else { ensure(["batch", "configuration", "isolated-build-tracing", "expected-plan-sha256", "expected-source-sha256", "expected-root-package-sha256", "expected-root-lock-sha256", "expected-candidate-package-sha256", "expected-candidate-lock-sha256", "expected-root-next-config-sha256", "expected-candidate-next-config-sha256"].includes(m[1]) && m[2], "V3_RUNTIME_OFFLINE_ONLY_NO_INSTALL_OR_EXECUTE"); values[m[1]] = m[2]; }
  }
  ensure(seen.has("freeze-v3-runtime") && /^fresh-comparison-\d{8}-r[1-9]\d*$/.test(values.batch || "") && ["unchanged", SECURITY_DELTA].includes(values.configuration), "V3_RUNTIME_EXPLICIT_FREEZE_REQUIRED");
  ensure(["plan", "source", "root-package", "root-lock", "candidate-package", "candidate-lock", "root-next-config", "candidate-next-config"].every(name => hash(values["expected-" + name + "-sha256"])) && ["unchanged", "runtime-root"].includes(values["isolated-build-tracing"]), "V3_RUNTIME_SEPARATE_SOURCE_INPUT_OUTPUT_PINS_REQUIRED");
  return { batch: values.batch, mode: values.configuration, buildTracing: values["isolated-build-tracing"], planSha256: values["expected-plan-sha256"], sourceSha256: values["expected-source-sha256"], rootPackageSha256: values["expected-root-package-sha256"], rootLockSha256: values["expected-root-lock-sha256"], candidatePackageSha256: values["expected-candidate-package-sha256"], candidateLockSha256: values["expected-candidate-lock-sha256"], rootNextConfigSha256: values["expected-root-next-config-sha256"], candidateNextConfigSha256: values["expected-candidate-next-config-sha256"] };
}
async function assertNoEnvironmentFiles(source) {
  for (const entry of await readdir(await exact(source), { withFileTypes: true })) ensure(!/^\.env(?:\.|$)/.test(entry.name), "V3_RUNTIME_ENVIRONMENT_FILE_FORBIDDEN");
}
export async function verifyV3FrozenSource(manifest, runtime) {
  ensure(manifest.kind === V3_RUNTIME_KIND && /^fresh-comparison-\d{8}-r[1-9]\d*$/.test(manifest.batch) && path.resolve(runtime) === path.join(manifest.workspaceRoot, HOME, manifest.batch, "v3-runtime"), "V3_RUNTIME_MANIFEST_PATH_INVALID");
  const source = await exact(path.join(runtime, "source")); await assertNoEnvironmentFiles(source);
  ensure(await treeDigest(source) === manifest.sourceSha256 && await treeDigest(source, "prisma/migrations") === manifest.migrationsSha256 && await treeDigest(source, "public") === manifest.publicSha256, "V3_FROZEN_SOURCE_OR_MIGRATIONS_CHANGED");
  for (const [file, expected] of Object.entries(manifest.sourceFiles)) ensure(SOURCE_FILES.includes(file) && await fileHash(await exact(path.join(source, file))) === expected, "V3_FROZEN_CONFIG_CHANGED");
  ensure(SOURCE_FILES.every(file => hash(manifest.sourceFiles[file])), "V3_FROZEN_CONFIG_INCOMPLETE");
  const originalPackage = await json(path.join(runtime, "root-package.input.json")), originalLock = await json(path.join(runtime, "root-lock.input.json"));
  ensure(await fileHash(path.join(runtime, "root-package.input.json")) === manifest.configuration.inputPackageSha256 && await fileHash(path.join(runtime, "root-lock.input.json")) === manifest.configuration.inputLockSha256, "V3_CONFIGURATION_INPUT_SNAPSHOT_CHANGED");
  assertV3ConfigurationDelta(originalPackage, originalLock, await json(path.join(source, "package.json")), await json(path.join(source, "package-lock.json")), manifest.configuration.mode);
  ensure(manifest.sourceFiles["package.json"] === manifest.configuration.outputPackageSha256 && manifest.sourceFiles["package-lock.json"] === manifest.configuration.outputLockSha256, "V3_CONFIGURATION_OUTPUT_PIN_CHANGED");
  const originalNext = await readFile(await exact(path.join(runtime, "root-next-config.input.ts")), "utf8");
  ensure(sha(originalNext) === manifest.buildTracing.inputSha256 && manifest.sourceFiles["next.config.ts"] === manifest.buildTracing.outputSha256 && sha(isolatedNextConfig(originalNext, manifest.buildTracing.mode)) === manifest.buildTracing.outputSha256, "V3_ISOLATED_BUILD_CONFIG_CHANGED");
  for (const file of verificationFiles()) ensure(await fileHash(await exact(path.join(runtime, "verification-harness", file))) === manifest.verificationHelperHashes[file], "V3_VERIFICATION_HELPER_CHANGED");
  const planFile = path.join(path.dirname(runtime), "comparison-plan.json"), plan = await json(planFile);
  ensure(await fileHash(planFile) === manifest.planSha256 && plan.kind === PLAN_KIND && plan.batch === manifest.batch && plan.candidateCurrentSourceSha256 === manifest.sourceSha256 && plan.candidateCurrentLockSha256 === manifest.configuration.inputLockSha256 && manifest.accessProfileSha256 === sha(JSON.stringify(ACCESS_PROFILE)) && plan.accessProfileSha256 === manifest.accessProfileSha256, "V3_RUNTIME_COMPARISON_PLAN_CHANGED");
  return source;
}

export async function freezeV3Runtime(options) {
  const batch = await exact(path.join(ROOT, HOME, options.batch)), planFile = path.join(batch, "comparison-plan.json");
  ensure(await fileHash(planFile) === options.planSha256 && await treeDigest(ROOT) === options.sourceSha256 && await fileHash(path.join(ROOT, "package.json")) === options.rootPackageSha256 && await fileHash(path.join(ROOT, "package-lock.json")) === options.rootLockSha256, "V3_REVIEWED_ROOT_INPUT_CHANGED");
  const candidate = options.mode === "unchanged" ? ROOT : await exact(path.join(ROOT, TESTED_CANDIDATE));
  ensure(await fileHash(path.join(candidate, "package.json")) === options.candidatePackageSha256 && await fileHash(path.join(candidate, "package-lock.json")) === options.candidateLockSha256, "V3_REVIEWED_CANDIDATE_CONFIG_CHANGED");
  const delta = assertV3ConfigurationDelta(await json(path.join(ROOT, "package.json")), await json(path.join(ROOT, "package-lock.json")), await json(path.join(candidate, "package.json")), await json(path.join(candidate, "package-lock.json")), options.mode);
  const originalNext = await readFile(path.join(ROOT, "next.config.ts"), "utf8"), candidateNext = isolatedNextConfig(originalNext, options.buildTracing);
  ensure(sha(originalNext) === options.rootNextConfigSha256 && sha(candidateNext) === options.candidateNextConfigSha256, "V3_REVIEWED_NEXT_CONFIG_PINS_CHANGED");
  const rootConfigBefore = Object.fromEntries(await Promise.all(SOURCE_FILES.map(async file => [file, await fileHash(await exact(path.join(ROOT, file)))])));
  const runtime = path.join(batch, "v3-runtime"), source = path.join(runtime, "source"); await mkdir(runtime); await mkdir(source);
  for (const relative of ["src", "prisma/migrations", "public"]) {
    await treeDigest(ROOT, relative); await mkdir(path.dirname(path.join(source, relative)), { recursive: true });
    await cp(path.join(ROOT, relative), path.join(source, relative), { recursive: true, errorOnExist: true, force: false, filter: async file => { ensure(!(await lstat(file)).isSymbolicLink(), "V3_FREEZE_LINK_FORBIDDEN"); return true; } });
  }
  for (const file of SOURCE_FILES) {
    if (file === "next.config.ts") await writeFile(path.join(source, file), candidateNext, { flag: "wx" });
    else await copyFile(await exact(path.join(["package.json", "package-lock.json"].includes(file) ? candidate : ROOT, file)), path.join(source, file), 1);
  }
  for (const file of SOURCE_FILES) ensure(await fileHash(path.join(ROOT, file)) === rootConfigBefore[file], "V3_ROOT_CONFIG_CHANGED_DURING_FREEZE");
  // Preserve original byte identity separately. Candidate package files never overwrite root or baseline.
  await copyFile(path.join(ROOT, "package.json"), path.join(runtime, "root-package.input.json"), 1);
  await copyFile(path.join(ROOT, "package-lock.json"), path.join(runtime, "root-lock.input.json"), 1);
  await writeFile(path.join(runtime, "root-next-config.input.ts"), originalNext, { flag: "wx" });
  await mkdir(path.join(runtime, "verification-harness")); const verificationHelperHashes = {};
  for (const file of verificationFiles()) { await copyFile(path.join(ROOT, "scripts", file), path.join(runtime, "verification-harness", file), 1); verificationHelperHashes[file] = await fileHash(path.join(runtime, "verification-harness", file)); ensure(verificationHelperHashes[file] === await fileHash(path.join(ROOT, "scripts", file)), "V3_VERIFICATION_HELPER_CHANGED_DURING_COPY"); }
  const manifest = { kind: V3_RUNTIME_KIND, workspaceRoot: ROOT, batch: options.batch, frozenAt: new Date().toISOString(), sourceSha256: options.sourceSha256, migrationsSha256: await treeDigest(source, "prisma/migrations"), sourceFiles: Object.fromEntries(await Promise.all(SOURCE_FILES.map(async file => [file, await fileHash(path.join(source, file))]))), configuration: { ...delta, inputPackageSha256: options.rootPackageSha256, inputLockSha256: options.rootLockSha256, outputPackageSha256: options.candidatePackageSha256, outputLockSha256: options.candidateLockSha256, candidatePath: options.mode === "unchanged" ? "same-reviewed-input" : TESTED_CANDIDATE, originalRootModified: false, sourceOnlyHashDoesNotCoverConfiguration: true }, planSha256: options.planSha256, accessProfileSha256: sha(JSON.stringify(ACCESS_PROFILE)), status: "frozen_not_installed_or_verified", dependenciesInstalled: false, readyForExecution: false, networkCalls: 0, databaseWrites: 0 };
  Object.assign(manifest, { publicSha256: await treeDigest(source, "public"), verificationHelperHashes, buildTracing: { mode: options.buildTracing, inputSha256: options.rootNextConfigSha256, outputSha256: options.candidateNextConfigSha256, rootModified: false, algorithmChange: false } });
  ensure(await treeDigest(ROOT) === options.sourceSha256 && await fileHash(path.join(ROOT, "package.json")) === options.rootPackageSha256 && await fileHash(path.join(ROOT, "package-lock.json")) === options.rootLockSha256 && await treeDigest(source) === options.sourceSha256 && await treeDigest(ROOT, "public") === manifest.publicSha256, "V3_INPUT_CHANGED_DURING_FREEZE");
  await verifyV3FrozenSource(manifest, runtime); await writeNew(path.join(runtime, "runtime-manifest.json"), manifest);
  return { status: manifest.status, runtimeManifestSha256: await fileHash(path.join(runtime, "runtime-manifest.json")), sourceSha256: options.sourceSha256, configuration: manifest.configuration, networkCalls: 0, databaseWrites: 0 };
}

/** Seal is written only by the separately authorized frozen install/verification executor. */
export function assertV3VerificationSeal(seal, expected) {
  ensure(seal?.kind === "independent_v3_runtime_verified_v1" && seal.runtimeManifestSha256 === expected.runtimeManifestSha256 && seal.sourceSha256 === expected.sourceSha256 && seal.packageSha256 === expected.packageSha256 && seal.lockSha256 === expected.lockSha256 && seal.rootDependenciesUsed === false && seal.databaseMaterialCopied === false, "V3_RUNTIME_VERIFICATION_IDENTITY_REQUIRED");
  for (const check of ["ownNpmCi", "prismaEngines", "ownPrismaGenerated", "onlineProductionAudit", "nativeGuardSmoke", "typecheck", "regression", "build"]) ensure(seal.checks?.[check]?.passed === true && hash(seal.checks[check].recordSha256) && /^[\w-]+\.json$/.test(seal.checks[check].record || ""), "V3_RUNTIME_VERIFICATION_INCOMPLETE");
  ensure(hash(seal.dependenciesIdentitySha256) && seal.networkResearchCalls === 0 && seal.qualityAcceptance === false, "V3_RUNTIME_SEAL_MUST_NOT_CLAIM_RESEARCH_ACCEPTANCE");
}
export function assertV3VerificationRecord(check, row, source) {
  ensure(row && row.cwd === source && row.exitCode === 0 && row.signal === null && !row.timedOut && !row.spawnError && !row.outputLimitExceeded && !row.networkLogReadError && Array.isArray(row.args) && row.args.every(arg => typeof arg === "string") && typeof row.stdout === "string" && typeof row.stderr === "string" && row.sanitizedEnvironment === true && row.inheritedResearchCredentials === false, "V3_VERIFICATION_RAW_PROCESS_RECORD_REQUIRED");
  const exactCommand = (relative, rest) => row.args[0] === path.join(source, relative) && isDeepStrictEqual(row.args.slice(1), rest);
  if (check === "ownNpmCi") ensure(row.args.includes("ci") && row.args.includes("--ignore-scripts") && row.args.includes("--registry=https://registry.npmjs.org") && row.args.includes("--offline=false") && !row.args.includes("install"), "V3_VERIFICATION_OWN_CI_REQUIRED");
  else if (check === "prismaEngines") ensure(exactCommand("node_modules/@prisma/engines/scripts/postinstall.js", []) && row.networkPolicy === "prisma-engines", "V3_VERIFICATION_OWN_ENGINE_RETRIEVAL_REQUIRED");
  else if (check === "ownPrismaGenerated") ensure(exactCommand("node_modules/prisma/build/index.js", ["generate", "--schema", path.join(source, "prisma/schema.prisma")]), "V3_VERIFICATION_OWN_PRISMA_REQUIRED");
  else if (check === "onlineProductionAudit") {
    ensure(row.args.includes("audit") && row.args.includes("--omit=dev") && row.args.includes("--json") && row.args.includes("--registry=https://registry.npmjs.org") && row.args.includes("--offline=false"), "V3_VERIFICATION_ONLINE_AUDIT_REQUIRED");
    let audit; try { audit = JSON.parse(row.stdout); } catch { ensure(false, "V3_AUDIT_RAW_JSON_INVALID"); }
    ensure(audit.auditReportVersion === 2 && !audit.error && audit.metadata?.vulnerabilities?.total === 0, "V3_VALID_ZERO_FINDING_AUDIT_REQUIRED");
  } else if (check === "typecheck") ensure(exactCommand("node_modules/typescript/bin/tsc", ["--noEmit", "--pretty", "false"]), "V3_VERIFICATION_OWN_TYPECHECK_REQUIRED");
  else if (check === "regression") ensure(exactCommand("node_modules/vitest/vitest.mjs", ["run", "--reporter=json", "--outputFile=" + path.join(path.dirname(source), "verification/regression-tests.json")]) && row.testsPassed >= 100, "V3_VERIFICATION_OWN_REGRESSION_REQUIRED");
  else if (check === "build") ensure(exactCommand("node_modules/next/dist/bin/next", ["build"]) && row.syntheticBuildEnvironment === true && row.buildTraceOutsideRuntime === 0, "V3_VERIFICATION_OWN_ISOLATED_BUILD_REQUIRED");
  else if (check === "nativeGuardSmoke") ensure(row.args[0] === path.join(source, "node_modules/vitest/vitest.mjs") && row.args[1] === "run" && row.args[2] === "--config" && path.dirname(row.args[3]) === path.join(path.dirname(source), "verification-harness") && row.realNetworkCalls === 0 && row.realDatabaseWrites === 0 && row.testsPassed >= 3 && row.mockedSourceCode === false, "V3_VERIFICATION_OWN_NATIVE_PATHS_REQUIRED");
  else ensure(false, "V3_UNKNOWN_VERIFICATION_CHECK");
}
export async function verifyV3Runtime(runtime, expectedManifestSha256, expectedSealSha256, { allowUnfinalized = false } = {}) {
  ensure(hash(expectedManifestSha256) && hash(expectedSealSha256), "V3_RUNTIME_AND_SEAL_PINS_REQUIRED");
  const manifestFile = path.join(runtime, "runtime-manifest.json"), sealFile = path.join(runtime, "verification/seal.json");
  ensure(await fileHash(manifestFile) === expectedManifestSha256 && await fileHash(sealFile) === expectedSealSha256, "V3_RUNTIME_OR_VERIFICATION_SEAL_CHANGED");
  const manifest = await json(manifestFile), source = await verifyV3FrozenSource(manifest, runtime), seal = await json(sealFile);
  assertV3VerificationSeal(seal, { runtimeManifestSha256: expectedManifestSha256, sourceSha256: manifest.sourceSha256, packageSha256: manifest.sourceFiles["package.json"], lockSha256: manifest.sourceFiles["package-lock.json"] });
  for (const [name, check] of Object.entries(seal.checks)) {
    const file = await exact(path.join(runtime, "verification", check.record)); ensure(await fileHash(file) === check.recordSha256, "V3_RUNTIME_VERIFICATION_RECORD_CHANGED");
    const row = await json(file); assertV3VerificationRecord(name, row, source);
    for (const pair of [["rawRecord", "rawRecordSha256"], ["testReport", "testReportSha256"], ["traceRecord", "traceRecordSha256"]]) if (row[pair[0]]) {
      ensure(/^[\w-]+(?:\.raw)?\.json$/.test(row[pair[0]]) && hash(row[pair[1]]) && await fileHash(await exact(path.join(runtime, "verification", row[pair[0]]))) === row[pair[1]], "V3_RUNTIME_RAW_VERIFICATION_CHANGED");
    }
  }
  const dependencies = await inspectBaselineDependencies(source, manifest.workspaceRoot);
  ensure(sha(JSON.stringify(dependencies)) === seal.dependenciesIdentitySha256, "V3_OWN_DEPENDENCIES_CHANGED");
  const requiredArtifacts = ["node_modules/@prisma/engines/schema-engine-windows.exe", "node_modules/@prisma/engines/query_engine-windows.dll.node", "node_modules/.prisma/client/query_engine-windows.dll.node"];
  for (const file of requiredArtifacts) ensure(hash(seal.runtimeArtifacts?.[file]) && await fileHash(await exact(path.join(source, file))) === seal.runtimeArtifacts[file], "V3_OWN_GENERATED_ENGINE_CHANGED");
  if (!allowUnfinalized) {
    const summary = await json(path.join(runtime, "verification/summary.json"));
    ensure(summary.passed === true && !summary.failure && summary.rootIntegrityVerified === true && summary.sealSha256 === expectedSealSha256 && !await exists(path.join(runtime, ".active-verification")) && await exists(path.join(runtime, "verification/released-verification-lock/owner.json")), "V3_FINAL_VERIFICATION_NOT_RELEASED_OR_FAILED");
  }
  return { manifest, source, dependencies };
}
export function assertV3PlanArm(plan, options) {
  ensure(plan.kind === PLAN_KIND && plan.batch === options.batch && plan.fairness?.completedArms === 0 && plan.fairness.priorR5R6Included === false && JSON.stringify(plan.accessProfile) === JSON.stringify(ACCESS_PROFILE), "V3_FRESH_COMPARISON_SCOPE_REQUIRED");
  const arm = plan.arms.find(a => a.caseId === options.caseId && a.engine === 3);
  ensure(arm && arm.directory === options.caseId + "-engine3" && arm.objective === objectiveFor(options.caseId) && arm.objectiveSha256 === sha(arm.objective) && arm.audience === FIXTURES[options.caseId].audience && arm.initialState === "fresh_empty_database" && !arm.archivedEvidenceAllowed && !arm.resumedHistoryAllowed && arm.implementation === "new_reviewed_frozen_v3_snapshot_required", "V3_FRESH_FIXED_CASE_REQUIRED");
  return arm;
}
export async function verifyV3Arm(manifest, armPath) {
  ensure(manifest.kind === V3_ARM_KIND && manifest.engine === 3 && manifest.owner === OWNER && Object.hasOwn(FIXTURES, manifest.caseId) && manifest.objective === objectiveFor(manifest.caseId) && manifest.audience === FIXTURES[manifest.caseId].audience && path.resolve(armPath) === path.join(manifest.workspaceRoot, HOME, manifest.batch, manifest.caseId + "-engine3"), "V3_ARM_SCOPE_OR_PATH_INVALID");
  const runtime = path.join(path.dirname(armPath), "v3-runtime");
  const verified = await verifyV3Runtime(runtime, manifest.runtimeManifestSha256, manifest.verificationSealSha256);
  ensure(verified.source === manifest.baselinePath && verified.manifest.sourceSha256 === manifest.sourceSha256 && verified.manifest.planSha256 === manifest.planSha256, "V3_ARM_RUNTIME_BINDING_CHANGED");
  for (const file of RUNNER_FILES) ensure(await fileHash(await exact(path.join(armPath, "harness", file))) === manifest.helperHashes[file], "V3_ARM_HELPER_CHANGED");
  assertV3PlanArm(await json(path.join(path.dirname(armPath), "comparison-plan.json")), manifest);
  return verified;
}
/** Not a CLI operation until the separate installer/verification executor is reviewed. */
export async function prepareV3Arm(options) {
  ensure(options.mode === "prepare" && options.engine === 3 && Object.hasOwn(FIXTURES, options.caseId) && hash(options.expectedHash), "V3_ARM_PREPARE_EXPLICIT_PINS_REQUIRED");
  const batch = await exact(path.join(ROOT, HOME, options.batch)), planFile = path.join(batch, "comparison-plan.json");
  ensure(await fileHash(planFile) === options.expectedHash, "V3_REVIEWED_PLAN_CHANGED");
  const plan = await json(planFile), selected = assertV3PlanArm(plan, options), runtime = await verifyV3Runtime(path.join(batch, "v3-runtime"), options.runtimeManifestSha256, options.verificationSealSha256);
  const arm = path.join(batch, selected.directory); ensure(!await exists(arm), "V3_FRESH_ARM_ONLY");
  await mkdir(arm); await mkdir(path.join(arm, "harness")); const helperHashes = {};
  for (const file of RUNNER_FILES) { await copyFile(path.join(ROOT, "scripts", file), path.join(arm, "harness", file), 1); helperHashes[file] = await fileHash(path.join(arm, "harness", file)); ensure(helperHashes[file] === await fileHash(path.join(ROOT, "scripts", file)), "V3_HELPER_CHANGED_DURING_FREEZE"); }
  const manifest = { kind: V3_ARM_KIND, workspaceRoot: ROOT, batch: options.batch, caseId: options.caseId, engine: 3, owner: OWNER, objective: selected.objective, audience: selected.audience, sourceIds: SOURCES, model: TARGET, sourceSha256: runtime.manifest.sourceSha256, baselinePath: runtime.source, runtimeManifestSha256: options.runtimeManifestSha256, verificationSealSha256: options.verificationSealSha256, helperHashes, planSha256: options.expectedHash, accessProfileSha256: sha(JSON.stringify(ACCESS_PROFILE)), freshResearch: true, initialDatabase: "not_created", preparedAt: new Date().toISOString(), qualityAcceptance: false };
  await verifyV3Arm(manifest, arm); await writeNew(path.join(arm, "arm-manifest.json"), manifest);
  return { status: "prepared_no_network_no_database", armManifestSha256: await fileHash(path.join(arm, "arm-manifest.json")) };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) freezeV3Runtime(v3RuntimeArguments(process.argv.slice(2))).then(result => console.log(JSON.stringify(result))).catch(error => { console.error(JSON.stringify(safeFailure(error))); process.exitCode = 1; });
