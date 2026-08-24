"use client";

import { FormEvent, useEffect, useState } from "react";
import Link from "next/link";
import { SiteHeader } from "@/components/site-header";
import { useLocale } from "@/components/locale-provider";

type Settings = {
  llm_provider: "auto" | "deepseek" | "openai";
  llm_api_key_masked: string | null;
  llm_api_key_configured: boolean;
  llm_base_url: string | null;
  llm_model: string | null;
  tavily_api_key_masked: string | null;
  tavily_configured: boolean;
  firecrawl_api_key_masked: string | null;
  firecrawl_configured: boolean;
  github_token_masked: string | null;
  github_configured: boolean;
  effective: {
    llm_configured: boolean;
    llm_source: string;
    tavily_configured: boolean;
    firecrawl_configured: boolean;
    github_configured: boolean;
  };
};

export function SettingsClient() {
  const { t } = useLocale();
  const [settings, setSettings] = useState<Settings | null>(null);
  const [llmProvider, setLlmProvider] = useState<"auto" | "deepseek" | "openai">(
    "auto"
  );
  const [llmApiKey, setLlmApiKey] = useState("");
  const [llmBaseUrl, setLlmBaseUrl] = useState("");
  const [llmModel, setLlmModel] = useState("");
  const [tavilyApiKey, setTavilyApiKey] = useState("");
  const [firecrawlApiKey, setFirecrawlApiKey] = useState("");
  const [githubToken, setGithubToken] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  async function load() {
    const res = await fetch("/api/settings/api-keys", { cache: "no-store" });
    const data = await res.json();
    if (!res.ok) {
      setMessage(data.error ?? t("settings.loadFailed"));
      return;
    }
    const s = data.settings as Settings;
    setSettings(s);
    setLlmProvider(s.llm_provider);
    setLlmBaseUrl(s.llm_base_url ?? "");
    setLlmModel(s.llm_model ?? "");
    setLlmApiKey("");
    setTavilyApiKey("");
    setFirecrawlApiKey("");
    setGithubToken("");
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMessage("");
    const body: Record<string, unknown> = {
      llm_provider: llmProvider,
      llm_base_url: llmBaseUrl,
      llm_model: llmModel,
    };
    if (llmApiKey.trim()) body.llm_api_key = llmApiKey.trim();
    if (tavilyApiKey.trim()) body.tavily_api_key = tavilyApiKey.trim();
    if (firecrawlApiKey.trim()) body.firecrawl_api_key = firecrawlApiKey.trim();
    if (githubToken.trim()) body.github_token = githubToken.trim();

    const res = await fetch("/api/settings/api-keys", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    setBusy(false);
    if (!res.ok) {
      setMessage(data.error ?? t("settings.saveFailed"));
      return;
    }
    setSettings(data.settings);
    setLlmApiKey("");
    setTavilyApiKey("");
    setFirecrawlApiKey("");
    setGithubToken("");
    setMessage(t("settings.saved"));
  }

  async function clearKey(field: string) {
    setBusy(true);
    const res = await fetch("/api/settings/api-keys", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ [field]: true }),
    });
    const data = await res.json();
    setBusy(false);
    if (!res.ok) {
      setMessage(data.error ?? t("settings.saveFailed"));
      return;
    }
    setSettings(data.settings);
    setMessage(t("settings.cleared"));
  }

  return (
    <div className="min-h-screen">
      <SiteHeader signedIn />
      <main className="mx-auto max-w-2xl px-4 py-10">
        <div className="mb-6">
          <Link
            href="/dashboard"
            className="text-sm text-stone-500 hover:text-teal-700"
          >
            ← {t("common.back")}
          </Link>
          <h1 className="mt-2 text-2xl font-bold">{t("settings.title")}</h1>
          <p className="mt-2 text-sm text-stone-600">{t("settings.subtitle")}</p>
          <p className="mt-2 rounded-lg bg-teal-50 px-3 py-2 text-xs text-teal-900">
            {t("settings.recommendedStack")}
          </p>
          <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">
            {t("settings.storageWarning")}
          </p>
          <p className="mt-2 text-xs text-stone-500">{t("settings.serverEnvNote")}</p>
        </div>

        <form onSubmit={onSubmit} className="card space-y-6">
          <section className="space-y-3">
            <h2 className="font-semibold">{t("settings.llmSection")}</h2>
            <label className="block text-sm">
              <span className="text-stone-600">{t("settings.provider")}</span>
              <select
                className="input mt-1"
                value={llmProvider}
                onChange={(e) =>
                  setLlmProvider(
                    e.target.value as "auto" | "deepseek" | "openai"
                  )
                }
              >
                <option value="auto">{t("settings.providerAuto")}</option>
                <option value="deepseek">DeepSeek</option>
                <option value="openai">OpenAI</option>
              </select>
            </label>
            <label className="block text-sm">
              <span className="text-stone-600">{t("settings.llmKey")}</span>
              <input
                className="input mt-1"
                type="password"
                autoComplete="off"
                placeholder={
                  settings?.llm_api_key_masked
                    ? `${t("settings.configuredAs")} ${settings.llm_api_key_masked}`
                    : t("settings.pasteKey")
                }
                value={llmApiKey}
                onChange={(e) => setLlmApiKey(e.target.value)}
              />
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block text-sm">
                <span className="text-stone-600">{t("settings.baseUrl")}</span>
                <input
                  className="input mt-1"
                  value={llmBaseUrl}
                  onChange={(e) => setLlmBaseUrl(e.target.value)}
                  placeholder="https://api.deepseek.com"
                />
              </label>
              <label className="block text-sm">
                <span className="text-stone-600">{t("settings.model")}</span>
                <input
                  className="input mt-1"
                  value={llmModel}
                  onChange={(e) => setLlmModel(e.target.value)}
                  placeholder="deepseek-chat / gpt-4o-mini"
                />
              </label>
            </div>
            {settings?.llm_api_key_configured ? (
              <button
                type="button"
                className="text-xs text-red-600 hover:underline"
                onClick={() => clearKey("clear_llm_api_key")}
                disabled={busy}
              >
                {t("settings.clearLlm")}
              </button>
            ) : null}
          </section>

          <section className="space-y-3 border-t border-stone-100 pt-4">
            <h2 className="font-semibold">{t("settings.githubSection")}</h2>
            <p className="text-xs text-stone-500">{t("settings.githubHint")}</p>
            <label className="block text-sm">
              <span className="text-stone-600">{t("settings.githubTokenLabel")}</span>
              <input
                className="input mt-1"
                type="password"
                autoComplete="off"
                placeholder={
                  settings?.github_token_masked
                    ? `${t("settings.configuredAs")} ${settings.github_token_masked}`
                    : t("settings.pasteKey")
                }
                value={githubToken}
                onChange={(e) => setGithubToken(e.target.value)}
              />
            </label>
            {settings?.github_configured ? (
              <button
                type="button"
                className="text-xs text-red-600 hover:underline"
                onClick={() => clearKey("clear_github_token")}
                disabled={busy}
              >
                {t("settings.clearGithub")}
              </button>
            ) : null}
          </section>

          <details className="space-y-3 border-t border-stone-100 pt-4">
            <summary className="cursor-pointer font-semibold text-stone-700">
              {t("settings.advancedOverrides")}
            </summary>
            <p className="text-xs text-stone-500">{t("settings.advancedHint")}</p>
            <div className="space-y-3 rounded-lg bg-stone-50 p-3">
              <div className="space-y-2">
                <h3 className="text-sm font-medium">{t("settings.tavilySection")}</h3>
                <p className="text-xs text-stone-500">{t("settings.tavilyOptionalHint")}</p>
                <label className="block text-sm">
                  <span className="text-stone-600">{t("settings.tavilyKeyLabel")}</span>
                  <input
                    className="input mt-1"
                    type="password"
                    autoComplete="off"
                    placeholder={
                      settings?.tavily_api_key_masked
                        ? `${t("settings.configuredAs")} ${settings.tavily_api_key_masked}`
                        : t("settings.pasteKey")
                    }
                    value={tavilyApiKey}
                    onChange={(e) => setTavilyApiKey(e.target.value)}
                  />
                </label>
                {settings?.tavily_configured ? (
                  <button
                    type="button"
                    className="text-xs text-red-600 hover:underline"
                    onClick={() => clearKey("clear_tavily_api_key")}
                    disabled={busy}
                  >
                    {t("settings.clearTavily")}
                  </button>
                ) : null}
              </div>
              <div className="space-y-2 border-t border-stone-200 pt-3">
                <h3 className="text-sm font-medium">{t("settings.firecrawlSection")}</h3>
                <p className="text-xs text-stone-500">{t("settings.firecrawlOptionalHint")}</p>
                <label className="block text-sm">
                  <span className="text-stone-600">{t("settings.firecrawlKeyLabel")}</span>
                  <input
                    className="input mt-1"
                    type="password"
                    autoComplete="off"
                    placeholder={
                      settings?.firecrawl_api_key_masked
                        ? `${t("settings.configuredAs")} ${settings.firecrawl_api_key_masked}`
                        : t("settings.pasteKey")
                    }
                    value={firecrawlApiKey}
                    onChange={(e) => setFirecrawlApiKey(e.target.value)}
                  />
                </label>
                {settings?.firecrawl_configured ? (
                  <button
                    type="button"
                    className="text-xs text-red-600 hover:underline"
                    onClick={() => clearKey("clear_firecrawl_api_key")}
                    disabled={busy}
                  >
                    {t("settings.clearFirecrawl")}
                  </button>
                ) : null}
              </div>
            </div>
          </details>

          {settings ? (
            <ul className="flex flex-wrap gap-2 text-xs">
              <li className="rounded-full bg-stone-100 px-2 py-1">
                {settings.effective.llm_configured
                  ? t("settings.llmReady")
                  : t("settings.llmMissing")}
              </li>
              <li className="rounded-full bg-stone-100 px-2 py-1">
                {t("settings.searchReady")}
              </li>
              <li className="rounded-full bg-stone-100 px-2 py-1">
                {t("settings.scrapeReady")}
              </li>
              <li className="rounded-full bg-stone-100 px-2 py-1">
                {settings.effective.github_configured
                  ? t("settings.githubReady")
                  : t("settings.githubMissing")}
              </li>
            </ul>
          ) : null}

          {message ? <p className="text-sm text-teal-800">{message}</p> : null}

          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? t("settings.saving") : t("common.save")}
          </button>
        </form>
      </main>
    </div>
  );
}
