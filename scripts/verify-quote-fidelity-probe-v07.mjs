/** Read-only mechanical closure/quote localization check; never semantic acceptance. */
import {readFile,readdir} from "node:fs/promises";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {isDeepStrictEqual as same} from "node:util";
import {BATCH,REGISTRY,folder,runtime,output,MODULE,verifyPrepared,validateModelRequest,frozenSystemText,fileHash,sha,ensure} from "./quote-fidelity-probe-v07.mjs";
const parse=async file=>JSON.parse(await readFile(file,"utf8"));
export async function verifyTerminal(){
  const manifest=await parse(path.join(folder,"manifest.json"));await verifyPrepared(manifest);
  const finish=await parse(path.join(folder,"execution-finished.json")),metrics=await parse(path.join(output,"metrics.json")),closure=await parse(path.join(output,"closure.json")),attempts=await parse(path.join(output,"attempts.json")),usage=await parse(path.join(output,"usage.json"));
  ensure(finish.exitCode===0&&finish.childExitObserved&&finish.sourceAndRuntimeVerified&&!finish.failure&&metrics.status==="complete_pending_independent_semantic_review"&&!metrics.failure&&!metrics.integrityFailure&&closure.integrityVerified,"QUOTE_PROBE_NOT_VERIFIED_TERMINAL");
  for(const [relative,digest] of Object.entries(closure.files))ensure(await fileHash(path.join(output,relative))===digest,"QUOTE_PROBE_CLOSURE_ARTIFACT_CHANGED");
  ensure(usage.length===attempts.length&&metrics.unitsCompleted===6&&metrics.physicalRequests===attempts.filter(a=>a.networkStarted).length,"QUOTE_PROBE_ACCOUNTING_COUNT_MISMATCH");
  const system=frozenSystemText(await readFile(path.join(runtime,MODULE),"utf8")),rows=[];
  for(const registered of REGISTRY){
    const input=await parse(path.join(output,"units",`${registered.id}.input.json`)),result=await parse(path.join(output,"units",`${registered.id}.result.json`));
    ensure(same(input.registered,registered)&&same(result.claim.semanticReview,input.originalInput.claims[0].semanticReview)&&result.claim.statement===input.originalInput.claims[0].statement,"QUOTE_PROBE_ORIGINAL_INTERPRETATION_CHANGED");
    ensure(Object.entries(input.fidelityBinding).every(([k,v])=>same(result.check[k],v)),"QUOTE_PROBE_RESULT_BINDING_CHANGED");
    const calls=attempts.filter(a=>a.unitId===registered.id);ensure(calls.length>0&&calls.length<=manifest.maxAttemptsPerUnit&&calls.every(a=>a.networkStarted&&usage.some(u=>u.id===a.usageId)),"QUOTE_PROBE_UNIT_CALL_BINDING");
    for(const call of calls){const stem=String(call.number).padStart(6,"0"),raw=await readFile(path.join(output,"calls",`${stem}.request.raw.json`),"utf8");validateModelRequest(raw,input.payload,system);const proof=await parse(path.join(output,"calls",`${stem}.request-proof.json`));ensure(sha(raw)===proof.rawRequestSha256,"QUOTE_PROBE_REQUEST_HASH_CHANGED");}
    const finalCall=calls.at(-1),stem=String(finalCall.number).padStart(6,"0"),response=await parse(path.join(output,"calls",`${stem}.response.raw.json`)),answer=JSON.parse(response.choices[0].message.content);
    ensure(finalCall.httpStatus===200&&answer.checks.length===1&&answer.checks[0].unitRef==="u0"&&answer.checks[0].candidateRelation===result.check.candidateRelation,"QUOTE_PROBE_RAW_FINAL_ANSWER_CHANGED");
    const quote=input.payload.exactQuote,converted=answer.checks[0].fields.map(f=>({fieldRef:f.fieldRef,assertions:f.assertions.map(a=>({fragment:a.fragment,assessment:a.assessment,quoteSpans:a.quoteSnippets.map(text=>({start:quote.indexOf(text),end:quote.indexOf(text)+text.length,text}))}))}));
    ensure(same(converted,result.check.fields),"QUOTE_PROBE_RAW_FIELD_RESULT_CHANGED");
    for(const field of result.check.fields){const original=input.payload.units[0].fields.find(f=>f.fieldRef===field.fieldRef);ensure(original,"QUOTE_PROBE_FIELD_NOT_REGISTERED");const covered=new Uint8Array(original.text.length);for(const a of field.assertions){ensure(original.text.includes(a.fragment)&&a.quoteSpans.every(s=>s.start>=0&&quote.slice(s.start,s.end)===s.text),"QUOTE_PROBE_INVALID_LOCALIZATION");let at=0;for(;;){at=original.text.indexOf(a.fragment,at);if(at<0)break;covered.fill(1,at,at+a.fragment.length);at++;}}for(let i=0;i<original.text.length;i++)ensure(!/[\p{L}\p{N}]/u.test(original.text[i])||covered[i],"QUOTE_PROBE_UNCOVERED_FIELD");}
    rows.push({unitId:registered.id,verdict:result.check.verdict,candidateRelation:result.check.candidateRelation,physicalRequests:calls.length,unsupportedFragments:result.check.fields.flatMap(f=>f.assertions.filter(a=>a.assessment==="unsupported").map(a=>({field:f.fieldRef,fragment:a.fragment}))),semanticAcceptance:false});
  }
  const files=await readdir(path.join(output,"calls"));ensure(files.filter(f=>f.endsWith(".request.raw.json")).length===metrics.physicalRequests,"QUOTE_PROBE_EXTRA_REQUEST_FILE");
  return {batch:BATCH,closed:true,rawAnswerAndSavedResultMatch:true,exactQuoteLocalization:true,units:rows,guardedCalls:metrics.guardedCalls,physicalRequests:metrics.physicalRequests,inputTokens:metrics.inputTokens,outputTokens:metrics.outputTokens,totalTokens:metrics.totalTokens,estimatedCostUsd:null,semanticAcceptance:false,fullAgentAcceptance:false};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))verifyTerminal().then(result=>console.log(JSON.stringify(result,null,2))).catch(error=>{console.error(JSON.stringify({status:"verification_failed",code:error.code||"UNCLASSIFIED"}));process.exitCode=1;});
