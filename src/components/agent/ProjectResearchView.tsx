"use client";

import ReactMarkdown from "react-markdown";
import type { ResearchRunView } from "@/lib/research/types";
import { useLocale } from "@/components/locale-provider";
import { downloadTextFile } from "@/lib/client-download";
import { ResearchResultOverview } from "./ResearchResultOverview";
import { researchResultView } from "./research-result-view";

export function ProjectResearchView({run,tab,navigate}:{run:ResearchRunView;tab:string;navigate:(tab:string)=>void}) {
  const {locale}=useLocale(), zh=locale==="zh", r=run.research;
  const view=researchResultView(run);
  const say=(cn:string,en:string)=>zh?cn:en;
  const empty=(title:string,reason:string)=><section className="card space-y-3"><h2 className="text-lg font-semibold">{title}</h2><p className="text-sm leading-7">{reason}</p><button className="btn btn-secondary" onClick={()=>navigate("overview")}>{say("查看当前判断与下一步","View the decision and next step")}</button></section>;
  if(r.stopReason==="source_purged")return empty(say("研究来源已撤回","Research sources withdrawn"),say("相关研究内容已停止展示，请在验证 Agent 中检查状态。","Research content is withheld. Check the Agent for details."));
  if(view.briefWithheld&&["analysis","prd","prompt"].includes(tab))return empty(say("研究产物暂不可用","Research artifacts unavailable"),say("简报与当前计划或依据不一致，暂不展示旧产物。请查看当前材料或验证 Agent 状态。","The brief no longer matches the current inputs. Old artifacts are withheld; check the current evidence or Agent."));
  if(tab==="overview")return r.evaluation?<ResearchResultOverview run={run} onEvidence={()=>navigate("evidenceBoard")}/>:empty(say("研究尚未形成判断","No evaluation yet"),say("当前研究仍在进行或等待输入。请到验证 Agent 查看进度。","Research is in progress or awaiting input. See the Agent for progress."));
  if(tab==="hypotheses")return <section className="card space-y-5"><h2 className="text-lg font-semibold">{say("本轮研究问题","Research questions")}</h2>
    {r.plan?.decisionFrame&&<p className="rounded-lg bg-teal-50 p-4">{r.plan.decisionFrame.question}</p>}
    {(r.plan?.hypotheses??[]).map(h=><article key={h.id} className="rounded-lg border p-4"><h3 className="font-medium">{h.question}</h3><p className="mt-2 text-sm">{say("评估状态：","Evaluation: ")}{r.evaluation?.hypotheses.find(item=>item.hypothesisId===h.id)?.status??say("尚未评估","Not evaluated")}</p></article>)}
    {!r.plan&&<p>{say("研究计划尚未生成。","No research plan yet.")}</p>}
    {view.decisionBrief?.content.unknowns.map(u=><article key={u.id} className="rounded-lg bg-amber-50 p-4"><h3 className="font-medium">{u.question}</h3><p className="mt-2 text-sm leading-6">{u.decisionImpact}</p></article>)}
    <button className="btn btn-secondary" onClick={()=>navigate("evidenceBoard")}>{say("查看同轮证据","View evidence for this revision")}</button></section>;
  if(["evidenceBoard","publicSignals","discovery"].includes(tab))return <section className="space-y-4"><div className="card space-y-2"><h2 className="text-lg font-semibold">{say("本轮研究材料与核验依据","Research material and reviewed evidence")}</h2><p className="text-sm">{say("以下均来自当前研究版本。材料条数不等于独立用户数量；公开自述和产品说明不能代替行为或付费验证。","All material belongs to the selected revision. Record counts are not independent users or proof of behavior or payment.")}</p><p className="text-sm">{r.evidence.length} {say("条材料","records")} · {view.statements.length} {say("条可展示的已核验表述","visible reviewed statements")}</p>{r.tasks.length===0&&<p className="text-sm text-amber-900">{say("当前运行没有采集任务记录；不能据此宣称完成了自动搜索或全网采集。","This run has no collection task records; automated discovery cannot be claimed.")}</p>}</div>
    {r.evidence.filter(e=>!e.metadata?.excluded&&!e.metadata?.deleted&&!e.metadata?.superseded).map(e=><article key={e.id} className="card space-y-2"><h3 className="font-medium">{e.title||e.sourceId}</h3><p className="text-xs text-stone-500">{e.sourceId} · {e.language} · {e.completeness} · {e.method}</p>{/^https?:\/\//i.test(e.url)&&<a className="text-sm text-teal-700 underline break-all" href={e.url} target="_blank" rel="noreferrer">{say("打开原始来源","Open source")}</a>}<details><summary className="cursor-pointer text-sm">{say("展开本次保存的原文","Show stored original text")}</summary><blockquote className="mt-3 whitespace-pre-wrap break-words text-sm leading-7">{e.text}</blockquote></details></article>)}
    <button className="btn btn-secondary" onClick={()=>navigate("overview")}>{say("查看已核验表述及简报引用","View reviewed statements and brief references")}</button></section>;
  if(tab==="analysis")return <section className="space-y-4"><div className="card"><h2 className="text-lg font-semibold">{say("本轮研究报告","Research report")}</h2><p className="my-3 text-sm">{say("报告与概览共用当前研究版本。以下是证据报告，不是问卷分析。","This evidence report uses the same revision as the overview; it is not survey analysis.")}</p>{view.decisionBrief&&r.artifacts?.decisionBriefMarkdown&&<button className="btn btn-secondary" onClick={()=>downloadTextFile(`research-${run.id}-r${r.revision}-decision-brief.md`,r.artifacts!.decisionBriefMarkdown!)}>{say("下载判断简报","Download decision brief")}</button>}</div>{r.artifacts?.report?<article className="card prose max-w-none break-words"><ReactMarkdown>{r.artifacts.report}</ReactMarkdown></article>:empty(say("报告尚未生成","No report yet"),say("当前研究尚未形成可展示的报告。","This research has no report yet."))}</section>;
  if(tab==="survey"||tab==="responses")return empty(say(tab==="survey"?"本轮未关联问卷":"本轮未关联问卷回复",tab==="survey"?"No survey linked to this revision":"No survey responses linked to this revision"),say("当前研究版本没有关联问卷或回复记录；简报中的验证行动只是建议，不能当作已完成。独立问卷请通过上方旧工作区入口查看，不将公开帖子充当受访者回复。","This research revision has no linked survey or response records. Proposed actions are not completed validation. Use the separate workspace above for independent surveys; public posts are not survey responses."));
  const artifact=tab==="prd"?r.artifacts?.prd:r.artifacts?.prompt;
  if(artifact)return <article className="card prose max-w-none"><ReactMarkdown>{artifact}</ReactMarkdown></article>;
  return empty(say(tab==="prd"?"尚未生成 PRD":"尚未生成 Coding Prompt",tab==="prd"?"No PRD generated":"No coding prompt generated"),say("当前研究快照没有这项开发交付物。是否投入开发应以判断简报和后续验证为依据；研究结束不等于已批准开发。","This research snapshot has no development deliverable. Completion of research is not approval to build; consult the brief and further validation."));
}
