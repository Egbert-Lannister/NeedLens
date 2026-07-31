import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth-options";
import { getAiClient } from "@/lib/ai/provider";
import { getApiKeySettingsPublic } from "@/lib/user-credentials";

export async function GET() {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    const { provider, model, label } = await getAiClient();
    return NextResponse.json({
      provider,
      model,
      label,
      configured: provider !== "mock",
      tavily_configured: false,
      firecrawl_configured: false,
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
    tavily_configured: settings.effective.tavily_configured,
    firecrawl_configured: settings.effective.firecrawl_configured,
    github_token_configured: settings.effective.github_configured,
    authenticated: true,
    sources: {
      llm: settings.effective.llm_source,
      tavily: settings.effective.tavily_source,
      firecrawl: settings.effective.firecrawl_source,
      github: settings.effective.github_source,
    },
    settings_path: "/settings",
  });
}
