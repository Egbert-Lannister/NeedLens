import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { argumentsFor, assertNoSecrets, assertPlanScope, claimArm, executionEnvironment, FIXTURES, KIND, MARKET_INSTRUCTION, objectiveFor, safeFailure, SOURCES, TARGET, ACCEPTANCE_EXECUTION_PROFILE, acceptanceExecutionProfile } from "./current-agent-acceptance-v07.mjs";
import { assertClientTarget, bindClientTransport } from "./continue-benchmark-v07.mjs";

const env = { PATH: "runtime", DATABASE_URL: "business", DEEPSEEK_API_KEY: "old-private-key", OPENAI_API_KEY: "wrong", OPENAI_LOG: "debug", NODE_OPTIONS: "--require=unsafe", HTTPS_PROXY: "private-proxy", AUTH_SECRET: "private-auth" };
const credentials = { baseUrl: TARGET.endpoint, apiKey: "fixture-not-real-credential" };
test("prepare/check/preflight are offline, run and resume require explicit authorization", () => {
  for (const mode of ["prepare", "check", "preflight"]) assert.equal(argumentsFor([`--${mode}`, "--batch=fresh", "--cases=consumer"]).mode, mode);
  for (const mode of ["run", "resume"]) {
    assert.throws(() => argumentsFor([`--${mode}`, "--batch=fresh"]), /EXPLICIT/);
    assert.equal(argumentsFor([`--${mode}`, "--batch=fresh", "--execute-authorized"]).mode, mode);
  }
  assert.throws(() => argumentsFor(["--prepare", "--batch=fresh", "--execute-authorized"]), /EXPLICIT/);
});
test("only known unique cases, arguments and non-path batch names are accepted", () => {
  for (const args of [["--prepare", "--run", "--batch=x"], ["--prepare", "--batch=../x"], ["--prepare", "--batch=x", "--cases=consumer,consumer"], ["--prepare", "--batch=x", "--cases=unknown"], ["--prepare", "--batch=x", "--batch=y"], ["--run", "--batch=x", "--execute-authorized", "--endpoint=https://wrong"]]) assert.throws(() => argumentsFor(args));
});
test("four fixtures retain actual full research input rather than archived evidence", () => {
  assert.equal(KIND, "fresh_current_production_agent_acceptance_v1");
  assert.deepEqual(Object.keys(FIXTURES), ["consumer", "developer", "specific", "sparse"]);
  for (const id of Object.keys(FIXTURES)) { assert.ok(objectiveFor(id).includes(FIXTURES[id].question)); assert.ok(objectiveFor(id).includes(FIXTURES[id].audience)); assert.ok(objectiveFor(id).includes(MARKET_INSTRUCTION)); }
  assert.equal(SOURCES.length, 9);
});
test("environment has exact gateway/model and whitelisted source settings, no business settings or fallback", () => {
  const actual = executionEnvironment(env, { TAVILY_API_KEY: "source-fixture", DATABASE_URL: "business", OPENAI_API_KEY: "wrong-source" }, credentials);
  assert.equal(actual.OPENAI_BASE_URL, "https://sytokens.cn/v1"); assert.equal(actual.OPENAI_MODEL, "gpt-6-luna"); assert.equal(actual.OPENAI_API_KEY, credentials.apiKey); assert.equal(actual.TAVILY_API_KEY, "source-fixture");
  assert.equal(actual.RESEARCH_MODEL_PRICES_JSON, "{}"); assert.equal(actual.RESEARCH_MODEL_TIMEOUT_MS, "300000"); assert.equal(actual.RESEARCH_AGENT_ENGINE, "v3");
  for (const name of ["DATABASE_URL", "DEEPSEEK_API_KEY", "AUTH_SECRET", "OPENAI_LOG", "NODE_OPTIONS", "HTTPS_PROXY"]) assert.equal(actual[name], undefined);
  assert.throws(() => executionEnvironment(env, {}, { ...credentials, baseUrl: "https://api.openai.com/v1" }));
});
test("explicit Sol timing profile preserves legacy defaults and rejects arbitrary profile overrides", () => {
  const inherited = { ...env, OPENAI_MODEL: "arbitrary", RESEARCH_TRANSACTION_TIMING: "1" };
  const old = executionEnvironment(inherited, {}, credentials);
  assert.equal(old.OPENAI_MODEL, "gpt-6-luna"); assert.equal(old.RESEARCH_TRANSACTION_TIMING, undefined);
  const selected = acceptanceExecutionProfile(ACCEPTANCE_EXECUTION_PROFILE);
  assert.deepEqual(selected, { target: { endpoint: "https://sytokens.cn/v1", model: "gpt-5.6-sol" }, transactionTiming: true });
  const current = executionEnvironment({ ...inherited, RESEARCH_TRANSACTION_TIMING: "0" }, {}, credentials, undefined, ACCEPTANCE_EXECUTION_PROFILE);
  assert.equal(current.OPENAI_MODEL, selected.target.model); assert.equal(current.OPENAI_BASE_URL, selected.target.endpoint); assert.equal(current.RESEARCH_TRANSACTION_TIMING, "1");
  assert.equal(current.RESEARCH_MODEL_TIMEOUT_MS, old.RESEARCH_MODEL_TIMEOUT_MS);
  for (const profile of [null, "", "gpt-5.6-sol", { model: "gpt-5.6-sol" }]) assert.throws(() => executionEnvironment(env, {}, credentials, undefined, profile), /EXECUTION_PROFILE_INVALID/);
});
test("search provider is explicit at prepare and frozen into execution, never changed by run arguments", () => {
  assert.equal(argumentsFor(["--prepare", "--batch=x", "--search-provider=tavily"]).searchProvider, "tavily");
  assert.equal(argumentsFor(["--prepare", "--batch=x", "--search-provider=auto"]).searchProvider, "auto");
  assert.throws(() => argumentsFor(["--run", "--batch=x", "--execute-authorized", "--search-provider=tavily"]), /FROZEN_AT_PREPARE/);
  const result = executionEnvironment({ ...env, WEB_SEARCH_PROVIDER: "duckduckgo" }, { TAVILY_API_KEY: "test-credential", WEB_SEARCH_PROVIDER: "auto" }, credentials, { searchProvider: "tavily" });
  assert.equal(result.WEB_SEARCH_PROVIDER, "tavily");
  assert.throws(() => executionEnvironment(env, {}, credentials, { searchProvider: "tavily" }), /TAVILY_CREDENTIAL_REQUIRED/);
  assert.equal(executionEnvironment(env, { WEB_SEARCH_PROVIDER: "tavily" }, credentials, { searchProvider: "auto" }).WEB_SEARCH_PROVIDER, "auto");
  assert.throws(() => executionEnvironment(env, {}, credentials, { searchProvider: "unexpected" }), /INVALID_FROZEN/);
});
test("plan approval refuses unapproved market or source expansion", () => {
  const plan = { markets: [{ language: "zh", priority: 1 }, { language: "en", priority: 1 }], sourceIds: SOURCES };
  assert.doesNotThrow(() => assertPlanScope(plan));
  for (const markets of [[{ language: "zh", priority: 1 }], [{ language: "zh", priority: 1 }, { language: "zh", priority: 1 }], [{ language: "zh", priority: 1 }, { language: "en", region: "US", priority: 1 }], [{ language: "zh", priority: 2 }, { language: "en", priority: 1 }]]) assert.throws(() => assertPlanScope({ ...plan, markets }));
  assert.throws(() => assertPlanScope({ ...plan, sourceIds: ["private_import"] }));
});
test("artifact checks prohibit raw, encoded, JSON-escaped and base64 credentials", () => {
  const secret = "example-secret/with-special";
  for (const text of [secret, encodeURIComponent(secret), Buffer.from(secret).toString("base64"), "sk-12345678901234567890"]) assert.throws(() => assertNoSecrets(Buffer.from(text), [secret]));
  assert.doesNotThrow(() => assertNoSecrets(Buffer.from("public original text"), [secret]));
});
test("safe errors never retain raw message, URL, stack or arbitrary diagnostic content", () => {
  assert.deepEqual(safeFailure({ status: 403, message: "private secret", stack: "private", code: "MODEL_DENIED" }), { code: "MODEL_DENIED", httpStatus: 403 });
  assert.deepEqual(safeFailure({ code: "https://private?key=secret" }), { code: "CURRENT_ACCEPTANCE_FAILED" });
});
test("actual-client observation retains exact model body and response without outputs mocked", async () => {
  const target = { endpoint: TARGET.endpoint, gatewayDeclaredModel: TARGET.model, adapterModelLabel: `openai/${TARGET.model}` };
  const config = { provider: "openai", model: TARGET.model, label: target.adapterModelLabel, client: { baseURL: TARGET.endpoint } };
  assert.doesNotThrow(() => assertClientTarget(config, target));
  assert.throws(() => assertClientTarget({ ...config, model: "other" }, target));
  const body = JSON.stringify({ model: TARGET.model, messages: [{ role: "user", content: "approved public text" }] });
  let calls = 0;
  bindClientTransport(config, target, async (input, init) => { calls++; assert.equal(input, `${TARGET.endpoint}/chat/completions`); assert.equal(init.body, body); assert.equal(new Headers(init.headers).has("content-length"), false); return new Response('{"unmodified":true}', { status: 200 }); }, () => {}, [credentials.apiKey]);
  const response = await config.client.fetch(`${TARGET.endpoint}/chat/completions`, { body, headers: { "content-length": String(Buffer.byteLength(body)) } });
  assert.equal(await response.text(), '{"unmodified":true}'); assert.equal(calls, 1);
  await assert.rejects(() => config.client.fetch("https://api.openai.com/v1/chat/completions", { body }));
  assert.equal(calls, 1);
});
test("per-arm lock forbids duplicate execution and archives release without deleting audit", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "n2c-current-lock-"));
  try {
    await mkdir(path.join(directory, "execution"));
    const lock = await claimArm(directory, "execution", false);
    await assert.rejects(() => claimArm(directory, "other", false), /ARM_EXECUTOR_LOCKED/);
    await lock.child(process.pid);
    await assert.rejects(() => claimArm(directory, "other", true, { alive: () => true }), /STILL_ACTIVE/);
    const destination = path.join(directory, "execution/released-executor-lock");
    await lock.release(destination);
    assert.equal(JSON.parse(await readFile(path.join(destination, "owner.json"), "utf8")).execution, "execution");
  } finally { assert.ok(path.resolve(directory).startsWith(path.resolve(tmpdir()) + path.sep + "n2c-current-lock-")); await rm(directory, { recursive: true }); }
});
test("dead parent plus dead registered child may resume; unknown child identity may not", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "n2c-current-lock-"));
  try {
    const original = await claimArm(directory, "old", false);
    await assert.rejects(() => claimArm(directory, "new", true, { alive: () => false }), /STILL_ACTIVE_OR_UNVERIFIED/);
    await original.child(123);
    const recovered = await claimArm(directory, "new", true, { alive: () => false });
    await mkdir(path.join(directory, "new"));
    await recovered.release(path.join(directory, "new/released-executor-lock"));
  } finally { assert.ok(path.resolve(directory).startsWith(path.resolve(tmpdir()) + path.sep + "n2c-current-lock-")); await rm(directory, { recursive: true }); }
});
