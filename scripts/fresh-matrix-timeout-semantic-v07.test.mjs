/** Offline synthetic semantic flow. Provider requests are replaced by in-memory responses. */
import test from "node:test";
import assert from "node:assert/strict";
import { mkdir,writeFile,readFile,rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { timeoutFixture } from "./fresh-matrix-timeout-semantic-fixture-v07.mjs";
import { inspectArguments,inspectFreshReview,assertTimeoutSemanticSource,INSPECTION_PROTOCOL } from "./fresh-matrix-timeout-semantic-review-v07.mjs";
import { readTerminal } from "./fresh-matrix-timeout-terminal-v07.mjs";
import { nativePacket,buildFreshReviewUnits,digest } from "./fresh-matrix-semantic-contract-v07.mjs";
import { prepareFreshReview,verifyFreshReview,runFreshReview,reviewDependencyPins,runnerArguments,parseUniqueReviewJson,PROTOCOL } from "./fresh-matrix-timeout-semantic-runner-v07.mjs";
const H="a".repeat(64),ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
const syntheticCredentials=async()=>Buffer.from("N2C_RESUME_BASE_URL=https://sytokens.cn/v1\nN2C_RESUME_API_KEY=synthetic-offline-not-a-real-key\n");
function response(requestBytes){const context=JSON.parse(JSON.parse(requestBytes).messages[1].content),review={status:"uncertain",summary:"Synthetic response, not real content acceptance",findings:[],coverage:{passageRefs:context.passages.map(p=>p.ref),limitations:["Synthetic fixture only"]}};return {ok:true,httpStatus:200,bytes:Buffer.from(JSON.stringify({model:"gpt-6-luna",choices:[{finish_reason:"stop",message:{content:JSON.stringify(review)}}],usage:{prompt_tokens:1,completion_tokens:1,total_tokens:2}})),durationMs:1};}
async function semanticFixture(t){
  const f=await timeoutFixture(t),file=path.join(f.output,"run.json"),saved=JSON.parse(await readFile(file));
  const evidence={id:"synthetic-e1",text:"Synthetic public statement only: payment is unknown.",url:"https://github.com/example/repo/issues/1",sourceId:"github",kind:"discussion",language:"en"};
  saved.run.research={...saved.run.research,plan:{hypotheses:[{id:"h1",question:"What remains unknown?"}],markets:[{language:"en"},{language:"zh"}]},evaluation:{summary:"Payment remains unknown.",hypotheses:[{hypothesisId:"h1",status:"insufficient",citations:[{evidenceId:evidence.id,quote:evidence.text}]}]},evidence:[evidence],artifacts:{report:"Synthetic report [evidence:synthetic-e1]\n\n<details><summary>AI appendix</summary>\n\nExact appendix retained; not a real finding. [evidence:synthetic-e1]\n\n</details>"}};
  await f.put(file,saved);const snapshot=await f.load();f.options={...f.options,terminalSha256:snapshot.terminalSha256};
  await mkdir(path.join(f.root,"scripts"));for(const name of Object.keys(await reviewDependencyPins(ROOT)))await writeFile(path.join(f.root,"scripts",name),await readFile(path.join(ROOT,"scripts",name)));
  return {...f,snapshot};
}
test("timeout semantic CLI requires fixed timeout scope, explicit source pins and all units",()=>{
  const source=["--batch=fresh-comparison-20261004-r2","--case=specific","--engine=3","--execution=resume-failure-synthetic",`--expected-arm-sha=${H}`,`--expected-terminal-sha=${H}`],prep=["--prepare-review","--review-batch=fresh-semantic-timeout-synthetic",...source];
  assert.equal(inspectArguments(["--inspect-review",...source]).engine,3);assert.equal(runnerArguments(prep).source.caseId,"specific");
  for(const extra of ["--units=review-0001","--key=synthetic","--execute-authorized"])assert.throws(()=>runnerArguments([...prep,extra]));
  for(const [before,after] of [["--engine=3","--engine=2"],["--execution=resume-failure-synthetic","--execution=execution"],["--batch=fresh-comparison-20261004-r2","--batch=fresh-comparison-20261004-r3"]])assert.throws(()=>inspectArguments(["--inspect-review",...source.map(s=>s===before?after:s)]));
  const run=["--run-review","--review-batch=fresh-semantic-timeout-synthetic",`--expected-review-sha=${H}`,"--execute-authorized"];assert.equal(runnerArguments(run).mode,"run-review");assert.throws(()=>runnerArguments(run.slice(0,-1)));
});
test("timeout runner is a mechanical independent adapter, retaining bounded egress/receipt logic",async()=>{
  const old=await readFile("scripts/fresh-matrix-semantic-runner-v07.mjs","utf8");let expected=old.replace('/** Append-only independent review. No DB, report writeback or research execution. */','/** Separate timeout-history all-unit review protocol. Existing runner remains unchanged; no DB/report writes. */').replaceAll("./fresh-matrix-semantic-review-v07.mjs","./fresh-matrix-timeout-semantic-review-v07.mjs").replaceAll("./fresh-matrix-terminal-summary-v07.mjs","./fresh-matrix-timeout-terminal-v07.mjs").replace('"fresh-native-semantic-runner-v1"','"fresh-timeout-native-semantic-runner-v1"').replace('await visit("fresh-matrix-semantic-runner-v07.mjs");','await visit("fresh-matrix-timeout-semantic-runner-v07.mjs");').replace('function selectedUnits(units, unitIds) {','function selectedUnits(units, unitIds) {\n  ensure(unitIds===undefined,"TIMEOUT_REVIEW_ALL_UNITS_REQUIRED");').replace('    ensure(named("units").length <= 1, "FRESH_REVIEW_SELECTION_INVALID");','    ensure(named("units").length === 0, "TIMEOUT_REVIEW_ALL_UNITS_REQUIRED");').replace('Label-blinded partial independent model review','Label-blinded all-unit independent model review');
  assert.equal((await readFile("scripts/fresh-matrix-timeout-semantic-runner-v07.mjs","utf8")).trim(),expected.trim());
  for(const raw of ['{"status":"pass","status":"uncertain"}','{"x":{"a":1,"a":2}}'])assert.throws(()=>parseUniqueReviewJson(raw),/DUPLICATE_JSON_KEYS/);
  const pins=await reviewDependencyPins(ROOT);for(const name of ["fresh-matrix-timeout-semantic-runner-v07.mjs","fresh-matrix-timeout-semantic-review-v07.mjs","fresh-matrix-timeout-terminal-v07.mjs","fresh-matrix-timeout-lineage-v07.mjs","fresh-matrix-timeout-policy-v07.mjs","gateway-chunked-review-v07.mjs","fresh-matrix-semantic-contract-v07.mjs"])assert.match(pins[name],/^[a-f0-9]{64}$/);
});
test("timeout semantic complete synthetic flow preserves all bytes, authorizes each batch and never replays completed units",async t=>{
  const f=await semanticFixture(t),snapshot=f.snapshot,original=await readFile(path.join(f.output,"run.json"));
  assert.doesNotThrow(()=>assertTimeoutSemanticSource(snapshot));
  for(const mutate of [s=>s.failureHistory.protocol="old",s=>s.failureHistory.continuationDepth=3,s=>s.result.exitCode=1,s=>s.result.signal="SIGTERM",s=>s.saved.run.status="failed",s=>s.metrics.status="failed_not_accepted"]){const s=structuredClone(snapshot);mutate(s);assert.throws(()=>assertTimeoutSemanticSource(s));}
  const inspection=await inspectFreshReview(f.options,{root:f.root,alive:()=>false});assert.equal(inspection.protocol,INSPECTION_PROTOCOL);assert.equal(inspection.provenance.receiptJoin,"execution_and_request_number");assert.equal(inspection.provenance.github[0].execution,"execution");assert.equal(inspection.qualityAcceptance,false);
  const packet=nativePacket(snapshot),built=buildFreshReviewUnits(packet);for(const artifact of packet.artifacts){const slices=built.units.flatMap(u=>u.context.passages).filter(p=>p.artifactId===artifact.id);const indices=new Set();for(const p of slices){assert.equal(p.text,artifact.content.slice(p.start,p.end));for(let i=p.start;i<p.end;i++)indices.add(i);}assert.equal(indices.size,artifact.content.length);}
  assert(built.units.some(u=>u.bytes.toString().includes("Exact appendix retained")));
  const args={root:f.root,source:f.options,batch:"fresh-semantic-timeout-synthetic",processAlive:()=>false};await assert.rejects(prepareFreshReview({...args,unitIds:["review-0001"]}),/ALL_UNITS_REQUIRED/);
  const prepared=await prepareFreshReview(args),runArgs={root:f.root,batch:args.batch,expectedManifestSha256:prepared.manifestSha256,processAlive:()=>false};assert.equal(prepared.manifest.protocol,PROTOCOL);assert.equal(prepared.manifest.selection.mode,"all");assert.deepEqual(prepared.manifest.selection.omittedUnitIds,[]);
  await assert.rejects(runFreshReview({...runArgs,credentialReader:()=>{throw Error("must not read");}}),/AUTHORIZATION/);
  let calls=0;const result=await runFreshReview({...runArgs,executeAuthorized:true,credentialReader:syntheticCredentials,request:async({requestBytes})=>{calls++;return calls<3?{ok:false,httpStatus:503,code:"HTTP_NON_SUCCESS",durationMs:1}:response(requestBytes);},sleep:async()=>{},random:()=>0,emit:()=>{}});
  assert.equal(calls,prepared.manifest.units.length+2);assert.equal(result.usage.unknownUsageCalls,2);assert.equal(result.semanticOutcome,"uncertain");assert.equal(result.qualityAcceptance,false);assert.equal(result.reportWriteback,false);
  const again=await runFreshReview({...runArgs,executeAuthorized:true,resume:true,credentialReader:syntheticCredentials,request:async()=>{throw Error("must not call again");},emit:()=>{}});assert.equal(again.usage.physicalCalls,calls);assert((await readFile(path.join(f.output,"run.json"))).equals(original));
  const requestFile=path.join(prepared.destination,prepared.manifest.units[0].id,"request.json"),request=await readFile(requestFile);await writeFile(requestFile,"changed");await assert.rejects(verifyFreshReview(runArgs),/REQUEST_CHANGED/);await writeFile(requestFile,request);
  await writeFile(path.join(f.root,"scripts/fresh-matrix-timeout-policy-v07.mjs"),"changed");await assert.rejects(verifyFreshReview(runArgs),/DEPENDENCIES_CHANGED/);
});
