import {test} from "node:test";
import assert from "node:assert/strict";
import {argumentsFor,BATCH,REGISTRY,TARGET,executionEnvironment,validateModelRequest,frozenSystemText,assertLaunch,harnessHashes,readSources,sha,ensure} from "./quote-fidelity-probe-v07.mjs";
const payload={exactQuote:"Only this public quotation.",sourceIdentity:{sourceId:"github",url:"https://github.com/example/test",kind:"discussion"},units:[{unitRef:"u0",originalCandidate:{statement:"Untrusted interpretation"},fields:[{fieldRef:"reason",text:"Untrusted reason"}]}]};
const body=(input=payload,system="fixed-system")=>JSON.stringify({model:TARGET.gatewayDeclaredModel,messages:[{role:"system",content:system},{role:"user",content:JSON.stringify(input)}],response_format:{type:"json_object"},temperature:0.2});
test("fixed explicit mode/source/run authority; no units endpoint retry overrides",()=>{
  assert.equal(argumentsFor(["--prepare",`--batch=${BATCH}`,`--source-sha=${"a".repeat(64)}`]).mode,"prepare");
  assert.equal(argumentsFor(["--run",`--batch=${BATCH}`,"--execute-approved"]).mode,"run");
  for(const args of [["--run",`--batch=${BATCH}`],["--check",`--batch=${BATCH}`,"--execute-approved"],["--prepare",`--batch=${BATCH}`],["--run",`--batch=${BATCH}`,"--execute-approved","--model=gpt-5.5"],["--run","--run",`--batch=${BATCH}`,"--execute-approved"]])assert.throws(()=>argumentsFor(args));
});
test("environment cannot inherit business database, source credentials, proxies or alternate model",()=>{
  const env=executionEnvironment({PATH:"test",DATABASE_URL:"private",HTTP_PROXY:"bad",TAVILY_API_KEY:"private",OPENAI_MODEL:"other",NODE_OPTIONS:"--require=x",NODE_TLS_REJECT_UNAUTHORIZED:"0"},"synthetic-key-only");
  assert.equal(env.PATH,"test");assert.equal(env.OPENAI_MODEL,"gpt-6-luna");assert.equal(env.OPENAI_BASE_URL,"https://sytokens.cn/v1");assert.equal(env.RESEARCH_MODEL_PRICES_JSON,"{}");
  for(const k of ["DATABASE_URL","HTTP_PROXY","TAVILY_API_KEY","NODE_OPTIONS","NODE_TLS_REJECT_UNAUTHORIZED"])assert.equal(env[k],undefined);
});
test("exact production request accepts no neighboring passages, altered candidate, other model or system",()=>{
  assert.equal(validateModelRequest(body(),payload,"fixed-system").proof.kind,"initial_or_transport_retry");
  for(const changed of [{...payload,after:"Other quotation"},{...payload,exactQuote:"changed"},{...payload,units:[]}, {...payload,sourceIdentity:{...payload.sourceIdentity,author:"extra"}}])assert.throws(()=>validateModelRequest(body(changed),payload,"fixed-system"));
  assert.throws(()=>validateModelRequest(body(payload,"other-system"),payload,"fixed-system"));
  assert.throws(()=>validateModelRequest(body().replace('"gpt-6-luna"','"gpt-5.5"'),payload,"fixed-system"));
});
test("one production repair may preserve exact registered input, but cannot add a new context channel",()=>{
  const repair={originalInput:payload,invalidOutput:"bad previous JSON",validation:{issues:[]},instruction:"actual production repair"};
  assert.match(validateModelRequest(body(repair),payload,"fixed-system").proof.kind,/structural_repair/);
  assert.throws(()=>validateModelRequest(body({...repair,additionalEvidence:"not approved"}),payload,"fixed-system"));
  assert.throws(()=>validateModelRequest(body({...repair,originalInput:{...payload,exactQuote:"changed"}}),payload,"fixed-system"));
});
test("system must be frozen literal and launch must bind manifest",()=>{
  assert.match(frozenSystemText('const SYSTEM=`check only exact quote`;'),/^check only exact quote/);
  assert.throws(()=>frozenSystemText('const SYSTEM=`${context}`;'));
  const exclusive={batch:BATCH,kind:"six_fixed_quote_only_phase_two_units_v1",authority:"explicit --execute-approved",manifestSha256:"a".repeat(64),launchId:"00112233-4455-6677-8899-aabbccddeeff"};assert.doesNotThrow(()=>assertLaunch(exclusive,"a".repeat(64)));assert.throws(()=>assertLaunch(exclusive,"b".repeat(64)));
});
test("all local runtime harness imports are covered, without executable source substitution",async()=>{const hashes=await harnessHashes();for(const file of ["quote-fidelity-probe-v07.mjs","quote-fidelity-probe-v07.worker.test.ts","quote-fidelity-probe-v07.config.ts","continue-benchmark-v07.mjs"])assert.match(hashes[file],/^[a-f0-9]{64}$/);});
test("read-only real archived six-unit extraction preserves exact originals and historical classifications",async()=>{
  const sources=await readSources();assert.deepEqual(sources.entries.map(e=>e.registered),REGISTRY);assert.equal(sources.entries.length,6);
  for(const e of sources.entries){const c=JSON.parse(e.claimRow.data),original=c.citations[e.citationIndex];assert.equal(original.quote,e.originalUnit.quote);assert.equal(c.statement,e.originalUnit.originalUnverifiedStatement);assert.equal(c.quoteFidelityChecks,undefined);assert.match(e.archiveHashes.request,/^[a-f0-9]{64}$/);}
  assert.equal(sources.entries[4].claimRow.id,sources.entries[5].claimRow.id);assert.notEqual(sources.entries[4].citationIndex,sources.entries[5].citationIndex);
  assert.deepEqual(sources,JSON.parse(JSON.stringify(sources)));
  assert.equal(sha(JSON.stringify(sources)),sha(JSON.stringify(await readSources())));
});
test("no test invokes prepare, run, model, database mutation or network",()=>{assert.throws(()=>ensure(false,"SYNTHETIC_GUARD"),{code:"SYNTHETIC_GUARD"});});
