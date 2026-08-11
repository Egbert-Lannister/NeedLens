"use client";

import { useCallback, useEffect, useState } from "react";
import { useLocale } from "@/components/locale-provider";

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
  status: string;
  current_stage: string;
  objective: string;
  server_advance?: boolean;
  last_server_tick_at?: string | null;
  result: {
    summary?: { summary?: string; demand_strength?: string };
    recommendation?: { decision?: string; rationale?: string };
  } | null;
  error: string | null;
  steps: AgentStep[];
};

export function ValidationAgentPanel({
  projectId,
  projectTitle,
}: {
  projectId: string;
  projectTitle: string;
}) {
  const { t } = useLocale();
  const [run, setRun] = useState<AgentRun | null>(null);
  const [objective, setObjective] = useState(
    t("agent.defaultObjective", { title: projectTitle })
  );
  const [githubRepoUrl, setGithubRepoUrl] = useState("");
  const [maxSources, setMaxSources] = useState(6);
  const [maxGithubRepos, setMaxGithubRepos] = useState(2);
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
    setRun(Array.isArray(data.runs) ? data.runs[0] ?? null : null);
  }, [projectId, t]);

  useEffect(() => {
    loadRuns();
  }, [loadRuns]);

  // Keep UI in sync when the server queue advances a run after the tab is closed/reopened.
  useEffect(() => {
    if (!run || !["pending", "running"].includes(run.status)) return;
    const timer = setInterval(() => {
      void loadRuns();
    }, 3000);
    return () => clearInterval(timer);
  }, [run?.id, run?.status, loadRuns]);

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
        body: JSON.stringify({ approved }),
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
  const canStartNew = !run || ["completed", "paused"].includes(run.status);

  return (
    <div className="space-y-4">
      <section className="card space-y-4">
        <div>
          <h2 className="text-lg font-semibold">{t("agent.title")}</h2>
          <p className="mt-1 text-sm text-stone-600">{t("agent.description")}</p>
          <p className="mt-2 rounded-lg bg-teal-50 px-3 py-2 text-xs text-teal-900">
            {t("agent.serverAdvanceHint")}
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
        ) : (
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <span className="rounded-full bg-sky-50 px-3 py-1 text-sky-800">
              {t("agent.status")}: {run.status}
            </span>
            <span className="rounded-full bg-stone-100 px-3 py-1 text-stone-700">
              {t("agent.stage")}: {run.current_stage}
            </span>
            {run.status === "failed" && (
              <button
                type="button"
                className="btn btn-secondary"
                disabled={busy}
                onClick={() => runUntilCheckpoint(run.id)}
              >
                {busy ? t("agent.running") : t("agent.retry")}
              </button>
            )}
            {["pending", "running"].includes(run.status) && !busy && (
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => runUntilCheckpoint(run.id)}
              >
                {t("agent.continue")}
              </button>
            )}
          </div>
        )}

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
                      {step.sequence}. {step.tool}
                    </p>
                    <p className="text-xs text-stone-500">{step.stage}</p>
                    {step.error && (
                      <p className="mt-1 text-xs text-red-700">{step.error}</p>
                    )}
                  </div>
                  <span className="rounded-full bg-stone-100 px-2 py-1 text-xs">
                    {step.status}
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
          {recommendation && (
            <div className="rounded-lg bg-white p-3 text-sm">
              <p className="font-semibold">{recommendation.decision}</p>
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
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy}
              onClick={() => decide(true)}
            >
              {recommendation?.decision === "COLLECT_MORE_EVIDENCE"
                ? t("agent.approveWeak")
                : t("agent.approve")}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busy}
              onClick={() => decide(false)}
            >
              {t("agent.reject")}
            </button>
          </div>
        </section>
      )}

      {run?.status === "completed" && (
        <section className="card space-y-2 border-teal-200 bg-teal-50">
          <h3 className="font-semibold">{t("agent.completedTitle")}</h3>
          <p className="text-sm text-stone-700">{t("agent.completedDesc")}</p>
        </section>
      )}
    </div>
  );
}
