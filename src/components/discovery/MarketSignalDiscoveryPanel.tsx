"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useLocale } from "@/components/locale-provider";
import type {
  DiscoveryKeywordGroups,
  SearchDemandAnalysis,
  AlternativeSignalAnalysis,
} from "@/lib/discovery/discovery-types";
import { EMPTY_KEYWORD_GROUPS } from "@/lib/discovery/discovery-types";
import {
  SOURCE_CAPABILITIES,
  type SourceCapabilityTier,
} from "@/lib/discovery/source-capability";
import { friendlyLabel, relevanceBand } from "@/lib/ui/labels";

type ProjectSummary = {
  title: string;
  ideaDescription: string;
  targetUsers?: string | null;
  problemStatement?: string | null;
  currentAlternatives?: string | null;
};

type DiscoveredSourceItem = {
  id: string;
  query_id?: string | null;
  title: string;
  url: string;
  snippet?: string | null;
  platform?: string | null;
  source_type: string;
  relevance_score?: number | null;
  selected: boolean;
  extracted?: boolean;
  created_at?: string;
};

type DiscoveryQueryBatch = {
  id: string;
  query: string;
  provider: string;
  status: string;
  source_count: number;
  created_at: string;
};

const KEYWORD_GROUPS: { key: keyof DiscoveryKeywordGroups; labelKey: string }[] = [
  { key: "problem_keywords", labelKey: "problem" },
  { key: "tool_keywords", labelKey: "tool" },
  { key: "alternative_keywords", labelKey: "alternative" },
  { key: "competitor_keywords", labelKey: "competitor" },
  { key: "community_keywords", labelKey: "community" },
  { key: "english_keywords", labelKey: "english" },
];

function normalizeAlternativeAnalysis(value: unknown): AlternativeSignalAnalysis | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Partial<AlternativeSignalAnalysis>;
  return {
    alternative_signals: Array.isArray(record.alternative_signals)
      ? record.alternative_signals
      : [],
    summary: String(record.summary ?? ""),
    risks: Array.isArray(record.risks) ? record.risks.map(String) : [],
    next_steps: Array.isArray(record.next_steps) ? record.next_steps.map(String) : [],
  };
}

function normalizeAnalysis(value: unknown): SearchDemandAnalysis | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Partial<SearchDemandAnalysis>;
  return {
    search_demand_signals: Array.isArray(record.search_demand_signals)
      ? record.search_demand_signals
      : [],
    content_opportunities: Array.isArray(record.content_opportunities)
      ? record.content_opportunities.map(String)
      : [],
    seo_opportunities: Array.isArray(record.seo_opportunities)
      ? record.seo_opportunities.map(String)
      : [],
    summary: String(record.summary ?? ""),
  };
}

export function MarketSignalDiscoveryPanel({
  projectId,
  project,
}: {
  projectId: string;
  project: ProjectSummary;
}) {
  const { t, locale } = useLocale();
  const [keywords, setKeywords] = useState<DiscoveryKeywordGroups>(EMPTY_KEYWORD_GROUPS);
  const [queries, setQueries] = useState<DiscoveryQueryBatch[]>([]);
  const [sources, setSources] = useState<DiscoveredSourceItem[]>([]);
  const [analysis, setAnalysis] = useState<SearchDemandAnalysis | null>(null);
  const [alternativeAnalysis, setAlternativeAnalysis] = useState<AlternativeSignalAnalysis | null>(null);
  const [analysisUpdatedAt, setAnalysisUpdatedAt] = useState<string | null>(null);
  const [collapsedBatches, setCollapsedBatches] = useState<Record<string, boolean>>({});
  const [webSearchConfigured, setWebSearchConfigured] = useState<boolean | null>(null);
  const [webScrapeConfigured, setWebScrapeConfigured] = useState<boolean | null>(null);
  const [webSearchProvider, setWebSearchProvider] = useState<string | null>(null);
  const [webScrapeProvider, setWebScrapeProvider] = useState<string | null>(null);
  const [githubTokenConfigured, setGithubTokenConfigured] = useState<boolean | null>(null);
  const [githubRepoUrl, setGithubRepoUrl] = useState("");
  const [lastGithubImport, setLastGithubImport] = useState<{
    issues: number;
    comments: number;
    skipped: number;
    sourceId: string;
  } | null>(null);
  const [loading, setLoading] = useState("");
  const [message, setMessage] = useState("");
  const [messageKind, setMessageKind] = useState<"info" | "error">("info");
  const [extractFailures, setExtractFailures] = useState<
    { url?: string; reason?: string }[]
  >([]);

  const showMessage = useCallback((text: string, kind: "info" | "error" = "info") => {
    setMessage(text);
    setMessageKind(kind);
  }, []);

  const loadDiscovery = useCallback(async () => {
    const res = await fetch(`/api/projects/${projectId}/discovery`);
    const data = await res.json();
    if (!res.ok) {
      showMessage(data.error ?? t("discovery.requestFailed"), "error");
      return;
    }

    setQueries(Array.isArray(data.queries) ? data.queries : []);
    setSources(Array.isArray(data.sources) ? data.sources : []);
    setAnalysis(normalizeAnalysis(data.analysis));
    setAnalysisUpdatedAt(data.analysis_updated_at ?? null);
    setAlternativeAnalysis(normalizeAlternativeAnalysis(data.alternative_analysis));
    if (data.providers) {
      setWebSearchConfigured(
        Boolean(
          data.providers.web_search_configured ?? data.providers.tavily_configured
        )
      );
      setWebScrapeConfigured(
        Boolean(
          data.providers.web_scrape_configured ?? data.providers.firecrawl_configured
        )
      );
      setWebSearchProvider(
        data.providers.web_search_provider
          ? String(data.providers.web_search_provider)
          : null
      );
      setWebScrapeProvider(
        data.providers.web_scrape_provider
          ? String(data.providers.web_scrape_provider)
          : null
      );
      setGithubTokenConfigured(Boolean(data.providers.github_token_configured));
    }

    const batchList: DiscoveryQueryBatch[] = Array.isArray(data.queries) ? data.queries : [];
    setCollapsedBatches((prev) => {
      const next = { ...prev };
      batchList.forEach((batch, index) => {
        if (next[batch.id] === undefined) {
          next[batch.id] = index !== 0;
        }
      });
      return next;
    });
  }, [projectId, showMessage, t]);

  useEffect(() => {
    fetch("/api/ai/status")
      .then((r) => r.json())
      .then((d) => {
        setWebSearchConfigured(
          Boolean(d.web_search_configured ?? d.tavily_configured)
        );
        setWebScrapeConfigured(
          Boolean(d.web_scrape_configured ?? d.firecrawl_configured)
        );
        setWebSearchProvider(d.web_search_provider ? String(d.web_search_provider) : null);
        setWebScrapeProvider(d.web_scrape_provider ? String(d.web_scrape_provider) : null);
        setGithubTokenConfigured(Boolean(d.github_token_configured));
      })
      .catch(() => {
        setWebSearchConfigured(false);
        setWebScrapeConfigured(false);
        setGithubTokenConfigured(false);
      });
    loadDiscovery();
  }, [loadDiscovery]);

  const flatKeywords = useMemo(
    () =>
      KEYWORD_GROUPS.flatMap(({ key }) => keywords[key])
        .map((k) => k.trim())
        .filter(Boolean),
    [keywords]
  );

  const selectedCount = useMemo(() => sources.filter((s) => s.selected).length, [sources]);

  const batches = useMemo(() => {
    const queryMap = new Map(queries.map((q) => [q.id, q]));
    const grouped = new Map<string, DiscoveredSourceItem[]>();

    for (const source of sources) {
      const batchId = source.query_id ?? "orphan";
      const list = grouped.get(batchId) ?? [];
      list.push(source);
      grouped.set(batchId, list);
    }

    const ordered: {
      id: string;
      meta: DiscoveryQueryBatch | null;
      sources: DiscoveredSourceItem[];
    }[] = [];

    for (const query of queries) {
      ordered.push({
        id: query.id,
        meta: query,
        sources: grouped.get(query.id) ?? [],
      });
      grouped.delete(query.id);
    }

    for (const [batchId, batchSources] of grouped.entries()) {
      ordered.push({
        id: batchId,
        meta:
          batchId === "orphan"
            ? null
            : (queryMap.get(batchId) ?? {
                id: batchId,
                query: t("discovery.orphanBatch"),
                provider: "unknown",
                status: "unknown",
                source_count: batchSources.length,
                created_at: batchSources[0]?.created_at ?? new Date().toISOString(),
              }),
        sources: batchSources,
      });
    }

    return ordered;
  }, [queries, sources, t]);

  async function generateKeywords() {
    setLoading("keywords");
    showMessage("");
    const res = await fetch(`/api/projects/${projectId}/discovery/generate-keywords`, {
      method: "POST",
    });
    const data = await res.json();
    setLoading("");
    if (!res.ok) {
      showMessage(data.error ?? t("discovery.requestFailed"), "error");
      return;
    }
    setKeywords(data.keywords ?? EMPTY_KEYWORD_GROUPS);
    showMessage(t("discovery.keywordsGenerated"));
  }

  async function searchSources() {
    if (webSearchConfigured === false) {
      showMessage(t("discovery.webSearchNotConfigured"), "error");
      return;
    }
    if (flatKeywords.length === 0) {
      showMessage(t("discovery.keywordsRequired"), "error");
      return;
    }

    setLoading("search");
    showMessage("");
    const res = await fetch(`/api/projects/${projectId}/discovery/search`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ keywords: flatKeywords, limit: 20 }),
    });
    const data = await res.json();
    setLoading("");
    if (!res.ok) {
      if (
        data.code === "WEB_SEARCH_NOT_CONFIGURED" ||
        data.code === "TAVILY_NOT_CONFIGURED"
      ) {
        showMessage(t("discovery.webSearchNotConfigured"), "error");
      } else {
        showMessage(data.error ?? t("discovery.requestFailed"), "error");
      }
      return;
    }
    if (data.provider) setWebSearchProvider(String(data.provider));
    await loadDiscovery();
    if (data.query_id) {
      setCollapsedBatches((prev) => ({ ...prev, [data.query_id]: false }));
    }
    showMessage(t("discovery.sourcesFound", { count: String((data.sources ?? []).length) }));
  }

  async function toggleSource(source: DiscoveredSourceItem) {
    const res = await fetch(`/api/projects/${projectId}/discovery/sources/${source.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ selected: !source.selected }),
    });
    const data = await res.json();
    if (!res.ok) {
      showMessage(data.error ?? t("discovery.requestFailed"), "error");
      return;
    }
    const updated = data.source as DiscoveredSourceItem | undefined;
    setSources((prev) =>
      prev.map((item) =>
        item.id === source.id
          ? {
              ...item,
              selected: updated?.selected ?? !item.selected,
            }
          : item
      )
    );
  }

  async function clearBatch(queryId: string) {
    if (!window.confirm(t("discovery.clearBatchConfirm"))) return;

    setLoading(`clear-${queryId}`);
    showMessage("");
    const res = await fetch(`/api/projects/${projectId}/discovery/queries/${queryId}`, {
      method: "DELETE",
    });
    const data = await res.json();
    setLoading("");
    if (!res.ok) {
      showMessage(data.error ?? t("discovery.requestFailed"), "error");
      return;
    }
    await loadDiscovery();
    showMessage(t("discovery.batchCleared"));
  }

  async function extractSelectedUrls() {
    const selectedIds = sources.filter((s) => s.selected).map((s) => s.id);
    if (webScrapeConfigured === false) {
      showMessage(t("discovery.webScrapeNotConfigured"), "error");
      return;
    }
    if (selectedIds.length === 0) {
      showMessage(t("discovery.selectSourcesFirst"), "error");
      return;
    }

    setLoading("extract");
    showMessage("");
    const res = await fetch(`/api/projects/${projectId}/discovery/extract`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ source_ids: selectedIds }),
    });
    const data = await res.json();
    setLoading("");
    if (!res.ok) {
      if (
        data.code === "WEB_SCRAPE_NOT_CONFIGURED" ||
        data.code === "FIRECRAWL_NOT_CONFIGURED"
      ) {
        showMessage(t("discovery.webScrapeNotConfigured"), "error");
      } else {
        showMessage(data.error ?? t("discovery.extractionFailed"), "error");
      }
      return;
    }
    await loadDiscovery();
    const failedList = Array.isArray(data.failed) ? data.failed : [];
    setExtractFailures(failedList);
    const failedCount = failedList.length;
    const skippedCount = Number(data.skipped ?? 0);
    const extractedCount = Number(data.extracted ?? 0);
    const parts = [
      t("discovery.extractionComplete", {
        extracted: String(extractedCount),
        skipped: String(skippedCount),
        failed: String(failedCount),
      }),
    ];
    if (data.analysis?.status === "success") {
      parts.push(t("discovery.extractionAnalysisSuccess"));
    } else if (data.analysis?.status === "failed") {
      parts.push(
        data.analysis.warning ?? t("discovery.extractionAnalysisFailedManualHint")
      );
    } else if (data.analysis?.status === "skipped" && data.analysis.warning) {
      parts.push(data.analysis.warning);
    }
    if (failedCount > 0) {
      const details = failedList
        .slice(0, 2)
        .map(
          (item: { reason?: string }) =>
            item.reason ?? t("discovery.extractionFailed")
        )
        .join("; ");
      parts.push(
        t("discovery.extractionPartialFailure", {
          count: String(failedCount),
          details,
        })
      );
    }
    const kind: "info" | "error" =
      extractedCount === 0 && failedCount > 0 ? "error" : "info";
    showMessage(parts.join(" · "), kind);
  }

  async function importGitHubIssues() {
    if (!githubRepoUrl.trim()) {
      showMessage(t("discovery.githubUrlRequired"), "error");
      return;
    }

    setLoading("github");
    showMessage("");
    const res = await fetch(`/api/projects/${projectId}/discovery/github`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        repo_urls: githubRepoUrl
          .split(/[\n,]+/)
          .map((item) => item.trim())
          .filter(Boolean),
        limit: 50,
        include_comments: true,
      }),
    });
    const data = await res.json();
    setLoading("");
    if (!res.ok) {
      if (data.code === "INVALID_GITHUB_URL") {
        showMessage(t("discovery.invalidGithubUrl"), "error");
      } else if (data.code === "GITHUB_RATE_LIMIT") {
        showMessage(data.error ?? t("discovery.githubRateLimit"), "error");
      } else {
        showMessage(data.error ?? t("discovery.requestFailed"), "error");
      }
      return;
    }
    setLastGithubImport({
      issues: data.issues_imported ?? 0,
      comments: data.comments_imported ?? 0,
      skipped: data.skipped ?? 0,
      sourceId: data.source_id,
    });
    const repoCount = Number(data.imported_repo_count ?? data.repo_count ?? 1);
    const failedImports = Array.isArray(data.imports)
      ? data.imports.filter(
          (item: { status?: string }) => item.status === "failed"
        ).length
      : 0;
    const parts = [
      repoCount > 1
        ? t("discovery.githubImportedMulti", {
            repos: String(repoCount),
            issues: String(data.issues_imported ?? 0),
            comments: String(data.comments_imported ?? 0),
            skipped: String(data.skipped ?? 0),
          })
        : (data.comments_imported ?? 0) === 0 && (data.skipped ?? 0) > 0
          ? t("discovery.githubAllDuplicates", {
              skipped: String(data.skipped ?? 0),
            })
          : t("discovery.githubImported", {
              issues: String(data.issues_imported ?? 0),
              comments: String(data.comments_imported ?? 0),
              skipped: String(data.skipped ?? 0),
            }),
    ];
    if (failedImports > 0) {
      parts.push(
        t("discovery.githubPartialFailure", { count: String(failedImports) })
      );
    }
    if (data.empty_import || (data.issues_imported ?? 0) + (data.comments_imported ?? 0) === 0) {
      parts.push(data.warning ?? t("discovery.githubEmptyImportWarning"));
    }
    if (data.analysis?.status === "success") {
      parts.push(t("discovery.githubAnalysisSuccess"));
    } else if (data.analysis?.status === "failed") {
      parts.push(data.analysis.warning ?? t("discovery.githubAnalysisFailedManualHint"));
    } else if (data.analysis?.status === "skipped" && data.analysis.warning) {
      parts.push(data.analysis.warning);
    }
    const kind: "info" | "error" =
      data.empty_import ||
      (data.issues_imported ?? 0) + (data.comments_imported ?? 0) === 0
        ? "error"
        : "info";
    showMessage(parts.join(" · "), kind);
  }

  async function extractAlternatives() {
    setLoading("alternatives");
    showMessage("");
    const res = await fetch(`/api/projects/${projectId}/discovery/extract-alternatives`, {
      method: "POST",
    });
    const data = await res.json();
    setLoading("");
    if (!res.ok) {
      showMessage(data.error ?? t("discovery.alternativesFailed"), "error");
      return;
    }
    setAlternativeAnalysis(normalizeAlternativeAnalysis(data));
    showMessage(t("discovery.alternativesComplete"));
  }

  async function analyzeSearchDemand() {
    if (sources.length === 0) {
      showMessage(t("discovery.noSourcesToAnalyze"), "error");
      return;
    }
    if (selectedCount === 0) {
      showMessage(t("discovery.selectSourcesFirst"), "error");
      return;
    }

    setLoading("analyze");
    showMessage("");
    const res = await fetch(`/api/projects/${projectId}/discovery/analyze-search-demand`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ keywords }),
    });
    const data = await res.json();
    setLoading("");
    if (!res.ok) {
      showMessage(data.error ?? t("discovery.analysisFailed"), "error");
      return;
    }
    setAnalysis({
      search_demand_signals: data.search_demand_signals ?? [],
      content_opportunities: data.content_opportunities ?? [],
      seo_opportunities: data.seo_opportunities ?? [],
      summary: data.summary ?? "",
    });
    setAnalysisUpdatedAt(new Date().toISOString());
    showMessage(t("discovery.analysisComplete"));
  }

  function updateKeywordGroup(group: keyof DiscoveryKeywordGroups, value: string) {
    const items = value
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
    setKeywords((prev) => ({ ...prev, [group]: items }));
  }

  function toggleBatch(batchId: string) {
    setCollapsedBatches((prev) => ({ ...prev, [batchId]: !prev[batchId] }));
  }

  function formatDate(value: string) {
    try {
      return new Intl.DateTimeFormat(locale === "zh" ? "zh-CN" : "en-US", {
        dateStyle: "medium",
        timeStyle: "short",
      }).format(new Date(value));
    } catch {
      return value;
    }
  }

  function renderSource(source: DiscoveredSourceItem) {
    return (
      <article key={source.id} className="rounded-xl border border-stone-200 p-4 space-y-2">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <label className="flex items-start gap-3">
            <input
              type="checkbox"
              className="mt-1"
              checked={source.selected}
              onChange={() => toggleSource(source)}
            />
            <div>
              <h4 className="font-medium">{source.title}</h4>
              <a
                href={source.url}
                target="_blank"
                rel="noreferrer"
                className="text-xs text-teal-700 break-all"
              >
                {source.url}
              </a>
            </div>
          </label>
          <div className="flex flex-wrap gap-2 text-xs">
            <span className="rounded-full bg-stone-100 px-2 py-1">
              {friendlyLabel(t, "labels.sourceType", source.source_type)}
            </span>
            <span className="rounded-full bg-stone-100 px-2 py-1">
              {t("discovery.relevance")}:{" "}
              {t(`labels.relevance.${relevanceBand(source.relevance_score)}`)}
            </span>
                    {source.platform && (
                      <span className="rounded-full bg-stone-100 px-2 py-1">{source.platform}</span>
                    )}
                    {source.extracted && (
                      <span className="rounded-full bg-teal-50 px-2 py-1 text-teal-800">
                        {t("discovery.extracted")}
                      </span>
                    )}
                  </div>
        </div>
        {source.snippet && <p className="text-sm text-stone-600">{source.snippet}</p>}
      </article>
    );
  }

  const canAnalyze = sources.length > 0 && selectedCount > 0 && !loading;

  return (
    <div className="space-y-6">
      {webSearchConfigured && webSearchProvider ? (
        <div className="rounded-lg border border-stone-200 bg-stone-50 px-4 py-3 text-sm text-stone-700">
          {t("discovery.webSearchProviderHint", { provider: webSearchProvider })}
        </div>
      ) : null}
      {webScrapeConfigured && webScrapeProvider ? (
        <div className="rounded-lg border border-stone-200 bg-stone-50 px-4 py-3 text-sm text-stone-700">
          {t("discovery.webScrapeProviderHint", { provider: webScrapeProvider })}
        </div>
      ) : null}
      {githubTokenConfigured === false && (
        <div className="rounded-lg border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-900">
          {t("discovery.githubTokenHint")}
        </div>
      )}

      {message && (
        <p
          className={`rounded-lg px-3 py-2 text-sm ${
            messageKind === "error"
              ? "bg-red-50 text-red-900"
              : "bg-teal-50 text-teal-900"
          }`}
        >
          {message}
        </p>
      )}

      <section className="card space-y-3">
        <h3 className="font-semibold">{t("discovery.productIdea")}</h3>
        <p className="text-sm font-medium text-stone-800">{project.title}</p>
        <p className="text-sm text-stone-600">{project.ideaDescription}</p>
        {project.targetUsers && (
          <p className="text-xs text-stone-500">
            {t("discovery.targetUsers")}: {project.targetUsers}
          </p>
        )}
      </section>

      <section className="card space-y-3">
        <details>
          <summary className="cursor-pointer font-semibold">
            {t("discovery.capabilityTitle")}
          </summary>
          <p className="mt-2 text-sm text-stone-500">{t("discovery.capabilityHint")}</p>
        {(
          [
            ["recommended", "capabilityRecommended"],
            ["needs_config", "capabilityNeedsConfig"],
            ["paste_only", "capabilityPasteOnly"],
          ] as const
        ).map(([tier, titleKey]) => {
          const items = SOURCE_CAPABILITIES.filter(
            (s) => s.tier === (tier as SourceCapabilityTier)
          );
          return (
            <div key={tier} className="mt-3 rounded-lg border border-stone-200 p-3">
              <p className="text-xs font-semibold uppercase tracking-wide text-stone-500">
                {t(`discovery.${titleKey}`)}
              </p>
              <ul className="mt-2 space-y-1 text-sm text-stone-700">
                {items.map((item) => (
                  <li key={item.id}>
                    <span className="font-medium">
                      {t(`discovery.capabilitySources.${item.id}`)}
                    </span>
                    <span className="text-stone-500">
                      {" — "}
                      {t(`discovery.capabilityNotes.${item.noteKey}`)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
        </details>
      </section>

      {extractFailures.length > 0 && (
        <section className="card space-y-2 border border-amber-200 bg-amber-50/40">
          <h3 className="font-semibold text-amber-950">
            {t("discovery.extractFailuresTitle")}
          </h3>
          <ul className="space-y-2 text-sm text-amber-950">
            {extractFailures.slice(0, 12).map((item, index) => (
              <li key={`${item.url ?? "fail"}-${index}`} className="break-all">
                <span className="font-mono text-xs">{item.url || "—"}</span>
                <br />
                <span className="text-amber-900">
                  {item.reason || t("discovery.extractionFailed")}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="card space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-semibold">{t("discovery.keywordsTitle")}</h3>
            <p className="text-sm text-stone-500">{t("discovery.keywordsHint")}</p>
          </div>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!!loading}
            onClick={generateKeywords}
          >
            {loading === "keywords"
              ? t("discovery.generatingKeywords")
              : t("discovery.generateKeywords")}
          </button>
        </div>

        <div className="grid gap-4 lg:grid-cols-2">
          {KEYWORD_GROUPS.map(({ key, labelKey }) => (
            <label key={key} className="space-y-1 text-sm">
              <span className="font-medium text-stone-700">
                {t(`discovery.groups.${labelKey}`)}
              </span>
              <textarea
                className="input min-h-[88px] font-mono text-xs"
                value={keywords[key].join("\n")}
                onChange={(e) => updateKeywordGroup(key, e.target.value)}
                placeholder={t("discovery.keywordPlaceholder")}
              />
            </label>
          ))}
        </div>
      </section>

      <section className="card space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-semibold">{t("discovery.sourcesTitle")}</h3>
            <p className="text-sm text-stone-500">{t("discovery.sourcesHint")}</p>
            {selectedCount > 0 && (
              <p className="mt-1 text-xs text-stone-500">
                {t("discovery.selectedCount", { count: String(selectedCount) })}
              </p>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="btn btn-primary"
              disabled={!!loading || webSearchConfigured === false || flatKeywords.length === 0}
              title={flatKeywords.length === 0 ? t("discovery.keywordsRequired") : undefined}
              onClick={searchSources}
            >
              {loading === "search"
                ? t("discovery.searchingSources")
                : t("discovery.searchSources")}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={
                !!loading || webScrapeConfigured === false || selectedCount === 0
              }
              title={
                selectedCount === 0 ? t("discovery.selectSourcesFirst") : undefined
              }
              onClick={extractSelectedUrls}
            >
              {loading === "extract"
                ? t("discovery.extractingUrls")
                : t("discovery.extractSelectedUrls")}
            </button>
          </div>
        </div>

        {flatKeywords.length === 0 && (
          <p className="text-sm text-amber-800">{t("discovery.keywordsRequired")}</p>
        )}

        {sources.length === 0 ? (
          <p className="text-sm text-stone-500">{t("discovery.noSources")}</p>
        ) : (
          <div className="space-y-4">
            {batches.map((batch) => {
              const meta = batch.meta;
              const batchTitle = meta?.query ?? t("discovery.orphanBatch");
              const collapsed = collapsedBatches[batch.id] ?? false;
              const batchSelected = batch.sources.filter((s) => s.selected).length;

              return (
                <div key={batch.id} className="rounded-xl border border-stone-200">
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-200 px-4 py-3">
                    <button
                      type="button"
                      className="flex flex-1 items-start gap-2 text-left"
                      onClick={() => toggleBatch(batch.id)}
                    >
                      <span className="text-stone-500">{collapsed ? "▸" : "▾"}</span>
                      <div>
                        <p className="font-medium text-stone-800">{batchTitle}</p>
                        <p className="mt-1 text-xs text-stone-500">
                          {meta
                            ? t("discovery.batchMeta", {
                                provider: meta.provider,
                                count: String(batch.sources.length),
                                selected: String(batchSelected),
                                date: formatDate(meta.created_at),
                              })
                            : t("discovery.batchSourceCount", {
                                count: String(batch.sources.length),
                              })}
                        </p>
                      </div>
                    </button>
                    {meta && meta.id !== "orphan" && (
                      <button
                        type="button"
                        className="btn btn-secondary text-xs"
                        disabled={!!loading}
                        onClick={() => clearBatch(meta.id)}
                      >
                        {loading === `clear-${meta.id}`
                          ? t("discovery.clearingBatch")
                          : t("discovery.clearBatch")}
                      </button>
                    )}
                  </div>
                  {!collapsed && (
                    <div className="space-y-3 p-4">
                      {batch.sources.length === 0 ? (
                        <p className="text-sm text-stone-500">{t("discovery.emptyBatch")}</p>
                      ) : (
                        batch.sources.map((source) => renderSource(source))
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      <section className="card space-y-4">
        <div>
          <h3 className="font-semibold">{t("discovery.githubTitle")}</h3>
          <p className="text-sm text-stone-500">{t("discovery.githubHint")}</p>
          <p className="mt-1 text-xs text-amber-800">
            {t("discovery.githubSingleRepoHint")}
          </p>
        </div>
        <label className="block space-y-1 text-sm">
          <span className="font-medium text-stone-700">{t("discovery.githubRepoUrl")}</span>
          <textarea
            className="input min-h-[88px]"
            value={githubRepoUrl}
            onChange={(e) => setGithubRepoUrl(e.target.value)}
            placeholder={"https://github.com/org/repo-a\nhttps://github.com/org/repo-b"}
          />
        </label>
        <button
          type="button"
          className="btn btn-primary"
          disabled={!!loading || !githubRepoUrl.trim()}
          onClick={importGitHubIssues}
        >
          {loading === "github" ? t("discovery.importingGithub") : t("discovery.importGithubIssues")}
        </button>
        {lastGithubImport && (
          <p className="text-sm text-stone-600">
            {t("discovery.githubImported", {
              issues: String(lastGithubImport.issues),
              comments: String(lastGithubImport.comments),
              skipped: String(lastGithubImport.skipped),
            })}
          </p>
        )}
      </section>

      <section className="card space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-semibold">{t("discovery.analysisTitle")}</h3>
            <p className="text-sm text-stone-500">{t("discovery.analysisHint")}</p>
            {analysisUpdatedAt && (
              <p className="mt-1 text-xs text-stone-500">
                {t("discovery.savedAnalysisAt", { date: formatDate(analysisUpdatedAt) })}
              </p>
            )}
          </div>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!canAnalyze}
            title={
              sources.length === 0
                ? t("discovery.noSourcesToAnalyze")
                : selectedCount === 0
                  ? t("discovery.selectSourcesFirst")
                  : undefined
            }
            onClick={analyzeSearchDemand}
          >
            {loading === "analyze"
              ? t("discovery.analyzingSearchDemand")
              : t("discovery.analyzeSearchDemand")}
          </button>
        </div>

        {sources.length === 0 && analysis && (
          <p className="text-sm text-stone-500">{t("discovery.savedAnalysisNoSources")}</p>
        )}

        {sources.length > 0 && selectedCount === 0 && !analysis && (
          <p className="text-sm text-amber-800">{t("discovery.selectSourcesFirst")}</p>
        )}

        {analysis ? (
          <div className="space-y-4">
            <p className="rounded-lg bg-sky-50 px-3 py-2 text-sm text-sky-900">
              {t("discovery.preliminaryDisclaimer")}
            </p>
            {analysis.summary && (
              <p className="text-sm text-stone-700">{analysis.summary}</p>
            )}

            <div>
              <h4 className="font-medium">{t("discovery.searchDemandSignals")}</h4>
              {analysis.search_demand_signals.length === 0 ? (
                <p className="mt-2 text-sm text-stone-500">{t("discovery.noSignalsInAnalysis")}</p>
              ) : (
                <div className="mt-2 space-y-2">
                  {analysis.search_demand_signals.map((signal, index) => (
                    <div
                      key={`${signal.keyword}-${index}`}
                      className="rounded-lg border border-stone-200 px-3 py-2 text-sm"
                    >
                      <div className="flex flex-wrap gap-2 font-medium">
                        <span>{signal.keyword}</span>
                        {signal.intent && (
                          <span className="rounded-full bg-stone-100 px-2 py-0.5 text-xs">
                            {t("discovery.searchIntent")}: {signal.intent}
                          </span>
                        )}
                        {signal.strength && (
                          <span className="rounded-full bg-stone-100 px-2 py-0.5 text-xs">
                            {t("discovery.demandStrength")}: {signal.strength}
                          </span>
                        )}
                      </div>
                      {signal.evidence && (
                        <p className="mt-1 text-stone-600">{signal.evidence}</p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              <div>
                <h4 className="font-medium">{t("discovery.contentOpportunities")}</h4>
                {analysis.content_opportunities.length === 0 ? (
                  <p className="mt-2 text-sm text-stone-500">{t("discovery.noContentOpportunities")}</p>
                ) : (
                  <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-stone-700">
                    {analysis.content_opportunities.map((item, index) => (
                      <li key={index}>{item}</li>
                    ))}
                  </ul>
                )}
              </div>
              <div>
                <h4 className="font-medium">{t("discovery.seoOpportunities")}</h4>
                {analysis.seo_opportunities.length === 0 ? (
                  <p className="mt-2 text-sm text-stone-500">{t("discovery.noSeoOpportunities")}</p>
                ) : (
                  <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-stone-700">
                    {analysis.seo_opportunities.map((item, index) => (
                      <li key={index}>{item}</li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </div>
        ) : (
          <p className="text-sm text-stone-500">{t("discovery.noAnalysis")}</p>
        )}
      </section>

      <section className="card space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-semibold">{t("discovery.alternativesTitle")}</h3>
            <p className="text-sm text-stone-500">{t("discovery.alternativesHint")}</p>
          </div>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!!loading}
            onClick={extractAlternatives}
          >
            {loading === "alternatives"
              ? t("discovery.extractingAlternatives")
              : t("discovery.extractAlternatives")}
          </button>
        </div>

        {alternativeAnalysis ? (
          <div className="space-y-4">
            <p className="text-sm text-stone-700">{alternativeAnalysis.summary}</p>
            <div className="space-y-2">
              {alternativeAnalysis.alternative_signals.map((signal, index) => (
                <div
                  key={`${signal.description}-${index}`}
                  className="rounded-lg border border-stone-200 px-3 py-2 text-sm"
                >
                  <div className="font-medium">{signal.description}</div>
                  <div className="mt-1 flex flex-wrap gap-2 text-xs text-stone-600">
                    {signal.tool_or_method && (
                      <span>
                        {t("discovery.existingWorkaround")}: {signal.tool_or_method}
                      </span>
                    )}
                    {signal.pain_level && (
                      <span>
                        {t("discovery.painLevel")}: {signal.pain_level}
                      </span>
                    )}
                  </div>
                  {signal.evidence && (
                    <p className="mt-1 text-stone-600">{signal.evidence}</p>
                  )}
                </div>
              ))}
            </div>
          </div>
        ) : (
          <p className="text-sm text-stone-500">{t("discovery.noAlternatives")}</p>
        )}
      </section>
    </div>
  );
}
