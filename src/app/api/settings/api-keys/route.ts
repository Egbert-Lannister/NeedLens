import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth-options";
import { prisma } from "@/lib/db";
import {
  getApiKeySettingsPublic,
  prepareSecretForStorage,
  type LlmProviderChoice,
} from "@/lib/user-credentials";
import { normalizeLlmBaseUrl } from "@/lib/ai/llm-base-url";

export async function GET() {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  return NextResponse.json({
    settings: await getApiKeySettingsPublic(session.user.id),
  });
}

function normalizeOptionalSecret(
  value: unknown,
  previous: string | null | undefined
): string | null | undefined {
  // undefined → leave unchanged; null or "" → clear; "••••xxxx" → leave unchanged
  if (value === undefined) return undefined;
  if (value === null) return null;
  const text = String(value).trim();
  if (!text) return null;
  if (text.startsWith("••••")) return undefined;
  return text;
}

export async function PUT(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await req.json().catch(() => ({}));
  const existing = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: {
      llmApiKey: true,
      tavilyApiKey: true,
      firecrawlApiKey: true,
      githubToken: true,
    },
  });

  const providerRaw = String(body.llm_provider ?? body.llmProvider ?? "")
    .trim()
    .toLowerCase();
  const llmProvider: LlmProviderChoice | null =
    providerRaw === "deepseek" ||
    providerRaw === "openai" ||
    providerRaw === "auto"
      ? providerRaw
      : providerRaw === ""
        ? null
        : null;

  const llmApiKey = normalizeOptionalSecret(
    body.llm_api_key ?? body.llmApiKey,
    existing?.llmApiKey
  );
  const tavilyApiKey = normalizeOptionalSecret(
    body.tavily_api_key ?? body.tavilyApiKey,
    existing?.tavilyApiKey
  );
  const firecrawlApiKey = normalizeOptionalSecret(
    body.firecrawl_api_key ?? body.firecrawlApiKey,
    existing?.firecrawlApiKey
  );
  const githubToken = normalizeOptionalSecret(
    body.github_token ?? body.githubToken,
    existing?.githubToken
  );

  let llmBaseUrl:
    | string
    | null
    | undefined =
    body.llm_base_url === undefined && body.llmBaseUrl === undefined
      ? undefined
      : String(body.llm_base_url ?? body.llmBaseUrl ?? "").trim() || null;
  const llmModel =
    body.llm_model === undefined && body.llmModel === undefined
      ? undefined
      : String(body.llm_model ?? body.llmModel ?? "").trim() || null;

  if (llmBaseUrl !== undefined && llmBaseUrl !== null) {
    try {
      llmBaseUrl = normalizeLlmBaseUrl(llmBaseUrl);
    } catch (error) {
      return NextResponse.json(
        {
          error:
            error instanceof Error ? error.message : "Invalid llm_base_url",
        },
        { status: 400 }
      );
    }
  }

  const data: Record<string, string | null> = {};
  if (providerRaw === "deepseek" || providerRaw === "openai" || providerRaw === "auto") {
    data.llmProvider = llmProvider;
  }
  if (llmApiKey !== undefined) {
    data.llmApiKey =
      llmApiKey === null ? null : prepareSecretForStorage(llmApiKey);
  }
  if (llmBaseUrl !== undefined) data.llmBaseUrl = llmBaseUrl;
  if (llmModel !== undefined) data.llmModel = llmModel;
  if (tavilyApiKey !== undefined) {
    data.tavilyApiKey =
      tavilyApiKey === null ? null : prepareSecretForStorage(tavilyApiKey);
  }
  if (firecrawlApiKey !== undefined) {
    data.firecrawlApiKey =
      firecrawlApiKey === null
        ? null
        : prepareSecretForStorage(firecrawlApiKey);
  }
  if (githubToken !== undefined) {
    data.githubToken =
      githubToken === null ? null : prepareSecretForStorage(githubToken);
  }

  // Clear flags
  if (body.clear_llm_api_key) data.llmApiKey = null;
  if (body.clear_tavily_api_key) data.tavilyApiKey = null;
  if (body.clear_firecrawl_api_key) data.firecrawlApiKey = null;
  if (body.clear_github_token) data.githubToken = null;

  await prisma.user.update({
    where: { id: session.user.id },
    data,
  });

  return NextResponse.json({
    settings: await getApiKeySettingsPublic(session.user.id),
  });
}
