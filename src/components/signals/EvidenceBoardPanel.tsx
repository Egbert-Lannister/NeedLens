"use client";

import { useEffect, useState } from "react";
import { useLocale } from "@/components/locale-provider";

type EvidenceSignal = {
  type: string;
  label: string;
  evidence_count: number;
  strength: "low" | "medium" | "medium_high" | "high";
  summary: string;
  confidence?: string;
  repo_count?: number;
  main_evidence?: string[];
  disclaimer?: string;
  risks?: string[];
};

type AiSummary = {
  demand_strength?: "low" | "medium" | "medium_high" | "high";
  main_evidence?: string[];
  risks?: string[];
  conflicts?: string[];
  recommended_next_steps?: string[];
  mvp_implications?: string[];
  summary?: string;
  worth_score?: WorthScoreView;
};

type WorthScoreView = {
  score: number;
  grade: "STRONG_GO" | "WEAK_GO" | "WAIT" | "NO_GO";
  caps_applied?: string[];
  breakdown?: Array<{
    key: string;
    points: number;
    max: number;
    note: string;
  }>;
  one_liner?: string;
  decision?: string;
};

type BiasWarning = {
  id: string;
  severity: "high" | "medium";
};

type EvidenceBoard = {
  signals: EvidenceSignal[];
  main_evidence: string[];
  risks: string[];
  next_steps: string[];
  ai_summary?: AiSummary | null;
  bias_warnings?: BiasWarning[];
  worth_score?: WorthScoreView | null;
  action_plan?: {
    markdown?: string;
    grade?: string;
    score?: number;
    allows_prd?: boolean;
    allows_prompt?: boolean;
  } | null;
  workarounds?: {
    count: number;
    items: string[];
    empty: boolean;
  };
};

const strengthClass: Record<EvidenceSignal["strength"], string> = {
  low: "bg-stone-100 text-stone-700",
  medium: "bg-sky-50 text-sky-800",
  medium_high: "bg-amber-50 text-amber-800",
  high: "bg-teal-50 text-teal-800",
};

function signalTypeLabel(type: string, t: (key: string) => string) {
  if (type === "search_demand") return t("evidenceBoard.searchDemand");
  if (type === "survey") return t("evidenceBoard.surveyFeedback");
  if (type === "extracted_content") return t("evidenceBoard.extractedContent");
  if (type === "github_issues") return t("evidenceBoard.githubIssues");
  if (type === "alternative_signals") return t("evidenceBoard.alternativeSignals");
  return type;
}

function signalQualityHint(
  signal: EvidenceSignal,
  t: (key: string) => string
) {
  const { type } = signal;
  if (type === "search_demand") return t("evidenceBoard.qualityHint.searchDemand");
  if (type === "extracted_content") return t("evidenceBoard.qualityHint.extractedContent");
  if (type === "github_issues" && signal.repo_count === 1) {
    return t("evidenceBoard.qualityHint.githubSingleRepo");
  }
  if (type === "github_issues") return t("evidenceBoard.qualityHint.githubIssues");
  if (type === "alternative_signals") return t("evidenceBoard.qualityHint.alternativeSignals");
  return null;
}

function signalRoleLabel(signal: EvidenceSignal, t: (key: string) => string) {
  if (signal.type === "search_demand") return t("evidenceBoard.signalRole.searchDemand");
  if (signal.type === "extracted_content") {
    return t("evidenceBoard.signalRole.extractedContent");
  }
  if (signal.type === "github_issues" && (signal.repo_count ?? 0) > 1) {
    return t("evidenceBoard.signalRole.githubMultiRepo");
  }
  if (signal.type === "github_issues") {
    return t("evidenceBoard.signalRole.githubSingleRepo");
  }
  if (signal.type === "alternative_signals") {
    return t("evidenceBoard.signalRole.alternativeSignals");
  }
  if (signal.type === "survey") return t("evidenceBoard.signalRole.survey");
  return null;
}

function gradeClass(grade: WorthScoreView["grade"]) {
  if (grade === "STRONG_GO") return "bg-teal-50 text-teal-900 border-teal-200";
  if (grade === "WEAK_GO") return "bg-sky-50 text-sky-900 border-sky-200";
  if (grade === "WAIT") return "bg-amber-50 text-amber-950 border-amber-200";
  return "bg-stone-100 text-stone-800 border-stone-200";
}

function gradeLabel(grade: WorthScoreView["grade"], t: (key: string) => string) {
  if (grade === "STRONG_GO") return t("evidenceBoard.worthGrade.strongGo");
  if (grade === "WEAK_GO") return t("evidenceBoard.worthGrade.weakGo");
  if (grade === "WAIT") return t("evidenceBoard.worthGrade.wait");
  return t("evidenceBoard.worthGrade.noGo");
}

function breakdownLabel(key: string, t: (key: string) => string) {
  if (key === "coverage") return t("evidenceBoard.worthBreakdown.coverage");
  if (key === "volume") return t("evidenceBoard.worthBreakdown.volume");
  if (key === "demand") return t("evidenceBoard.worthBreakdown.demand");
  if (key === "corroboration") return t("evidenceBoard.worthBreakdown.corroboration");
  if (key === "penalties") return t("evidenceBoard.worthBreakdown.penalties");
  return key;
}

function biasCopy(id: string, t: (key: string) => string) {
  if (id === "empty_evidence") return t("evidenceBoard.bias.emptyEvidence");
  if (id === "single_repo") return t("evidenceBoard.bias.singleRepo");
  if (id === "no_alternatives") return t("evidenceBoard.bias.noAlternatives");
  return id;
}

function ListBlock({
  title,
  items,
  empty,
}: {
  title: string;
  items?: string[];
  empty: string;
}) {
  const safeItems = items ?? [];
  return (
    <section className="card">
      <h3 className="font-semibold">{title}</h3>
      {safeItems.length === 0 ? (
        <p className="mt-2 text-sm text-stone-500">{empty}</p>
      ) : (
        <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-stone-700">
          {safeItems.map((item, index) => (
            <li key={index}>{item}</li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function EvidenceBoardPanel({ projectId }: { projectId: string }) {
  const { t } = useLocale();
  const [board, setBoard] = useState<EvidenceBoard | null>(null);
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(false);

  async function loadBoard() {
    const res = await fetch(`/api/projects/${projectId}/evidence-board`);
    const data = await res.json();
    if (!res.ok) {
      setMessage(data.error ?? t("evidenceBoard.loadFailed"));
      return;
    }
    setBoard(data);
  }

  async function summarize() {
    setLoading(true);
    setMessage("");
    const res = await fetch(`/api/projects/${projectId}/evidence-board/summarize`, {
      method: "POST",
    });
    const data = await res.json();
    setLoading(false);
    if (!res.ok) {
      setMessage(data.error ?? t("evidenceBoard.summaryFailed"));
      return;
    }
    setBoard((prev) =>
      prev
        ? {
            ...prev,
            ai_summary: data.summary,
            worth_score: data.worth_score ?? data.summary?.worth_score ?? prev.worth_score,
            action_plan: data.action_plan ?? prev.action_plan,
          }
        : prev
    );
    setMessage(t("evidenceBoard.summaryGenerated"));
  }

  useEffect(() => {
    loadBoard();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  if (!board) {
    return <p className="text-sm text-stone-500">{message || t("evidenceBoard.loading")}</p>;
  }

  const hasOnlyEmptySurveySignal =
    board.signals.length === 1 &&
    board.signals[0]?.type === "survey" &&
    board.signals[0]?.evidence_count === 0;

  const biasWarnings = board.bias_warnings ?? [];
  const workarounds = board.workarounds;
  const githubSignal = board.signals.find((s) => s.type === "github_issues");
  const worth =
    board.worth_score ??
    board.ai_summary?.worth_score ??
    null;

  return (
    <div className="space-y-4">
      {message && (
        <p className="rounded-lg bg-teal-50 px-3 py-2 text-sm text-teal-900">{message}</p>
      )}

      {worth && (
        <section
          className={`rounded-xl border px-4 py-4 ${gradeClass(worth.grade)}`}
        >
          <p className="text-xs font-semibold uppercase tracking-wide opacity-80">
            {t("evidenceBoard.worthScoreTitle")}
          </p>
          <div className="mt-2 flex flex-wrap items-end gap-4">
            <p className="text-4xl font-bold tabular-nums">
              {worth.score}
              <span className="text-lg font-semibold opacity-70">/100</span>
            </p>
            <div>
              <p className="text-sm font-semibold">{gradeLabel(worth.grade, t)}</p>
              <p className="mt-1 text-sm opacity-90">
                {worth.one_liner || t(`evidenceBoard.worthOneLiner.${worth.grade}`)}
              </p>
            </div>
          </div>
          {worth.breakdown && worth.breakdown.length > 0 && (
            <details className="mt-3">
              <summary className="cursor-pointer text-xs font-medium">
                {t("evidenceBoard.worthBreakdownTitle")}
              </summary>
              <ul className="mt-2 space-y-1 text-xs opacity-90">
                {worth.breakdown.map((item) => (
                  <li key={item.key}>
                    <span className="font-medium">
                      {breakdownLabel(item.key, t)}: {item.points}
                      {item.max > 0 ? `/${item.max}` : ""}
                    </span>
                    <span className="opacity-80"> — {item.note}</span>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </section>
      )}

      {board.action_plan?.markdown && (
        <section className="card space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-semibold">{t("evidenceBoard.actionPlanTitle")}</h3>
            <button
              type="button"
              className="btn btn-secondary text-xs"
              onClick={() => {
                void navigator.clipboard.writeText(
                  String(board.action_plan?.markdown ?? "")
                );
                setMessage(t("evidenceBoard.actionPlanCopied"));
              }}
            >
              {t("common.copy")}
            </button>
          </div>
          <pre className="max-h-80 overflow-auto whitespace-pre-wrap rounded-lg bg-stone-50 p-3 text-xs text-stone-800">
            {board.action_plan.markdown}
          </pre>
        </section>
      )}

      {biasWarnings.length > 0 && (
        <div className="space-y-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-amber-900">
            {t("evidenceBoard.bias.title")}
          </p>
          {biasWarnings.map((warning) => (
            <p key={warning.id} className="text-sm text-amber-950">
              {biasCopy(warning.id, t)}
            </p>
          ))}
          {(githubSignal?.repo_count === 1 ||
            biasWarnings.some((w) => w.id === "single_repo" || w.id === "empty_evidence")) && (
            <p className="text-sm font-medium text-amber-950">
              {t("evidenceBoard.bias.addAnotherRepo")}
            </p>
          )}
        </div>
      )}

      <div className="flex justify-end">
        <button type="button" className="btn btn-primary" disabled={loading} onClick={summarize}>
          {loading ? t("evidenceBoard.generatingSummary") : t("evidenceBoard.generateSummary")}
        </button>
      </div>

      {hasOnlyEmptySurveySignal && !board.ai_summary && (
        <div className="card">
          <h3 className="font-semibold">{t("evidenceBoard.noEvidenceTitle")}</h3>
          <p className="mt-2 text-sm text-stone-600">{t("evidenceBoard.noEvidenceDesc")}</p>
        </div>
      )}

      {board.ai_summary && (
        <div className="card space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-xs uppercase tracking-wide text-stone-500">
                {t("evidenceBoard.aiSummary")}
              </p>
              <h3 className="font-semibold">{t("evidenceBoard.overallJudgment")}</h3>
            </div>
            <span className="rounded-full bg-teal-50 px-3 py-1 text-xs font-medium text-teal-800">
              {t("evidenceBoard.demandStrength")}: {board.ai_summary.demand_strength ?? "medium"}
            </span>
          </div>
          <p className="text-sm text-stone-700">{board.ai_summary.summary}</p>
          <div className="grid gap-4 lg:grid-cols-3">
            <ListBlock
              title={t("evidenceBoard.mainEvidence")}
              items={board.ai_summary.main_evidence}
              empty={t("evidenceBoard.noMainEvidence")}
            />
            <ListBlock
              title={t("evidenceBoard.risks")}
              items={board.ai_summary.risks}
              empty={t("evidenceBoard.noRisks")}
            />
            <ListBlock
              title={t("evidenceBoard.conflicts")}
              items={board.ai_summary.conflicts}
              empty={t("evidenceBoard.noConflicts")}
            />
            <ListBlock
              title={t("evidenceBoard.mvpImplications")}
              items={board.ai_summary.mvp_implications}
              empty={t("evidenceBoard.noMvpImplications")}
            />
            <ListBlock
              title={t("evidenceBoard.nextSteps")}
              items={board.ai_summary.recommended_next_steps}
              empty={t("evidenceBoard.noNextSteps")}
            />
          </div>
        </div>
      )}

      <ListBlock
        title={t("evidenceBoard.existingWorkarounds")}
        items={workarounds?.items}
        empty={t("evidenceBoard.noWorkaroundsDetected")}
      />

      <div className="grid gap-4 md:grid-cols-2">
        {board.signals.map((signal) => {
          const qualityHint = signalQualityHint(signal, t);
          const roleLabel = signalRoleLabel(signal, t);
          return (
          <article key={`${signal.type}-${signal.label}`} className="card space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs uppercase tracking-wide text-stone-500">
                  {signalTypeLabel(signal.type, t)}
                </p>
                <h3 className="font-semibold">
                  {signal.type === "search_demand"
                    ? t("evidenceBoard.searchDemand")
                    : signal.type === "extracted_content"
                      ? t("evidenceBoard.extractedContent")
                      : signal.type === "github_issues"
                        ? t("evidenceBoard.githubIssues")
                        : signal.type === "alternative_signals"
                          ? t("evidenceBoard.alternativeSignals")
                          : signal.label}
                </h3>
              </div>
              <span
                className={`rounded-full px-2.5 py-1 text-xs font-medium ${strengthClass[signal.strength]}`}
              >
                {t("evidenceBoard.signalStrength")}: {signal.strength}
              </span>
            </div>
            <p className="text-sm text-stone-700">{signal.summary}</p>
            {roleLabel && (
              <p className="text-xs font-medium text-stone-600">
                {t("evidenceBoard.signalRoleLabel")}: {roleLabel}
              </p>
            )}
            {qualityHint && (
              <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">
                {qualityHint}
              </p>
            )}
            <div className="flex flex-wrap gap-2 text-xs text-stone-500">
              <span>
                {t("evidenceBoard.evidenceCount")}: {signal.evidence_count}
              </span>
              {signal.confidence && (
                <span>
                  {t("evidenceBoard.confidence")}: {signal.confidence}
                </span>
              )}
            </div>
            {signal.main_evidence && signal.main_evidence.length > 0 && (
              <ul className="list-disc space-y-1 pl-5 text-xs text-stone-600">
                {signal.main_evidence.slice(0, 4).map((item, index) => (
                  <li key={index}>{item}</li>
                ))}
              </ul>
            )}
          </article>
          );
        })}
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <ListBlock
          title={t("evidenceBoard.currentMainEvidence")}
          items={board.main_evidence}
          empty={t("evidenceBoard.noEvidenceYet")}
        />
        <ListBlock
          title={t("evidenceBoard.currentRisks")}
          items={board.risks}
          empty={t("evidenceBoard.noObviousRisks")}
        />
        <ListBlock
          title={t("evidenceBoard.currentNextSteps")}
          items={board.next_steps}
          empty={t("evidenceBoard.noNextStepsYet")}
        />
      </div>
    </div>
  );
}
