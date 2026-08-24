"use client";

import { useEffect, useMemo, useState } from "react";
import { useLocale } from "@/components/locale-provider";
import { friendlyLabel } from "@/lib/ui/labels";

const SOURCE_TYPES = [
  "public_comment",
  "competitor_review",
  "community",
  "app_store",
  "google_play",
  "xiaohongshu",
  "zhihu",
  "g2",
  "capterra",
  "chromestore",
  "indiehackers",
  "twitter",
  "linkedin",
  "github",
  "reddit",
  "other",
];

const TARGET_FIELDS = [
  "content",
  "author",
  "rating",
  "url",
  "publishedAt",
  "competitorName",
] as const;

type TargetField = (typeof TARGET_FIELDS)[number];

type Source = {
  id: string;
  type: string;
  name: string;
  _count?: { publicComments: number };
  validationInsights?: {
    id: string;
    content: string;
    summary?: string | null;
    confidence?: string | null;
  }[];
};

type Analysis = {
  pain_points?: unknown[];
  feature_requests?: unknown[];
  switching_signals?: unknown[];
  pricing_objections?: unknown[];
  mvp_opportunities?: unknown[];
  low_priority_noise?: unknown[];
  summary?: string;
  confidence?: string;
  next_steps?: string[];
};

type ImportPreview = {
  draft_id: string;
  headers: string[];
  preview_rows: Record<string, unknown>[];
  guessed_mapping: Partial<Record<TargetField, string>>;
  total_rows: number;
};

function renderList(items: unknown[] | undefined, empty: string) {
  if (!items || items.length === 0) {
    return <p className="text-sm text-stone-500">{empty}</p>;
  }
  return (
    <ul className="list-disc space-y-1 pl-5 text-sm text-stone-700">
      {items.slice(0, 8).map((item, index) => (
        <li key={index}>{typeof item === "string" ? item : JSON.stringify(item)}</li>
      ))}
    </ul>
  );
}

export function PublicSignalPanel({ projectId }: { projectId: string }) {
  const { t } = useLocale();
  const [sources, setSources] = useState<Source[]>([]);
  const [sourceType, setSourceType] = useState("public_comment");
  const [sourceName, setSourceName] = useState("");
  const [commentsText, setCommentsText] = useState("");
  const [selectedSourceId, setSelectedSourceId] = useState("");
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [importPreview, setImportPreview] = useState<ImportPreview | null>(null);
  const [mapping, setMapping] = useState<Partial<Record<TargetField, string>>>({});
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState("");

  const selectedSource = useMemo(
    () => sources.find((source) => source.id === selectedSourceId) ?? sources[0],
    [selectedSourceId, sources]
  );

  async function loadSources() {
    const res = await fetch(`/api/projects/${projectId}/public-signals`);
    const data = await res.json();
    if (res.ok) {
      setSources(data.sources ?? []);
      if (!selectedSourceId && data.sources?.[0]) {
        setSelectedSourceId(data.sources[0].id);
      }
    }
  }

  useEffect(() => {
    loadSources();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  useEffect(() => {
    const latest = selectedSource?.validationInsights?.[0];
    if (!latest?.content) {
      setAnalysis(null);
      return;
    }
    try {
      setAnalysis(JSON.parse(latest.content));
    } catch {
      setAnalysis({ summary: latest.summary ?? t("publicSignals.parseFailed") });
    }
  }, [selectedSource, t]);

  async function savePastedComments() {
    if (!sourceName.trim()) {
      setMessage(t("publicSignals.nameRequired"));
      return;
    }
    if (!commentsText.trim()) {
      setMessage(t("publicSignals.pasteRequired"));
      return;
    }
    setLoading("save");
    setMessage("");
    const res = await fetch(`/api/projects/${projectId}/public-signals`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        source_type: sourceType,
        source_name: sourceName,
        text: commentsText,
      }),
    });
    const data = await res.json();
    setLoading("");
    if (!res.ok) {
      setMessage(data.error ?? t("publicSignals.saveFailed"));
      return;
    }
    setMessage(t("publicSignals.savedCount", { count: data.imported }));
    setCommentsText("");
    setSelectedSourceId(data.source_id);
    await loadSources();
  }

  async function previewFile(file: File) {
    if (!sourceName.trim()) {
      setMessage(t("publicSignals.previewNameRequired"));
      return;
    }
    setLoading("preview");
    setMessage("");
    const form = new FormData();
    form.append("file", file);
    form.append("source_type", sourceType);
    form.append("source_name", sourceName);
    const res = await fetch(`/api/projects/${projectId}/public-signals/import/preview`, {
      method: "POST",
      body: form,
    });
    const data = await res.json();
    setLoading("");
    if (!res.ok) {
      setMessage(data.error ?? t("publicSignals.previewFailed"));
      return;
    }
    setImportPreview(data);
    setMapping(data.guessed_mapping ?? {});
    setMessage(t("publicSignals.previewLoaded", { count: data.total_rows }));
  }

  async function confirmImport() {
    if (!importPreview) return;
    if (!mapping.content) {
      setMessage(t("publicSignals.mapContent"));
      return;
    }
    setLoading("confirm");
    setMessage("");
    const res = await fetch(`/api/projects/${projectId}/public-signals/import/confirm`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ draft_id: importPreview.draft_id, mapping }),
    });
    const data = await res.json();
    setLoading("");
    if (!res.ok) {
      setMessage(data.error ?? t("publicSignals.importFailed"));
      return;
    }
    setMessage(t("publicSignals.importedCount", { count: data.imported }));
    setImportPreview(null);
    setSelectedSourceId(data.source_id);
    await loadSources();
  }

  async function runAnalysis() {
    if (!selectedSource) {
      setMessage(t("publicSignals.analyzeNeedSource"));
      return;
    }
    setLoading("analyze");
    setMessage("");
    const res = await fetch(`/api/projects/${projectId}/public-signals/analyze`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ source_id: selectedSource.id }),
    });
    const data = await res.json();
    setLoading("");
    if (!res.ok) {
      setMessage(data.error ?? t("publicSignals.analyzeFailed"));
      return;
    }
    setAnalysis(data.analysis);
    setMessage(t("publicSignals.analyzeDone"));
    await loadSources();
  }

  return (
    <div className="space-y-4">
      {message && (
        <p className="rounded-lg bg-teal-50 px-3 py-2 text-sm text-teal-900">{message}</p>
      )}

      <div className="card space-y-3">
        <div className="grid gap-3 md:grid-cols-2">
          <label className="space-y-1 text-sm">
            <span className="font-medium">{t("publicSignals.sourceType")}</span>
            <select className="input" value={sourceType} onChange={(e) => setSourceType(e.target.value)}>
              {SOURCE_TYPES.map((type) => (
                <option key={type} value={type}>
                  {friendlyLabel(t, "labels.sourceType", type)}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-sm">
            <span className="font-medium">{t("publicSignals.sourceName")}</span>
            <input
              className="input"
              value={sourceName}
              onChange={(e) => setSourceName(e.target.value)}
              placeholder={t("publicSignals.sourceNamePlaceholder")}
            />
          </label>
        </div>

        <label className="space-y-1 text-sm">
          <span className="font-medium">{t("publicSignals.pasteComments")}</span>
          <textarea
            className="input min-h-[150px]"
            value={commentsText}
            onChange={(e) => setCommentsText(e.target.value)}
            placeholder={t("publicSignals.pastePlaceholder")}
          />
        </label>

        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="btn btn-primary" disabled={!!loading} onClick={savePastedComments}>
            {loading === "save" ? t("publicSignals.saving") : t("publicSignals.savePasted")}
          </button>
          <label className="btn btn-secondary cursor-pointer">
            {t("publicSignals.previewCsv")}
            <input
              type="file"
              accept=".csv,.xlsx,.xls"
              className="hidden"
              onChange={(e) => e.target.files?.[0] && previewFile(e.target.files[0])}
            />
          </label>
        </div>
      </div>

      {importPreview && (
        <div className="card space-y-4">
          <div>
            <h3 className="font-semibold">{t("publicSignals.importPreview")}</h3>
            <p className="text-sm text-stone-500">
              {t("publicSignals.importPreviewHint", { count: importPreview.total_rows })}
            </p>
          </div>

          <div className="grid gap-3 md:grid-cols-3">
            {TARGET_FIELDS.map((field) => (
              <label key={field} className="space-y-1 text-sm">
                <span className="font-medium">
                  {friendlyLabel(t, "labels.targetField", field)}
                  {field === "content" ? " *" : ""}
                </span>
                <select
                  className="input"
                  value={mapping[field] ?? ""}
                  onChange={(e) => setMapping((prev) => ({ ...prev, [field]: e.target.value || undefined }))}
                >
                  <option value="">{t("publicSignals.notMapped")}</option>
                  {importPreview.headers.map((header) => (
                    <option key={header} value={header}>
                      {header}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>

          <div className="overflow-auto rounded border border-stone-200">
            <table className="min-w-full text-left text-xs">
              <thead className="bg-stone-50">
                <tr>
                  {importPreview.headers.map((header) => (
                    <th key={header} className="px-3 py-2 font-medium">
                      {header}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {importPreview.preview_rows.slice(0, 8).map((row, index) => (
                  <tr key={index} className="border-t border-stone-100">
                    {importPreview.headers.map((header) => (
                      <td key={header} className="max-w-[240px] truncate px-3 py-2">
                        {String(row[header] ?? "")}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <button type="button" className="btn btn-primary" disabled={!!loading || !mapping.content} onClick={confirmImport}>
            {loading === "confirm" ? t("publicSignals.importing") : t("publicSignals.confirmImport")}
          </button>
        </div>
      )}

      <div className="card space-y-3">
        <div className="flex flex-wrap items-end gap-3">
          <label className="min-w-[260px] flex-1 space-y-1 text-sm">
            <span className="font-medium">{t("publicSignals.savedSources")}</span>
            <select className="input" value={selectedSourceId} onChange={(e) => setSelectedSourceId(e.target.value)}>
              {sources.map((source) => (
                <option key={source.id} value={source.id}>
                  {source.name} / {friendlyLabel(t, "labels.sourceType", source.type)} /{" "}
                  {t("publicSignals.commentsCount", {
                    count: source._count?.publicComments ?? 0,
                  })}
                </option>
              ))}
            </select>
          </label>
          <button type="button" className="btn btn-primary" disabled={!!loading || !selectedSource} onClick={runAnalysis}>
            {loading === "analyze" ? t("publicSignals.analyzing") : t("publicSignals.analyze")}
          </button>
        </div>
      </div>

      {analysis && (
        <div className="card space-y-5">
          <div>
            <h3 className="font-semibold">{t("publicSignals.summary")}</h3>
            <p className="mt-1 text-sm text-stone-700">{analysis.summary}</p>
            <p className="mt-1 text-xs text-stone-500">
              {t("publicSignals.confidence", { value: analysis.confidence ?? "low" })}
            </p>
          </div>
          <section>
            <h3 className="font-semibold">{t("publicSignals.painPoints")}</h3>
            {renderList(analysis.pain_points, t("publicSignals.emptyList"))}
          </section>
          <section>
            <h3 className="font-semibold">{t("publicSignals.featureRequests")}</h3>
            {renderList(analysis.feature_requests, t("publicSignals.emptyList"))}
          </section>
          <section>
            <h3 className="font-semibold">{t("publicSignals.switchingSignals")}</h3>
            {renderList(analysis.switching_signals, t("publicSignals.emptyList"))}
          </section>
          <section>
            <h3 className="font-semibold">{t("publicSignals.pricingObjections")}</h3>
            {renderList(analysis.pricing_objections, t("publicSignals.emptyList"))}
          </section>
          <section>
            <h3 className="font-semibold">{t("publicSignals.mvpOpportunities")}</h3>
            {renderList(analysis.mvp_opportunities, t("publicSignals.emptyList"))}
          </section>
          <section>
            <h3 className="font-semibold">{t("publicSignals.lowPriorityNoise")}</h3>
            {renderList(analysis.low_priority_noise, t("publicSignals.emptyList"))}
          </section>
          <section>
            <h3 className="font-semibold">{t("publicSignals.nextSteps")}</h3>
            {renderList(analysis.next_steps, t("publicSignals.emptyList"))}
          </section>
        </div>
      )}
    </div>
  );
}
