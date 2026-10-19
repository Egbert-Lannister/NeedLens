import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, writeFile, symlink, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { corpusFixture } from "./semantic-fidelity-v4-retest-v07.fixtures.mjs";
import { BATCH, PARENT_INPUT_SHA, policyFor } from "./semantic-fidelity-v4-retest-v07.mjs";
import { assertVerifiedTerminal, buildBlindPacket, loadVerifiedInputs, assertOutputDirectories, writePacketFiles, parseArguments } from "./prepare-fidelity-v4-blind-review-v07.mjs";

const sha = x => createHash("sha256").update(x).digest("hex");
const id = "a".repeat(24);
function fixture() {
  const corpus = corpusFixture();
  const outputs = Object.fromEntries(["control", "treatment"].map(arm => [arm, corpus.input.claims.map(claim => ({ ...structuredClone(claim), semanticReview: { protocolVersion: 1, policyRevision: policyFor(arm), fingerprint: "a".repeat(64), citations: [{ citationIndex: 0, audienceFit: "uncertain", grounding: "qualified", role: "context", groundedStatement: `Natural-language ${arm} output; meaning must stay unchanged.`, reason: "The phrase model/2026-10-03-source-fidelity-v4 is natural-language content, not metadata.", limitations: ["No adoption observed", "Evidence remains ambiguous"], model: "PRIVATE_MODEL_METADATA", reviewedAt: "PRIVATE_REVIEW_TIME" }] } }))]));
  return { corpus, outputs };
}
function verified() {
  return { batch: BATCH, integrityVerified: true, status: "both_policies_completed_pending_independent_semantic_review", semanticAcceptance: false, independentHumanAcceptance: false, inputSha256: PARENT_INPUT_SHA, manifestSha256: "b".repeat(64), executionExclusiveSha256: "a".repeat(64), executionFinishedSha256: "c".repeat(64), checks: { bothChildrenClosed: true, parentClosedAndInputVerified: true }, arms: ["control", "treatment"].map(arm => ({ arm, policy: policyFor(arm), status: "complete_pending_independent_semantic_review", processExitCode: 0, reviewedUnits: 23, allArmArtifactHashesVerified: true, finalDatabaseSha256: "d".repeat(64), artifactClosureSha256: "e".repeat(64), artifactHashes: { "reviewed-claims.json": "f".repeat(64), "child-closed.json": "b".repeat(64), "launch.json": "c".repeat(64) } })) };
}
async function directories(operation) {
  const base = await mkdtemp(path.join(os.tmpdir(), "n2c-fidelity-blind-offline-"));
  try {
    const dirs = { base, destination: path.join(base, "public"), privateDirectory: path.join(base, "private"), sourceFolder: path.join(base, "source") };
    await mkdir(dirs.sourceFolder); return await operation(dirs);
  } finally { await rm(base, { recursive: true, force: true }); }
}

test("projection preserves 17 complete originals and both 23-unit outputs without truncating/rewording", () => {
  const { corpus, outputs } = fixture();
  const long = "Beginning. " + "Original paragraph 文本\n".repeat(10000);
  corpus.input.evidence[0].text += long;
  corpus.input.evidence[0].translation = "Separate translation remains labeled, not substituted for the original.";
  corpus.input.evidence[0].metadata.sourceExplanation = "Natural-language source metadata remains intact.";
  const before = sha(JSON.stringify({ corpus, outputs }));
  const { packet, idMaps } = buildBlindPacket(corpus, outputs, ["treatment", "control"], id);
  assert.equal(packet.evidence.length, 17); assert.deepEqual(packet.versions.map(v => v.interpretations.length), [23, 23]);
  assert.equal(packet.evidence[0].text, corpus.input.evidence[0].text);
  assert.equal(packet.evidence[0].translation, corpus.input.evidence[0].translation);
  assert.deepEqual(packet.evidence[0].metadata, corpus.input.evidence[0].metadata);
  assert.equal(packet.evidence[0].author, corpus.input.evidence[0].author);
  assert.equal(packet.evidence[0].publishedAt, corpus.input.evidence[0].publishedAt);
  assert.equal(packet.evidence[0].retrievedAt, corpus.input.evidence[0].retrievedAt);
  assert.equal(packet.corrections[0].reason, corpus.input.corrections[0].reason);
  for (const [armIndex, arm] of ["treatment", "control"].entries()) for (let i = 0; i < 23; i++) {
    const projected = packet.versions[armIndex].interpretations[i], original = outputs[arm][i].semanticReview.citations[0];
    for (const field of ["groundedStatement", "reason", "limitations", "role", "audienceFit", "grounding"]) assert.deepEqual(projected.interpretation[field], original[field]);
    assert.equal(projected.quote, corpus.input.claims[i].citations[0].quote);
    assert.equal(projected.fallibleOriginalClaim.statement, corpus.input.claims[i].statement);
    assert.deepEqual(projected.fallibleOriginalClaim.limitations, corpus.input.claims[i].limitations);
    assert.ok(packet.evidence.find(e => e.evidenceId === projected.evidenceId).text.includes(projected.quote));
    assert.equal(idMaps.evidence[projected.evidenceId], corpus.input.claims[i].citations[0].evidenceId);
  }
  assert.equal(sha(JSON.stringify({ corpus, outputs })), before);
});

test("only explicit review metadata is hidden; arbitrary words in interpretation are not scrubbed", () => {
  const { corpus, outputs } = fixture();
  const { packet, labelMap } = buildBlindPacket(corpus, outputs, ["treatment", "control"], id);
  const json = JSON.stringify(packet);
  assert.ok(!json.includes("PRIVATE_MODEL_METADATA")); assert.ok(!json.includes("PRIVATE_REVIEW_TIME"));
  assert.ok(!json.includes('"policyRevision"')); assert.ok(!json.includes('"fingerprint"')); assert.ok(!json.includes('"semanticReview"'));
  assert.ok(json.includes("Natural-language treatment output")); assert.ok(json.includes("2026-10-03-source-fidelity-v4 is natural-language content"));
  assert.deepEqual(labelMap, { X: "treatment", Y: "control" }); assert.ok(!Object.hasOwn(packet, "labelMap"));
  assert.deepEqual(packet.versions.map(v => v.label), ["X", "Y"]);
});

test("arm reversal only reassigns opaque version labels, preserving every paired meaning", () => {
  const { corpus, outputs } = fixture();
  const first = buildBlindPacket(corpus, outputs, ["control", "treatment"], id).packet;
  const reversed = buildBlindPacket(corpus, outputs, ["treatment", "control"], id).packet;
  assert.deepEqual(first.evidence, reversed.evidence);
  for (let i = 0; i < 23; i++) {
    assert.deepEqual(first.versions[0].interpretations[i].interpretation, reversed.versions[1].interpretations[i].interpretation);
    assert.equal(first.versions[0].interpretations[i].pairId, reversed.versions[0].interpretations[i].pairId);
  }
});

for (const [name, mutate] of [
  ["missing original", x => x.corpus.input.evidence.pop()],
  ["missing unit", x => x.corpus.input.claims.pop()],
  ["missing arm output", x => x.outputs.control.pop()],
  ["output original altered", x => { x.outputs.control[0].statement += " changed"; }],
  ["output order changed", x => { [x.outputs.control[0], x.outputs.control[1]] = [x.outputs.control[1], x.outputs.control[0]]; }],
  ["quote no longer literal", x => { x.corpus.input.evidence[0].text = "No exact quotation"; }],
  ["unregistered review text silently dropped", x => { x.outputs.control[0].semanticReview.citations[0].extraInterpretation = "Must not silently disappear"; }],
  ["missing reason", x => { delete x.outputs.control[0].semanticReview.citations[0].reason; }],
  ["wrong policy", x => { x.outputs.control[0].semanticReview.policyRevision = policyFor("treatment"); }],
  ["multiple citations in a unit", x => { x.outputs.control[0].semanticReview.citations.push(structuredClone(x.outputs.control[0].semanticReview.citations[0])); }],
  ["duplicate source ID", x => { x.corpus.input.evidence[1].id = x.corpus.input.evidence[0].id; }],
  ["quote outside hypothesis", x => { x.corpus.input.evidence[0].hypothesisIds = []; }],
]) test(`projection rejects ${name}`, () => {
  const x = fixture(); mutate(x); assert.throws(() => buildBlindPacket(x.corpus, x.outputs, ["control", "treatment"], id), /RETEST_BLIND/);
});

test("projection rejects nonrandom-shaped IDs and duplicate or alien arms", () => {
  const x = fixture();
  for (const order of [["control", "control"], ["old", "new"], ["control"]]) assert.throws(() => buildBlindPacket(x.corpus, x.outputs, order, id));
  assert.throws(() => buildBlindPacket(x.corpus, x.outputs, ["control", "treatment"], "obvious-policy-name"));
});

test("terminal export gate accepts only independently verified complete registered arms", () => {
  assert.doesNotThrow(() => assertVerifiedTerminal(verified()));
  for (const mutate of [
    v => { v.integrityVerified = false; }, v => { v.status = "verified_closed_failure_not_accepted"; }, v => { v.semanticAcceptance = true; }, v => { v.independentHumanAcceptance = true; },
    v => { v.batch = "another-batch"; }, v => { v.inputSha256 = "0".repeat(64); }, v => { v.arms.pop(); }, v => { v.arms[1] = structuredClone(v.arms[0]); },
    v => { v.arms[0].status = "running"; }, v => { v.arms[0].processExitCode = 1; }, v => { v.checks.bothChildrenClosed = false; }, v => { v.checks.parentClosedAndInputVerified = false; }, v => { delete v.executionExclusiveSha256; }, v => { v.executionExclusiveSha256 = "changed"; },
    v => { v.arms[0].allArmArtifactHashesVerified = false; }, v => { v.arms[0].reviewedUnits = 22; }, v => { delete v.arms[0].artifactHashes["reviewed-claims.json"]; }, v => { delete v.arms[0].artifactHashes["child-closed.json"]; },
  ]) { const v = verified(); mutate(v); assert.throws(() => assertVerifiedTerminal(v), /RETEST_BLIND/); }
});

test("read gate rejects failure before attempting any artifact read", async () => {
  const v = verified(); v.status = "running";
  await assert.rejects(() => loadVerifiedInputs(v, path.join(os.tmpdir(), "does-not-exist-fidelity-blind")), /RETEST_BLIND_COMPLETE_INTEGRITY_REQUIRED/);
});
test("read gate rejects any input differing from the registered parent bytes", async () => directories(async ({ sourceFolder }) => {
  await writeFile(path.join(sourceFolder, "input.json"), JSON.stringify(fixture().corpus), { flag: "wx" });
  await assert.rejects(() => loadVerifiedInputs(verified(), sourceFolder), /RETEST_BLIND_PARENT_INPUT_CHANGED/);
}));

test("physical path guards reject equal, ancestor/descendant and source overlap before output creation", async () => directories(async d => {
  await assertOutputDirectories(d.destination, d.privateDirectory, d.sourceFolder);
  for (const [publicDir, privateDir] of [[d.destination, d.destination], [d.base, d.privateDirectory], [d.destination, path.join(d.destination, "maps")], [d.privateDirectory, d.base], [path.join(d.sourceFolder, "public"), d.privateDirectory], [d.destination, path.join(d.sourceFolder, "maps")]]) await assert.rejects(() => assertOutputDirectories(publicDir, privateDir, d.sourceFolder), /DIRECTORY_OVERLAP/);
}));

test("physical path guards reject a junction alias that hides overlapping review directories", async () => directories(async d => {
  await mkdir(d.destination); await mkdir(d.privateDirectory);
  const alias = path.join(d.base, "public-alias"); await symlink(d.privateDirectory, alias, process.platform === "win32" ? "junction" : "dir");
  await assert.rejects(() => assertOutputDirectories(alias, d.privateDirectory, d.sourceFolder), /DIRECTORY_OVERLAP/);
  await assert.rejects(() => assertOutputDirectories(path.join(alias, "nested-new"), d.privateDirectory, d.sourceFolder), /DIRECTORY_OVERLAP/);
}));

test("write-once files use a separate private map and never overwrite a prior export", async () => directories(async d => {
  const { corpus, outputs } = fixture(), projection = buildBlindPacket(corpus, outputs, ["control", "treatment"], id);
  const request = { ...d, opaqueId: id, packet: projection.packet, provenance: { labelMap: projection.labelMap, idMaps: projection.idMaps, fixtureOnly: true } };
  const out = await writePacketFiles(request), before = await readFile(out.packetPath);
  const mapping = JSON.parse(await readFile(out.mappingPath, "utf8"));
  assert.equal(mapping.packetSha256, sha(before)); assert.deepEqual(mapping.labelMap, { X: "control", Y: "treatment" });
  assert.equal(path.dirname(out.mappingPath), d.privateDirectory); assert.equal(path.dirname(out.packetPath), d.destination);
  await assert.rejects(() => writePacketFiles(request), error => error.code === "EEXIST");
  assert.deepEqual(await readFile(out.packetPath), before);
}));

test("existing packet is preserved on collision; private failure audit is not erased", async () => directories(async d => {
  await mkdir(d.destination); const packetPath = path.join(d.destination, `review-${id}.json`); await writeFile(packetPath, "old packet", { flag: "wx" });
  const { corpus, outputs } = fixture(), projection = buildBlindPacket(corpus, outputs, ["control", "treatment"], id);
  await assert.rejects(() => writePacketFiles({ ...d, opaqueId: id, packet: projection.packet, provenance: { fixtureOnly: true } }), error => error.code === "EEXIST");
  assert.equal(await readFile(packetPath, "utf8"), "old packet");
  assert.equal(JSON.parse(await readFile(path.join(d.privateDirectory, `${BATCH}-packet-provenance.json`), "utf8")).fixtureOnly, true);
}));

test("CLI is restricted to the one batch and an explicit export destination", () => {
  const args = ["--prepare", `--batch=${BATCH}`, "--destination=D:/test"];
  assert.deepEqual(parseArguments(args), { destination: "D:/test" });
  for (const bad of [[], args.slice(1), [...args, "--run"], [...args, args[0]], ["--prepare", "--batch=old", "--destination=D:/test"], ["--prepare", `--batch=${BATCH}`, "--destination="]]) assert.throws(() => parseArguments(bad), /ARGUMENT_REJECTED/);
});
