import {test,expect,vi} from "vitest";
import {readFile,writeFile,mkdir} from "node:fs/promises";
import path from "node:path";
import {ROOT,ensure,sha,assertNoSecrets,safeFailure} from "./current-agent-acceptance-v07.mjs";
import {verifyProbe,PROBE_INPUT,PROBE_OWNER} from "./zhihu-official-probe-v07.mjs";
import {assertOfficialZhihuRequest,assertZhihuOriginals} from "./zhihu-source-profile-v07.mjs";
import {publicAddresses,createPinnedDispatch} from "./baseline-public-fetch-v07.mjs";
vi.mock("@/lib/db",()=>({get prisma(){throw Error("ZHIHU_SOURCE_PROBE_DATABASE_FORBIDDEN");}}));
vi.mock("@/lib/ai/provider",()=>({getAiClient(){throw Error("ZHIHU_SOURCE_PROBE_MODEL_FORBIDDEN");}}));

test.skipIf(process.env.N2C_ZHIHU_PROBE_AUTHORIZED!=="1")("one official Zhihu deep discover request, no model/database/browser",async()=>{
 const {folder,manifest}=await verifyProbe(process.env.N2C_ZHIHU_PROBE_BATCH!,process.env.N2C_ZHIHU_PROBE_MANIFEST_SHA!);
 const execution=process.env.N2C_ZHIHU_PROBE_EXECUTION!;ensure(/^step-[\w-]+$/.test(execution),"ZHIHU_PROBE_EXECUTION_REQUIRED");const out=path.join(folder,execution);
 const owner=JSON.parse(await readFile(path.join(folder,".active-step/owner.json"),"utf8"));ensure(owner.execution===execution,"ZHIHU_PROBE_LOCK_MISMATCH");
 const child=JSON.parse(await readFile(path.join(out,"child.json"),"utf8"));ensure(child.pid===process.ppid&&child.parentPid===owner.pid,"ZHIHU_PROBE_PROCESS_IDENTITY_MISMATCH");
 const secret=process.env.ZHIHU_ACCESS_SECRET!;ensure(secret?.length>=8,"ZHIHU_OFFICIAL_CREDENTIAL_REQUIRED");ensure(!Object.entries(process.env).some(([key,value])=>value&&/API_KEY|TOKEN|COOKIE|ZHIHU_OPENAPI_SECRET|BROWSER_SIDECAR/i.test(key)),"ZHIHU_PROBE_UNRELATED_CREDENTIAL_FORBIDDEN");
 const save=async(name:string,value:unknown)=>{const bytes=Buffer.from(JSON.stringify(value,null,2)+"\n");assertNoSecrets(bytes,[secret]);await writeFile(path.join(out,name),bytes,{flag:"wx"});};
 const actualFetch=globalThis.fetch,dispatch=createPinnedDispatch(ROOT),receipts:Array<Record<string,unknown>>=[];let forbidden=false,physical=0,rawPayload:unknown;
 await mkdir(path.join(out,"calls"));
 globalThis.fetch=async(raw,init)=>{
  let request;try{request=assertOfficialZhihuRequest(raw,init,secret,[PROBE_INPUT.query]);ensure(physical===0,"ZHIHU_PROBE_ONE_OFFICIAL_CALL_ONLY");}catch(error){forbidden=true;await save("forbidden-request.json",{status:"unregistered_source_egress_blocked",externalCallPerformed:false,error:safeFailure(error)});throw error;}
  const sequence=++physical,record:Record<string,unknown>={number:sequence,...request,startedAt:new Date().toISOString(),outcome:"started"};await save(`calls/${sequence}.started.json`,record);
  try{const addresses=await publicAddresses(request.url);record.publicAddressCount=addresses.length;const response=await dispatch(request.url,{...init,redirect:"manual",credentials:"omit"},addresses);ensure(![301,302,303,307,308].includes(response.status),"ZHIHU_REDIRECT_FORBIDDEN");assertNoSecrets(response.bytes,[secret]);await writeFile(path.join(out,"calls",`${sequence}.response.raw.json`),response.bytes,{flag:"wx"});try{rawPayload=JSON.parse(response.bytes.toString("utf8"));}catch{/* Native connector records a non-JSON failure. */}Object.assign(record,{httpStatus:response.status,responseBytes:response.bytes.length,responseSha256:sha(response.bytes),outcome:"http_response_not_source_acceptance"});return new Response(response.bytes,{status:response.status,headers:response.headers});}
  catch(error){record.failure=safeFailure(error);throw error;}finally{record.endedAt=new Date().toISOString();receipts.push(record);await save(`calls/${sequence}.finished.json`,record);}
 };
 try{
  const {collectDeepPage}=await import("../src/lib/research/deep-connectors");
  const result=await collectDeepPage("zhihu",{...PROBE_INPUT},{userId:PROBE_OWNER});
  const items=result.evidence||[];
  for(const item of items){expect(item.sourceId).toBe("zhihu");expect(item.method).toBe("zhihu_openapi_search_content");expect(item.completeness).toBe("partial");expect(item.metadata?.accessScope).toBe("official_public_content_search");expect(item.metadata?.repliesCoverage).toBe("unknown");expect(item.market).toBeUndefined();expect(item.parentId).toBeUndefined();}
  if(items.length){expect(result.coverage.body).toBe("partial");expect(result.coverage.replies).toBe("unknown");}
  const originalCheck=assertZhihuOriginals(result,rawPayload);await save("original-check.json",originalCheck);
  await save("connector-result.json",result);
  await save("observation.json",{kind:"real_official_zhihu_source_observation_not_research",sourceProfile:manifest.sourceProfile,input:PROBE_INPUT,status:result.status,physicalRequests:physical,sourceCredentialValueRecorded:false,forbiddenEgressAttempted:forbidden,candidates:result.candidates?.length||0,bodyRecords:items.length,bodyCharacters:items.reduce((n,e)=>n+e.text.length,0),bodyMethods:[...new Set(items.map(e=>e.method))],bodyCoverage:result.coverage.body,repliesCoverage:result.coverage.replies,commentsCollected:0,commentsVerified:false,paginationVerified:false,officialAccessObserved:receipts.some(r=>r.httpStatus===200)&&["available","partial","empty"].includes(result.status),materialObserved:items.length>0,modelCalls:0,databaseAccess:false,browserAccess:false,fairThreeEngineComparison:false,qualityAcceptance:false,limitations:["Only one official content-search response. Full page, arbitrary URL extraction and comment coverage are not established.","Credential presence, HTTP success, native connector output and process exit are distinct results.","Official content access does not establish demand/payment or report semantic correctness."]});
  ensure(!forbidden,"ZHIHU_PROBE_FORBIDDEN_EGRESS_ATTEMPT");expect(physical).toBe(1);
 }finally{globalThis.fetch=actualFetch;await verifyProbe(process.env.N2C_ZHIHU_PROBE_BATCH!,process.env.N2C_ZHIHU_PROBE_MANIFEST_SHA!);}
});
