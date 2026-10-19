import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { SOURCE, SOURCE_SHA256, ROOT, sha256, APPENDIX_MARKER } from "./gateway-report-review-v07.mjs";
import { prepareShards, buildShardRequest, validateShardOutput, buildAggregateRequest, validateAggregateOutput, splitSourcePassages, HYPOTHESIS_IDS } from "./gateway-chunked-contract-v07.mjs";
import path from "node:path";

const sourceBytes = await readFile(path.join(ROOT, SOURCE));
const packet = JSON.parse(sourceBytes.toString("utf8"));
const clone = value => JSON.parse(JSON.stringify(value));
const shards = prepareShards(packet);
const requests = shards.map(shard => buildShardRequest(shard, packet));
function validRaw(index = 0) {
  const { context, registry } = requests[index];
  const ref = Object.keys(registry.sourcePassages).find(r => registry.sourcePassages[r].metadata.completeness === "full");
  return { findings: [{ priority: "P2", kind: "claim", hypothesisIds: ["h1"], sourceRefs: [ref], reportRefs: ["t0"], explanation: "测试问题：需要核查原文与报告的对应关系。" }], observations: [{ hypothesisId: "h1", status: "context", sourceRefs: [ref], statement: "测试观察：这是公共来源中的有限陈述。", limitations: ["仅为测试，不能据此作语义结论。"] }], coverage: { reviewedEvidenceIds: [...context.expectedEvidenceIds], limitations: ["仅本分片；覆盖是模型自报。"] } };
}
function validOutputs() { return requests.map(({ context, registry }, index) => validateShardOutput(validRaw(index), context, registry)); }
function validAggregate(context) {
  return { verdict: "needs_revision", summary: "同一公开语料的修订示例，不代表产品验证。", findingAssessments: context.expectedFindingIds.map(findingId => ({ findingId, disposition: "accept", explanation: "测试综合判断。" })), hypotheses: HYPOTHESIS_IDS.map(hypothesisId => ({ hypothesisId, judgment: "insufficient", conclusion: "仍缺乏直接验证。", supportRefs: [], opposeRefs: [], contextRefs: [], unknowns: ["目标人群需求未验证。"] })), marketDifferences: ["zh", "en"].map(market => ({ market, assessment: "公开样本不能代表该语言市场。", sourceRefs: [], limitations: ["覆盖有限。"] })), limitations: ["综合仅见已选原文，未见全部 195 条。"], nextActions: ["补充直接用户访谈。"] };
}

test("uses exactly the pinned frozen source without changing the old pipeline", () => {
  assert.equal(sha256(sourceBytes), SOURCE_SHA256);
  assert.equal(shards.length, 6);
  const ids = shards.flatMap(shard => shard.evidenceIds);
  assert.equal(ids.length, 195); assert.equal(new Set(ids).size, 195);
  assert.deepEqual(new Set(ids), new Set(packet.evidence.map(e => e.id)));
  const sizes = shards.map(s => s.originalBytes);
  assert.ok(Math.max(...sizes) / Math.min(...sizes) < 1.1, "six bins roughly byte balanced");
  assert.equal(JSON.stringify(prepareShards(packet)), JSON.stringify(shards));
});

test("every original reconstructs exactly, provenance retained, main report complete and appendix absent", () => {
  const before = packet.report.slice(0, packet.report.indexOf(APPENDIX_MARKER));
  for (const { bytes, context, registry } of requests) {
    assert.equal(context.partialCorpus, true);
    assert.deepEqual(context.expectedHypothesisIds, HYPOTHESIS_IDS);
    assert.equal(context.reportPassages.map(p => p.text).join(""), before);
    assert.equal(Object.values(registry.reportPassages).map(p => p.text).join(""), before);
    assert.equal(context.reportPassages.some(p => p.text.includes(APPENDIX_MARKER)), false);
    assert.equal(own(context, "mainReport"), false);
    for (const record of context.originals) {
      assert.equal(own(record, "text"), false);
      const original = packet.evidence.find(e => e.id === record.id);
      assert.equal(record.passages.map(p => p.text).join(""), original.text);
      assert.equal(record.author, original.author); assert.equal(record.publishedAt, original.publishedAt);
      assert.deepEqual(record.metadata, original.metadata);
      assert.equal(record.sourceParentRef, original.sourceParentRef);
      let offset = 0;
      for (const passage of record.passages) {
        assert.equal(passage.start, offset); assert.ok(passage.text.length <= 800);
        assert.equal(original.text.slice(passage.start, passage.end), passage.text); offset = passage.end;
      }
      assert.equal(offset, original.text.length);
    }
    const rebuilt = buildShardRequest(shards.find(s => s.id === context.shardId), packet);
    assert.equal(sha256(bytes), sha256(rebuilt.bytes));
    assert.equal(JSON.parse(bytes).model, "gpt-6-luna");
  }
});
const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

test("passage boundaries preserve whitespace, CRLF and surrogate pairs", () => {
  const text = "a".repeat(799) + "😀\r\n" + " ".repeat(796) + "\r\nEND\t";
  const passages = splitSourcePassages(text, "p99");
  assert.equal(passages.map(p => p.text).join(""), text);
  assert.ok(passages.every(p => p.text.length <= 800 && !/[\uD800-\uDBFF]$/.test(p.text) && !/^\n/.test(p.text)));
});

test("metadata allowlist never forwards arbitrary injected fields", () => {
  const altered = clone(packet);
  altered.evidence[0].secretInternalReview = "do not forward";
  altered.evidence[0].metadata.priorReviewer = "do not forward";
  const shard = prepareShards(altered).find(s => s.evidenceIds.includes(altered.evidence[0].id));
  const { context } = buildShardRequest(shard, altered);
  const record = context.originals.find(e => e.id === altered.evidence[0].id);
  assert.equal(own(record, "secretInternalReview"), false); assert.equal(own(record.metadata, "priorReviewer"), false);
});

test("valid shard refs expand to exact source and report quotations with stable finding IDs", () => {
  const { context, registry } = requests[0];
  const result = validateShardOutput(validRaw(), context, registry);
  assert.equal(result.findings[0].id, "shard-1-f1");
  assert.equal(result.coverage.type, "model_self_report_not_independently_verified");
  const quote = result.findings[0].evidenceQuotes[0];
  assert.equal(packet.evidence.find(e => e.id === quote.evidenceId).text.slice(quote.start, quote.end), quote.quote);
  assert.equal(result.findings[0].reportQuotes[0].quote, registry.reportPassages.t0.text);
  const omission = validRaw(); omission.findings[0].kind = "omission"; omission.findings[0].reportRefs = [];
  assert.doesNotThrow(() => validateShardOutput(omission, context, registry));
});

test("rejects unknown/wrong-shard refs, missing coverage, raw quotes and global verdicts", () => {
  const { context, registry } = requests[0];
  for (const ref of ["p999999-0", Object.keys(requests[1].registry.sourcePassages)[0]]) {
    const raw = validRaw(); raw.findings[0].sourceRefs = [ref];
    assert.throws(() => validateShardOutput(raw, context, registry), { code: "UNKNOWN_OR_WRONG_SCOPE_SOURCE_REF" });
  }
  const missing = validRaw(); missing.coverage.reviewedEvidenceIds.pop();
  assert.throws(() => validateShardOutput(missing, context, registry), { code: "SHARD_COVERAGE_INCOMPLETE_OR_UNKNOWN" });
  const unknown = validRaw(); unknown.coverage.reviewedEvidenceIds[0] = "rUNKNOWN";
  assert.throws(() => validateShardOutput(unknown, context, registry), { code: "SHARD_COVERAGE_INCOMPLETE_OR_UNKNOWN" });
  const quote = validRaw(); quote.findings[0].quote = "模型改写的引文";
  assert.throws(() => validateShardOutput(quote, context, registry), { code: "INVALID_FINDING_KEYS" });
  const verdict = validRaw(); verdict.verdict = "pass";
  assert.throws(() => validateShardOutput(verdict, context, registry), { code: "INVALID_SHARD_KEYS" });
  const claim = validRaw(); claim.findings[0].reportRefs = [];
  assert.throws(() => validateShardOutput(claim, context, registry), { code: "UNKNOWN_REPORT_REF" });
  const over = validRaw(); over.findings = Array.from({ length: 37 }, () => clone(over.findings[0]));
  assert.throws(() => validateShardOutput(over, context, registry), { code: "SHARD_OUTPUT_COUNT_LIMIT" });
});

test("snippets can provide context but cannot establish support or opposition", () => {
  const index = requests.findIndex(request => Object.values(request.registry.sourcePassages).some(p => p.metadata.completeness === "snippet"));
  const { context, registry } = requests[index];
  const ref = Object.keys(registry.sourcePassages).find(r => registry.sourcePassages[r].metadata.completeness === "snippet");
  for (const status of ["support", "oppose"]) {
    const raw = validRaw(index); raw.observations[0].sourceRefs = [ref]; raw.observations[0].status = status;
    assert.throws(() => validateShardOutput(raw, context, registry), { code: "SEARCH_SNIPPET_CANNOT_ESTABLISH_FACT" });
  }
  const raw = validRaw(index); raw.observations[0].sourceRefs = [ref];
  assert.doesNotThrow(() => validateShardOutput(raw, context, registry));
});

test("aggregation preserves all six outputs and all findings, discloses omitted originals", () => {
  const outputs = validOutputs();
  const { context, registry, bytes } = buildAggregateRequest(outputs, packet);
  assert.equal(context.shardOutputs.length, 6);
  assert.equal(context.expectedFindingIds.length, outputs.reduce((n, o) => n + o.findings.length, 0));
  assert.equal(context.shardOutputs.reduce((n, o) => n + o.observations.length, 0), outputs.reduce((n, o) => n + o.observations.length, 0));
  assert.equal(context.aggregateScope.allOriginalTextsProvidedToAggregate, false);
  assert.equal(context.aggregateScope.originalCorpusCount, 195);
  assert.equal(context.aggregateScope.selectedOriginalCount + context.aggregateScope.uncitedOriginalIds.length, 195);
  assert.equal(context.selectedOriginalPassages.length, Object.keys(registry.sourcePassages).length);
  assert.equal(sha256(bytes), sha256(buildAggregateRequest(outputs, packet).bytes));
  assert.throws(() => buildAggregateRequest(outputs.slice(1), packet), { code: "ALL_SIX_SHARD_OUTPUTS_REQUIRED" });
  const tampered = clone(outputs); tampered[0].findings[0].evidenceQuotes[0].quote = "invented";
  assert.equal(sha256(buildAggregateRequest(tampered, packet).bytes), sha256(bytes), "refs are expanded again; caller quotes never trusted");
});

test("aggregate validates every finding, hypothesis and market, known selected refs only", () => {
  const { context, registry } = buildAggregateRequest(validOutputs(), packet);
  const raw = validAggregate(context);
  const result = validateAggregateOutput(raw, context, registry);
  assert.equal(result.qualityAcceptance, "schema_and_registered_provenance_only_not_semantic_verification");
  const missing = clone(raw); missing.findingAssessments.pop();
  assert.throws(() => validateAggregateOutput(missing, context, registry), { code: "ALL_FINDINGS_MUST_BE_ASSESSED" });
  const hypothesis = clone(raw); hypothesis.hypotheses.pop();
  assert.throws(() => validateAggregateOutput(hypothesis, context, registry), { code: "AGGREGATE_HYPOTHESES_INCOMPLETE" });
  const market = clone(raw); market.marketDifferences.pop();
  assert.throws(() => validateAggregateOutput(market, context, registry), { code: "BOTH_MARKETS_REQUIRED" });
  const unknown = clone(raw); unknown.hypotheses[0].contextRefs = ["p9999-0"];
  assert.throws(() => validateAggregateOutput(unknown, context, registry), { code: "UNKNOWN_AGGREGATE_SOURCE_REF" });
  const unsupported = clone(raw); unsupported.hypotheses[0].judgment = "supported";
  assert.throws(() => validateAggregateOutput(unsupported, context, registry), { code: "SUPPORTED_JUDGMENT_REQUIRES_SOURCES" });
  const pass = clone(raw); pass.verdict = "pass";
  assert.throws(() => validateAggregateOutput(pass, context, registry), { code: "ACCEPTED_FINDING_REQUIRES_REVISION" });
});
