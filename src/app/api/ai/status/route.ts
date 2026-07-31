import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth-options";
import { getAiClient } from "@/lib/ai/provider";
import { getApiKeySettingsPublic } from "@/lib/user-credentials";
import {
  isWebSearchConfigured,
  resolveWebSearchProvider,
} from "@/lib/discovery/web-search-provider";
import {
  isWebScrapeConfigured,
  resolveWebScrapeProvider,
} from "@/lib/discovery/web-scrape-provider";

export async function GET() {
  const session = await getServerSession(authOptions);
  const webSearchConfigured = await isWebSearchConfigured();
  const webScrapeConfigured = await isWebScrapeConfigured();
  const webSearchProvider = await resolveWebSearchProvider().catch(() => null);
  const webScrapeProvider = await resolveWebScrapeProvider().catch(() => null);

  if (!session?.user?.id) {
    const { provider, model, label } = await getAiClient();
    return NextResponse.json({
      provider,
      model,
      label,
      configured: provider !== "mock",
      web_search_configured: webSearchConfigured,
      web_search_provider: webSearchProvider,
      web_scrape_configured: webScrapeConfigured,
      web_scrape_provider: webScrapeProvider,
      // Backward-compatible aliases
      tavily_configured: webSearchConfigured,
      firecrawl_configured: webScrapeConfigured,
      github_token_configured: false,
      authenticated: false,
    });
  }

  const settings = await getApiKeySettingsPublic(session.user.id);
  const { provider, model, label } = await getAiClient();
  return NextResponse.json({
    provider,
    model,
    label,
    configured: settings.effective.llm_configured,
    web_search_configured: webSearchConfigured,
    web_search_provider: webSearchProvider,
    web_scrape_configured: webScrapeConfigured,
    web_scrape_provider: webScrapeProvider,
    tavily_configured: webSearchConfigured,
    firecrawl_configured: webScrapeConfigured,
    github_token_configured: settings.effective.github_configured,
    authenticated: true,
    sources: {
      llm: settings.effective.llm_source,
      web_search: webSearchProvider,
      web_scrape: webScrapeProvider,
      tavily: settings.effective.tavily_source,
      firecrawl: settings.effective.firecrawl_source,
      github: settings.effective.github_source,
    },
    settings_path: "/settings",
  });
}
