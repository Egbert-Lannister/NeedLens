/** SSR display checks with synthetic state; no browser/model/research acceptance. */
import { afterEach,describe,it,expect,vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ResearchRunView } from "@/lib/research/types";
const holder=vi.hoisted(()=>({insights:null as unknown}));
vi.mock("react",async original=>{const actual=await original<typeof import("react")>();return {...actual,useState:(initial:unknown)=>actual.useState(initial===null?holder.insights:initial)};});
import * as React from "react";
import { ResearchWorkbenchV3 } from "../src/components/agent/ResearchWorkbenchV3";
afterEach(()=>vi.unstubAllGlobals());
function view(status:string){
  vi.stubGlobal("React",React);vi.stubGlobal("fetch",()=>{throw Error("NO_NETWORK");});
  holder.insights={corrections:[],experiments:[],comparison:[],gaps:[],checkpoints:[],revisions:[],conclusions:[],semanticReviewSummary:{totalCitationUnits:1,reviewedCitationUnits:1,pendingCitationUnits:0,limitations:[],quoteFidelity:{passed:0,rejected:0,uncertain:0,pending:0,total:1,technicalFailed:1},audits:[{hypothesisId:"synthetic-h",evidenceId:"synthetic-e",quoteFidelityFailure:{errorCode:"INVALID_MODEL_OUTPUT",failedAt:"2026-10-04T00:00:00.000Z",attempts:[{failureKind:"schema",responseSha256:"1".repeat(64)},{failureKind:"schema",responseSha256:"2".repeat(64)}]}}]}};
  const run={id:"synthetic",project_id:"synthetic-project",status,research:{revision:1,evidence:[],plan:{hypotheses:[]}},updated_at:"synthetic"} as unknown as ResearchRunView;
  return renderToStaticMarkup(createElement(ResearchWorkbenchV3,{run,onRunChange:vi.fn()}));
}
describe("technical quote failure workbench",()=>{
  it("separates technical failure from a semantic judgment and exposes safe diagnostic hashes plus explicit revision retry",()=>{
    const html=view("completed");expect(html).toContain("技术失败 1");expect(html).toContain("技术失败不是语义判断");expect(html).toContain("INVALID_MODEL_OUTPUT");expect(html).toContain("1".repeat(64));expect(html).toContain("创建新版本重试技术失败项");
    expect(html).toMatch(/<button class="btn btn-secondary">创建新版本重试技术失败项/);
  });
  it("does not enable a new-revision retry while the current run is still progressing",()=>{
    expect(view("running")).toMatch(/<button class="btn btn-secondary" disabled="">创建新版本重试技术失败项/);
  });
});
