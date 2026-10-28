"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import ReactMarkdown from "react-markdown";
import { useLocale } from "@/components/locale-provider";
import { downloadTextFile } from "@/lib/client-download";
import type { ResearchArtifacts, ResearchPlan, ResearchRunView, SourceDefinition, SourceStatus } from "@/lib/research/types";
import { consumeCancellationIntent, isEditablePlan, isLeaseConflict, retryDelay, waitForNext, type CancellationIntent } from "./research-panel-utils";
import { ResearchSourceConnections } from "./ResearchSourceConnections";
import { ResearchWorkbenchV3 } from "./ResearchWorkbenchV3";
import { ResearchMemoryPanel } from "./ResearchMemoryPanel";
import { ResearchResultOverview } from "./ResearchResultOverview";
import { DecisionFrameEditor } from "./DecisionFrameEditor";
import { decisionFrameSchema } from "@/lib/research/decision-contract";

type View = "clarify" | "plan" | "progress" | "approval" | "outputs";
type Mode = "report" | "mvp" | "experiment";
const VIEWS: View[] = ["clarify", "plan", "progress", "approval", "outputs"];

function viewFor(run: ResearchRunView): View {
  if (run.status === "clarifying") return "clarify";
  if (run.status === "awaiting_plan") return "plan";
  if (run.status === "awaiting_approval") return "approval";
  if (run.status === "completed") return "outputs";
  return "progress";
}

export function ResearchAgentPanel({ projectId, projectTitle, runId, onRunChange }: {
  projectId: string; projectTitle: string; runId: string | null; onRunChange: (run: ResearchRunView) => void;
}) {
  const { t, locale } = useLocale();
  const [run, setRun] = useState<ResearchRunView | null>(null);
  const [loading, setLoading] = useState(Boolean(runId));
  const [busy, setBusy] = useState(false);
  const [looping, setLooping] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [cancelIntent, setCancelIntent] = useState<CancellationIntent | null>(null);
  const currentCancelIntent = useRef<CancellationIntent | null>(null);
  const [view, setView] = useState<View>("clarify");
  const [objective, setObjective] = useState(projectTitle);
  const [inputKind, setInputKind] = useState<"idea" | "question">("idea");
  const [languages, setLanguages] = useState<Array<"zh" | "en">>(["zh", "en"]);
  const [marketsEdited, setMarketsEdited] = useState(false);
  const [sourceIds, setSourceIds] = useState<string[]>([]);
  const [sources, setSources] = useState<SourceDefinition[]>([]);
  const [sourceStatuses, setSourceStatuses] = useState<SourceStatus[]>([]);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [clarification, setClarification] = useState("");
  const [plan, setPlan] = useState<ResearchPlan | null>(null);
  const [planJson, setPlanJson] = useState("");
  const [mode, setMode] = useState<Mode>("report");
  const [supplement, setSupplement] = useState("");
  const [directFeedbackConfirmed, setDirectFeedbackConfirmed] = useState(false);
  const [artifact, setArtifact] = useState<keyof Pick<ResearchArtifacts, "report" | "actionPlan" | "prd" | "prompt">>("report");
  const [overview, setOverview] = useState(true);
  const mounted = useRef(true);
  const currentRun = useRef<ResearchRunView | null>(null);
  const operation = useRef(false);
  const loop = useRef<AbortController | null>(null);
  const planIdentity = useRef("");
  const endpoint = `/api/projects/${projectId}/agent/runs`;

  const accept = useCallback((next: ResearchRunView) => {
    if (!mounted.current) return;
    const previous = currentRun.current;
    currentRun.current = next;
    setRun(next);
    if (!previous || previous.id !== next.id || previous.research.revision !== next.research.revision || ["completed", "cancelled"].includes(next.status)) {
      currentCancelIntent.current = null;
      setCancelIntent(null);
    }
    if (next.status !== "running") setNotice("");
    if (!previous || previous.status !== next.status || previous.research.revision !== next.research.revision) setView(viewFor(next));
    if (!previous || previous.research.revision !== next.research.revision) {
      setArtifact("report");
      setOverview(true);
      setMode("report");
      setSupplement("");
      setDirectFeedbackConfirmed(false);
    }
    const identity = `${next.id}:${next.research.revision}:${next.research.planVersion}`;
    if (identity !== planIdentity.current) {
      planIdentity.current = identity;
      setPlan(next.research.plan);
      setPlanJson(next.research.plan ? JSON.stringify(next.research.plan, null, 2) : "");
      setAnswers(next.research.answers);
    }
    onRunChange(next);
  }, [onRunChange]);

  const stopLoop = useCallback(() => {
    loop.current?.abort();
    if (mounted.current) setLooping(false);
  }, []);

  useEffect(() => {
    mounted.current = true;
    const hidden = () => {
      if (document.visibilityState !== "visible") {
        stopLoop();
        if (currentRun.current?.status === "running") setNotice(t("research.foregroundStopped"));
      }
    };
    document.addEventListener("visibilitychange", hidden);
    return () => { mounted.current = false; currentCancelIntent.current = null; stopLoop(); document.removeEventListener("visibilitychange", hidden); };
  }, [stopLoop, t]);

  useEffect(() => {
    if (!runId || currentRun.current?.id === runId) return;
    const controller = new AbortController();
    setLoading(true);
    fetch(`${endpoint}/${runId}`, { cache: "no-store", signal: controller.signal })
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || t("research.requestFailed"));
        if (![2, 3].includes(data.run?.engine_version) || !data.run?.research) throw new Error(t("research.invalidRun"));
        if (!controller.signal.aborted) accept(data.run);
      })
      .catch((cause: unknown) => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : t("research.requestFailed")); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [runId, endpoint, accept, t]);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/research/sources", { cache: "no-store", signal: controller.signal })
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || t("research.sourceLoadFailed"));
        setSources(Array.isArray(data.sources) ? data.sources : []);
        setSourceStatuses(Array.isArray(data.statuses) ? data.statuses : []);
      })
      .catch(() => { if (!controller.signal.aborted) setNotice(t("research.sourceLoadFailed")); });
    return () => controller.abort();
  }, [t]);

  async function advance(runToAdvance: ResearchRunView) {
    if (operation.current || loop.current || document.visibilityState !== "visible") return;
    currentCancelIntent.current = null;
    setCancelIntent(null);
    const controller = new AbortController();
    loop.current = controller;
    setLooping(true);
    setError("");
    setNotice(t("research.foregroundHint"));
    let backoffAttempt = 0;
    try {
      let next = runToAdvance;
      // A task may have completed after the page was hidden. Read the checkpoint
      // before issuing another mutation when the user explicitly continues.
      const refreshed = await fetch(`${endpoint}/${next.id}`, { cache: "no-store", signal: controller.signal });
      const current = await refreshed.json();
      if (!refreshed.ok) throw new Error(current.error || t("research.requestFailed"));
      if (!current.run?.research) throw new Error(t("research.invalidRun"));
      next = current.run;
      if (!controller.signal.aborted) accept(next);
      while (!controller.signal.aborted && mounted.current && document.visibilityState === "visible" && next.status === "running") {
        // Do not abort an in-flight advance: the server may already be executing it.
        // Aborting this controller only stops the next request and interruptible waits.
        const res = await fetch(`${endpoint}/${next.id}/advance`, { method: "POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(next.engine_version===3?{expectedRevision:next.research.revision,expectedUpdatedAt:next.updated_at,idempotencyKey:crypto.randomUUID()}:{}) });
        const data = await res.json();
        if (!mounted.current || controller.signal.aborted) break;
        if (!res.ok) {
          if (res.status === 429 || isLeaseConflict(res.status, data)) {
            const delay = retryDelay(res, backoffAttempt++);
            setNotice(t("research.backoff", { seconds: Math.ceil(delay / 1000) }));
            await waitForNext(delay, controller.signal);
            continue;
          }
          if (data.run?.research) accept(data.run);
          else if (res.status === 409) {
            const latestResponse = await fetch(`${endpoint}/${next.id}`, { cache: "no-store", signal: controller.signal });
            const latest = await latestResponse.json();
            if (latestResponse.ok && latest.run?.research && !controller.signal.aborted) accept(latest.run);
          }
          throw new Error(data.error || t("research.requestFailed"));
        }
        if (!data.run?.research) throw new Error(t("research.invalidRun"));
        next = data.run;
        accept(next);
        backoffAttempt = 0;
        if (next.status === "running") {
          const firstTask = [...next.research.tasks].sort((a, b) => a.round - b.round).find((task) => ["pending", "running"].includes(task.status));
          const retryAt = firstTask?.nextAttemptAt ? Date.parse(firstTask.nextAttemptAt) : 0;
          const delay = retryAt > Date.now() ? Math.max(1000, retryAt - Date.now()) : 500;
          await waitForNext(delay, controller.signal);
        }
      }
    } catch (cause) {
      if (mounted.current && !controller.signal.aborted) setError(cause instanceof Error ? cause.message : t("research.requestFailed"));
    } finally {
      if (loop.current === controller) loop.current = null;
      if (mounted.current) setLooping(false);
    }
  }

  async function request(path: string, body?: unknown, method = "POST", confirmedRun?: ResearchRunView): Promise<ResearchRunView> {
    const current=confirmedRun ?? currentRun.current;
    const payload=current?.engine_version===3&&path!==endpoint?{...(body as object||{}),expectedRevision:current.research.revision,expectedUpdatedAt:current.updated_at,idempotencyKey:crypto.randomUUID()}:body;
    const res = await fetch(path, { method, headers: { "Content-Type": "application/json" }, body: payload === undefined ? undefined : JSON.stringify(payload) });
    const data = await res.json();
    if (!res.ok) {
      if (["STALE_PLAN", "STALE_SNAPSHOT", "STATE_CONFLICT", "STALE_RESEARCH"].includes(String(data.code)) && currentRun.current) {
        const refreshed = await fetch(`${endpoint}/${currentRun.current.id}`, { cache: "no-store" });
        const latest = await refreshed.json();
        if (refreshed.ok && latest.run?.research) accept(latest.run);
      }
      throw new Error(data.error || t("research.requestFailed"));
    }
    if (!data.run?.research) throw new Error(t("research.invalidRun"));
    accept(data.run);
    return data.run;
  }

  async function act(action: string, body?: unknown, continueAfter = false, method = "POST", confirmedRun?: ResearchRunView) {
    const target = confirmedRun ?? run;
    if (!target || operation.current || (action === "cancel" && !confirmedRun)) return;
    currentCancelIntent.current = null;
    setCancelIntent(null);
    stopLoop();
    operation.current = true;
    setBusy(true);
    setError("");
    let next: ResearchRunView | null = null;
    try { next = await request(`${endpoint}/${target.id}/${action}`, body, method, confirmedRun); }
    catch (cause) { if (mounted.current) setError(cause instanceof Error ? cause.message : t("research.requestFailed")); }
    finally { operation.current = false; if (mounted.current) setBusy(false); }
    if (next && continueAfter && mounted.current) {
      // The previous loop can still own an in-flight request. Never start a second loop.
      if (!loop.current) await advance(next);
      else setNotice(t("research.foregroundStopped"));
    }
  }

  function confirmCancellation() {
    if (operation.current) return;
    // accept() can update the ref before React commits a new render. Never let
    // an old confirmation adopt a newer revision or a dismissed/reopened intent.
    const confirmedRun = consumeCancellationIntent(currentCancelIntent, cancelIntent, currentRun.current);
    setCancelIntent(null);
    if (confirmedRun) void act("cancel", undefined, false, "POST", confirmedRun);
  }

  async function createRun() {
    if (operation.current || !objective.trim()) return;
    operation.current = true;
    setBusy(true);
    setError("");
    let created: ResearchRunView | null = null;
    try {
      created = await request(endpoint, { objective: objective.trim(), input_kind: inputKind,idempotencyKey:crypto.randomUUID(),
        ...(marketsEdited ? { markets: languages.map((language) => ({ language, priority: 1 })) } : {}),
        ...(sourceIds.length ? { source_ids: sourceIds } : {}) });
    } catch (cause) { if (mounted.current) setError(cause instanceof Error ? cause.message : t("research.requestFailed")); }
    finally { operation.current = false; if (mounted.current) setBusy(false); }
    if (created && mounted.current) await advance(created);
  }

  async function downloadSnapshot(snapshotId:string,revision:number){
    if(!run)return;
    try{
      const response=await fetch(`${endpoint}/${run.id}/snapshots/${encodeURIComponent(snapshotId)}`,{cache:"no-store"});
      const data=await response.json();
      if(!response.ok)throw Error(data.error||t("research.requestFailed"));
      downloadTextFile(`research-${run.id}-r${revision}-audit.json`,JSON.stringify(data,null,2),"application/json");
    }catch(cause){if(mounted.current)setError(cause instanceof Error?cause.message:t("research.requestFailed"));}
  }
  function updatePlan(next: ResearchPlan) { setPlan(next); setPlanJson(JSON.stringify(next, null, 2)); }
  const dirtyPlan = Boolean(plan && JSON.stringify(plan) !== JSON.stringify(run?.research.plan));
  const pendingJson = Boolean(plan && planJson !== JSON.stringify(plan, null, 2));
  const invalidDecisionFrame = Boolean(plan?.decisionFrame && !decisionFrameSchema.safeParse(plan.decisionFrame).success);
  const editablePlan = !busy && !looping && run?.status === "awaiting_plan";
  const stateLabel = (group: string, value: string) => {
    const key = `research.${group}.${value}`;
    const translated = t(key);
    return translated === key ? value : translated;
  };
  const sourceName = (id: string) => sources.find((source) => source.id === id)?.name ?? id;
  const research = run?.research;
  const statuses = research?.sourceStatuses.length ? research.sourceStatuses : sourceStatuses;
  const RunHeader = run?.status === "completed" ? "details" : "section";

  if (loading) return <p className="card text-sm text-stone-500">{t("common.loading")}</p>;

  return <div className="space-y-4">
    <RunHeader className="card space-y-4">
      {run?.status === "completed" && <summary className="cursor-pointer text-sm font-medium text-stone-600">{locale === "zh" ? `研究已完成 · 第 ${research?.revision} 版 · 展开运行详情与用量` : `Research complete · revision ${research?.revision} · execution details and usage`}</summary>}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><h2 className="text-lg font-semibold">{t("research.title")}</h2><p className="mt-1 max-w-3xl text-sm text-stone-600">{t("research.description")}</p></div>
        <Link href="/settings" className="text-sm font-medium text-teal-700 underline">{t("research.settings")}</Link>
      </div>
      <p className="rounded-lg bg-teal-50 px-3 py-2 text-xs text-teal-900">{t("research.foregroundHint")}</p>
      <ResearchSourceConnections sources={sources} statuses={statuses} />
      {!run ? <div className="space-y-4">
        <fieldset className="flex flex-wrap gap-4 text-sm"><legend className="mb-2 font-medium">{t("research.inputKind")}</legend>{(["idea", "question"] as const).map((kind) => <label key={kind} className="flex items-center gap-2"><input type="radio" name="research-kind" value={kind} checked={inputKind === kind} onChange={() => setInputKind(kind)} disabled={busy} />{t(`research.kind.${kind}`)}</label>)}</fieldset>
        <label className="block space-y-1 text-sm"><span className="font-medium">{t("research.objective")}</span><textarea className="input min-h-28" value={objective} onChange={(event) => setObjective(event.target.value)} placeholder={t("research.objectivePlaceholder")} disabled={busy} /></label>
        <fieldset className="flex flex-wrap gap-4 text-sm"><legend className="mb-2 font-medium">{t("research.markets")}</legend>{(["zh", "en"] as const).map((language) => <label key={language} className="flex items-center gap-2"><input type="checkbox" checked={languages.includes(language)} onChange={(event) => { setMarketsEdited(true); setLanguages((items) => event.target.checked ? [...items, language] : items.filter((item) => item !== language)); }} disabled={busy} />{t(`research.languages.${language}`)}</label>)}</fieldset>
        {sources.length > 0 && <details className="rounded-lg border border-stone-200 p-3"><summary className="cursor-pointer text-sm font-medium">{t("research.chooseSources")}</summary><p className="my-2 text-xs text-stone-500">{t("research.chooseSourcesHint")}</p><div className="grid gap-2 sm:grid-cols-2">{sources.map((source) => <label key={source.id} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={sourceIds.includes(source.id)} onChange={(event) => setSourceIds((items) => event.target.checked ? [...items, source.id] : items.filter((item) => item !== source.id))} disabled={busy} />{source.name}</label>)}</div></details>}
        <button className="btn btn-primary" type="button" disabled={busy || !objective.trim() || !languages.length} onClick={() => void createRun()}>{busy ? t("common.loading") : t("research.start")}</button>
      </div> : <>
        <p className="text-sm font-medium">{run.objective}</p>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="rounded-full bg-teal-50 px-3 py-1 text-teal-800">{stateLabel("statuses", run.status)}</span>
          <span className="rounded-full bg-stone-100 px-3 py-1">{stateLabel("stages", run.current_stage)}</span>
          <span>{t("research.revision", { revision: research!.revision, round: research!.round })}</span>
        </div>
        <div className="flex flex-wrap gap-2">
          {run.status === "running" && !looping && <button type="button" disabled={busy || Boolean(cancelIntent) || Boolean(loop.current)} className="btn btn-primary" onClick={() => void advance(run)}>{t("research.continue")}</button>}
          {run.status === "running" && <button type="button" disabled={busy || Boolean(cancelIntent)} className="btn btn-secondary" onClick={() => void act("pause")}>{t("research.pause")}</button>}
          {["paused", "failed"].includes(run.status) && <button type="button" disabled={busy || Boolean(cancelIntent)} className="btn btn-primary" onClick={() => void act("resume", research?.evaluationProgress?.status==="blocked" ? {research_again:true} : {}, true)}>{t(research?.evaluationProgress?.status==="blocked" ? "research.researchAgain" : "research.resume")}</button>}
          {run.status !== "cancelled" && research?.tasks.some((task) => task.status === "failed") && <button type="button" disabled={busy || looping || Boolean(cancelIntent)} className="btn btn-secondary" onClick={() => void act("resume", { retry_failed: true }, true)}>{t("research.retryFailed")}</button>}
          {!["completed", "cancelled"].includes(run.status) && <button type="button" disabled={busy || Boolean(cancelIntent)} className="btn btn-secondary" onClick={() => {
            const current = currentRun.current;
            if (!current || operation.current || ["completed", "cancelled"].includes(current.status)) return;
            stopLoop(); setNotice(current.status === "running" ? t("research.foregroundStopped") : "");
            const intent = { runId: current.id, revision: current.research.revision };
            currentCancelIntent.current = intent; setCancelIntent(intent);
          }}>{t("research.cancel")}</button>}
          {looping && <span role="status" className="self-center text-sm text-teal-700">{t("research.advancing")}</span>}
        </div>
        {cancelIntent?.runId === run.id && cancelIntent.revision === run.research.revision && !["completed", "cancelled"].includes(run.status) && <section aria-label={t("research.cancelConfirmationTitle")} className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-stone-900">
          <p>{t("research.cancelConfirm")}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" disabled={busy} className="btn btn-secondary" onClick={confirmCancellation}>{t("research.cancelConfirmAction")}</button>
            <button type="button" disabled={busy} className="btn btn-secondary" onClick={() => { currentCancelIntent.current = null; setCancelIntent(null); }}>{t("research.cancelDismiss")}</button>
          </div>
        </section>}
        {research?.evaluationProgress && research.evaluationProgress.stage!=="not_started" && <section aria-label={t("research.boundEvaluation.title")} className="rounded-lg border border-teal-100 bg-teal-50 p-3 text-sm">
          <p>{t("research.boundEvaluation.title")} · {t(research.evaluationProgress.stage==="artifacts"?"research.stages.artifacts":`research.boundEvaluation.${research.evaluationProgress.stage}`)}</p>
          <p className="mt-1 text-xs">{t("research.boundEvaluation.progress",{completed:research.evaluationProgress.completedTasks,total:research.evaluationProgress.totalTasks,reviewed:research.evaluationProgress.reviewedStatements,statements:research.evaluationProgress.statements})}</p>
          <p className="mt-1 text-xs">{t(research.evaluationProgress.status==="blocked" ? "research.boundEvaluation.blocked" : "research.boundEvaluation.disclaimer")}</p>
          {research.evaluationProgress.errorCode && <code className="mt-1 block text-xs">{research.evaluationProgress.errorCode}</code>}
        </section>}
        {research && <div className="flex flex-wrap gap-x-5 gap-y-1 rounded-lg bg-stone-50 p-3 text-xs text-stone-600">
          <span>{t(research.usage.modelAttemptLedger ? "research.usage.registeredAttempts" : "research.usage.calls", { count: research.usage.modelCalls ?? research.usage.calls })}</span>
          {research.usage.modelAttemptLedger && <span>{t("research.usage.confirmedLowerBound", { count: research.usage.actualModelCallsLowerBound ?? 0 })}</span>}
          {(research.usage.unknownOutcomeModelCalls ?? 0) > 0 && <span>{t("research.usage.unsettledAttempts", { count: research.usage.unknownOutcomeModelCalls! })}</span>}
          {research.usage.toolCalls !== undefined && <span>{t("research.usage.toolCalls", { count: research.usage.toolCalls })}</span>}
          <span>{t("research.usage.tokens", { count: research.usage.totalTokens.toLocaleString(locale) })}</span>
          {(research.usage.zeroRecordedTokenModelCalls ?? 0) > 0 && <span>{t("research.usage.zeroRecordedTokens", { count: research.usage.zeroRecordedTokenModelCalls! })}</span>}
          <span>{t("research.usage.time", { seconds: Math.round(research.usage.durationMs / 1000) })}</span>
          {research.usage.elapsedMs !== undefined && <span>{t("research.usage.elapsed", { seconds: Math.round(research.usage.elapsedMs / 1000) })}</span>}
          <span>{research.usage.knownCostUsd === undefined && research.usage.estimatedCostUsd === null ? t("research.usage.unknownCost") : t("research.usage.knownCost", { cost: (research.usage.knownCostUsd ?? research.usage.estimatedCostUsd ?? 0).toFixed(4) })}</span>
          {research.usage.estimatedCostUsd === null && <span>{t("research.usage.unknownTotal")}</span>}
          {research.usage.unpricedCalls > 0 && <span>{t("research.usage.unpriced", { count: research.usage.unpricedCalls })}</span>}
        </div>}
      </>}
      {notice && <p role="status" className="text-sm text-stone-600">{notice}</p>}
      {(error || run?.error) && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{error || run?.error}</p>}
    </RunHeader>

    {run && research && <>
      <nav aria-label={t("research.viewsLabel")} className="flex flex-wrap gap-2">{VIEWS.map((item, index) => <button type="button" key={item} aria-current={view === item ? "step" : undefined} onClick={() => setView(item)} className={`rounded-lg px-3 py-2 text-sm font-medium ${view === item ? "bg-teal-800 text-white" : "bg-white text-stone-600 hover:bg-stone-100"}`}>{index + 1}. {t(`research.views.${item}`)}</button>)}</nav>

      {view === "clarify" && <section className="card space-y-4">
        <h3 className="font-semibold">{t("research.views.clarify")}</h3>
        <p className="text-sm text-stone-600">{t("research.clarifyHint")}</p>
        {research.questions.map((question) => <label key={question.id} className="block space-y-1 text-sm"><span className="font-medium">{question.question}</span>{question.reason && <span className="block text-xs text-stone-500">{question.reason}</span>}<textarea className="input min-h-20" value={answers[question.id] ?? ""} onChange={(event) => setAnswers((items) => ({ ...items, [question.id]: event.target.value }))} disabled={busy || run.status !== "clarifying"} /></label>)}
        {!research.questions.length && <p className="text-sm text-stone-500">{t("research.noQuestions")}</p>}
        {run.status === "clarifying" && <><label className="block space-y-1 text-sm"><span>{t("research.extraContext")}</span><textarea className="input min-h-20" value={clarification} onChange={(event) => setClarification(event.target.value)} disabled={busy} /></label><button type="button" className="btn btn-primary" disabled={busy} onClick={() => void act("clarify", { answers, message: clarification }, true)}>{t("research.submitClarification")}</button></>}
        {research.messages.length > 0 && <details><summary className="cursor-pointer text-sm">{t("research.conversation")}</summary><div className="mt-3 space-y-2">{research.messages.map((message, index) => <p key={index} className="whitespace-pre-wrap rounded-lg bg-stone-50 p-3 text-sm">{message.content}</p>)}</div></details>}
      </section>}

      {view === "plan" && <section className="card space-y-4">
        <div className="flex flex-wrap justify-between gap-2"><h3 className="font-semibold">{t("research.views.plan")}</h3><span className="text-xs text-stone-500">{t("research.planVersion", { version: research.planVersion })} · {t(research.planApproved ? "research.planApproved" : "research.planUnapproved")}</span></div>
        <p className="text-sm text-stone-600">{t("research.planHint")}</p>
        {plan ? <>
          <label className="block space-y-1 text-sm"><span className="font-medium">{t("research.objective")}</span><textarea className="input" value={plan.objective} disabled={!editablePlan} onChange={(event) => updatePlan({ ...plan, objective: event.target.value })} /></label>
          <label className="block space-y-1 text-sm"><span className="font-medium">{t("research.targetUsers")}</span><textarea className="input" value={plan.targetUsers} disabled={!editablePlan} onChange={(event) => updatePlan({ ...plan, targetUsers: event.target.value })} /></label>
          {run.engine_version === 3 && <DecisionFrameEditor value={plan.decisionFrame} objective={plan.objective} editable={editablePlan} zh={locale === "zh"} onChange={decisionFrame => {
            const next = { ...plan };
            if (decisionFrame) next.decisionFrame = decisionFrame;
            else delete next.decisionFrame;
            updatePlan(next);
          }} />}
          {invalidDecisionFrame && <p role="status" className="text-sm text-amber-900">{locale === "zh" ? "请填写决定、范围、投入边界和至少两个不同的候选行动，再保存计划。" : "Complete the decision, scope, investment boundary and at least two distinct options before saving."}</p>}
          <div className="space-y-2"><h4 className="text-sm font-semibold">{t("research.hypotheses")}</h4>{plan.hypotheses.map((hypothesis, index) => <div key={hypothesis.id} className="space-y-2 rounded-lg border border-stone-200 p-3"><label className="block text-xs text-stone-500">{hypothesis.id}<textarea aria-label={t("research.hypothesisQuestion")} className="input mt-1 text-sm" value={hypothesis.question} disabled={!editablePlan} onChange={(event) => updatePlan({ ...plan, hypotheses: plan.hypotheses.map((item, itemIndex) => itemIndex === index ? { ...item, question: event.target.value } : item) })} /></label><div className="flex flex-wrap gap-4 text-sm"><label className="flex items-center gap-2"><input type="checkbox" checked={hypothesis.importance === "core"} disabled={!editablePlan} onChange={(event) => updatePlan({ ...plan, hypotheses: plan.hypotheses.map((item, itemIndex) => itemIndex === index ? { ...item, importance: event.target.checked ? "core" : "supporting" } : item) })} />{t("research.coreHypothesis")}</label><label className="flex items-center gap-2"><input type="checkbox" checked={hypothesis.requiresDirectFeedback} disabled={!editablePlan} onChange={(event) => updatePlan({ ...plan, hypotheses: plan.hypotheses.map((item, itemIndex) => itemIndex === index ? { ...item, requiresDirectFeedback: event.target.checked } : item) })} />{t("research.directFeedback")}</label></div></div>)}</div>
          <div className="space-y-2"><h4 className="text-sm font-semibold">{t("research.plannedTasks")}</h4>{plan.tasks.map((task, index) => <div key={task.id} className="grid gap-2 rounded-lg border border-stone-200 p-3 sm:grid-cols-2"><label className="space-y-1 text-xs"><span>{t("research.source")}</span><select className="input" value={task.sourceId} disabled={!editablePlan} onChange={(event) => updatePlan({ ...plan, sourceIds: Array.from(new Set([...plan.sourceIds, event.target.value])), tasks: plan.tasks.map((item, itemIndex) => itemIndex === index ? { ...item, sourceId: event.target.value } : item) })}>{Array.from(new Set([task.sourceId, ...sources.map((source) => source.id)])).map((id) => <option key={id} value={id}>{sourceName(id)}</option>)}</select></label><label className="space-y-1 text-xs"><span>{t(task.kind === "extract" ? "research.url" : "research.query")}</span><input className="input" value={task.kind === "extract" ? task.url ?? "" : task.query ?? ""} disabled={!editablePlan} onChange={(event) => updatePlan({ ...plan, tasks: plan.tasks.map((item, itemIndex) => itemIndex === index ? { ...item, [task.kind === "extract" ? "url" : "query"]: event.target.value } : item) })} /></label><p className="text-xs text-stone-500 sm:col-span-2">{t(`research.languages.${task.language}`)} · {task.hypothesisIds.join(", ")} · {task.rationale}</p></div>)}</div>
          <label className="block space-y-1 text-sm"><span className="font-medium">{t("research.assumptions")}</span><textarea className="input min-h-24" value={plan.assumptions.join("\n")} disabled={!editablePlan} onChange={(event) => updatePlan({ ...plan, assumptions: event.target.value.split("\n") })} /></label>
          <details className="rounded-lg bg-stone-50 p-3"><summary className="cursor-pointer text-sm">{t("research.advancedPlan")}</summary><p className="my-2 text-xs text-stone-500">{t("research.advancedPlanHint")}</p><textarea className="input min-h-72 font-mono text-xs" aria-label={t("research.advancedPlan")} value={planJson} disabled={!editablePlan} onChange={(event) => setPlanJson(event.target.value)} /><button type="button" className="btn btn-secondary mt-2" disabled={!editablePlan} onClick={() => { try { const parsed: unknown = JSON.parse(planJson); if (!isEditablePlan(parsed) || (parsed.decisionFrame !== undefined && !decisionFrameSchema.safeParse(parsed.decisionFrame).success)) throw new Error(); updatePlan(parsed); setError(""); } catch { setError(t("research.invalidPlan")); } }}>{t("research.applyJson")}</button></details>
          <div className="flex flex-wrap gap-2"><button type="button" className="btn btn-secondary" disabled={!editablePlan || !dirtyPlan || pendingJson || invalidDecisionFrame} onClick={() => void act("plan", { plan }, false, "PUT")}>{t("research.savePlan")}</button><button type="button" className="btn btn-primary" disabled={busy || looping || dirtyPlan || pendingJson || invalidDecisionFrame || run.status !== "awaiting_plan"} onClick={() => void act("approve-plan", { plan_version: research.planVersion }, true)}>{t("research.approvePlan")}</button></div>
          {(dirtyPlan || pendingJson) && <p className="text-xs text-amber-800">{t("research.saveBeforeApproval")}</p>}
        </> : <p className="text-sm text-stone-500">{t("research.noPlan")}</p>}
      </section>}

      {view === "progress" && <div className="space-y-4">
        <section className="card space-y-3"><h3 className="font-semibold">{t("research.tasks")}</h3>{!research.tasks.length && <p className="text-sm text-stone-500">{t("research.noTasks")}</p>}<ol className="space-y-2">{research.tasks.map((task) => <li key={task.key} className="rounded-lg border border-stone-200 p-3 text-sm"><div className="flex flex-wrap items-start justify-between gap-2"><div><p className="font-medium">{sourceName(task.sourceId)} · {task.query || task.url}</p><p className="mt-1 text-xs text-stone-500">{task.rationale} · {t("research.taskMeta", { round: task.round, attempts: task.attempts })}</p></div><span className="rounded-full bg-stone-100 px-2 py-1 text-xs">{stateLabel("taskStatuses", task.status)}</span></div>{task.error && <p className="mt-2 text-xs text-red-700">{task.error}</p>}{task.result?.warnings.map((warning, index) => <p key={index} className="mt-1 text-xs text-amber-800">{warning}</p>)}</li>)}</ol>{research.stopReason && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{t("research.stopReason")}: {stateLabel("stopReasons", research.stopReason)}</p>}</section>
        <section className="card space-y-3"><div className="flex flex-wrap justify-between gap-2"><h3 className="font-semibold">{t("research.sourceStatus")}</h3><Link href="/settings" className="text-sm text-teal-700 underline">{t("research.settings")}</Link></div><p className="text-xs text-stone-500">{t("research.sourceStatusHint")}</p>{statuses.length ? <div className="grid gap-3 md:grid-cols-2">{statuses.map((source) => <div key={source.sourceId} className="rounded-lg border border-stone-200 p-3 text-sm"><div className="flex justify-between gap-2"><span className="font-medium">{sourceName(source.sourceId)}</span><span className="text-xs">{stateLabel("sourceStatuses", source.status)}</span></div><p className="mt-1 text-xs text-stone-600">{source.message}</p><div className="mt-2 flex flex-wrap gap-3 text-xs text-stone-500">{(["discovery", "detail", "replies"] as const).map((capability) => source[capability] && <span key={capability}>{t(`research.capabilities.${capability}`)}: {stateLabel("sourceStatuses", source[capability]!)}</span>)}</div></div>)}</div> : <p className="text-sm text-stone-500">{t("research.noSourceStatus")}</p>}</section>
        <section className="card space-y-3"><h3 className="font-semibold">{t("research.evidence", { count: research.evidence.length })}</h3>{research.evidence.map((item) => <details key={item.id} className="rounded-lg border border-stone-200 p-3"><summary className="cursor-pointer text-sm font-medium">{item.title || sourceName(item.sourceId)} <span className="font-normal text-stone-500">· {stateLabel("evidenceKinds", item.kind)} · {stateLabel("completeness", item.completeness)}</span></summary><p className="mt-2 whitespace-pre-wrap text-sm text-stone-700">{item.text}</p>{item.translation && <p className="mt-3 whitespace-pre-wrap border-l-2 border-teal-300 pl-3 text-sm text-stone-600">{item.translation}</p>}<div className="mt-3 flex flex-wrap gap-3 text-xs text-stone-500">{/^https?:\/\//i.test(item.url) && <a className="text-teal-700 underline" href={item.url} target="_blank" rel="noreferrer">{t("research.original")}</a>}<span>{item.method}</span><span>{item.language}</span><span>{item.id}</span></div></details>)}</section>
      </div>}

      {view === "approval" && <section className="card space-y-4">
        <h3 className="font-semibold">{t("research.views.approval")}</h3>
        {research.evaluation ? <>
          {research.artifacts && (research.artifacts.decisionBrief || research.plan?.decisionFrame) && <ResearchResultOverview run={run} onEvidence={() => setView("progress")} />}
          <details className="space-y-3 rounded-xl border border-stone-200 p-4" open={!research.artifacts?.decisionBrief}>
          <summary className="cursor-pointer text-sm font-medium">{locale === "zh" ? "原始评估与核验摘要" : "Original evaluation and review summary"}</summary>
          <div className="flex flex-wrap gap-2 text-sm"><span className="rounded-full bg-stone-100 px-3 py-1">{t("research.sufficiencyLabel")}: {stateLabel("sufficiency", research.evaluation.sufficiency)}</span><span className="rounded-full bg-stone-100 px-3 py-1">{t("research.opportunityLabel")}: {stateLabel("opportunity", research.evaluation.opportunity)}</span></div>
          <p className="whitespace-pre-wrap text-sm text-stone-700">{research.evaluation.summary}</p>
          {research.evaluation.informationGainAudit && <div className="rounded bg-blue-50 p-3 text-xs text-blue-900">信息增量 / Information gain: {research.evaluation.informationGainAudit.newInformationCount === null ? "未知（兼容基线；数据库 0 不是观测值）/ unknown baseline" : research.evaluation.informationGainAudit.newInformationCount}；新协议连续无新增 / measured zero-gain rounds: {research.evaluation.informationGainAudit.observedNoProgressRounds}。<p>{research.evaluation.informationGainAudit.limitation}</p></div>}
          {research.evaluation.hypotheses.map((item) => <div key={item.hypothesisId} className="space-y-2 rounded-lg border border-stone-200 p-3 text-sm"><div className="flex justify-between gap-3"><h4 className="font-medium">{research.plan?.hypotheses.find((hypothesis) => hypothesis.id === item.hypothesisId)?.question ?? item.hypothesisId}</h4><span className="shrink-0 text-xs">{stateLabel("hypothesisStatuses", item.status)}</span></div><p className="text-stone-600">{item.rationale}</p>{item.citations?.map((citation, index) => <blockquote key={index} className="border-l-2 border-teal-300 pl-3 text-xs text-stone-600">{citation.quote} <button type="button" className="text-teal-700 underline" onClick={() => setView("progress")}>{citation.evidenceId}</button></blockquote>)}{item.gaps.length > 0 && <p className="text-xs text-amber-800">{t("research.gaps")}: {item.gaps.join("; ")}</p>}</div>)}
          {research.evaluation.marketFindings.map((finding, index) => <div key={`${finding.language}-${index}`} className="rounded-lg bg-stone-50 p-3 text-sm"><h4 className="font-medium">{t(`research.languages.${finding.language}`)}</h4><p className="mt-1 text-stone-600">{finding.summary}</p></div>)}
          {(["conflicts", "unknowns", "nextActions"] as const).map((key) => research.evaluation![key].length > 0 && <div key={key}><h4 className="text-sm font-semibold">{t(`research.${key}`)}</h4><ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-stone-600">{research.evaluation![key].map((item, index) => <li key={index}>{item}</li>)}</ul></div>)}
          </details>
          {run.status === "awaiting_approval" && <div className="space-y-3 rounded-lg bg-amber-50 p-4"><p className="text-sm text-amber-950">{t("research.approvalHint")}</p><label className="block space-y-1 text-sm"><span className="font-medium">{t("research.outputMode")}</span><select className="input" value={mode} disabled={busy} onChange={(event) => setMode(event.target.value as Mode)}><option value="report">{t("research.modes.report")}</option><option value="mvp" disabled={research.evaluation.sufficiency !== "sufficient" || research.evaluation.opportunity !== "promising"}>{t("research.modes.mvp")}</option><option value="experiment">{t("research.modes.experiment")}</option></select></label>{(research.evaluation.sufficiency !== "sufficient" || research.evaluation.opportunity !== "promising") && <p className="text-xs text-amber-900">{t("research.insufficientHint")}</p>}<button type="button" className="btn btn-primary" disabled={busy || !research.snapshotId} onClick={() => void act("approve", { approved: true, mode, snapshot_id: research.snapshotId }, true)}>{t("research.approveConclusion")}</button></div>}
        </> : <p className="text-sm text-stone-500">{t("research.noEvaluation")}</p>}
      </section>}

      {view === "outputs" && <section className="card space-y-4">
        <h3 className="font-semibold">{t("research.views.outputs")}</h3>
        {research.artifacts ? <>
          <div className="flex flex-wrap gap-2">
            {research.evaluation?.boundEvaluation && <button type="button" className={`btn ${overview ? "btn-primary" : "btn-secondary"}`} onClick={() => setOverview(true)}>{locale === "zh" ? "结果概览" : "Overview"}</button>}
            {(["report", "actionPlan", "prd", "prompt"] as const).filter(key => research.artifacts?.[key]).map(key => <button type="button" key={key} className={`btn ${(!overview || !research.evaluation?.boundEvaluation) && artifact === key ? "btn-primary" : "btn-secondary"}`} onClick={() => { setOverview(false); setArtifact(key); }}>{key === "report" ? (locale === "zh" ? "原始研究报告" : "Original report") : t(`research.artifacts.${key}`)}</button>)}
          </div>
          {overview && research.evaluation?.boundEvaluation ? <ResearchResultOverview run={run} onEvidence={() => setView("progress")} /> : <>
            <div className="flex gap-2"><button type="button" className="btn btn-secondary" onClick={() => { void navigator.clipboard.writeText(research.artifacts?.[artifact] ?? "").then(() => setNotice(t("research.copied"))).catch(() => setError(t("research.copyFailed"))); }}>{t("common.copy")}</button><button type="button" className="btn btn-secondary" onClick={() => downloadTextFile(`research-${run.id}-r${research.revision}-${artifact}.md`, research.artifacts?.[artifact] ?? "")}>{t("common.download")}</button></div>
            <div className="prose prose-stone max-w-none overflow-x-auto text-sm"><ReactMarkdown>{research.artifacts[artifact] ?? research.artifacts.report}</ReactMarkdown></div>
          </>}
        </> : <p className="text-sm text-stone-500">{t("research.noArtifacts")}</p>}
        {research.history.length > 0 && <details><summary className="cursor-pointer text-sm font-medium">{t("research.previousRevisions")}</summary><div className="mt-3 space-y-3">{research.history.map((revision) => <details key={revision.snapshotId} className="rounded-lg border border-stone-200 p-3"><summary className="cursor-pointer text-sm">{t("research.historyRevision", { revision: revision.revision })} · {new Date(revision.createdAt).toLocaleString(locale)}</summary><div className="prose prose-stone mt-3 max-w-none text-sm"><ReactMarkdown>{revision.artifacts?.report ?? t("research.noArtifacts")}</ReactMarkdown></div></details>)}</div></details>}
      </section>}

      {["completed", "awaiting_approval", "paused", "failed"].includes(run.status) && <section className="card space-y-3"><h3 className="font-semibold">{t("research.supplementTitle")}</h3><p className="text-sm text-stone-600">{t("research.supplementHint")}</p><textarea className="input min-h-24" aria-label={t("research.supplementTitle")} value={supplement} onChange={(event) => setSupplement(event.target.value)} disabled={busy} /><label className="flex items-start gap-2 text-sm text-stone-600"><input type="checkbox" className="mt-1" checked={directFeedbackConfirmed} onChange={(event) => setDirectFeedbackConfirmed(event.target.checked)} disabled={busy} />{t("research.directFeedbackConfirmation")}</label><p className="text-xs text-stone-500">{t("research.directFeedbackDisclaimer")}</p><button type="button" className="btn btn-secondary" disabled={busy || !supplement.trim()} onClick={() => void act("resume", { supplement: supplement.trim(), direct_feedback_confirmed: directFeedbackConfirmed, research_again: true }, true)}>{t("research.researchAgain")}</button></section>}
      {run.engine_version===3&&research.stopReason!=="source_purged"&&research.history.length>0&&<details className="card space-y-3">
        <summary className="cursor-pointer text-sm font-medium">{locale==="zh"?"完整研究快照与审核记录":"Research snapshots and full audit records"}</summary>
        <p className="text-xs text-stone-500">{locale==="zh"?"包含原文、被保留或拦截的候选判断及模型审核，不代表人工验收。下载时重新检查访问权限；已导出的文件不会随应用内撤销或删除自动消失。":"Includes source material, accepted and withheld candidates, and model reviews—not human acceptance. Access is rechecked at download. Exported copies are not automatically removed by later local revocation or deletion."}</p>
        <div className="flex flex-wrap gap-2">{research.history.map(snapshot=><button key={snapshot.snapshotId} type="button" className="btn btn-secondary" onClick={()=>void downloadSnapshot(snapshot.snapshotId,snapshot.revision)}>{locale==="zh"?"下载":"Download"} r{snapshot.revision} JSON</button>)}</div>
      </details>}
      {run.engine_version===3&&research.stopReason!=="source_purged"&&<details className="card"><summary className="cursor-pointer text-sm font-medium">{locale === "zh" ? "审核、纠错与实验工作台" : "Review, corrections and experiments"}</summary><div className="mt-4"><ResearchWorkbenchV3 run={run} onRunChange={accept}/></div></details>}
    </>}
    <ResearchMemoryPanel projectId={projectId}/>
  </div>;
}
