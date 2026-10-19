/** Real connector with local transport fixtures only; comments remain separate records. */
import { beforeEach,describe,expect,it,vi } from "vitest";
const mocks=vi.hoisted(()=>({json:vi.fn(),fetch:vi.fn()}));
vi.mock("@/lib/user-credentials",()=>({resolveCredentials:vi.fn(async()=>({})),resolveGithubToken:vi.fn(()=>undefined)}));
vi.mock("../connectors/transport",async importOriginal=>({...await importOriginal<typeof import("../connectors/transport")>(),jsonFetch:mocks.json,safeFetch:mocks.fetch,responseText:async(response:Response)=>response.text()}));
import { github } from "./public-discussions";
import { isDiscoveryOnlyEvidence } from "../source-material-profile";
const input={kind:"extract" as const,url:"https://github.com/publisher/reports/issues/1",language:"en"},context={userId:"fixture"},cp={v:1 as const,binding:"fixture",phase:"body"};
const body="# Daily digest\n> Issues: 30 | PRs: 20 | 覆盖项目: 4 个 | 生成时间: 2026-10-04 12:00 UTC\n\nhttps://github.com/alpha/one/issues/1\nhttps://github.com/beta/two/issues/2\nhttps://github.com/beta/two/pull/3\n\n> 内容超过 GitHub Issue 上限，完整报告见提交的 Markdown 文件。";
const api="https://api.github.com/repos/publisher/reports";
const publicRepo=()=>new Response(JSON.stringify({id:99,full_name:"publisher/reports",private:false,visibility:"public"}));
beforeEach(()=>{vi.clearAllMocks();mocks.fetch.mockReset().mockImplementation(async(url:string)=>url===api?publicRepo():new Response(JSON.stringify({...await mocks.json(url),html_url:input.url,repository_url:api,url:api+"/issues/1"})));});
describe("GitHub body provenance policy",()=>{
  it("preserves the body verbatim, identifies aggregate article and upstream partial coverage without enqueuing targets",async()=>{
    mocks.json.mockResolvedValue({id:10,title:"Daily digest",body,comments:1,user:{login:"publisher"}});
    const result=await github(input,context,cp),record=result.evidence![0];
    expect(record.text).toBe(body);expect(record.kind).toBe("article");expect(record.completeness).toBe("partial");expect(result.coverage.body).toBe("partial");expect(result.status).toBe("partial");
    expect(record.metadata?.sourceMaterialProfile).toMatchObject({classification:"generated_aggregate",discoveryOnly:true,upstreamTruncated:true,upstreamIssueUrls:["https://github.com/alpha/one/issues/1","https://github.com/beta/two/issues/2"]});
    expect(result.continuation).toMatchObject({phase:"replies",rootId:"issue:10",next:"https://api.github.com/repos/publisher/reports/issues/1/comments?per_page=50&page=1"});
    expect(mocks.json).toHaveBeenCalledTimes(1);expect(mocks.fetch).toHaveBeenCalledTimes(2);expect(result.warnings).toHaveLength(2);
  });
  it("does not inherit aggregate classification into a real reply",async()=>{
    mocks.fetch.mockResolvedValueOnce(publicRepo()).mockResolvedValueOnce(new Response(JSON.stringify([{id:20,body:"I maintain this repo; duplicate triage takes me an hour each week.",html_url:input.url+"#issuecomment-20",issue_url:api+"/issues/1",user:{login:"maintainer"}}])));
    const result=await github({...input,kind:"replies"},context,{...cp,phase:"replies",rootId:"issue:10"}),record=result.evidence![0];
    expect(record.kind).toBe("discussion");expect(record.parentId).toBe("issue:10");expect(record.metadata?.sourceMaterialProfile).toBeUndefined();expect(isDiscoveryOnlyEvidence(record)).toBe(false);
  });
  it("keeps an ordinary daily maintainer update with links as a discussion",async()=>{
    const ordinary="I fixed duplicate triage today, and these three threads explain why it took so long.\nhttps://github.com/alpha/one/issues/1\nhttps://github.com/beta/two/issues/2\nhttps://github.com/beta/two/pull/3";
    mocks.json.mockResolvedValue({id:11,title:"Daily report from maintainer",body:ordinary,comments:0});
    const result=await github(input,context,cp);expect(result.evidence![0]).toMatchObject({text:ordinary,kind:"discussion",completeness:"full"});expect(result.coverage.body).toBe("complete");expect(result.warnings).toEqual([]);
  });
});
