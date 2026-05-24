"use client";

import { useEffect, useState } from "react";

type EvidenceSignal = {
  type: string;
  label: string;
  evidence_count: number;
  strength: "low" | "medium" | "medium_high" | "high";
  summary: string;
  confidence?: string;
  main_evidence?: string[];
};

type AiSummary = {
  demand_strength?: "low" | "medium" | "medium_high" | "high";
  main_evidence?: string[];
  risks?: string[];
  conflicts?: string[];
  recommended_next_steps?: string[];
  mvp_implications?: string[];
  summary?: string;
};

type EvidenceBoard = {
  signals: EvidenceSignal[];
  main_evidence: string[];
  risks: string[];
  next_steps: string[];
  ai_summary?: AiSummary | null;
};

const strengthClass: Record<EvidenceSignal["strength"], string> = {
  low: "bg-stone-100 text-stone-700",
  medium: "bg-sky-50 text-sky-800",
  medium_high: "bg-amber-50 text-amber-800",
  high: "bg-teal-50 text-teal-800",
};

function ListBlock({ title, items, empty }: { title: string; items?: string[]; empty: string }) {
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
  const [board, setBoard] = useState<EvidenceBoard | null>(null);
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(false);

  async function loadBoard() {
    const res = await fetch(`/api/projects/${projectId}/evidence-board`);
    const data = await res.json();
    if (!res.ok) {
      setMessage(data.error ?? "Evidence board failed to load");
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
      setMessage(data.error ?? "Summary failed");
      return;
    }
    setBoard((prev) => (prev ? { ...prev, ai_summary: data.summary } : prev));
    setMessage("AI evidence summary generated.");
  }

  useEffect(() => {
    loadBoard();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  if (!board) {
    return <p className="text-sm text-stone-500">{message || "Loading evidence board..."}</p>;
  }

  const hasOnlyEmptySurveySignal =
    board.signals.length === 1 &&
    board.signals[0]?.type === "survey" &&
    board.signals[0]?.evidence_count === 0;

  return (
    <div className="space-y-4">
      {message && (
        <p className="rounded-lg bg-teal-50 px-3 py-2 text-sm text-teal-900">{message}</p>
      )}

      <div className="flex justify-end">
        <button type="button" className="btn btn-primary" disabled={loading} onClick={summarize}>
          {loading ? "Generating..." : "Generate overall judgment"}
        </button>
      </div>

      {hasOnlyEmptySurveySignal && !board.ai_summary && (
        <div className="card">
          <h3 className="font-semibold">No evidence collected yet</h3>
          <p className="mt-2 text-sm text-stone-600">
            Collect survey responses or import public comments before relying on the evidence board.
          </p>
        </div>
      )}

      {board.ai_summary && (
        <div className="card space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-xs uppercase tracking-wide text-stone-500">AI summary</p>
              <h3 className="font-semibold">Overall demand judgment</h3>
            </div>
            <span className="rounded-full bg-teal-50 px-3 py-1 text-xs font-medium text-teal-800">
              {board.ai_summary.demand_strength ?? "medium"}
            </span>
          </div>
          <p className="text-sm text-stone-700">{board.ai_summary.summary}</p>
          <div className="grid gap-4 lg:grid-cols-3">
            <ListBlock title="Main evidence" items={board.ai_summary.main_evidence} empty="No main evidence" />
            <ListBlock title="Risks" items={board.ai_summary.risks} empty="No risks" />
            <ListBlock title="Conflicts" items={board.ai_summary.conflicts} empty="No conflicts" />
            <ListBlock title="MVP implications" items={board.ai_summary.mvp_implications} empty="No MVP implications" />
            <ListBlock title="Next steps" items={board.ai_summary.recommended_next_steps} empty="No next steps" />
          </div>
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        {board.signals.map((signal) => (
          <article key={`${signal.type}-${signal.label}`} className="card space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs uppercase tracking-wide text-stone-500">{signal.type}</p>
                <h3 className="font-semibold">{signal.label}</h3>
              </div>
              <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${strengthClass[signal.strength]}`}>
                {signal.strength}
              </span>
            </div>
            <p className="text-sm text-stone-700">{signal.summary}</p>
            <div className="flex flex-wrap gap-2 text-xs text-stone-500">
              <span>evidence_count: {signal.evidence_count}</span>
              {signal.confidence && <span>confidence: {signal.confidence}</span>}
            </div>
            {signal.main_evidence && signal.main_evidence.length > 0 && (
              <ul className="list-disc space-y-1 pl-5 text-xs text-stone-600">
                {signal.main_evidence.slice(0, 4).map((item, index) => (
                  <li key={index}>{item}</li>
                ))}
              </ul>
            )}
          </article>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <ListBlock title="Current main evidence" items={board.main_evidence} empty="No evidence yet" />
        <ListBlock title="Current risks" items={board.risks} empty="No obvious risks yet" />
        <ListBlock title="Current next steps" items={board.next_steps} empty="No next steps yet" />
      </div>
    </div>
  );
}
