/** Explicit NEW-batch source configuration. No files, credentials or network are read here. */
import { isDeepStrictEqual as same } from "node:util";
import { ensure, executionEnvironment } from "./current-agent-acceptance-v07.mjs";
export const ZHIHU_ORIGIN="https://developer.zhihu.com";
export const ZHIHU_SEARCH_PATH="/api/v1/content/zhihu_search";
export const ZHIHU_PROFILE=Object.freeze({kind:"explicit_zhihu_official_source_profile_v1",provider:"zhihu_official_openapi",officialOrigin:ZHIHU_ORIGIN,searchPath:ZHIHU_SEARCH_PATH,credentialAliases:["ZHIHU_ACCESS_SECRET","ZHIHU_OPENAPI_SECRET"],canonicalEnvironmentKey:"ZHIHU_ACCESS_SECRET",scope:"official_public_search_content_only_no_browser_session",comments:"not_granted_by_search_api",fairOldComparisonCompatible:false});
export function assertZhihuProfile(profile){ensure(same(profile,ZHIHU_PROFILE),"ZHIHU_EXPLICIT_NEW_PROFILE_REQUIRED");return profile;}
export function selectZhihuCredential(sourceEnv,profile=ZHIHU_PROFILE){
 assertZhihuProfile(profile);
 const primary=sourceEnv.ZHIHU_ACCESS_SECRET?.trim()||"",alias=sourceEnv.ZHIHU_OPENAPI_SECRET?.trim()||"",base=sourceEnv.ZHIHU_OPENAPI_BASE_URL?.trim().replace(/\/$/,"")||ZHIHU_ORIGIN;
 ensure(base===ZHIHU_ORIGIN,"ZHIHU_NON_OFFICIAL_BASE_FORBIDDEN");ensure(!(primary&&alias&&primary!==alias),"ZHIHU_AMBIGUOUS_CREDENTIAL_ALIASES");
 const secret=primary||alias;ensure(secret.length>=8,"ZHIHU_OFFICIAL_CREDENTIAL_REQUIRED");
 return {secret,selectedKey:primary?"ZHIHU_ACCESS_SECRET":"ZHIHU_OPENAPI_SECRET",presence:{configured:true,canonicalPresent:Boolean(primary),aliasPresent:Boolean(alias),officialOrigin:ZHIHU_ORIGIN,cookieForwarded:false,sourceEligibility:"unverified_until_real_official_response"}};
}
/** Future explicitly NEW research runners may call this; old runners are never patched. */
export function sourceAwareExecutionEnvironment(systemEnv,sourceEnv,modelCredentials,sourceConfiguration,profile){
 const selected=selectZhihuCredential(sourceEnv,profile),env=executionEnvironment(systemEnv,sourceEnv,modelCredentials,sourceConfiguration);
 for(const key of Object.keys(env))if(/COOKIE|BROWSER_SIDECAR|ZHIHU_/i.test(key))delete env[key];
 return {env:{...env,ZHIHU_ACCESS_SECRET:selected.secret,ZHIHU_OPENAPI_BASE_URL:ZHIHU_ORIGIN},sourcePresence:{...selected.presence,selectedKey:selected.selectedKey,profileKind:profile.kind}};
}
/** Read-only source probe has no model or other source credentials. */
export function zhihuProbeEnvironment(systemEnv,sourceEnv,profile){
 const selected=selectZhihuCredential(sourceEnv,profile);
 const env=Object.fromEntries(Object.entries(systemEnv).filter(([key])=>/^(PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|TEMP|TMP|USERPROFILE|APPDATA|LOCALAPPDATA|NUMBER_OF_PROCESSORS|PROCESSOR_ARCHITECTURE)$/i.test(key)));
 return {env:{...env,ZHIHU_ACCESS_SECRET:selected.secret,ZHIHU_OPENAPI_BASE_URL:ZHIHU_ORIGIN,NODE_TLS_REJECT_UNAUTHORIZED:"1",DEBUG:"false",WEB_SEARCH_PROVIDER:"auto",WEB_SCRAPE_PROVIDER:"auto",REDDIT_API_ACCESS_APPROVED:"false",NEXT_TELEMETRY_DISABLED:"1"},sourcePresence:{...selected.presence,selectedKey:selected.selectedKey,profileKind:profile.kind}};
}
export function assertOfficialZhihuRequest(raw,init,secret,queries){
 ensure(typeof raw==="string"||raw instanceof URL,"ZHIHU_IMPLICIT_REQUEST_OBJECT_FORBIDDEN");
 const url=new URL(raw),method=String(init?.method||"GET").toUpperCase(),headers=new Headers(init?.headers);
 ensure(url.origin===ZHIHU_ORIGIN&&url.pathname===ZHIHU_SEARCH_PATH&&!url.username&&!url.password&&!url.hash&&method==="GET"&&!init?.body,"ZHIHU_UNREGISTERED_SOURCE_REQUEST");
 const query=url.searchParams.get("Query"),count=url.searchParams.get("Count");
 ensure([...url.searchParams.keys()].sort().join(",")==="Count,Query"&&queries.includes(query)&&/^([1-9]|10)$/.test(count||""),"ZHIHU_QUERY_SCOPE_CHANGED");
 ensure(typeof secret==="string"&&secret.length>=8&&headers.get("authorization")===`Bearer ${secret}`&&/^\d{9,12}$/.test(headers.get("x-request-timestamp")||""),"ZHIHU_CREDENTIAL_OR_TIMESTAMP_MISMATCH");
 ensure(!["cookie","proxy-authorization","host","forwarded","x-forwarded-host"].some(key=>headers.has(key))&&init?.credentials!=="include"&&!init?.dispatcher&&!init?.agent,"ZHIHU_AMBIENT_SESSION_OR_ROUTING_FORBIDDEN");
 ensure([...headers.keys()].every(key=>["authorization","x-request-timestamp","accept","content-type"].includes(key)),"ZHIHU_UNREGISTERED_HEADER_FORBIDDEN");
 return {method,url:url.href,officialOrigin:ZHIHU_ORIGIN,credentialHeaderPresent:true,credentialValueRecorded:false,cookieForwarded:false};
}

/** Engineering identity/text check; not a semantic or research-quality judgment. */
export function assertZhihuOriginals(result,payload){
 const rows=payload?.Data?.Items??payload?.data?.Items??[],items=result.evidence||[];
 ensure(Array.isArray(rows),"ZHIHU_RAW_ITEMS_INVALID");
 for(const item of items){
  const originals=rows.filter(row=>row&&row.Url===item.url&&row.ContentText===item.text);
  ensure(originals.length>0,"ZHIHU_RAW_IDENTITY_OR_TEXT_MISMATCH");
  ensure(item.sourceId==="zhihu"&&item.method==="zhihu_openapi_search_content"&&item.completeness==="partial"&&item.metadata?.accessScope==="official_public_content_search"&&item.metadata?.repliesCoverage==="unknown"&&!item.parentId&&item.market===undefined,"ZHIHU_ORIGINAL_SCOPE_INFLATION");
  ensure(originals.some(row=>{const type=String(row.ContentType||"").toLowerCase(),id=typeof row.ContentID==="string"?row.ContentID.trim():Number.isSafeInteger(row.ContentID)?String(row.ContentID):undefined;return ["article","answer","question"].includes(type)&&(!id||item.externalId===`${type}:${id}`);}),"ZHIHU_RAW_EXTERNAL_ID_MISMATCH");
  ensure(!(result.candidates||[]).some(candidate=>candidate.url===item.url&&candidate.snippet),"ZHIHU_BODY_DUPLICATED_AS_SNIPPET");
 }
 return {bodyRecords:items.length,rawIdentityAndTextMatched:items.length,independentSemanticReview:false};
}
