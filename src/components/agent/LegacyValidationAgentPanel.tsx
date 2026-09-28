"use client";

import { useCallback, useEffect, useState } from "react";
import { useLocale } from "@/components/locale-provider";
import { friendlyLabel } from "@/lib/ui/labels";

type AgentStep = {
  id: string;
  sequence: number;
  stage: string;
  tool: string;
  status: string;
  error: string | null;
  retry_count: number;
};

type AgentRun = {
  id: string;
  engine_version?: number;
  status: string;
  current_stage: string;
  objective: string;
  server_advance?: boolean;
  last_server_tick_at?: string | null;
    result: {
      summary?: { summary?: string; demand_strength?: string };
      worth_score?: {
        score: number;
        grade: "STRONG_GO" | "WEAK_GO" | "WAIT" | "NO_GO";
        one_liner?: string;
        breakdown?: Array<{
          key: string;
          points: number;
          max: number;
          note: string;
        }>;
      };
      action_plan?: {
        markdown?: string;
        grade?: string;
        score?: number;
        allows_prd?: boolean;
        allows_prompt?: boolean;
      };
      recommendation?: {
        decision?: string;
        rationale?: string;
        worth_score?: {
          score: number;
          grade: "STRONG_GO" | "WEAK_GO" | "WAIT" | "NO_GO";
          one_liner?: string;
        };
      };
    } | null;
  error: string | null;
  steps: AgentStep[];
};

export function LegacyValidationAgentPanel({
  projectId,
  projectTitle,
  defaultDevelopmentMode = "greenfield",
  selectedRunId,
  readOnly = true,
}: {
  projectId: string;
  projectTitle: string;
  defaultDevelopmentMode?: "greenfield" | "patch_existing";
  selectedRunId?: string;
  readOnly?: boolean;
}) {
  const { t } = useLocale();
  const [run, setRun] = useState<AgentRun | null>(null);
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
    const res = await fetch(`/api/projects/${projectId}/agent/runs`, {
      cache: "no-store",
    });
    const data = await res.json();
    if (!res.ok) {
      setMessage(data.error ?? t("agent.loadFailed"));
      return;
    }
    const legacyRuns: AgentRun[] = Array.isArray(data.runs) ? data.runs.filter((item: AgentRun) => item.engine_version !== 2) : [];
    setRun(legacyRuns.find(item => item.id === selectedRunId) ?? legacyRuns[0] ?? null);
  }, [projectId, selectedRunId, t]);

  useEffect(() => {
    loadRuns();
  }, [loadRuns]);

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

  async function runUntilCheckpoint(runId: string) {
    setBusy(true);
    setMessage(t("agent.serverAdvanceHint"));
    for (let index = 0; index < 24; index += 1) {
      const res = await fetch(
        `/api/projects/${projectId}/agent/runs/${runId}/advance`,
        { method: "POST" }
      );
      const data = await res.json();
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
      const next = data.run as AgentRun;
      setRun(next);
      if (
        ["failed", "awaiting_approval", "completed", "paused"].includes(
          next.status
        )
      ) {
        break;
      }
    }
    setBusy(false);
  }

  async function startRun() {
    setBusy(true);
    setMessage("");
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
    if (!res.ok) {
      setBusy(false);
      setMessage(data.error ?? t("agent.startFailed"));
      if (data.run_id) await loadRuns();
      return;
    }
    const created = data.run as AgentRun;
    setRun(created);
    setBusy(false);
    await runUntilCheckpoint(created.id);
  }

  async function decide(approved: boolean) {
    if (!run) return;
    setBusy(true);
    setMessage("");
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
    if (!res.ok) {
      setBusy(false);
      setMessage(data.error ?? t("agent.approvalFailed"));
      return;
    }
    setRun(data.run);
    setBusy(false);
    if (approved) await runUntilCheckpoint(run.id);
  }

  const recommendation = run?.result?.recommendation;
  const summary = run?.result?.summary;
  const worth =
    run?.result?.worth_score ?? run?.result?.recommendation?.worth_score ?? null;
  const actionPlan = run?.result?.action_plan;
  const canStartNew = !readOnly && (!run || ["completed", "paused"].includes(run.status));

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
