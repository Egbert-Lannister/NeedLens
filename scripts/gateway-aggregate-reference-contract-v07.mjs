/** Pure adapter: repair aggregate citation arrays without editing any other aggregate fields. */
import { sha256 } from "./gateway-report-review-v07.mjs";
import { buildReferenceRepair, validateReferenceRepair } from "./gateway-reference-repair-contract-v07.mjs";

const ensure = (condition, code) => { if (!condition) throw Object.assign(new Error(code), { code }); };
const json = value => JSON.stringify(value);
const clone = value => JSON.parse(json(value));

function syntheticInput(raw, registry) {
  ensure(raw && Array.isArray(raw.hypotheses) && Array.isArray(raw.marketDifferences), "AGGREGATE_REPAIR_INVALID_RAW_OUTPUT");
  ensure(registry && registry.sourcePassages && typeof registry.sourcePassages === "object" && !Array.isArray(registry.sourcePassages), "AGGREGATE_REPAIR_INVALID_REGISTRY");
  const observations = [], pathMap = [];
  const add = (aggregatePath, refs, role, statement, limitations) => {
    const index = observations.length;
    // An originally empty unused array is valid; nonempty support/opposition must retain a source.
    const status = Array.isArray(refs) && refs.length === 0 ? "unknown" : role;
    const hypothesisId = aggregatePath.startsWith("hypotheses.") ? raw.hypotheses[Number(aggregatePath.split(".")[1])].hypothesisId : "market-context";
    observations.push({ hypothesisId, status, sourceRefs: refs, statement, limitations });
    pathMap.push({ path: `observations.${index}.sourceRefs`, aggregatePath });
  };
  raw.hypotheses.forEach((hypothesis, index) => {
    ensure(hypothesis && typeof hypothesis === "object" && !Array.isArray(hypothesis), "AGGREGATE_REPAIR_INVALID_HYPOTHESIS");
    for (const [field, role] of [["supportRefs", "support"], ["opposeRefs", "oppose"], ["contextRefs", "context"]]) {
      const aggregatePath = `hypotheses.${index}.${field}`;
      add(aggregatePath, hypothesis[field], role, json({ aggregatePath, citationRole: role, hypothesisId: hypothesis.hypothesisId, judgment: hypothesis.judgment, conclusion: hypothesis.conclusion, unknowns: hypothesis.unknowns }), hypothesis.unknowns);
    }
  });
  raw.marketDifferences.forEach((market, index) => {
    ensure(market && typeof market === "object" && !Array.isArray(market), "AGGREGATE_REPAIR_INVALID_MARKET");
    const aggregatePath = `marketDifferences.${index}.sourceRefs`;
    add(aggregatePath, market.sourceRefs, "context", json({ aggregatePath, market: market.market, assessment: market.assessment, limitations: market.limitations }), market.limitations);
  });
  return {
    raw: { findings: [], observations, coverage: { reviewedEvidenceIds: [], limitations: ["Synthetic adapter for immutable aggregate citation arrays only."] } },
    registry: { ...registry, shardId: "aggregate-selected-passages" }, pathMap,
  };
}

export function buildAggregateReferenceRepair(raw, aggregateContext, registry) {
  ensure(aggregateContext && typeof aggregateContext === "object" && !Array.isArray(aggregateContext), "AGGREGATE_REPAIR_CONTEXT_REQUIRED");
  const synthetic = syntheticInput(raw, registry);
  const inner = buildReferenceRepair(synthetic.raw, { shardId: synthetic.registry.shardId }, synthetic.registry);
  const context = {
    version: 1, purpose: "Aggregate source-reference repair only; all prose, assessments, verdict and unknowns remain immutable.",
    rawOutputSha256: sha256(json(raw)), registrySha256: sha256(json(registry)), aggregateContextSha256: sha256(json(aggregateContext)),
    aggregateContext, pathMap: synthetic.pathMap, innerContext: inner.context,
  };
  return { bytes: inner.bytes, context };
}

/** Returns raw aggregate JSON; caller must run the original validateAggregateOutput. */
export function validateAggregateReferenceRepair(reply, raw, repairContext, registry) {
  ensure(repairContext?.rawOutputSha256 === sha256(json(raw)), "AGGREGATE_REPAIR_RAW_OUTPUT_CHANGED");
  ensure(repairContext?.registrySha256 === sha256(json(registry)), "AGGREGATE_REPAIR_REGISTRY_CHANGED");
  ensure(repairContext?.aggregateContextSha256 === sha256(json(repairContext.aggregateContext)), "AGGREGATE_REPAIR_CONTEXT_CHANGED");
  const expected = buildAggregateReferenceRepair(raw, repairContext.aggregateContext, registry);
  ensure(json(repairContext) === json(expected.context), "AGGREGATE_REPAIR_CONTEXT_CHANGED");
  const synthetic = syntheticInput(raw, registry);
  const fixedSynthetic = validateReferenceRepair(reply, synthetic.raw, repairContext.innerContext, synthetic.registry);
  const repaired = clone(raw);
  for (const field of repairContext.innerContext.fields) {
    const mapping = synthetic.pathMap.find(entry => entry.path === field.path);
    const [, observationIndex] = field.path.split(".");
    const [collection, index, key] = mapping.aggregatePath.split(".");
    repaired[collection][Number(index)][key] = [...fixedSynthetic.observations[Number(observationIndex)].sourceRefs];
  }
  return repaired;
}
