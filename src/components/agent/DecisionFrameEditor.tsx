"use client";

import type { DecisionFrame } from "@/lib/research/decision-contract";

const actionLabels = {
  public_research: ["继续公开研究", "Public research"],
  user_validation: ["核对真实用户或项目", "User or project validation"],
  prototype: ["试做小原型", "Small prototype"],
  build: ["进入产品开发", "Product development"],
  hold: ["暂缓投入", "Hold"],
} as const;
const stageLabels = {
  explore: ["探索问题", "Explore"],
  validate: ["验证问题", "Validate"],
  prototype: ["原型试验", "Prototype"],
  build: ["开发决策", "Build decision"],
} as const;

/** Adding a frame is explicit; displaying a historical plan never upgrades it. */
export function DecisionFrameEditor({ value, objective, editable, zh, onChange }: {
  value?: DecisionFrame;
  objective: string;
  editable: boolean;
  zh: boolean;
  onChange: (next: DecisionFrame | undefined) => void;
}) {
  if (!value) return <section className="rounded-xl border border-stone-200 bg-stone-50 p-4 text-sm">
    <p className="font-semibold">{zh ? "本轮要做的决定" : "Decision for this research"}</p>
    <p className="mt-2 text-stone-600">{zh ? "此计划尚未记录待选行动与投入边界。添加后，与研究计划一同保存并确认。" : "This plan has no decision options or investment boundary. Add a frame, then save and approve it with the plan."}</p>
    {editable && <button type="button" className="btn btn-secondary mt-3" onClick={() => onChange({
      protocol: "decision-frame-v1", question: objective, stage: "explore", scope: "", investmentLimit: "",
      options: [
        { id: "public_research", action: "public_research", label: actionLabels.public_research[zh ? 0 : 1] },
        { id: "user_validation", action: "user_validation", label: actionLabels.user_validation[zh ? 0 : 1] },
        { id: "hold", action: "hold", label: actionLabels.hold[zh ? 0 : 1] },
      ],
    })}>{zh ? "添加决策对象" : "Add decision frame"}</button>}
  </section>;

  const patch = (change: Partial<DecisionFrame>) => onChange({ ...value, ...change });
  const updateOption = (index: number, change: Partial<DecisionFrame["options"][number]>) => patch({
    options: value.options.map((option, at) => at === index ? { ...option, ...change } : option),
  });
  return <fieldset disabled={!editable} className="space-y-4 rounded-xl border border-teal-200 bg-teal-50/40 p-4">
    <legend className="px-1 text-sm font-semibold">{zh ? "本轮要做的决定" : "Decision for this research"}</legend>
    <label className="block space-y-1 text-sm"><span>{zh ? "要决定什么" : "Decision question"}</span>
      <textarea className="input min-h-20" value={value.question} onChange={event => patch({ question: event.target.value })} /></label>
    <label className="block space-y-1 text-sm"><span>{zh ? "当前投入阶段" : "Current investment stage"}</span>
      <select className="input" value={value.stage} onChange={event => patch({ stage: event.target.value as DecisionFrame["stage"] })}>
        {Object.entries(stageLabels).map(([stage, labels]) => <option key={stage} value={stage}>{labels[zh ? 0 : 1]}</option>)}
      </select></label>
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="block space-y-1 text-sm"><span>{zh ? "研究范围：人群、场景与时间" : "Scope: people, situation and time"}</span>
        <textarea className="input min-h-24" value={value.scope} placeholder={zh ? "明确本轮判断适用于谁、哪类工作和什么时间范围" : "Who, which work and what period does this decision concern?"} onChange={event => patch({ scope: event.target.value })} /></label>
      <label className="block space-y-1 text-sm"><span>{zh ? "投入边界" : "Investment boundary"}</span>
        <textarea className="input min-h-24" value={value.investmentLimit} placeholder={zh ? "例如：本轮只决定是否核对真实项目，暂不投入开发" : "For example: decide whether to review real projects before funding development"} onChange={event => patch({ investmentLimit: event.target.value })} /></label>
    </div>
    <div className="space-y-2">
      <p className="text-sm font-medium">{zh ? "待选行动" : "Available next actions"}</p>
      {value.options.map((option, index) => <div key={option.id} className="flex flex-wrap items-end gap-2 rounded-lg border border-stone-200 bg-white p-3">
        <label className="min-w-40 flex-1 space-y-1 text-sm"><span>{zh ? "行动名称" : "Action label"}</span>
          <input className="input" value={option.label} onChange={event => updateOption(index, { label: event.target.value })} /></label>
        <label className="space-y-1 text-sm"><span>{zh ? "行动类型" : "Action type"}</span>
          <select className="input" value={option.action} onChange={event => updateOption(index, { action: event.target.value as DecisionFrame["options"][number]["action"] })}>
            {Object.entries(actionLabels).map(([action, labels]) => <option key={action} value={action}>{labels[zh ? 0 : 1]}</option>)}
          </select></label>
        {editable && <button type="button" disabled={value.options.length <= 2} className="btn btn-secondary" onClick={() => patch({ options: value.options.filter((_, at) => at !== index) })}>{zh ? "移除" : "Remove"}</button>}
      </div>)}
      {editable && <button type="button" disabled={value.options.length >= 5} className="btn btn-secondary" onClick={() => {
        let number = value.options.length + 1;
        while (value.options.some(option => option.id === `option-${number}`)) number++;
        patch({ options: [...value.options, { id: `option-${number}`, action: "hold", label: "" }] });
      }}>{zh ? "添加候选行动" : "Add option"}</button>}
    </div>
    <p className="text-xs leading-5 text-stone-600">{zh ? "这些是本轮研究要比较的行动。保存后仍需确认计划；行动名称不表示已经执行或已验证需求。" : "These are options for this research to compare. Save and approve the plan; listing an action does not execute it or validate demand."}</p>
    {editable && <button type="button" className="text-xs text-stone-600 underline" onClick={() => onChange(undefined)}>{zh ? "移除本轮决策对象" : "Remove decision frame"}</button>}
  </fieldset>;
}
