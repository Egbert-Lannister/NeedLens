/** Synthetic harness boundaries. Never prepares, launches, or reads a research DB. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  BATCH, KIND, POLICY, REGISTRY, TARGET, argumentsFor, executionEnvironment,
  validateModelRequest, frozenSystemText, assertLaunch, harnessHashes,
} from "./quote-audience-probe-v07.mjs";

test("pins one original Bookmarks unit and a newly published-policy identity", () => {
  assert.equal(BATCH, "quote-audience-probe-20261004-r1");
  assert.equal(KIND, "one_fixed_quote_audience_unit_v1");
  assert.equal(POLICY, "2026-10-04-quote-only-applicability-v3");
  assert.deepEqual(REGISTRY, [{ id: "bookmarks-reminder", arm: "consumer", claimId: "cmutnk9f4010fhvycs2eesj6p", execution: "2026-10-04T11-07-53-339Z-0a566069", call: "000071", unit: "u0" }]);
  assert.equal(TARGET.endpoint, "https://sytokens.cn/v1"); assert.equal(TARGET.gatewayDeclaredModel, "gpt-6-luna");
});
test("prepare requires source hash and run requires explicit approval, with no semantic rerun switch", () => {
  assert.equal(argumentsFor(["--prepare", `--batch=${BATCH}`, `--source-sha=${"a".repeat(64)}`]).mode, "prepare");
  assert.throws(() => argumentsFor(["--run", `--batch=${BATCH}`]));
  assert.throws(() => argumentsFor(["--run", `--batch=${BATCH}`, "--execute-approved", "--until-pass"]));
  assert.equal(argumentsFor(["--run", `--batch=${BATCH}`, "--execute-approved"]).mode, "run");
});
test("child environment removes other provider/source credentials and does not enable older probes", () => {
  const env = executionEnvironment({ PATH: "fixture", DEEPSEEK_API_KEY: "not-real", NEED2CODE_QUOTE_APPLICABILITY_PROBE: "1", RESEARCH_MODEL_TIMEOUT_MS: "999" }, "synthetic-not-a-real-key");
  assert.equal(env.DEEPSEEK_API_KEY, undefined); assert.equal(env.NEED2CODE_QUOTE_APPLICABILITY_PROBE, undefined);
  assert.equal(env.NEED2CODE_QUOTE_AUDIENCE_PROBE, "1"); assert.equal(env.OPENAI_MODEL, "gpt-6-luna");
});
test("exact original payload remains fixed in initial requests and structural repair", () => {
  const expected = { exactQuote: "A synthetic quotation.", units: [{ unitRef: "u0" }] }, system = "synthetic fixed system";
  const body = payload => JSON.stringify({ model: TARGET.gatewayDeclaredModel, temperature: 0.2, response_format: { type: "json_object" }, messages: [{ role: "system", content: system }, { role: "user", content: JSON.stringify(payload) }] });
  assert.equal(validateModelRequest(body(expected), expected, system).proof.kind, "initial_or_transport_retry");
  assert.throws(() => validateModelRequest(body({ ...expected, exactQuote: "Added audience facts." }), expected, system));
  const repair = { originalInput: expected, invalidOutput: {}, validation: { errors: ["shape only"] }, instruction: "repair schema" };
  assert.equal(validateModelRequest(body(repair), expected, system).proof.kind, "one_structural_repair_or_its_transport_retry");
  assert.throws(() => validateModelRequest(body({ ...repair, preferredAudienceFit: "uncertain" }), expected, system));
});
test("new literal production prompt distinguishes unknown population from incompatible population", async () => {
  const system = frozenSystemText(await readFile("src/lib/research/v3/quote-fidelity.ts", "utf8"));
  assert.match(system, /mismatch requires affirmative evidence IN THIS EXACT QUOTE/);
  assert.match(system, /uncertainty, NOT affirmative mismatch/);
  assert.doesNotMatch(system, /Bookmarks|Cubox|Apicat|cmutnk9/);
});
test("launch is bound to immutable manifest rather than merely provider success", () => {
  assert.throws(() => assertLaunch({ batch: BATCH, kind: KIND, authority: "implied", manifestSha256: "x", launchId: "0".repeat(36) }, "x"));
  assertLaunch({ batch: BATCH, kind: KIND, authority: "explicit --execute-approved", manifestSha256: "x", launchId: "00000000-0000-0000-0000-000000000000" }, "x");
});
test("transitive harness closure includes new worker and configuration, not old live harness", async () => {
  const hashes = await harnessHashes();
  for (const file of ["quote-audience-probe-v07.mjs", "quote-audience-probe-v07.config.ts", "quote-audience-probe-v07.worker.test.ts"]) assert.match(hashes[file], /^[a-f0-9]{64}$/);
  assert.equal(hashes["quote-applicability-probe-v07.worker.test.ts"], undefined);
});
