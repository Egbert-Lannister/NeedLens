/** OFFLINE preparation only. No environment loading, dependency install, database, or run mode. */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { lstat, mkdir, readFile, readdir, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ROOT, FIXTURES, SOURCES, TARGET, objectiveFor, sha, fileHash, treeDigest, ensure, writeNew, safeFailure } from "./current-agent-acceptance-v07.mjs";

export const BASELINE_COMMIT = "1008d3af2a14a1338d3f3d3520b52d7cf21f951f";
export const BASELINE_DIRECTORY = "prisma/backups/verification/bench-v07/baseline-1008d3a";
export const PLAN_KIND = "offline_fresh_three_engine_comparison_plan_v1";
const HOME = "prisma/backups/verification/bench-v07";
const TRACKED_ROOTS = ["src", "prisma/migrations", "prisma/schema.prisma", "package.json", "package-lock.json", "tsconfig.json"];
const CONFIG_FILES = ["package.json", "package-lock.json", "tsconfig.json", "prisma/schema.prisma"];
const DEPENDENCY_FILES = ["node_modules/.package-lock.json", "node_modules/openai/package.json", "node_modules/openai/index.mjs", "node_modules/prisma/package.json", "node_modules/@prisma/client/package.json", "node_modules/.prisma/client/schema.prisma", "node_modules/vitest/package.json", "node_modules/undici/package.json", "node_modules/@mradex77/google-play-scraper/package.json", "node_modules/@mradex77/google-play-scraper/dist/index.js"];
const exact = async file => { ensure((await realpath(file)).toLowerCase() === path.resolve(file).toLowerCase() && !(await lstat(file)).isSymbolicLink(), "COMPARISON_PATH_ALIAS_FORBIDDEN"); return file; };
const json = async file => JSON.parse(await readFile(file, "utf8"));
const hash = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const blobId = bytes => createHash("sha1").update(Buffer.from(`blob ${bytes.length}\0`)).update(bytes).digest("hex");
// Prisma generate reformats alignment/blank lines. Preserve quoted values exactly.
export const schemaTokens = text => JSON.stringify(text.match(/"(?:\\.|[^"\\])*"|[^\s"]+/g) || []);

// This is an intended access contract, NOT a claim that credentials were tested.
export const ACCESS_PROFILE = {
  model: TARGET, searchProvider: "tavily", scrapeProvider: "auto",
  requiredSourceCredentials: ["TAVILY_API_KEY", "FIRECRAWL_API_KEY", "GITHUB_TOKEN", "STACKEXCHANGE_KEY"],
  unavailableCredentials: ["V2EX_TOKEN", "REDDIT_ACCESS_TOKEN", "REDDIT_CLIENT_ID", "REDDIT_CLIENT_SECRET", "YOUTUBE_API_KEY", "BROWSER_SIDECAR_TOKEN"],
  redditQualification: false, browserSessionCopy: false, browserSidecar: false,
  publicMaterialsOnly: true, proxyEnvironment: "forbidden", externalModelIdentity: "gateway_declared_not_independently_verified",
};

export function comparisonArguments(args) {
  const options = {}, seen = new Set();
  for (const arg of args) {
    const match = /^--([a-z][a-z0-9-]*)(?:=(.*))?$/.exec(arg);
    ensure(match && !seen.has(match[1]), "COMPARISON_DUPLICATE_OR_INVALID_ARGUMENT");
    const [, name, value] = match; seen.add(name);
    if (name === "prepare-plan") ensure(value === undefined, "PREPARE_FLAG_VALUE_FORBIDDEN");
    else { ensure(["batch", "expected-current-source-sha256", "expected-current-lock-sha256", "expected-access-profile-sha256"].includes(name) && value, "COMPARISON_UNKNOWN_ARGUMENT_NO_RUN_MODE"); options[name] = value; }
  }
  ensure(seen.has("prepare-plan") && /^fresh-comparison-\d{8}-r[1-9]\d*$/.test(options.batch || ""), "EXPLICIT_FRESH_COMPARISON_PLAN_REQUIRED");
  const result = { batch: options.batch, currentSourceSha256: options["expected-current-source-sha256"], currentLockSha256: options["expected-current-lock-sha256"], accessProfileSha256: options["expected-access-profile-sha256"] };
  ensure([result.currentSourceSha256, result.currentLockSha256, result.accessProfileSha256].every(hash), "EXPLICIT_SOURCE_LOCK_ACCESS_PINS_REQUIRED");
  ensure(result.accessProfileSha256 === sha(JSON.stringify(ACCESS_PROFILE)), "COMPARISON_ACCESS_PROFILE_MISMATCH"); return result;
}

export function assertGitBlob(bytes, expected) {
  if (blobId(bytes) === expected) return "exact";
  const normalized = Buffer.from(bytes.toString("utf8").replaceAll("\r\n", "\n"));
  ensure(!bytes.includes(0) && blobId(normalized) === expected, "BASELINE_TRACKED_FILE_DIFFERS_FROM_COMMIT"); return "crlf_only";
}

export async function verifyBaseline(root = ROOT) {
  const baseline = await exact(path.join(root, BASELINE_DIRECTORY));
  const raw = execFileSync("git", ["ls-tree", "-r", "-z", BASELINE_COMMIT, "--", ...TRACKED_ROOTS], { cwd: root, windowsHide: true, maxBuffer: 10_000_000 });
  const records = raw.toString("utf8").split("\0").filter(Boolean).map(line => {
    const match = /^(\d+) blob ([a-f0-9]{40})\t(.+)$/.exec(line);
    ensure(match && ["100644", "100755"].includes(match[1]), "BASELINE_UNSUPPORTED_TREE_ENTRY"); return { file: match[3], gitBlob: match[2] };
  });
  ensure(records.length > 20 && CONFIG_FILES.every(file => records.some(r => r.file === file)), "BASELINE_COMMIT_TREE_INCOMPLETE");
  const files = [];
  for (const row of records) {
    ensure(!row.file.split("/").some(p => ["", ".", ".."].includes(p)), "BASELINE_UNSAFE_TRACKED_PATH");
    const bytes = await readFile(await exact(path.join(baseline, row.file)));
    files.push({ ...row, comparison: assertGitBlob(bytes, row.gitBlob), sha256: sha(bytes) });
  }
  const expectedFiles = new Set(records.map(r => r.file));
  async function noExtraFiles(relative) {
    for (const entry of await readdir(await exact(path.join(baseline, relative)), { withFileTypes: true })) {
      const file = `${relative}/${entry.name}`; ensure(!entry.isSymbolicLink(), "BASELINE_UNTRACKED_LINK");
      if (entry.isDirectory()) await noExtraFiles(file); else ensure(expectedFiles.has(file), "BASELINE_EXTRA_SOURCE_FILE");
    }
  }
  await noExtraFiles("src"); await noExtraFiles("prisma/migrations");
  for (const name of [".env", ".env.local", ".env.production", ".env.production.local", ".env.development", ".env.development.local", ".env.test", ".env.test.local"]) ensure(!await stat(path.join(baseline, name)).then(() => true).catch(e => { if (e.code === "ENOENT") return false; throw e; }), "BASELINE_ENV_FILE_FORBIDDEN");
  return { path: baseline, commit: BASELINE_COMMIT, checkedFiles: files.length, trackedFiles: files, sourceSha256: await treeDigest(baseline), migrationsSha256: await treeDigest(baseline, "prisma/migrations"), gitComparison: "Exact Git blob identity, with only CRLF-to-LF archive normalization permitted" };
}

export function assertInstalledLock(lock, installed) {
  ensure(lock.lockfileVersion >= 2 && installed.lockfileVersion >= 2 && lock.packages && installed.packages, "DEPENDENCY_LOCK_FORMAT_UNSUPPORTED");
  const entries = Object.entries(installed.packages); ensure(entries.length > 0, "BASELINE_DEPENDENCIES_MISSING");
  for (const [name, value] of entries) {
    const expected = lock.packages[name];
    ensure(name.startsWith("node_modules/") && expected && !value.link && value.version === expected.version && value.resolved === expected.resolved && value.integrity === expected.integrity, "BASELINE_INSTALLED_LOCK_DIFFERS_FROM_COMMIT");
  }
  return entries.length;
}

export async function inspectBaselineDependencies(baseline, workspaceRoot = ROOT) {
  const modules = await exact(path.join(baseline, "node_modules"));
  ensure(modules !== await realpath(path.join(workspaceRoot, "node_modules")), "SHARED_BASELINE_DEPENDENCIES_FORBIDDEN");
  const required = createRequire(path.join(baseline, "package.json")), resolved = {};
  for (const module of ["openai", "@prisma/client", "vitest", "undici", "@mradex77/google-play-scraper"]) {
    const actual = await exact(required.resolve(module)); ensure(actual.startsWith(modules + path.sep), "BASELINE_MODULE_RESOLVED_OUTSIDE_ARCHIVE"); resolved[module] = path.relative(baseline, actual).replaceAll("\\", "/");
  }
  const count = assertInstalledLock(await json(path.join(baseline, "package-lock.json")), await json(path.join(modules, ".package-lock.json")));
  const fingerprints = Object.fromEntries(await Promise.all(DEPENDENCY_FILES.map(async file => [file, await fileHash(await exact(path.join(baseline, file)))])));
  ensure(schemaTokens(await readFile(path.join(modules, ".prisma/client/schema.prisma"), "utf8")) === schemaTokens(await readFile(path.join(baseline, "prisma/schema.prisma"), "utf8")), "BASELINE_GENERATED_CLIENT_SCHEMA_MISMATCH");
  const sdk = await readFile(path.join(modules, "openai/index.mjs"), "utf8");
  ensure(sdk.includes("baseURL = Core.readEnv('OPENAI_BASE_URL')"), "BASELINE_ORIGINAL_SDK_ENDPOINT_CONFIGURATION_UNPROVEN");
  return { separateNodeModules: true, installedLockEntriesChecked: count, resolved, fingerprints, node: process.version, identityCheckOnly: "Installed package metadata and critical files checked; no dependency installation, full tarball-integrity audit or runtime smoke performed" };
}

export function comparisonArms() {
  return Object.keys(FIXTURES).flatMap(caseId => [1, 2, 3].map(engine => ({ caseId, engine, directory: `${caseId}-engine${engine}`, objective: objectiveFor(caseId), objectiveSha256: sha(objectiveFor(caseId)), audience: FIXTURES[caseId].audience, sourceIds: SOURCES, inputKind: ["specific", "sparse"].includes(caseId) ? "question" : "idea", initialState: "fresh_empty_database", archivedEvidenceAllowed: false, resumedHistoryAllowed: false, implementation: engine < 3 ? BASELINE_COMMIT : "new_reviewed_frozen_v3_snapshot_required", entryPoint: engine === 1 ? "src/lib/agent/orchestrator.ts:createValidationRun/advanceValidationRun" : engine === 2 ? "src/lib/research/controller.ts:createResearchRun/advanceResearchRun" : "src/lib/research/dispatch.ts:createResearchRun/advanceResearchRun" })));
}

export async function prepareComparisonPlan(options, root = ROOT) {
  ensure(/^fresh-comparison-\d{8}-r[1-9]\d*$/.test(options.batch || "") && options.accessProfileSha256 === sha(JSON.stringify(ACCESS_PROFILE)) && hash(options.currentSourceSha256) && hash(options.currentLockSha256), "INVALID_COMPARISON_PLAN_OPTIONS");
  ensure(await treeDigest(root) === options.currentSourceSha256 && await fileHash(path.join(root, "package-lock.json")) === options.currentLockSha256, "REVIEWED_CURRENT_CODE_CHANGED");
  const baseline = await verifyBaseline(root), dependencies = await inspectBaselineDependencies(baseline.path, root);
  const destination = path.join(await exact(path.join(root, HOME)), options.batch);
  await mkdir(destination); // Exclusive: never overwrite old result/plan directories.
  const manifest = { kind: PLAN_KIND, batch: options.batch, preparedAt: new Date().toISOString(), runnable: false, status: "plan_only_no_research_or_network", baseline, baselineDependencies: dependencies, candidateCurrentSourceSha256: options.currentSourceSha256, candidateCurrentLockSha256: options.currentLockSha256, currentSourceFrozen: false, currentSeparateDependenciesInstalled: false, accessProfile: ACCESS_PROFILE, accessProfileSha256: options.accessProfileSha256, arms: comparisonArms(), requiredBeforeExecution: ["reviewed immutable v3 snapshot with its own npm ci and generated Prisma client", "same credential/service eligibility fingerprint at start and finish of each arm, without secret values/hashes", "public-only transport guard tested on actual baseline and v3 source paths, including redirects, DNS pinning and package fetchImpl", "model transport pinned to exact gateway/model; original payload/parser/retry behavior retained", "fresh per-arm DB migrated by that engine's own schema, owner-scoped approval and exclusive executor lock", "explicit root review of new execute entry; this plan has no run mode"], engineOneLimitations: { initialPlanApproval: "not_supported", structuredCitations: "not_supported", nativeDefaultsRetained: { searchResultLimit: 20, maxSelectedSources: 6, maxGithubRepos: 2, maxToolCalls: 14, maxRetriesPerStage: 2, minSourceRelevance: 0.55 }, output: "native action plan/PRD/prompt, not fabricated research report" }, nativeBehavior: "No backporting nine-source depth, locale fixes, anti-bias prompts, evaluator repairs or evidence into baseline. Actual source restrictions/errors and old locale fallback are measured limitations.", fairness: { completedArms: 0, fairComparisonCompleted: false, priorR5R6Included: false, historicalContinuations: "R5/R6 are mixed-history engineering continuations; never substitute for fresh engine3 arms", liveWeb: "Sequential/live retrieval timing remains a confound; record per-arm timestamps and public responses. Do not replay a shared corpus while claiming autonomous discovery." }, approval: "Fixture-scoped test operator only, not user quality acceptance or investment approval", networkCalls: 0, databaseWrites: 0, credentialsRead: false, qualityAcceptance: false, humanReview: "not_performed" };
  ensure(await treeDigest(root) === options.currentSourceSha256 && await fileHash(path.join(root, "package-lock.json")) === options.currentLockSha256, "CURRENT_CODE_CHANGED_DURING_PLAN_PREPARE");
  const verifiedAgain = await verifyBaseline(root), dependenciesAgain = await inspectBaselineDependencies(baseline.path, root);
  ensure(sha(JSON.stringify(verifiedAgain)) === sha(JSON.stringify(baseline)) && sha(JSON.stringify(dependenciesAgain)) === sha(JSON.stringify(dependencies)), "BASELINE_CHANGED_DURING_PLAN_PREPARE");
  await writeNew(path.join(destination, "comparison-plan.json"), manifest);
  return { status: manifest.status, batch: options.batch, arms: 12, baselineSourceSha256: baseline.sourceSha256, runnable: false, networkCalls: 0 };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) prepareComparisonPlan(comparisonArguments(process.argv.slice(2))).then(result => console.log(JSON.stringify(result))).catch(error => { console.error(JSON.stringify(safeFailure(error))); process.exitCode = 1; });
