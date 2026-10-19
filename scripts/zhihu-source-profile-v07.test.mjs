import test from "node:test";
import assert from "node:assert/strict";
import { ZHIHU_PROFILE,ZHIHU_ORIGIN,selectZhihuCredential,sourceAwareExecutionEnvironment,zhihuProbeEnvironment,assertOfficialZhihuRequest,assertZhihuOriginals } from "./zhihu-source-profile-v07.mjs";
import { TARGET } from "./current-agent-acceptance-v07.mjs";
const secret="synthetic-zhihu-not-real-key";
test("canonical and compatible alias normalize only into an explicit new official profile",()=>{
 for(const name of["ZHIHU_ACCESS_SECRET","ZHIHU_OPENAPI_SECRET"]){const s=selectZhihuCredential({[name]:secret});assert.equal(s.secret,secret);assert.equal(s.selectedKey,name);assert.equal(s.presence.sourceEligibility,"unverified_until_real_official_response");}
 assert.throws(()=>selectZhihuCredential({}));assert.throws(()=>selectZhihuCredential({ZHIHU_ACCESS_SECRET:secret,ZHIHU_OPENAPI_SECRET:"different-synthetic-key"}));assert.throws(()=>selectZhihuCredential({ZHIHU_ACCESS_SECRET:secret,ZHIHU_OPENAPI_BASE_URL:"https://third-party.invalid"}));
 assert.throws(()=>selectZhihuCredential({ZHIHU_ACCESS_SECRET:secret},{...ZHIHU_PROFILE,fairOldComparisonCompatible:true}));
});
test("future new research adapter adds the missing key without mutating input or forwarding browser sessions",()=>{
 const source={ZHIHU_OPENAPI_SECRET:secret,ZHIHU_COOKIE:"synthetic-cookie",BROWSER_SIDECAR_TOKEN:"synthetic-browser-token",BROWSER_SIDECAR_URL:"http://127.0.0.1:1",TAVILY_API_KEY:"synthetic-tavily-key"};const before=JSON.stringify(source);
 const out=sourceAwareExecutionEnvironment({},source,{baseUrl:TARGET.endpoint,apiKey:"synthetic-model-key"},{searchProvider:"tavily"},ZHIHU_PROFILE);
 assert.equal(out.env.ZHIHU_ACCESS_SECRET,secret);assert.equal(out.env.ZHIHU_OPENAPI_BASE_URL,ZHIHU_ORIGIN);assert.equal(out.env.TAVILY_API_KEY,source.TAVILY_API_KEY);for(const key of["ZHIHU_OPENAPI_SECRET","ZHIHU_COOKIE","BROWSER_SIDECAR_TOKEN","BROWSER_SIDECAR_URL"])assert.equal(out.env[key],undefined);assert.equal(JSON.stringify(source),before);assert.ok(!JSON.stringify(out.sourcePresence).includes(secret));
});
test("source-only probe drops model, other sources, private browser configuration and injection settings",()=>{
 const out=zhihuProbeEnvironment({PATH:"system",OPENAI_API_KEY:"synthetic-model",NODE_OPTIONS:"--require unsafe",HTTPS_PROXY:"https://proxy.invalid"},{ZHIHU_ACCESS_SECRET:secret,GITHUB_TOKEN:"synthetic-github",ZHIHU_COOKIE:"synthetic"},ZHIHU_PROFILE);
 assert.equal(out.env.ZHIHU_ACCESS_SECRET,secret);for(const key of["OPENAI_API_KEY","GITHUB_TOKEN","ZHIHU_COOKIE","NODE_OPTIONS","HTTPS_PROXY"])assert.equal(out.env[key],undefined);
});
test("official request policy fixes first-party path/query, rejects cookies, credential leakage and redirects to another endpoint",()=>{
 const url=`${ZHIHU_ORIGIN}/api/v1/content/zhihu_search?Query=Notion&Count=10`,init={method:"GET",headers:{Authorization:`Bearer ${secret}`,"X-Request-Timestamp":"1791160000"}};
 const result=assertOfficialZhihuRequest(url,init,secret,["Notion"]);assert.equal(result.credentialValueRecorded,false);assert.ok(!JSON.stringify(result).includes(secret));
 for(const changed of[url.replace("developer.zhihu.com","third-party.invalid"),url.replace("zhihu_search","private_account"),url.replace("Notion","unregistered"),url+"&token="+secret])assert.throws(()=>assertOfficialZhihuRequest(changed,init,secret,["Notion"]));
 for(const changed of[{...init,method:"POST"},{...init,headers:{...init.headers,Cookie:"synthetic-session"}},{...init,headers:{...init.headers,Authorization:"Bearer other"}},{...init,credentials:"include"}])assert.throws(()=>assertOfficialZhihuRequest(url,changed,secret,["Notion"]));
 assert.throws(()=>assertOfficialZhihuRequest(new Request(url,{method:"POST",body:"hidden"}),init,secret,["Notion"]));
 assert.throws(()=>assertOfficialZhihuRequest(url,{...init,headers:{...init.headers,"X-Other-Secret":"synthetic"}},secret,["Notion"]));
});
test("original body identity, raw text and external ID are checked without inflating replies or duplicating snippets",()=>{
 const item={sourceId:"zhihu",url:"https://www.zhihu.com/question/1/answer/2",externalId:"answer:2",text:"原始材料",method:"zhihu_openapi_search_content",completeness:"partial",metadata:{accessScope:"official_public_content_search",repliesCoverage:"unknown"}},payload={Data:{Items:[{Url:item.url,ContentID:"2",ContentType:"Answer",ContentText:item.text}]}};
 assert.equal(assertZhihuOriginals({evidence:[item],candidates:[{url:item.url}]},payload).rawIdentityAndTextMatched,1);
 for(const change of[{text:"不是原文"},{url:"https://www.zhihu.com/question/3"},{externalId:"answer:3"},{parentId:"guessed-parent"},{market:"CN"},{completeness:"complete"}])assert.throws(()=>assertZhihuOriginals({evidence:[{...item,...change}]},payload));
 assert.throws(()=>assertZhihuOriginals({evidence:[item],candidates:[{url:item.url,snippet:item.text}]},payload));
 assert.equal(assertZhihuOriginals({evidence:[]},undefined).rawIdentityAndTextMatched,0);
});
