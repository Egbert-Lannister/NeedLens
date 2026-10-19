import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm, rmdir, rename } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { digest, readTerminal, summarizeTerminal, summaryArguments, sourceForUrl } from "./fresh-matrix-terminal-summary-v07.mjs";
import { readRecoveryProvenance, verifyPublicProvenance } from "./fresh-matrix-semantic-review-v07.mjs";
import { FOLLOWUP_FAILURE_LINEAGE_PROTOCOL, failureAncestry, ancestryDigest } from "./fresh-matrix-failure-lineage-v07.mjs";

const at = "2026-10-04T10:00:00.000Z", finish = "2026-10-04T10:00:03.000Z";
const eventAt = "2026-10-04T10:00:01.000Z", eventEnd = "2026-10-04T10:00:02.000Z";
const H = "a".repeat(64), ownerId = "benchmark-v07-isolated-owner";
function events(number, service, url, { body, response = {}, status = 200, fail, unfinished = false } = {}) {
  const u = new URL(url), method = ["model", "tavily_search", "firecrawl_public_scrape"].includes(service) ? "POST" : "GET";
  const shared = { number, service, caseId: "specific", origin: u.origin, path: u.pathname, method, startedAt: eventAt };
  const start = { ...shared, type: "started", publicRequest: { url, method, body }, ...(service === "model" ? { modelRequest: { model: "gpt-6-luna" } } : {}) };
  if (unfinished) return [start];
  if (fail) return [start, { ...shared, type: "failed", endedAt: eventEnd, failure: fail, receivedResponse: false }];
  const raw = JSON.stringify(response);
  return [start, { ...shared, type: "finished", endedAt: eventEnd, httpStatus: status, rawResponse: raw, rawResponseEncoding: "utf8", responseSha256: digest(raw), responseBytes: Buffer.byteLength(raw), usageKnown: Boolean(service === "model" && response.usage), ...(service === "model" && response.usage ? { usage: response.usage } : {}) }];
}
async function fixture(t, { engine = 3, calls = [], tasks = [], statuses = [], caseId = "specific", batch = "fresh-comparison-20261004-r99" } = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), "n2c-terminal-summary-"));
  t.after(async () => { const target = path.resolve(root); assert(target.startsWith(path.resolve(os.tmpdir()) + path.sep) && path.basename(target).startsWith("n2c-terminal-summary-")); await rm(target, { recursive: true, force: true }); });
  const arm = path.join(root, "prisma/backups/verification/bench-v07", batch, caseId + "-engine" + engine), output = path.join(arm, "execution");
  await mkdir(path.join(output, "calls"), { recursive: true }); await mkdir(path.join(output, "released-executor-lock"));
  const put = async (file, value) => { const bytes = JSON.stringify(value, null, 2) + "\n"; await writeFile(file, bytes); return digest(bytes); };
  const profile = { publicMaterialsOnly: true, browserSidecar: false }, objective = "Synthetic fixed research input; never a real source";
  const plan = { kind: "offline_fresh_three_engine_comparison_plan_v1", batch, accessProfile: profile, arms: [{ caseId, engine, objective, objectiveSha256: digest(objective), audience: "Synthetic audience", initialState: "fresh_empty_database", archivedEvidenceAllowed: false, resumedHistoryAllowed: false }] };
  const planSha256 = await put(path.join(path.dirname(arm), "comparison-plan.json"), plan);
  const manifest = { kind: engine === 3 ? "fresh_comparison_independent_v3_arm_v1" : "fresh_fixed_1008d3a_baseline_arm_v1", batch, caseId, engine, owner: ownerId, objective, audience: "Synthetic audience", freshResearch: true, sourceSha256: H, accessProfileSha256: digest(JSON.stringify(profile)), planSha256 };
  const armSha256 = await put(path.join(arm, "arm-manifest.json"), manifest);
  await put(path.join(output, "execution.json"), { startedAt: at, mode: "fresh", owner: ownerId, armManifestSha256: armSha256, sourceSha256: H, accessProfile: profile, sourceCredentialPresence: { SYNTHETIC_KEY: true }, credentialPresenceNotEligibilityProof: true });
  const metrics = { startedAt: at, endedAt: finish, caseId, engine, execution: "execution", continuation: false, sourceSha256: H, freshResearch: true, qualityAcceptance: false, humanReview: "not_performed", sourceAndDependenciesUnchanged: true, terminalDiagnostics: [], databaseSha256: H, status: "completed_pending_independent_review", physicalRequests: calls.filter(e => e.type === "started").length, modelRequests: calls.filter(e => e.type === "started" && e.service === "model").length, unknownOutcomeRequests: calls.filter(e => e.type === "started" && !calls.some(f => f.number === e.number && f.type === "finished")).length };
  await put(path.join(output, "metrics.json"), metrics);
  const run = engine === 1 ? { engineVersion: 1, objective, status: "completed", currentStage: "complete", steps: [] } : { engine_version: engine, objective, status: "completed", current_stage: "complete", research: { tasks, sourceStatuses: statuses } };
  await put(path.join(output, "run.json"), { run });
  await put(path.join(output, "process-result.json"), { exitCode: 0, signal: null, closedAt: "2026-10-04T10:00:04.000Z" });
  await put(path.join(output, "released-executor-lock/owner.json"), { pid: 123456, caseId, engine, execution: "execution", armManifestSha256: armSha256 });
  await put(path.join(output, "released-executor-lock/child.json"), { pid: 123457 });
  for (const e of calls) await put(path.join(output, `calls/${String(e.number).padStart(6, "0")}.${e.type}.json`), e);
  // A directory with the business DB name proves the reader never tries to hash/open it.
  await mkdir(path.join(arm, "research.db"));
  const options = { batch, caseId, engine, execution: "execution", armSha256 };
  const load = override => readTerminal({ ...options, ...override }, { root, alive: () => false });
  return { root, arm, output, put, options, load, metrics };
}

test("CLI is explicit, read-only, fixed case/engine and requires a second snapshot pin", () => {
  const args = ["--inspect-terminal", "--batch=fresh-comparison-20261004-r1", "--case=consumer", "--engine=3", "--execution=execution", "--expected-arm-sha=" + H];
  assert.equal(summaryArguments(args).mode, "inspect");
  for (const extra of ["--execute", "--database=secret.db", "--output=overwrite.json", "--api-key=secret"]) assert.throws(() => summaryArguments([...args, extra]));
  assert.throws(() => summaryArguments(args.map(a => a === "--inspect-terminal" ? "--summarize-terminal" : a)));
  assert.equal(summaryArguments([...args.map(a => a === "--inspect-terminal" ? "--summarize-terminal" : a), "--expected-terminal-sha=" + H]).mode, "summarize");
});
test("actual emitter-shaped receipts retain raw hashes but never treat HTTP 200 or keys as success", async t => {
  const f = await fixture(t, { calls: [...events(1, "public_web", "https://www.zhihu.com/question/1", { response: { text: "Synthetic marketing" } }), ...events(2, "tavily_search", "https://api.tavily.com/search", { body: JSON.stringify({ query: "site:reddit.com synthetic" }), response: { results: [] } })] });
  const snapshot = await f.load(), result = summarizeTerminal(snapshot);
  assert.equal(result.requests[0].category, "attempted"); assert.equal(result.requests[1].category, "empty");
  assert.equal(result.access.sources.find(s => s.sourceId === "reddit").accessResult, "unattempted_or_unknown");
  assert.equal(result.access.credentialPresenceIsEligibilityProof, false); assert.equal(result.qualityAcceptance, false);
  assert.equal(result.databaseRead, false); assert.equal(result.usage.totalCostUsd, null); assert.equal(result.usage.recordedTokenSubtotals.total_tokens, null);
  assert.equal((await f.load({ terminalSha256: snapshot.terminalSha256 })).terminalSha256, snapshot.terminalSha256);
  assert(result.inputs.every(i => /^[a-f0-9]{64}$/.test(i.sha256))); assert(!result.inputs.some(i => i.file.endsWith("research.db")));
});
test("HTTP denial/rate limit, explicit native empty and readiness remain separate observations", async t => {
  const f = await fixture(t, { calls: [...events(1, "public_web", "https://www.reddit.com/r/synthetic", { status: 403 }), ...events(2, "github_search", "https://api.github.com/search/issues?q=synthetic", { status: 429 })], tasks: [{ id: "synthetic-task", sourceId: "v2ex", kind: "extract", attempts: 1, status: "completed", result: { status: "empty", coverage: { replies: "unknown" } } }], statuses: [{ sourceId: "xiaohongshu", status: "available", verified: true }] });
  const result = summarizeTerminal(await f.load());
  assert.deepEqual(result.requests.map(r => r.category), ["denied", "rate_limit"]);
  assert.equal(result.access.sources.find(s => s.sourceId === "v2ex").tasks[0].category, "empty");
  assert.equal(result.access.sources.find(s => s.sourceId === "xiaohongshu").accessResult, "unattempted_or_unknown");
});
test("known transport block, unknown outcome and failed request costs are never zero", async t => {
  const f = await fixture(t, { calls: [...events(1, "public_web", "https://example.com/a", { fail: "PRIVATE_OR_UNVERIFIED_DNS_RESULT" }), ...events(2, "model", "https://sytokens.cn/v1/chat/completions", { unfinished: true })] });
  const result = summarizeTerminal(await f.load());
  assert.equal(result.requests[0].category, "blocked"); assert.equal(result.requests[1].outcome, "unknown_after_started");
  assert.equal(result.usage.unknownOutcomeStarts, 1); assert.equal(result.usage.requestsWithoutFinishedReceipt, 2); assert.equal(result.usage.totalCostUsd, null);
});
test("model tokens are raw-receipt subtotals, delegated targets and requested locales explicit", async t => {
  const f = await fixture(t, { calls: [...events(1, "model", "https://sytokens.cn/v1/chat/completions", { response: { model: "provider-reported-label", usage: { prompt_tokens: 7, completion_tokens: 3, total_tokens: 10 } } }), ...events(2, "firecrawl_public_scrape", "https://api.firecrawl.dev/v1/scrape", { body: JSON.stringify({ url: "https://play.google.com/store/apps/details?id=com.synthetic&hl=zh&gl=cn" }) }), ...events(3, "public_web", "https://play.google.com/store/apps/details?id=com.synthetic&hl=en&gl=us") ] });
  const result = summarizeTerminal(await f.load());
  assert.equal(result.usage.recordedTokenSubtotals.total_tokens, 10); assert.equal(result.usage.modelUsageReceipts, 1);
  assert.equal(result.requests[0].modelIdentity.independentlyVerified, false);
  assert.equal(result.requests[1].source, "googleplay"); assert.deepEqual(result.requests[1].delegatedTarget.requestedLocale, { hl: "zh", gl: "cn" });
  assert.deepEqual(result.requests[2].requestedLocale, { hl: "en", gl: "us" });
  assert(!JSON.stringify(result).includes("com.synthetic"));
});
test("tampered raw receipt, usage or counters cannot be silently summarized", async t => {
  const f = await fixture(t, { calls: events(1, "model", "https://sytokens.cn/v1/chat/completions", { response: { usage: { total_tokens: 4 } } }) });
  const original = await f.load();
  for (const mutate of [s => { s.calls.find(c => c.type === "finished").rawResponse = "tampered"; }, s => { s.calls.find(c => c.type === "finished").usage.total_tokens = 8; }, s => { s.metrics.physicalRequests = 2; }, s => { s.calls.find(c => c.type === "finished").origin = "https://other.example"; }]) { const copy = structuredClone(original); mutate(copy); assert.throws(() => summarizeTerminal(copy)); }
});
test("one request cannot have both a finished and failed terminal", async t => {
  const f = await fixture(t, { calls: events(1,"model","https://sytokens.cn/v1/chat/completions",{response:{usage:{total_tokens:4}}}) }), snapshot=await f.load();
  snapshot.calls.push({...snapshot.calls.find(c=>c.type==="finished"),type:"failed",failure:"PUBLIC_TRANSPORT_FAILED",receivedResponse:false});
  assert.throws(()=>summarizeTerminal(snapshot),/TERMINAL_AMBIGUOUS_CALL_OUTCOME/);
});
test("file pin drift, active/alive executors and signal termination are refused", async t => {
  const f = await fixture(t), initial = await f.load();
  await assert.rejects(() => readTerminal(f.options, { root: f.root, alive: () => true }), /EXECUTOR_ALIVE/);
  await mkdir(path.join(f.arm, ".active-execution")); await assert.rejects(() => f.load(), /STILL_ACTIVE/);
  await rmdir(path.join(f.arm, ".active-execution"));
  await f.put(path.join(f.output, "process-result.json"), { exitCode: null, signal: "SIGTERM", closedAt: finish }); await assert.rejects(() => f.load(), /NATURAL_CLOSURE/);
  await f.put(path.join(f.output, "process-result.json"), { exitCode: 0, signal: null, closedAt: "2026-10-04T10:00:05.000Z" }); await assert.rejects(() => f.load({ terminalSha256: initial.terminalSha256 }), /SNAPSHOT_CHANGED/);
});
test("legacy phase is not invented as structured source/task evidence", async t => {
  const f = await fixture(t, { engine: 1 }); const result = summarizeTerminal(await f.load());
  assert.match(result.nativeOutcome.phaseComparability, /Legacy/); assert(result.access.sources.every(s => s.accessResult === "unattempted_or_unknown"));
  assert.deepEqual(result.nativeStatuses, []); assert.equal(result.nativeOutcome.phase, "complete");
});
test("URL source attribution uses domain boundaries, not mentions or substring domains", () => {
  assert.equal(sourceForUrl("https://zhihu.com.attacker.example/zhihu.com"), "public_web_or_service");
  assert.equal(sourceForUrl("https://hn.algolia.com/api/v1/search"), "hackernews");
  assert.equal(sourceForUrl("https://api.stackexchange.com/2.3/questions"), "stackoverflow");
});
test("read-only summary leaves every original byte unchanged", async t => {
  const f = await fixture(t, { calls: events(1, "public_web", "https://example.com") });
  const snapshot = await f.load(); summarizeTerminal(snapshot);
  for (const input of snapshot.inventory) assert.equal(digest(await readFile(path.join(f.arm, input.file))), input.sha256);
});

async function interruptionFixture(t) {
  const calls = events(1, "model", "https://sytokens.cn/v1/chat/completions", { response: { usage: { total_tokens: 10 } } }).map(r => ({ ...r, caseId: "consumer" }));
  const f = await fixture(t, { engine: 3, caseId: "consumer", batch: "fresh-comparison-20261004-r2", calls });
  const name = "resume-interruption-synthetic", output = path.join(f.arm, name);
  await rename(f.output, output); await mkdir(path.join(f.arm, "execution/calls"), { recursive: true });
  const oldCallFile = path.join(f.arm, "execution/calls/000001.started.json");
  await f.put(oldCallFile, { fixture: "Unknown old request; not an accepted research response" });
  const directory = "interruption-reviews/recovery-synthetic", absolute = path.join(f.arm, directory);
  await mkdir(path.join(absolute, "abandoned-executor-lock"), { recursive: true });
  await f.put(path.join(absolute, "abandoned-executor-lock/owner.json"), { pid: 100 });
  await f.put(path.join(absolute, "abandoned-executor-lock/child.json"), { pid: 101 });
  const entry = async (file, base) => { const bytes = await readFile(path.join(base, file)); return { file, bytes: bytes.length, sha256: digest(bytes) }; };
  const protocol = "fresh_consumer_interruption_recovery_v1";
  const review = { kind: protocol, batch: f.options.batch, caseId: "consumer", engine: 3, owner: ownerId, sourceSha256: H, armManifestSha256: f.options.armSha256, sourceExecution: "execution", databaseSha256: H, checkpointSha256: H, originalTerminalOutcome: "unknown_process_interruption_no_terminal_receipt", registeredPids: [100, 101], physicalRequestStarts: 1, finishedReceipts: 0, failedReceipts: 0, unknownStartedRequestFiles: ["calls/000001.started.json"], originals: { execution: [await entry("calls/000001.started.json", path.join(f.arm, "execution"))], executorLock: await Promise.all(["owner.json", "child.json"].map(n => entry(n, path.join(absolute, "abandoned-executor-lock")))) } };
  const reviewFile = directory + "/review.json", reviewSha256 = await f.put(path.join(f.arm, reviewFile), review);
  await f.put(path.join(absolute, "interruption-observed.json"), { reviewSha256, checkpointSha256: H, processExitCode: null, processExitSignal: null, priorRequestsMayHaveIncurredUnknownCost: true });
  const launch = JSON.parse(await readFile(path.join(output, "execution.json"), "utf8"));
  await f.put(path.join(output, "execution.json"), { ...launch, mode: "same_fresh_arm_interruption_continuation", sourceExecution: "execution", interruptionProtocol: protocol, interruptionReviewSha256: reviewSha256, interruptionReview: reviewFile, originalTerminalOutcome: review.originalTerminalOutcome });
  await f.put(path.join(output, "metrics.json"), { ...f.metrics, execution: name, continuation: true, sourceExecution: "execution", interruptionProtocol: protocol, interruptionReviewSha256: reviewSha256, originalTerminalOutcome: review.originalTerminalOutcome });
  await f.put(path.join(output, "released-executor-lock/owner.json"), { pid: 123456, caseId: "consumer", engine: 3, execution: name, armManifestSha256: f.options.armSha256 });
  return { ...f, output, review, oldCallFile, load: () => readTerminal({ ...f.options, execution: name }, { root: f.root, alive: () => false }) };
}
test("interruption continuation retains old unknown receipts separately and never reads a DB", async t => {
  const f = await interruptionFixture(t), result = summarizeTerminal(await f.load());
  assert.equal(result.usage.modelRequestStarts, 1); assert.equal(result.usage.recordedTokenSubtotals.total_tokens, 10);
  assert.equal(result.interruptionHistory.originalRequestStarts, 1); assert.equal(result.interruptionHistory.originalFinishedReceipts, 0);
  assert.equal(result.interruptionHistory.originalCostUsd, null); assert.equal(result.interruptionHistory.usageNotAddedToThisExecution, true);
  assert.equal(result.databaseRead, false); assert.equal(result.qualityAcceptance, false);
  assert.ok(result.inputs.some(r => r.file === "execution/calls/000001.started.json"));
});
test("recovery cannot hide altered history or synthesize an old natural-close result", async t => {
  const f = await interruptionFixture(t);
  await f.put(path.join(f.arm, "execution/process-result.json"), { exitCode: 0, signal: null });
  await assert.rejects(f.load, /ORIGINAL_TERMINAL_FABRICATED|OLD_INVENTORY_CHANGED/);
  await rm(path.join(f.arm, "execution/process-result.json"));
  await f.put(f.oldCallFile, { modified: true }); await assert.rejects(f.load, /OLD_RECORD_CHANGED/);
});
test("an added unlisted historical request cannot hide outside the recovery manifest", async t => {
  const f = await interruptionFixture(t);
  await f.put(path.join(f.arm, "execution/calls/000002.started.json"), { fabricated: true });
  await assert.rejects(f.load, /OLD_INVENTORY_CHANGED/);
});

async function failureFixture(t) {
  const sourceCalls = [...events(1,"github_metadata","https://api.github.com/repos/example/repo",{response:{full_name:"example/repo",html_url:"https://github.com/example/repo",private:false,visibility:"public"}}),...[2,3,4].flatMap(n=>events(n,"model","https://sytokens.cn/v1/chat/completions",{fail:"PUBLIC_TRANSPORT_FAILED"}))].map(c=>c.type==="started"?{...c,policy:"baseline_guarded_public_fetch_v1",checkedAddresses:[{family:4,address:"8.8.8.8"}],publicRequest:{...c.publicRequest,credentialFieldsRemoved:true}}:c);
  const f = await fixture(t,{caseId:"specific",batch:"fresh-comparison-20261004-r2",calls:sourceCalls});
  const manifest = JSON.parse(await readFile(path.join(f.arm,"arm-manifest.json"))), helperHashes={};
  await mkdir(path.join(f.arm,"harness"));
  for(const name of ["baseline-public-fetch-v07.mjs","baseline-public-transport-v07.mjs","baseline-arm-runner-v07.worker.test.ts"]){const content="// synthetic non-executable helper "+name;await writeFile(path.join(f.arm,"harness",name),content);helperHashes[name]=digest(content);}
  manifest.helperHashes=helperHashes;
  f.options.armSha256=await f.put(path.join(f.arm,"arm-manifest.json"),manifest);
  const launch=JSON.parse(await readFile(path.join(f.output,"execution.json")));
  launch.armManifestSha256=f.options.armSha256;await f.put(path.join(f.output,"execution.json"),launch);
  await f.put(path.join(f.output,"released-executor-lock/owner.json"),{pid:123456,caseId:"specific",engine:3,execution:"execution",armManifestSha256:f.options.armSha256});
  const oldRun={id:"r",project_id:"p",engine_version:3,objective:manifest.objective,status:"failed",error:"Connection error.",current_stage:"analyzing",updated_at:finish,research:{revision:1,round:1,tasks:[],sourceStatuses:[],evidence:[],evaluation:null,snapshotId:null,artifacts:{}}};
  await f.put(path.join(f.output,"run.json"),{run:oldRun});
  const failedMetrics={...f.metrics,status:"failed_not_accepted",failure:"BASELINE_TERMINAL_OR_OPERATOR_ATTENTION"};
  await f.put(path.join(f.output,"metrics.json"),failedMetrics);await f.put(path.join(f.output,"process-result.json"),{exitCode:1,signal:null,closedAt:"2026-10-04T10:00:04.000Z"});
  const original=await readTerminal(f.options,{root:f.root,alive:()=>false});
  const tree=async(folder,prefix="")=>{const rows=[];for(const entry of await readdir(folder,{withFileTypes:true})){if(entry.isDirectory())rows.push(...await tree(path.join(folder,entry.name),prefix+entry.name+"/"));else{const data=await readFile(path.join(folder,entry.name));rows.push({file:prefix+entry.name,bytes:data.length,sha256:digest(data)});}}return rows.sort((a,b)=>a.file.localeCompare(b.file));};
  const name="resume-failure-synthetic",output=path.join(f.arm,name),relative="failure-reviews/recovery-synthetic/review.json",directory=path.join(f.arm,path.posix.dirname(relative));
  await mkdir(path.join(directory,"harness"),{recursive:true});
  const recoveryHarnessHashes={...helperHashes};
  for(const helper of [...Object.keys(helperHashes),"failed-arm-v07.worker.test.ts","failed-arm-v07.config.mjs","fresh-matrix-failure-resume-v07.mjs","fresh-matrix-terminal-summary-v07.mjs","fresh-matrix-interruption-v07.mjs"]){const data=helperHashes[helper]?await readFile(path.join(f.arm,"harness",helper)):Buffer.from("// synthetic non-executable derived "+helper);await writeFile(path.join(directory,"harness",helper),data);recoveryHarnessHashes[helper]=digest(data);}
  const review={kind:"fresh_r2_v3_natural_transport_failure_continuation_v1",batch:f.options.batch,caseId:"specific",engine:3,owner:ownerId,armManifestSha256:f.options.armSha256,sourceSha256:H,sourceExecution:"execution",terminalSha256:original.terminalSha256,databaseSha256:H,checkpointSha256:H,runId:"r",projectId:"p",revision:1,stage:"analyzing",updatedAt:finish,registeredPids:[123456,123457],originalTerminalOutcome:"naturally_failed_model_transport",originalClosedAt:original.result.closedAt,originalFailure:"Connection error.",priorUsage:summarizeTerminal(original).usage,originals:await tree(f.output),ancestorOriginals:null,terminalInputs:original.inventory,resumeBody:{},retryFailedSources:false,preparedAt:"2026-10-04T10:01:00.000Z",databaseBackup:"database-before-resume.db",recoveryHarnessHashes,workerDelta:{originalSha256:helperHashes["baseline-arm-runner-v07.worker.test.ts"],derivedSha256:recoveryHarnessHashes["failed-arm-v07.worker.test.ts"],nativeSourceChanged:false,substitutions:Array.from({length:11},(_,i)=>({label:"synthetic-"+i}))},freshResearch:false,freshOriginRetained:true,qualityAcceptance:false,humanAcceptance:false};
  const reviewSha256=await f.put(path.join(f.arm,relative),review);
  await f.put(path.join(directory,"execution-claimed.json"),{execution:name,reviewSha256,originalFailurePreserved:true,at:"2026-10-04T10:02:01.000Z"});
  await mkdir(path.join(output,"calls"),{recursive:true});await mkdir(path.join(output,"released-executor-lock"));await mkdir(path.join(output,"released-recovery-lock"));
  const newAt="2026-10-04T10:02:02.000Z",newEnd="2026-10-04T10:02:05.000Z";
  await f.put(path.join(output,"execution.json"),{...launch,startedAt:newAt,mode:"same_fresh_arm_natural_failure_continuation",sourceExecution:"execution",failureProtocol:review.kind,failureReviewSha256:reviewSha256,failureReview:relative,originalTerminalOutcome:review.originalTerminalOutcome,originalTerminalSha256:review.terminalSha256,retryFailedSources:false});
  await f.put(path.join(output,"metrics.json"),{...f.metrics,startedAt:newAt,endedAt:newEnd,execution:name,continuation:true,sourceExecution:"execution",failureProtocol:review.kind,failureReviewSha256:reviewSha256,originalTerminalOutcome:review.originalTerminalOutcome,researchOrigin:"same_fresh_arm_natural_failure_continuation",resumedHistory:true,physicalRequests:1,modelRequests:1,unknownOutcomeRequests:0});
  await f.put(path.join(output,"run.json"),{run:{...oldRun,status:"completed",error:null,current_stage:"complete"}});
  await f.put(path.join(output,"process-result.json"),{exitCode:0,signal:null,closedAt:"2026-10-04T10:02:06.000Z"});
  await f.put(path.join(output,"released-executor-lock/owner.json"),{pid:223456,caseId:"specific",engine:3,execution:name,armManifestSha256:f.options.armSha256});await f.put(path.join(output,"released-executor-lock/child.json"),{pid:223457});
  await f.put(path.join(output,"released-recovery-lock/owner.json"),{pid:223456,reviewSha256,acquiredAt:"2026-10-04T10:02:00.000Z"});
  for(const event of events(1,"model","https://sytokens.cn/v1/chat/completions",{response:{usage:{total_tokens:5}}})){const row={...event,startedAt:"2026-10-04T10:02:03.000Z",...(event.endedAt?{endedAt:"2026-10-04T10:02:04.000Z"}:{}),...(event.type==="started"?{policy:"baseline_guarded_public_fetch_v1",checkedAddresses:[{family:4,address:"8.8.8.8"}],publicRequest:{...event.publicRequest,credentialFieldsRemoved:true}}:{})};await f.put(path.join(output,`calls/000001.${event.type}.json`),row);}
  const options={...f.options,execution:name};
  return {...f,original,sourceOutput:f.output,output,directory,relative,review,options,load:()=>readTerminal(options,{root:f.root,alive:()=>false})};
}
test("natural failure continuation binds old failure, new closure and immutable harness without reading either DB",async t=>{
  const f=await failureFixture(t),snapshot=await f.load(),summary=summarizeTerminal(snapshot);
  assert.equal(summary.nativeOutcome.processExitCode,0);assert.equal(summary.failureHistory.originalTerminalOutcome,"naturally_failed_model_transport");
  assert.equal(summary.usage.modelRequestStarts,1);assert.equal(summary.usage.recordedTokenSubtotals.total_tokens,5);
  assert.equal(summary.failureHistory.originalUsage.modelRequestStarts,3);assert.equal(summary.failureHistory.originalUsage.requestsWithoutFinishedReceipt,3);assert.equal(summary.failureHistory.usageNotAddedToThisExecution,true);
  assert.equal(summary.databaseRead,false);assert.equal(summary.qualityAcceptance,false);
  assert(snapshot.inventory.some(i=>i.file===f.relative));assert(snapshot.inventory.some(i=>i.file==="execution/process-result.json"));assert(snapshot.inventory.some(i=>i.file.endsWith("harness/failed-arm-v07.worker.test.ts")));
  const inherited=await readRecoveryProvenance(snapshot,f.root),proof=verifyPublicProvenance(snapshot,{materials:[{id:"e",url:"https://github.com/example/repo/issues/1"}]},inherited.calls);
  assert.equal(proof.github[0].execution,"execution");assert.equal(proof.github[0].request,1);assert.equal(proof.inheritedRequestStarts,4);assert.equal(proof.inheritedUnknownStarts,0);assert.equal(proof.receiptJoin,"execution_and_request_number");
  assert.equal((await readTerminal({...f.options,terminalSha256:snapshot.terminalSha256},{root:f.root,alive:()=>false})).terminalSha256,snapshot.terminalSha256);
});
test("failure lineage rejects altered original history, claim, derived helper and live or interrupted execution",async t=>{
  const f=await failureFixture(t);
  await mkdir(path.join(f.arm,".active-execution"));await assert.rejects(f.load,/STILL_ACTIVE/);await rmdir(path.join(f.arm,".active-execution"));
  await assert.rejects(readTerminal(f.options,{root:f.root,alive:()=>true}),/EXECUTOR_ALIVE/);
  const processFile=path.join(f.output,"process-result.json"),prior=await readFile(processFile);await f.put(processFile,{exitCode:null,signal:"SIGTERM",closedAt:"2026-10-04T10:02:06.000Z"});await assert.rejects(f.load,/NATURAL_CLOSURE/);await writeFile(processFile,prior);
  const claimFile=path.join(f.directory,"execution-claimed.json"),claim=await readFile(claimFile);await f.put(claimFile,{execution:"another",reviewSha256:H});await assert.rejects(f.load,/CLAIM_OR_LOCK/);await writeFile(claimFile,claim);
  const helper=path.join(f.directory,"harness/failed-arm-v07.worker.test.ts"),bytes=await readFile(helper);await writeFile(helper,"changed");await assert.rejects(f.load,/HELPER_CHANGED/);await writeFile(helper,bytes);
  const currentRunFile=path.join(f.output,"run.json"),currentRunBytes=await readFile(currentRunFile),currentRun=JSON.parse(currentRunBytes);
  for(const changed of [{project_id:"different-project"},{id:"different-run"},{research:{...currentRun.run.research,revision:2}}]){await f.put(currentRunFile,{...currentRun,run:{...currentRun.run,...changed}});await assert.rejects(f.load,/RESULT_SCOPE_CHANGED/);await writeFile(currentRunFile,currentRunBytes);}
  await f.put(path.join(f.sourceOutput,"extra-step.json"),{fabricated:true});await assert.rejects(f.load,/HISTORY_FILES_CHANGED/);await rm(path.join(f.sourceOutput,"extra-step.json"));
  await f.put(path.join(f.sourceOutput,"run.json"),{run:{status:"completed"}});await assert.rejects(f.load,/IDENTITY_CHANGED|SNAPSHOT_CHANGED/);
});
test("provenance event identity includes execution and rejects duplicate/orphan outcomes",async t=>{
  const f=await failureFixture(t),snapshot=await f.load(),inherited=await readRecoveryProvenance(snapshot,f.root),packet={materials:[]};
  const unknown={...inherited.calls.find(c=>c.type==="started"),receiptExecution:"older-interrupted",number:1};
  const proof=verifyPublicProvenance(snapshot,packet,[unknown,...inherited.calls]);assert.equal(proof.inheritedUnknownStarts,1);
  assert.throws(()=>verifyPublicProvenance(snapshot,packet,[...inherited.calls,inherited.calls[0]]),/DUPLICATE_PROVENANCE_EVENT/);
  assert.throws(()=>verifyPublicProvenance(snapshot,packet,[...inherited.calls,{...inherited.calls.find(c=>c.type==="finished"),receiptExecution:"unregistered"}]),/ORPHAN_PROVENANCE_OUTCOME/);
});

async function secondFailureFixture(t){
  const f=await failureFixture(t),first=f.output,firstName=f.options.execution,protocol="fresh_r2_v3_second_natural_transport_failure_continuation_v1";
  await rm(path.join(first,"calls/000001.finished.json"));
  for(const n of [1,2,3])for(const event of events(n,"model","https://sytokens.cn/v1/chat/completions",{fail:"PUBLIC_TRANSPORT_FAILED"})){const row={...event,startedAt:"2026-10-04T10:02:03.000Z",...(event.endedAt?{endedAt:"2026-10-04T10:02:04.000Z"}:{}),...(event.type==="started"?{policy:"baseline_guarded_public_fetch_v1",checkedAddresses:[{family:4,address:"8.8.8.8"}],publicRequest:{...event.publicRequest,credentialFieldsRemoved:true}}:{})};await f.put(path.join(first,`calls/${String(n).padStart(6,"0")}.${event.type}.json`),row);}
  const oldMetrics=JSON.parse(await readFile(path.join(first,"metrics.json"))),oldRun=JSON.parse(await readFile(path.join(first,"run.json")));
  await f.put(path.join(first,"metrics.json"),{...oldMetrics,status:"failed_not_accepted",failure:"BASELINE_TERMINAL_OR_OPERATOR_ATTENTION",physicalRequests:3,modelRequests:3,unknownOutcomeRequests:3});
  await f.put(path.join(first,"run.json"),{run:{...oldRun.run,status:"failed",error:"Connection error.",current_stage:"analyzing"}});await f.put(path.join(first,"process-result.json"),{exitCode:1,signal:null,closedAt:"2026-10-04T10:02:06.000Z"});
  const parent=await f.load();
  const tree=async(folder,prefix="")=>{const rows=[];for(const entry of await readdir(folder,{withFileTypes:true})){if(entry.isDirectory())rows.push(...await tree(path.join(folder,entry.name),prefix+entry.name+"/"));else{const bytes=await readFile(path.join(folder,entry.name));rows.push({file:prefix+entry.name,bytes:bytes.length,sha256:digest(bytes)});}}return rows.sort((a,b)=>a.file.localeCompare(b.file));};
  const name="resume-failure-synthetic-second",output=path.join(f.arm,name),relative="failure-reviews/recovery-synthetic-second/review.json",directory=path.join(f.arm,path.posix.dirname(relative));await mkdir(path.join(directory,"harness"),{recursive:true});
  const hashes={};for(const file of [...Object.keys(f.review.recoveryHarnessHashes),"fresh-matrix-failure-chain-v07.mjs","fresh-matrix-failure-lineage-v07.mjs","fresh-matrix-late-response-v07.mjs"]){const bytes=file==="fresh-matrix-failure-resume-v07.mjs"?await readFile("scripts/fresh-matrix-failure-resume-v07.mjs"):Object.hasOwn(f.review.recoveryHarnessHashes,file)?await readFile(path.join(f.directory,"harness",file)):Buffer.from("// synthetic second-link non-executable "+file);await writeFile(path.join(directory,"harness",file),bytes);hashes[file]=digest(bytes);}
  const review={...f.review,kind:protocol,continuationDepth:2,parentFailureReviewSha256:parent.failureHistory.reviewSha256,rootTerminalSha256:parent.failureHistory.originalTerminalSha256,sourceExecution:firstName,terminalSha256:parent.terminalSha256,registeredPids:[223456,223457],originalClosedAt:parent.result.closedAt,priorUsage:summarizeTerminal(parent).usage,originals:await tree(first),ancestorOriginals:null,ancestorTrees:[{execution:"execution",files:await tree(path.join(f.arm,"execution"))}],terminalInputs:parent.inventory,preparedAt:"2026-10-04T10:03:00.000Z",recoveryHarnessHashes:hashes,workerDelta:{...f.review.workerDelta,derivedSha256:hashes["failed-arm-v07.worker.test.ts"],substitutions:Array.from({length:13},(_,i)=>({label:"synthetic-"+i}))}};
  const reviewSha=await f.put(path.join(f.arm,relative),review);await f.put(path.join(directory,"execution-claimed.json"),{execution:name,reviewSha256:reviewSha,originalFailurePreserved:true,at:"2026-10-04T10:04:01.000Z"});
  await mkdir(path.join(output,"calls"),{recursive:true});await mkdir(path.join(output,"released-executor-lock"));await mkdir(path.join(output,"released-recovery-lock"));
  await f.put(path.join(output,"execution.json"),{...parent.execution,startedAt:"2026-10-04T10:04:02.000Z",sourceExecution:firstName,failureProtocol:protocol,continuationDepth:2,parentFailureReviewSha256:review.parentFailureReviewSha256,failureReviewSha256:reviewSha,failureReview:relative,originalTerminalSha256:parent.terminalSha256});
  await f.put(path.join(output,"metrics.json"),{...oldMetrics,startedAt:"2026-10-04T10:04:02.000Z",endedAt:"2026-10-04T10:04:05.000Z",execution:name,sourceExecution:firstName,failureProtocol:protocol,continuationDepth:2,parentFailureReviewSha256:review.parentFailureReviewSha256,failureReviewSha256:reviewSha});
  await f.put(path.join(output,"run.json"),oldRun);await f.put(path.join(output,"process-result.json"),{exitCode:0,signal:null,closedAt:"2026-10-04T10:04:06.000Z"});
  await f.put(path.join(output,"released-executor-lock/owner.json"),{pid:323456,caseId:"specific",engine:3,execution:name,armManifestSha256:f.options.armSha256});await f.put(path.join(output,"released-executor-lock/child.json"),{pid:323457});await f.put(path.join(output,"released-recovery-lock/owner.json"),{pid:323456,reviewSha256:reviewSha,acquiredAt:"2026-10-04T10:04:00.000Z"});
  for(const event of events(1,"model","https://sytokens.cn/v1/chat/completions",{response:{usage:{total_tokens:7}}})){const row={...event,startedAt:"2026-10-04T10:04:03.000Z",...(event.endedAt?{endedAt:"2026-10-04T10:04:04.000Z"}:{}),...(event.type==="started"?{policy:"baseline_guarded_public_fetch_v1",checkedAddresses:[{family:4,address:"8.8.8.8"}],publicRequest:{...event.publicRequest,credentialFieldsRemoved:true}}:{})};await f.put(path.join(output,`calls/000001.${event.type}.json`),row);}
  const options={...f.options,execution:name};return {...f,parent,first,output,directory,review,options,load:()=>readTerminal(options,{root:f.root,alive:()=>false})};
}
test("second-link terminal pins both failed ancestors and unions their public receipts without new source calls",async t=>{
  const f=await secondFailureFixture(t),snapshot=await f.load(),summary=summarizeTerminal(snapshot);assert.equal(summary.failureHistory.continuationDepth,2);assert.equal(summary.failureHistory.priorFailureHistory.protocol,"fresh_r2_v3_natural_transport_failure_continuation_v1");assert.equal(summary.usage.recordedTokenSubtotals.total_tokens,7);assert.equal(summary.failureHistory.originalUsage.modelRequestStarts,3);
  const inherited=await readRecoveryProvenance(snapshot,f.root),proof=verifyPublicProvenance(snapshot,{materials:[{id:"e",url:"https://github.com/example/repo/issues/1"}]},inherited.calls);assert.equal(proof.inheritedRequestStarts,7);assert.equal(proof.inheritedUnknownStarts,0);assert.equal(proof.github[0].execution,"execution");assert(snapshot.inventory.some(i=>i.file.endsWith("harness/fresh-matrix-failure-lineage-v07.mjs")));
});
test("second-link terminal refuses cycles, third links, missing support and changed first failure",async t=>{
  const f=await secondFailureFixture(t),launchFile=path.join(f.output,"execution.json"),bytes=await readFile(launchFile),launch=JSON.parse(bytes);
  await assert.rejects(readTerminal({...f.options,failureParentOnly:true},{root:f.root,alive:()=>false}),/TERMINAL_FAILURE_FIRST_PARENT_REQUIRED/);
  for(const changed of [{sourceExecution:f.options.execution},{continuationDepth:3}]){await f.put(launchFile,{...launch,...changed});await assert.rejects(f.load,/DEPTH_INVALID|OUTCOME_BINDING_CHANGED/);await writeFile(launchFile,bytes);}
  const support=path.join(f.directory,"harness/fresh-matrix-failure-lineage-v07.mjs"),content=await readFile(support);await rm(support);await assert.rejects(f.load,/ENOENT/);await writeFile(support,content);
  await f.put(path.join(f.first,"extra-unlisted.json"),{changed:true});await assert.rejects(f.load,/HISTORY_FILES_CHANGED/);
});

async function followupFailureFixture(t,depth=3){
  const f=depth===3?await secondFailureFixture(t):await followupFailureFixture(t,depth-1),priorOutput=f.output,priorName=f.options.execution;
  const time=(minute,second=0)=>new Date(Date.parse(at)+minute*60000+second*1000).toISOString(),previousMinute=(depth-1)*2;
  await rm(path.join(priorOutput,"calls/000001.finished.json"));
  const body=JSON.stringify({model:"gpt-6-luna",messages:[{role:"user",content:"Synthetic offline retry test."}]});
  for(const n of [1,2,3])for(const event of events(n,"model","https://sytokens.cn/v1/chat/completions",{body,fail:"PUBLIC_TRANSPORT_FAILED"})){
    const row={...event,startedAt:time(previousMinute,3),...(event.endedAt?{endedAt:time(previousMinute,4)}:{}),...(event.type==="started"?{policy:"baseline_guarded_public_fetch_v1",checkedAddresses:[{family:4,address:"8.8.8.8"}],requestBodySha256:digest(body),publicRequest:{...event.publicRequest,credentialFieldsRemoved:true}}:{})};
    await f.put(path.join(priorOutput,`calls/${String(n).padStart(6,"0")}.${event.type}.json`),row);
  }
  const oldMetrics=JSON.parse(await readFile(path.join(priorOutput,"metrics.json"))),oldRun=JSON.parse(await readFile(path.join(priorOutput,"run.json")));
  await f.put(path.join(priorOutput,"metrics.json"),{...oldMetrics,status:"failed_not_accepted",failure:"BASELINE_TERMINAL_OR_OPERATOR_ATTENTION",physicalRequests:3,modelRequests:3,unknownOutcomeRequests:3});
  await f.put(path.join(priorOutput,"run.json"),{run:{...oldRun.run,status:"failed",error:"Connection error.",current_stage:"analyzing"}});
  await f.put(path.join(priorOutput,"process-result.json"),{exitCode:1,signal:null,closedAt:time(previousMinute,6)});
  const parent=await f.load(),ancestry=failureAncestry(parent),ancestrySha256=ancestryDigest(ancestry);
  const tree=async(folder,prefix="")=>{const rows=[];for(const entry of await readdir(folder,{withFileTypes:true})){if(entry.isDirectory())rows.push(...await tree(path.join(folder,entry.name),prefix+entry.name+"/"));else{const bytes=await readFile(path.join(folder,entry.name));rows.push({file:prefix+entry.name,bytes:bytes.length,sha256:digest(bytes)});}}return rows.sort((a,b)=>a.file.localeCompare(b.file));};
  const name="resume-failure-synthetic-followup-"+depth,output=path.join(f.arm,name),relative="failure-reviews/recovery-synthetic-followup-"+depth+"/review.json",directory=path.join(f.arm,path.posix.dirname(relative));await mkdir(path.join(directory,"harness"),{recursive:true});
  const hashes={};
  for(const file of new Set([...Object.keys(f.review.recoveryHarnessHashes),"fresh-matrix-failure-followup-v07.mjs"])){
    const bytes=file==="fresh-matrix-failure-chain-v07.mjs"?await readFile("scripts/"+file):Object.hasOwn(f.review.recoveryHarnessHashes,file)?await readFile(path.join(f.directory,"harness",file)):Buffer.from("// synthetic followup non-executable "+file);
    await writeFile(path.join(directory,"harness",file),bytes);hashes[file]=digest(bytes);
  }
  const ancestorTrees=[];for(const row of ancestry.slice(1))ancestorTrees.push({execution:row.execution,files:await tree(path.join(f.arm,row.execution))});
  const review={...f.review,kind:FOLLOWUP_FAILURE_LINEAGE_PROTOCOL,continuationDepth:depth,ancestry,ancestrySha256,parentFailureReviewSha256:parent.failureHistory.reviewSha256,rootTerminalSha256:parent.failureHistory.rootTerminalSha256,sourceExecution:priorName,terminalSha256:parent.terminalSha256,registeredPids:[(depth+0)*100000+23456,(depth+0)*100000+23457],originalClosedAt:parent.result.closedAt,priorUsage:summarizeTerminal(parent).usage,originals:await tree(priorOutput),ancestorOriginals:null,ancestorTrees,terminalInputs:parent.inventory,preparedAt:time(depth*2-1),recoveryHarnessHashes:hashes,workerDelta:{...f.review.workerDelta,derivedSha256:hashes["failed-arm-v07.worker.test.ts"]}};
  const reviewSha=await f.put(path.join(f.arm,relative),review);await f.put(path.join(directory,"execution-claimed.json"),{execution:name,reviewSha256:reviewSha,originalFailurePreserved:true,at:time(depth*2,1)});
  await mkdir(path.join(output,"calls"),{recursive:true});await mkdir(path.join(output,"released-executor-lock"));await mkdir(path.join(output,"released-recovery-lock"));
  const accounting={sourceExecution:priorName,failureProtocol:review.kind,continuationDepth:depth,ancestrySha256,parentFailureReviewSha256:review.parentFailureReviewSha256,failureReviewSha256:reviewSha};
  await f.put(path.join(output,"execution.json"),{...parent.execution,...accounting,startedAt:time(depth*2,2),failureReview:relative,originalTerminalSha256:parent.terminalSha256});
  await f.put(path.join(output,"metrics.json"),{...oldMetrics,...accounting,startedAt:time(depth*2,2),endedAt:time(depth*2,5),execution:name});
  await f.put(path.join(output,"run.json"),oldRun);await f.put(path.join(output,"process-result.json"),{exitCode:0,signal:null,closedAt:time(depth*2,6)});
  const pid=(depth+1)*100000+23456;await f.put(path.join(output,"released-executor-lock/owner.json"),{pid,caseId:"specific",engine:3,execution:name,armManifestSha256:f.options.armSha256});await f.put(path.join(output,"released-executor-lock/child.json"),{pid:pid+1});await f.put(path.join(output,"released-recovery-lock/owner.json"),{pid,reviewSha256:reviewSha,acquiredAt:time(depth*2)});
  for(const event of events(1,"model","https://sytokens.cn/v1/chat/completions",{response:{usage:{total_tokens:11}}})){
    const row={...event,startedAt:time(depth*2,3),...(event.endedAt?{endedAt:time(depth*2,4)}:{}),...(event.type==="started"?{policy:"baseline_guarded_public_fetch_v1",checkedAddresses:[{family:4,address:"8.8.8.8"}],publicRequest:{...event.publicRequest,credentialFieldsRemoved:true}}:{})};await f.put(path.join(output,`calls/000001.${event.type}.json`),row);
  }
  const options={...f.options,execution:name};return {...f,parent,priorOutput,output,directory,review,options,load:()=>readTerminal(options,{root:f.root,alive:()=>false})};
}
test("explicit third and fourth terminal protocols preserve all real ancestry without overlapping request numbers",async t=>{
  const f=await followupFailureFixture(t,4),snapshot=await f.load(),summary=summarizeTerminal(snapshot);
  assert.equal(summary.failureHistory.protocol,FOLLOWUP_FAILURE_LINEAGE_PROTOCOL);assert.equal(summary.failureHistory.continuationDepth,4);assert.equal(summary.failureHistory.ancestry.length,4);assert.equal(summary.failureHistory.priorFailureHistory.continuationDepth,3);
  assert.equal(summary.usage.recordedTokenSubtotals.total_tokens,11);assert.equal(summary.failureHistory.originalUsage.modelRequestStarts,3);assert.equal(summary.databaseRead,false);
  const inherited=await readRecoveryProvenance(snapshot,f.root),proof=verifyPublicProvenance(snapshot,{materials:[{id:"e",url:"https://github.com/example/repo/issues/1"}]},inherited.calls);
  assert.equal(proof.inheritedRequestStarts,13);assert.equal(proof.github[0].execution,"execution");assert.equal(proof.inheritedUnknownStarts,0);
  assert.equal(failureAncestry(snapshot).length,5);
});
test("followup reader rejects cycles before recursive reads and mismatched depth, ancestry hash or previous helper",async t=>{
  const f=await followupFailureFixture(t),file=path.join(f.output,"execution.json"),bytes=await readFile(file),launch=JSON.parse(bytes);
  await assert.rejects(readTerminal(f.options,{root:f.root,alive:()=>false,ancestry:[f.options.execution]}),/ANCESTRY_CYCLE/);
  for(const delta of [{continuationDepth:4},{ancestrySha256:H},{sourceExecution:f.options.execution}]){await f.put(file,{...launch,...delta});await assert.rejects(f.load,/DEPTH_INVALID|OUTCOME_BINDING_CHANGED|FOLLOWUP_ANCESTRY_CHANGED/);await writeFile(file,bytes);}
  const support=path.join(f.directory,"harness/fresh-matrix-failure-followup-v07.mjs"),supportBytes=await readFile(support);await writeFile(support,"changed");await assert.rejects(f.load,/HELPER_CHANGED/);await writeFile(support,supportBytes);
  await f.put(path.join(f.priorOutput,"unexpected-call.json"),{changed:true});await assert.rejects(f.load,/HISTORY_FILES_CHANGED/);
});
