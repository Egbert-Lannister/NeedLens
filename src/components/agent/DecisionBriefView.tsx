"use client";

import type { DecisionBrief } from "@/lib/research/decision-contract";

const methodLabels = {
  public_sources: ["公开资料", "Public sources"],
  project_records: ["真实项目记录", "Project records"],
  observation: ["流程观察", "Observation"],
  interview: ["访谈", "Interview"],
  trial: ["真实任务试用", "Trial"],
} as const;

/** Presents the reviewed server artifact. The view makes no investment verdict. */
export function DecisionBriefView({ brief, zh, revision, onStatement }: {
  brief: DecisionBrief;
  zh: boolean;
  revision: number;
  onStatement: (id: string) => void;
}) {
  const { frame, content } = brief;
  const referenceOrder = [...new Set([...brief.basisStatementIds, ...brief.counterEvidenceStatementIds])];
  const optionLabel = (id: string) => frame.options.find(option => option.id === id)?.label ?? id;
  const references = (ids: string[]) => ids.length > 0 && <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
    <span className="text-stone-500">{zh ? "查看依据：" : "Basis: "}</span>
    {ids.map(id => <button type="button" key={id} className="rounded border border-teal-200 bg-white px-2 py-1 text-teal-800 hover:bg-teal-50" onClick={() => onStatement(id)}>{zh ? "依据" : "Basis"} {referenceOrder.indexOf(id) + 1}</button>)}
  </div>;
  const list = (items: string[]) => <ul className="mt-2 list-disc space-y-2 pl-5 text-sm leading-6">{items.map((text, index) => <li key={index}>{text}</li>)}</ul>;
  const limitations = [...new Set([...content.limitations, ...brief.sourceLimitations])];

  return <div className="space-y-6" aria-label={zh ? "判断简报" : "Decision brief"}>
    <section className="rounded-2xl border border-teal-200 bg-teal-50 p-5 sm:p-7">
      <p className="text-xs font-semibold text-teal-800">{zh ? "判断简报 · 综合判断与行动建议" : "Decision brief · interpretation and proposed action"} · r{revision}</p>
      <p className="mt-3 text-sm text-stone-600">{frame.question}</p>
      <h3 className="mt-2 text-xl font-semibold leading-snug text-stone-950 sm:text-2xl">{content.recommendation.headline}</h3>
      <p className="mt-3 text-sm font-medium text-teal-900">{zh ? "当前建议：" : "Recommended action: "}{optionLabel(content.recommendation.optionId)}</p>
      <p className="mt-3 whitespace-pre-wrap text-sm leading-7 text-stone-800">{content.recommendation.rationale}</p>
      {references(content.recommendation.statementIds)}
      <dl className="mt-5 grid gap-3 border-t border-teal-200 pt-4 text-sm sm:grid-cols-2">
        <div><dt className="font-medium">{zh ? "适用范围" : "Scope"}</dt><dd className="mt-1 leading-6 text-stone-700">{frame.scope}</dd></div>
        <div><dt className="font-medium">{zh ? "投入边界" : "Investment boundary"}</dt><dd className="mt-1 leading-6 text-stone-700">{frame.investmentLimit}</dd></div>
      </dl>
      <p className="mt-4 text-xs leading-5 text-stone-600">{zh ? "这份简报综合已审核材料形成推断和建议；模型检查不等于人工验收，所列验证行动尚未执行。" : "This brief interprets reviewed material and proposes actions. Model review is not human acceptance; the proposed validation has not been executed."}</p>
    </section>

    <section className="space-y-3">
      <h3 className="text-lg font-semibold">{zh ? "哪些发现影响了这个决定" : "Findings behind the decision"}</h3>
      <div className="grid gap-3 lg:grid-cols-2">{content.findings.map((finding, index) => <article key={index} className="rounded-xl border border-stone-200 p-4">
        <h4 className="text-sm font-semibold">{finding.title}</h4>
        <p className="mt-2 text-xs text-stone-500">{zh ? "对决定的含义 · 推断" : "Decision implication · interpretation"}</p>
        <p className="mt-1 text-sm leading-6">{finding.implication}</p>
        {references(finding.statementIds)}
      </article>)}</div>
    </section>

    {content.alternatives.length > 0 && <section className="space-y-3">
      <h3 className="text-lg font-semibold">{zh ? "其他解释与已有办法" : "Other explanations and existing approaches"}</h3>
      {content.alternatives.map((alternative, index) => <article key={index} className="rounded-xl border border-stone-200 bg-stone-50 p-4 text-sm">
        <p className="mb-2 text-xs text-stone-500">{zh ? "替代解释 · 推断，待验证" : "Alternative interpretation · unverified"}</p>
        <p className="font-medium leading-6">{alternative.explanation}</p>
        <p className="mt-2 leading-6 text-stone-700">{alternative.implication}</p>
        {references(alternative.statementIds)}
      </article>)}
    </section>}

    <section className="space-y-3">
      <h3 className="text-lg font-semibold">{zh ? "关键未知：答案会改变什么" : "Key unknowns and why they matter"}</h3>
      {content.unknowns.map(unknown => <article key={unknown.id} className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm">
        <p className="font-semibold leading-6">{unknown.question}</p>
        <p className="mt-2 leading-6 text-stone-700">{unknown.decisionImpact}</p>
        <p className="mt-2 text-xs text-amber-900">{zh ? "需要的取证方法：" : "Evidence method: "}{methodLabels[unknown.method][zh ? 0 : 1]}</p>
        {references(unknown.statementIds)}
      </article>)}
    </section>

    <section className="space-y-4 rounded-xl border border-teal-200 p-5">
      <div><p className="text-xs font-medium text-teal-800">{zh ? "下一步建议 · 尚未执行" : "Proposed next step · not executed"}</p>
        <h3 className="mt-1 text-lg font-semibold">{content.nextStep.title}</h3>
        <p className="mt-2 text-sm text-stone-600">{methodLabels[content.nextStep.method][zh ? 0 : 1]}</p>
      </div>
      {content.nextStep.unknownIds.length > 0 && <div className="text-sm"><p className="font-medium">{zh ? "本次要回答" : "Questions to answer"}</p>{list(content.nextStep.unknownIds.map(id => content.unknowns.find(unknown => unknown.id === id)?.question ?? id))}</div>}
      <div><h4 className="text-sm font-semibold">{zh ? "准备哪些材料" : "Materials needed"}</h4>{list(content.nextStep.materials)}</div>
      <div><h4 className="text-sm font-semibold">{zh ? "具体怎么做" : "Procedure"}</h4>
        <ol className="mt-2 list-decimal space-y-2 pl-5 text-sm leading-6">{content.nextStep.steps.map((step, index) => <li key={index}>{step}</li>)}</ol>
      </div>
      <div><h4 className="text-sm font-semibold">{zh ? "观察和记录什么" : "What to observe"}</h4>{list(content.nextStep.observations)}</div>
      <div><h4 className="text-sm font-semibold">{zh ? "什么结果会改变决定" : "When the decision would change"}</h4>
        <div className="mt-2 space-y-2">{content.nextStep.changeConditions.map((condition, index) => <div key={index} className="rounded-lg bg-stone-50 p-3 text-sm leading-6">
          <p>{condition.condition}</p><p className="mt-1 font-medium text-teal-900">{zh ? "届时考虑：" : "Then consider: "}{optionLabel(condition.optionId)}</p>
        </div>)}</div>
      </div>
    </section>

    {limitations.length > 0 && <section className="rounded-xl bg-stone-50 p-4"><h3 className="text-sm font-semibold">{zh ? "本轮判断的限制" : "Limits of this research"}</h3>{list(limitations)}</section>}
    {brief.counterEvidenceStatementIds.length > 0 && <div className="text-sm"><p className="font-medium">{zh ? "保留的反向材料" : "Retained counterevidence"}</p>{references(brief.counterEvidenceStatementIds)}</div>}
  </div>;
}
