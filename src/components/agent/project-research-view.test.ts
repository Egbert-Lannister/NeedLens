import {afterEach,describe,expect,it,vi} from "vitest";
import {renderToStaticMarkup} from "react-dom/server";
import {createElement} from "react";
import {ProjectResearchView} from "./ProjectResearchView";
import {LocaleProvider} from "@/components/locale-provider";
import type {ResearchRunView} from "@/lib/research/types";
import {showResearchStatement} from "./research-navigation";
import {downloadTextFile} from "@/lib/client-download";

function fixture(){return {id:"run-1",research:{revision:2,stopReason:null,plan:{hypotheses:[{id:"h",question:"是否值得核对交接记录？"}],markets:[]},evidence:[{id:"e",title:"固定材料",sourceId:"web",url:"https://example.org/original",text:"保存的原文",metadata:{}}],tasks:[],evaluation:{hypotheses:[{hypothesisId:"h",status:"insufficient"}]},artifacts:{report:"# 同一份研究报告",actionPlan:""}}} as unknown as ResearchRunView;}
const render=(run:ResearchRunView,tab:string)=>renderToStaticMarkup(createElement(LocaleProvider,null,createElement(ProjectResearchView,{run,tab,navigate:()=>{}})));
afterEach(()=>{vi.unstubAllGlobals();vi.restoreAllMocks();vi.useRealTimers();});
describe("shared research workspace",()=>{
 it("reads questions, original material and report from the supplied revision",()=>{
  const run=fixture();expect(render(run,"hypotheses")).toContain("是否值得核对交接记录");
  for(const tab of ["evidenceBoard","publicSignals","discovery"]) {expect(render(run,tab)).toContain("保存的原文");expect(render(run,tab)).toContain("没有采集任务记录");}
  expect(render(run,"analysis")).toContain("同一份研究报告");
 });
 it("does not manufacture surveys, responses or development deliverables",()=>{
  const run=fixture();expect(render(run,"survey")).toContain("未关联问卷");expect(render(run,"responses")).toContain("不能当作已完成");
  expect(render(run,"prd")).toContain("尚未生成 PRD");expect(render(run,"prompt")).toContain("尚未生成 Coding Prompt");
 });
 it("withholds excluded originals and purged artifacts",()=>{
  const run=fixture();run.research.evidence[0].metadata={excluded:true};expect(render(run,"evidenceBoard")).not.toContain("保存的原文");
  run.research.stopReason="source_purged";expect(render(run,"analysis")).not.toContain("同一份研究报告");expect(render(run,"analysis")).toContain("来源已撤回");
 });
 it("opens the cited original then focuses and scrolls to the matching anchor",()=>{
  const calls:string[]=[];const getElementById=vi.fn(()=>({querySelector:()=>({setAttribute:(name:string)=>calls.push(name)}),focus:()=>calls.push("focus"),scrollIntoView:()=>calls.push("scroll")}));
  vi.stubGlobal("document",{getElementById});expect(showResearchStatement("reviewed-7")).toBe(true);expect(getElementById).toHaveBeenCalledWith("research-statement-reviewed-7");expect(calls).toEqual(["open","focus","scroll"]);
  getElementById.mockReturnValueOnce(null as never);expect(showResearchStatement("missing")).toBe(false);
 });
 it("downloads exact UTF-8 content and releases its URL only after dispatch",async()=>{
  vi.useFakeTimers();let captured:Blob|undefined;const revoke=vi.fn();const anchor={href:"",download:"",click:vi.fn(),remove:vi.fn()};const append=vi.fn();
  vi.stubGlobal("document",{createElement:()=>anchor,body:{appendChild:append}});
  vi.spyOn(URL,"createObjectURL").mockImplementation(blob=>{captured=blob as Blob;return "blob:brief";});vi.spyOn(URL,"revokeObjectURL").mockImplementation(revoke);
  downloadTextFile("research-run-1-r2-decision-brief.md","# 判断简报\n原文依据\n");
  expect(anchor.download).toBe("research-run-1-r2-decision-brief.md");expect(anchor.href).toBe("blob:brief");expect(append).toHaveBeenCalledWith(anchor);expect(anchor.click).toHaveBeenCalledOnce();expect(await captured!.text()).toBe("# 判断简报\n原文依据\n");expect(revoke).not.toHaveBeenCalled();vi.runAllTimers();expect(revoke).toHaveBeenCalledWith("blob:brief");
 });
});
