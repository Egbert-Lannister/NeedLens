"use client";

import type { ResearchRunView } from "@/lib/research/types";
import type { BoundStatement } from "@/lib/research/v3/bound-evaluation-types";
import { downloadTextFile } from "@/lib/client-download";
import { useLocale } from "@/components/locale-provider";
import { researchResultView } from "./research-result-view";
import { DecisionBriefView } from "./DecisionBriefView";
import { showResearchStatement } from "./research-navigation";

export function ResearchResultOverview({ run, onEvidence }: { run: ResearchRunView; onEvidence: () => void }) {
  const { locale, t } = useLocale();
  const zh = locale === "zh";
  const { research } = run;
  const evaluation = research.evaluation;
  const result = researchResultView(run);
  if (!evaluation) return null;
  const brief = result.decisionBrief;
  const briefReferenceOrder = [...new Set([...(brief?.basisStatementIds ?? []), ...(brief?.counterEvidenceStatementIds ?? [])])];
  const featuredIds = new Set([...result.featured.map(statement => statement.id), ...(brief?.basisStatementIds ?? []), ...(brief?.counterEvidenceStatementIds ?? [])]);
  const featured = result.statements.filter(statement => featuredIds.has(statement.id));
  const additional = result.statements.filter(statement => !featuredIds.has(statement.id));
  const showStatement = showResearchStatement;
  const qualifies = evaluation.sufficiency === "sufficient" && evaluation.opportunity === "promising";
  const qualificationLabels: Record<string, string> = {
    context_not_observation: "仅作背景线索，不能据此确认目标用户的需求、使用效果或付费行为。",
    supplier_claim_not_verified: "这是提供方的说法，尚未验证实际使用效果。",
    quote_lacks_target_observation: "当前选用片段未提供目标用户的观察证据；不代表全文或现实中不存在这类证据。",
    quote_lacks_payment_observation: "当前选用片段未提供实际付费观察；付费意愿仍未知。",
  };
  const finding = (s: BoundStatement) => <article key={s.id} id={`research-statement-${s.id}`} tabIndex={-1} className="scroll-mt-6 rounded-xl border border-stone-200 bg-white p-4 focus:outline-2 focus:outline-teal-600 sm:p-5">
    <div className="mb-3 flex flex-wrap gap-2 text-xs">
      <span className={`rounded-full px-2 py-1 ${s.role === "context" ? "bg-amber-50 text-amber-900" : "bg-teal-50 text-teal-900"}`}>
        {s.role === "context" ? (zh ? "背景线索 · 需求待验证" : "Context · need unverified") : s.role === "oppose" ? (zh ? "反对材料" : "Counterevidence") : (zh ? "支持材料" : "Supporting material")}
      </span>
      {s.kind === "inference" && <span>{zh ? "推断" : "Inference"}</span>}
      {brief && briefReferenceOrder.includes(s.id) && <span className="text-stone-500">{zh ? "依据" : "Basis"} {briefReferenceOrder.indexOf(s.id) + 1}</span>}
      <span className="self-center text-stone-500">{[...new Set(s.bindings.map(b => b.source.publishedAt?.slice(0,10) ?? (zh ? "日期未知" : "Date unknown")))].join(" · ")}</span>
    </div>
    <p className="text-base leading-7 text-stone-900">{s.text}</p>
    <div className="mt-3 space-y-1 text-xs leading-5 text-stone-600">{[...new Map((s.qualifications ?? []).map(q => [q.code, q])).values()].map(q => <p key={q.code}>{zh ? qualificationLabels[q.code] ?? q.text : q.text}</p>)}</div>
    <details className="mt-4 border-t border-stone-100 pt-3">
      <summary className="cursor-pointer text-sm font-medium text-teal-800">{zh ? "查看原文与来源" : "Original text and sources"}</summary>
      {s.bindings.map(b => <div key={b.ref} className="mt-3 space-y-2 text-sm">
        <p className="text-xs text-stone-500">{b.source.sourceId} · {b.source.language} · {b.source.publishedAt?.slice(0,10) ?? (zh ? "日期未知" : "Date unknown")}</p>
        <blockquote className="max-h-64 overflow-y-auto whitespace-pre-wrap border-l-2 border-teal-300 pl-3 leading-6 text-stone-700">{b.quote}</blockquote>
        {/^https?:\/\//i.test(b.source.url) && <a className="break-all text-teal-700 underline" href={b.source.url} target="_blank" rel="noreferrer">{zh ? "打开来源" : "Open source"} ↗</a>}
      </div>)}
      <p className="mt-3 text-xs text-stone-500">{zh ? "以上为来源当时的陈述；模型复核不等于人工验收，也不能证明产品当前的功能或效果。" : "These are dated source statements. Model review is not human acceptance or proof of current product performance."}</p>
    </details>
  </article>;

  return <div className="space-y-7" aria-label={zh ? "研究结果概览" : "Research result overview"}>
    {result.briefWithheld && <p role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">{zh ? "本轮判断简报尚不可用，或已与当前计划、可用依据不一致，暂不展示。请查看当前报告或刷新研究状态。" : "This decision brief is unavailable or no longer matches the current plan or available basis. Review the current report or refresh the research."}</p>}
    {brief ? <>
      {research.artifacts?.decisionBriefMarkdown && <div className="flex justify-end"><button type="button" className="btn btn-secondary" onClick={() => downloadTextFile(`research-${run.id}-r${research.revision}-decision-brief.md`, research.artifacts?.decisionBriefMarkdown ?? "")}>{zh ? "下载判断简报" : "Download decision brief"}</button></div>}
      <DecisionBriefView brief={brief} zh={zh} revision={research.revision} onStatement={showStatement} />
    </> : !result.briefWithheld && <section className="rounded-2xl border border-teal-200 bg-teal-50 p-5 sm:p-7">
      <p className="text-xs font-semibold tracking-wide text-teal-800">{zh ? "本次研究的结论" : "Research outcome"} · r{research.revision}</p>
      <h3 className="mt-2 text-xl font-semibold leading-snug text-stone-950 sm:text-2xl">{qualifies ? (zh ? "已有支持依据，可进入下一步产品验证" : "Evidence supports further product validation") : evaluation.opportunity === "unpromising" ? (zh ? "当前研究不支持推进这个产品方向" : "Current research does not support this direction") : result.featured.length ? (zh ? "找到了一些线索，还不足以决定开发" : "Useful leads, but not enough to decide to build") : (zh ? "目前证据不足，还不能判断产品方向" : "Not enough evidence to judge this direction")}</h3>
      <div className="mt-3 flex flex-wrap gap-2 text-sm"><span>{t("research.sufficiencyLabel")}：{t(`research.sufficiency.${evaluation.sufficiency}`)}</span><span>·</span><span>{t("research.opportunityLabel")}：{t(`research.opportunity.${evaluation.opportunity}`)}</span></div>
      <p className="mt-3 text-sm leading-6 text-stone-700">{zh ? "先看下面的原文发现，再看哪些问题仍没有答案。流程完成不等于需求验证成功。" : "Read the source findings and unresolved questions below. A completed workflow is not a validated demand."}</p>
      <div className="mt-5 flex flex-wrap gap-x-5 gap-y-2 border-t border-teal-200 pt-4 text-sm text-teal-950">
        <span>{research.round} {zh ? "轮研究" : "rounds"}</span><span>{result.originals} {zh ? "条正文 / 回复材料" : "original / reply records"}</span><span>{result.snippets} {zh ? "条搜索摘要" : "search snippets"}</span>
      </div>
      <p className="mt-2 text-xs text-stone-600">{zh ? "材料可能来自同一讨论，条数不等于独立用户或独立来源数量。" : "Records can share a discussion; counts are not independent users or sources."}</p>
    </section>}

    <section className="space-y-3">
      <h3 className="text-lg font-semibold">{zh ? "原文里实际说了什么" : "What the sources actually said"}</h3>
      <p className="text-sm text-stone-600">{zh ? "保留本次报告选中的表述及其证据用途，不把背景材料升级成需求结论。" : "Selected report statements retain their evidence roles and limitations."}</p>
      <div className="grid gap-3 lg:grid-cols-2">{featured.map(finding)}</div>
      {!featured.length && <p className="rounded-xl bg-stone-50 p-4 text-sm">{zh ? "当前没有可展示的已复核摘要，请查看原始报告和未解决的问题。" : "No reviewed summary is available; see the original report and unresolved questions."}</p>}
      {additional.length > 0 && <details><summary className="cursor-pointer text-sm text-teal-800">{zh ? `查看其余 ${additional.length} 条已复核表述` : `Show ${additional.length} other reviewed statements`}</summary><div className="mt-3 grid gap-3 lg:grid-cols-2">{additional.map(finding)}</div></details>}
    </section>

    <section className="space-y-3">
      <h3 className="text-lg font-semibold">{brief ? (zh ? "材料覆盖与运行限制" : "Coverage and execution limits") : (zh ? "哪些问题还没回答" : "Questions still unresolved")}</h3>
      {!brief && evaluation.hypotheses.filter(h => h.status !== "supported" && h.status !== "refuted").map(h => <div key={h.hypothesisId} className="rounded-xl border border-amber-200 bg-amber-50 p-4">
        <p className="text-xs font-medium text-amber-900">{t(`research.hypothesisStatuses.${h.status}`)}</p><p className="mt-1 text-sm leading-6">{research.plan?.hypotheses.find(p => p.id === h.hypothesisId)?.question ?? h.hypothesisId}</p>
      </div>)}
      {result.missingLanguages.length > 0 && <p className="text-sm text-amber-900">{zh ? "尚无正文材料覆盖：" : "No original-text coverage: "}{result.missingLanguages.map(l => l === "zh" ? (zh ? "中文" : "Chinese") : (zh ? "英文" : "English")).join("、")}。</p>}
      {result.failedSources.length > 0 && <p className="text-sm text-amber-900">{zh ? "存在失败采集任务：" : "Sources with failed tasks: "}{result.failedSources.join("、")}。{zh ? "访问失败不代表没有需求。" : "Access failures do not show absence of demand."}</p>}
      {(evaluation.semanticReviewSummary?.quoteFidelity?.technicalFailed ?? 0) > 0 && <p className="text-sm text-amber-900">{zh ? "部分原文片段复核因技术原因失败，相关范围仍未解决；详情保留在审核工作台。" : "Some quotation reviews failed technically; their scope remains unresolved. See the review workbench."}</p>}
    </section>

    {!brief && !result.briefWithheld && <section className="rounded-xl bg-stone-50 p-5">
      <h3 className="text-lg font-semibold">{zh ? "下一步怎么验证" : "What to validate next"}</h3>
      <p className="mt-2 text-sm text-stone-600">{zh ? "验证建议，尚未执行。以下步骤帮助补齐问题，不是新的研究发现。" : "Suggested steps, not executed experiments or new findings."}</p>
      <ol className="mt-4 list-decimal space-y-3 pl-5 text-sm leading-6">
        <li>{zh ? "明确招募对象：" : "Define participants: "}{research.plan?.targetUsers ?? (zh ? "先明确目标用户。" : "identify the target users first.")}</li>
        <li>{zh ? "围绕上面尚未解决的问题，请对方展示最近一次真实任务；分别记录他的说法、实际操作、耗时与遇到的困难。" : "For the unresolved questions above, observe a recent real task. Record self-report, behavior, time and difficulties separately."}</li>
        <li>{zh ? "先看现有方法是否已经够用，再设计一个最小对照方案；开始前约定成功标准，不用点赞或口头好评替代效果。" : "Check whether existing methods suffice, then compare a minimal alternative with agreed success criteria."}</li>
        <li>{zh ? "把原始记录作为补充材料交回研究，重新评估；付费行为需要另行验证。" : "Add the original observations to a new research revision. Payment requires separate validation."}</li>
      </ol>
    </section>}

    <details className="rounded-xl border border-stone-200 p-4"><summary className="cursor-pointer text-sm font-medium">{zh ? "Agent 怎样走到这个结果" : "How the Agent reached this result"}</summary>
      <ol className="mt-3 space-y-2 text-sm">{result.rounds.map(r => <li key={r.round}>{zh ? `第 ${r.round} 轮：完成 ${r.completed} 个任务，失败 ${r.failed} 个` : `Round ${r.round}: ${r.completed} tasks completed, ${r.failed} failed`}{r.continuations > 0 && (zh ? `；其中 ${r.continuations} 个任务沿原来源继续补采` : `; ${r.continuations} source continuations`)}</li>)}</ol>
      {research.stopReason && <p className="mt-3 text-sm">{t("research.stopReason")}：{t(`research.stopReasons.${research.stopReason}`)}</p>}
      {research.stopReason === "no_new_evidence" && <p className="mt-2 text-xs text-stone-600">{zh ? "这里指没有获得系统计入的信息增量，不等于没有新增材料，也不能证明现实中没有需求。" : "This means no credited information gain, not no new records or no real-world demand."}</p>}
      <button type="button" onClick={onEvidence} className="btn btn-secondary mt-4">{zh ? "查看完整任务与材料" : "View all tasks and evidence"}</button>
    </details>
  </div>;
}
