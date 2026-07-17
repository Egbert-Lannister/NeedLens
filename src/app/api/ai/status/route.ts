import { NextResponse } from "next/server";
import { getAiClient } from "@/lib/ai/provider";
import { isTavilyConfigured } from "@/lib/discovery/tavily-provider";
import { isFirecrawlConfigured } from "@/lib/discovery/firecrawl-provider";
import { isGitHubTokenConfigured } from "@/lib/discovery/github-provider";

export async function GET() {
  const { provider, model, label } = getAiClient();
  return NextResponse.json({
    provider,
    model,
    label,
    configured: provider !== "mock",
    tavily_configured: isTavilyConfigured(),
    firecrawl_configured: isFirecrawlConfigured(),
    github_token_configured: isGitHubTokenConfigured(),
  });
}
