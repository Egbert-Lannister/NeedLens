import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { ACCESS_PROFILE, BASELINE_COMMIT, comparisonArguments, assertGitBlob, assertInstalledLock, comparisonArms, verifyBaseline, inspectBaselineDependencies, schemaTokens } from "./prepare-baseline-comparison-v07.mjs";
import { sha } from "./current-agent-acceptance-v07.mjs";

const args = () => ["--prepare-plan", "--batch=fresh-comparison-20261004-r1", `--expected-current-source-sha256=${"a".repeat(64)}`, `--expected-current-lock-sha256=${"b".repeat(64)}`, `--expected-access-profile-sha256=${sha(JSON.stringify(ACCESS_PROFILE))}`];
test("plan CLI cannot execute, load credentials, select old continuation or omit scope pins", () => {
  assert.equal(comparisonArguments(args()).batch, "fresh-comparison-20261004-r1");
  for (const more of ["--run", "--resume", "--execute-authorized", "--cases=sparse", "--key=secret", "--source=current-production-20261004-r5"]) assert.throws(() => comparisonArguments([...args(), more]));
  assert.throws(() => comparisonArguments(args().filter(a => !a.startsWith("--expected-current-lock"))));
  assert.throws(() => comparisonArguments(args().map(a => a.startsWith("--batch=") ? "--batch=current-production-20261004-r6" : a)));
});
test("baseline Git identity permits CRLF only, not semantically equivalent edits", () => {
  const bytes = Buffer.from("export const x = 1;\n"), id = createHash("sha1").update(Buffer.from(`blob ${bytes.length}\0`)).update(bytes).digest("hex");
  assert.equal(assertGitBlob(bytes, id), "exact"); assert.equal(assertGitBlob(Buffer.from("export const x = 1;\r\n"), id), "crlf_only");
  assert.throws(() => assertGitBlob(Buffer.from("export const x=1;\n"), id)); assert.throws(() => assertGitBlob(Buffer.from("export const x = 2;\n"), id));
});
test("installed lock rejects upgraded, linked, extra, altered source or integrity packages", () => {
  const pkg = { version: "1.0.0", resolved: "https://registry.npmjs.org/pkg/pkg-1.0.0.tgz", integrity: "sha512-fixture" };
  const lock = { lockfileVersion: 3, packages: { "node_modules/pkg": pkg } };
  assert.equal(assertInstalledLock(lock, lock), 1);
  for (const changed of [{ ...pkg, version: "1.0.1" }, { ...pkg, link: true }, { ...pkg, resolved: "https://other.invalid/pkg.tgz" }, { ...pkg, integrity: "other" }]) assert.throws(() => assertInstalledLock(lock, { ...lock, packages: { "node_modules/pkg": changed } }));
  assert.throws(() => assertInstalledLock(lock, { ...lock, packages: { "node_modules/extra": pkg } }));
});
test("generated schema permits formatter alignment but not changed defaults or field types", () => {
  const source = 'id String @default("two words")\ncount Int';
  assert.equal(schemaTokens(source), schemaTokens(' id   String   @default("two words")\n\n count   Int '));
  assert.notEqual(schemaTokens(source), schemaTokens('id String @default("two  words")\ncount Int'));
  assert.notEqual(schemaTokens(source), schemaTokens('id String @default("two words")\ncount Float'));
});
test("all 12 arms use identical questions and explicit native entrypoints, never R5/R6 reuse", () => {
  const arms = comparisonArms(); assert.equal(arms.length, 12); assert.equal(new Set(arms.map(a => a.directory)).size, 12);
  for (const c of ["consumer", "developer", "specific", "sparse"]) { const entries = arms.filter(a => a.caseId === c); assert.equal(new Set(entries.map(a => a.objectiveSha256)).size, 1); assert.deepEqual(entries.map(a => a.engine), [1, 2, 3]); }
  assert(arms.every(a => !a.archivedEvidenceAllowed && !a.resumedHistoryAllowed && a.initialState === "fresh_empty_database"));
  assert(arms.filter(a => a.engine < 3).every(a => a.implementation === BASELINE_COMMIT));
  assert.equal(ACCESS_PROFILE.publicMaterialsOnly, true); assert.equal(ACCESS_PROFILE.browserSessionCopy, false);
});
test("real baseline archive and separate installed dependencies are verified read-only, without a research launch", async () => {
  const realFetch = globalThis.fetch; let calls = 0; globalThis.fetch = async () => { calls++; throw Error("NO_NETWORK_IN_PLAN_TEST"); };
  try { const baseline = await verifyBaseline(), dependencies = await inspectBaselineDependencies(baseline.path); assert(baseline.checkedFiles > 20); assert.equal(dependencies.separateNodeModules, true); assert(dependencies.installedLockEntriesChecked > 0); assert.equal(calls, 0); }
  finally { globalThis.fetch = realFetch; }
});
