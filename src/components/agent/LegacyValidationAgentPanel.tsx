"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useLocale } from "@/components/locale-provider";
import { friendlyLabel } from "@/lib/ui/labels";
import { asLegacyRun, selectedLegacyRun, createLegacySelection, type LegacyRun, type RunSummary } from "./legacy-panel-state";

export function LegacyValidationAgentPanel({
  projectId,
  projectTitle,
  defaultDevelopmentMode = "greenfield",
  selectedRunId,
  readOnly = true,
  onRunChange,
}: {
  projectId: string;
  projectTitle: string;
  defaultDevelopmentMode?: "greenfield" | "patch_existing";
  selectedRunId?: string;
  readOnly?: boolean;
  onRunChange?: (run: RunSummary) => void;
}) {
  const { t } = useLocale();
  const [run, setRun] = useState<LegacyRun | null>(null);
  const selection = useRef(createLegacySelection(selectedRunId));
  const alive = useRef(true);
  const [objective, setObjective] = useState(
    t("agent.defaultObjective", { title: projectTitle })
  );
  const [githubRepoUrl, setGithubRepoUrl] = useState("");
  const [maxSources, setMaxSources] = useState(6);
  const [maxGithubRepos, setMaxGithubRepos] = useState(2);
  const [developmentMode, setDevelopmentMode] = useState<
    "greenfield" | "patch_existing"
  >(defaultDevelopmentMode);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  const loadRuns = useCallback(async () => {
    if (!alive.current) return;
    const request = selection.current.beginRead();
    if (!request.id) { setRun(null); return; }
    try {
      const res = await fetch(`/api/projects/${projectId}/agent/runs`, { cache: "no-store" });
      const data = await res.json();
      if (!alive.current || !selection.current.accepts(request)) return;
      if (!res.ok) { setMessage(data.error ?? t("agent.loadFailed")); return; }
      const selected = selectedLegacyRun(data.runs, request.id);
      setRun(selected);
      if (!selected) setMessage("所选旧版研究不存在或不属于 legacy / Selected legacy research is unavailable.");
    } catch (error) {
      if (alive.current && selection.current.accepts(request)) setMessage(error instanceof Error ? error.message : t("agent.loadFailed"));
    }
  }, [projectId, t]);

  useEffect(() => {
    alive.current = true;
    const currentSelection = selection.current;
    return () => { alive.current = false; currentSelection.invalidate(); };
  }, []);

  useEffect(() => {
    selection.current.select(selectedRunId);
    setRun(current => current?.id === selectedRunId ? current : null);
    setMessage("");
    void loadRuns();
  }, [selectedRunId, loadRuns]);

  useEffect(() => {
    setDevelopmentMode(defaultDevelopmentMode);
  }, [defaultDevelopmentMode]);

  // Keep UI in sync when the server queue advances a run after the tab is closed/reopened.
  const runId = run?.id;
  const runStatus = run?.status;
  useEffect(() => {
    if (readOnly || !runId || !runStatus || !["pending", "running"].includes(runStatus)) return;
    const timer = setInterval(() => {
      void loadRuns();
    }, 3000);
    return () => clearInterval(timer);
  }, [runId, runStatus, loadRuns, readOnly]);

  function publishRun(value: unknown, expectedId?: string) {
    const next = asLegacyRun(value, expectedId);
    if (!next) throw Error("响应不是所选 legacy 研究 / Response does not match the selected legacy run.");
    selection.current.select(next.id);
    selection.current.invalidateReads();
    setRun(next);
    onRunChange?.(next);
    return next;
  }

  async function runUntilCheckpoint(runId: string) {
    const operation = selection.current.capture();
    if (readOnly || operation.id !== runId) return;
    setBusy(true);
    setMessage(t("agent.serverAdvanceHint"));
    try {
    for (let index = 0; index < 24; index += 1) {
      if (!alive.current || !selection.current.accepts(operation)) break;
      const res = await fetch(
        `/api/projects/${projectId}/agent/runs/${runId}/advance`,
        { method: "POST" }
      );
      const data = await res.json();
      if (!alive.current || !selection.current.accepts(operation)) break;
      if (!res.ok) {
        const err = String(data.error ?? "");
        // Another worker (cron) holds the lease — wait and poll instead of failing.
        if (res.status === 409 || err.toLowerCase().includes("lease")) {
          await new Promise((r) => setTimeout(r, 1500));
          await loadRuns();
          continue;
        }
        setMessage(data.error ?? t("agent.advanceFailed"));
        break;
      }
      const next = publishRun(data.run, runId);
      if (
        ["failed", "awaiting_approval", "completed", "paused"].includes(
          next.status
        )
      ) {
        break;
      }
    }
    } catch (error) {
      if (alive.current && selection.current.accepts(operation)) setMessage(error instanceof Error ? error.message : t("agent.advanceFailed"));
    } finally { if (alive.current && selection.current.accepts(operation)) setBusy(false); }
  }

  async function startRun() {
    if (readOnly) return;
    const operation = selection.current.capture();
    setBusy(true);
    setMessage("");
    try {
    const res = await fetch(`/api/projects/${projectId}/agent/runs`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        objective,
        github_repo_url: githubRepoUrl,
        config: {
          max_selected_sources: maxSources,
          max_github_repos: maxGithubRepos,
        },
      }),
    });
    const data = await res.json();
    if (!alive.current || !selection.current.accepts(operation)) return;
    if (!res.ok) {
      setBusy(false);
      setMessage(data.error ?? t("agent.startFailed"));
      if (data.run_id) await loadRuns();
      return;
    }
    const created = publishRun(data.run);
    setBusy(false);
    await runUntilCheckpoint(created.id);
    } catch (error) {
      if (alive.current && selection.current.accepts(operation)) { setBusy(false); setMessage(error instanceof Error ? error.message : t("agent.startFailed")); }
    }
  }

  async function decide(approved: boolean) {
    if (readOnly || !run) return;
    const operation = selection.current.capture();
    setBusy(true);
    setMessage("");
    try {
    const res = await fetch(
      `/api/projects/${projectId}/agent/runs/${run.id}/approve`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          approved,
          development_mode: developmentMode,
        }),
      }
    );
    const data = await res.json();
    if (!alive.current || !selection.current.accepts(operation)) return;
    if (!res.ok) {
      setBusy(false);
      setMessage(data.error ?? t("agent.approvalFailed"));
      return;
    }
    publishRun(data.run, run.id);
    setBusy(false);
    if (approved) await runUntilCheckpoint(run.id);
    } catch (error) {
      if (alive.current && selection.current.accepts(operation)) { setBusy(false); setMessage(error instanceof Error ? error.message : t("agent.approvalFailed")); }
    }
  }

  const recommendation = run?.result?.recommendation;
  const summary = run?.result?.summary;
  const worth =
    run?.result?.worth_score ?? run?.result?.recommendation?.worth_score ?? null;
  const actionPlan = run?.result?.action_plan;
  const canStartNew = !readOnly && ((!run && !selectedRunId) || (!!run && ["completed", "paused"].includes(run.status)));

  function approveLabel() {
    if (recommendation?.decision === "COLLECT_MORE_EVIDENCE") {
      return t("agent.approveWeak");
    }
    const grade = worth?.grade;
    if (grade === "STRONG_GO") return t("agent.approveStrongGo");
    if (grade === "WEAK_GO") return t("agent.approveWeakGo");
    if (grade === "WAIT" || grade === "NO_GO") return t("agent.approveWait");
    return t("agent.approve");
  }

  return (
    <div className="space-y-4">
      <section className="card space-y-4">
        <div>
          <h2 className="text-lg font-semibold">{t("agent.title")}</h2>
          <p className="mt-1 text-sm text-stone-600">{t("agent.description")}</p>
          <p className="mt-2 rounded-lg bg-teal-50 px-3 py-2 text-xs text-teal-900">
            {t(readOnly ? "research.legacyHint" : "agent.serverAdvanceHint")}
          </p>
        </div>

        {canStartNew ? (
          <div className="grid gap-4 lg:grid-cols-2">
            <label className="space-y-1 text-sm lg:col-span-2">
              <span className="font-medium">{t("agent.objective")}</span>
              <input
                className="input"
                value={objective}
                onChange={(event) => setObjective(event.target.value)}
              />
            </label>
            <label className="space-y-1 text-sm lg:col-span-2">
              <span className="font-medium">{t("agent.githubRepo")}</span>
              <textarea
                className="input min-h-[88px]"
                value={githubRepoUrl}
                onChange={(event) => setGithubRepoUrl(event.target.value)}
                placeholder={"https://github.com/org/repo-a\nhttps://github.com/org/repo-b"}
              />
              <span className="text-xs text-stone-500">
                {t("agent.githubRepoHint")}
              </span>
            </label>
            <label className="space-y-1 text-sm">
              <span className="font-medium">{t("agent.maxSources")}</span>
              <input
                className="input"
                type="number"
                min={1}
                max={10}
                value={maxSources}
                onChange={(event) => setMaxSources(Number(event.target.value))}
              />
            </label>
            <label className="space-y-1 text-sm">
              <span className="font-medium">{t("agent.maxGithubRepos")}</span>
              <input
                className="input"
                type="number"
                min={0}
                max={3}
                value={maxGithubRepos}
                onChange={(event) =>
                  setMaxGithubRepos(Number(event.target.value))
                }
              />
            </label>
            <button
              type="button"
              className="btn btn-primary w-fit"
              disabled={busy || !objective.trim()}
              onClick={startRun}
            >
              {busy ? t("agent.running") : t("agent.start")}
            </button>
          </div>
        ) : run ? (
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <span className="rounded-full bg-sky-50 px-3 py-1 text-sky-800">
              {t("agent.status")}: {friendlyLabel(t, "labels.agentStatus", run.status)}
            </span>
            <span className="rounded-full bg-stone-100 px-3 py-1 text-stone-700">
              {t("agent.stage")}: {friendlyLabel(t, "labels.agentStage", run.current_stage)}
            </span>
            {!readOnly && run.status === "failed" && (
              <button
                type="button"
                className="btn btn-secondary"
                disabled={busy}
                onClick={() => runUntilCheckpoint(run.id)}
              >
                {busy ? t("agent.running") : t("agent.retry")}
              </button>
            )}
            {!readOnly && ["pending", "running"].includes(run.status) && !busy && (
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => runUntilCheckpoint(run.id)}
              >
                {t("agent.continue")}
              </button>
            )}
          </div>
        ) : null}

        {message && (
          <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-900">
            {message}
          </p>
        )}
        {run?.error && (
          <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-900">
            {run.error}
          </p>
        )}
      </section>

      {run && (
        <section className="card space-y-3">
          <h3 className="font-semibold">{t("agent.progress")}</h3>
          {run.steps.length === 0 ? (
            <p className="text-sm text-stone-500">{t("agent.noSteps")}</p>
          ) : (
            <ol className="space-y-2">
              {run.steps.map((step) => (
                <li
                  key={step.id}
                  className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-stone-200 px-3 py-2 text-sm"
                >
                  <div>
                    <p className="font-medium">
                      {step.sequence}. {friendlyLabel(t, "labels.agentTool", step.tool)}
                    </p>
                    <p className="text-xs text-stone-500">
                      {friendlyLabel(t, "labels.agentStage", step.stage)}
                    </p>
                    {step.error && (
                      <p className="mt-1 text-xs text-red-700">{step.error}</p>
                    )}
                  </div>
                  <span className="rounded-full bg-stone-100 px-2 py-1 text-xs">
                    {friendlyLabel(t, "labels.agentStatus", step.status)}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </section>
      )}

      {run?.status === "awaiting_approval" && (
        <section className="card space-y-4 border-amber-200 bg-amber-50">
          <div>
            <h3 className="font-semibold">{t("agent.approvalTitle")}</h3>
            <p className="mt-1 text-sm text-stone-700">
              {t("agent.approvalDescription")}
            </p>
          </div>
          {worth && (
            <div className="rounded-lg bg-white p-3 text-sm">
              <p className="text-xs uppercase tracking-wide text-stone-500">
                {t("evidenceBoard.worthScoreTitle")}
              </p>
              <p className="mt-1 text-2xl font-bold tabular-nums">
                {worth.score}
                <span className="text-sm font-semibold text-stone-500">/100</span>
              </p>
              <p className="mt-1 font-medium">
                {worth.grade === "STRONG_GO"
                  ? t("evidenceBoard.worthGrade.strongGo")
                  : worth.grade === "WEAK_GO"
                    ? t("evidenceBoard.worthGrade.weakGo")
                    : worth.grade === "WAIT"
                      ? t("evidenceBoard.worthGrade.wait")
                      : t("evidenceBoard.worthGrade.noGo")}
              </p>
              {worth.one_liner && (
                <p className="mt-1 text-stone-600">{worth.one_liner}</p>
              )}
            </div>
          )}
          <label className="block space-y-1 text-sm">
            <span className="font-medium">{t("agent.developmentMode")}</span>
            <select
              className="input"
              value={developmentMode}
              onChange={(e) =>
                setDevelopmentMode(
                  e.target.value === "patch_existing"
                    ? "patch_existing"
                    : "greenfield"
                )
              }
            >
              <option value="greenfield">{t("agent.modeGreenfield")}</option>
              <option value="patch_existing">{t("agent.modePatchExisting")}</option>
            </select>
            <span className="text-xs text-stone-500">
              {t("agent.developmentModeHint")}
            </span>
          </label>
          {recommendation && (
            <div className="rounded-lg bg-white p-3 text-sm">
              <p className="font-semibold">
                {friendlyLabel(t, "labels.agentDecision", recommendation.decision)}
              </p>
              <p className="mt-1 text-stone-600">{recommendation.rationale}</p>
              {recommendation.decision === "COLLECT_MORE_EVIDENCE" && (
                <p className="mt-2 rounded-md bg-amber-100 px-2 py-1 text-xs text-amber-950">
                  {t("agent.weakEvidenceContinue")}
                </p>
              )}
            </div>
          )}
          {summary?.summary && (
            <p className="text-sm text-stone-700">{summary.summary}</p>
          )}
          {!readOnly && <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy}
              onClick={() => decide(true)}
            >
              {approveLabel()}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busy}
              onClick={() => decide(false)}
            >
              {t("agent.reject")}
            </button>
          </div>}
        </section>
      )}

      {run?.status === "completed" && (
        <section className="card space-y-3 border-teal-200 bg-teal-50">
          <h3 className="font-semibold">{t("agent.completedTitle")}</h3>
          <p className="text-sm text-stone-700">
            {actionPlan?.allows_prd
              ? actionPlan.allows_prompt
                ? t("agent.completedDescStrong")
                : t("agent.completedDescWeakGo")
              : t("agent.completedDescWait")}
          </p>
          {actionPlan?.markdown && (
            <div className="space-y-2 rounded-lg bg-white p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-semibold">{t("agent.actionPlanTitle")}</p>
                <button
                  type="button"
                  className="btn btn-secondary text-xs"
                  onClick={() => {
                    void navigator.clipboard.writeText(
                      String(actionPlan.markdown ?? "")
                    );
                    setMessage(t("agent.actionPlanCopied"));
                  }}
                >
                  {t("common.copy")}
                </button>
              </div>
              <pre className="max-h-64 overflow-auto whitespace-pre-wrap text-xs text-stone-800">
                {actionPlan.markdown}
              </pre>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
