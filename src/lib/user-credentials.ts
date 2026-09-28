import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth-options";
import { prisma } from "@/lib/db";
import { credentialUserId } from "@/lib/credential-context";
import {
  decryptSecret,
  encryptSecret,
  isEncryptedSecret,
  maybeUpgradeSecret,
} from "@/lib/crypto/credentials";

export type LlmProviderChoice = "auto" | "deepseek" | "openai";

export type UserCredentialFields = {
  llmProvider: LlmProviderChoice | null;
  llmApiKey: string | null;
  llmBaseUrl: string | null;
  llmModel: string | null;
  tavilyApiKey: string | null;
  firecrawlApiKey: string | null;
  githubToken: string | null;
};

export type ResolvedCredentials = {
  user: UserCredentialFields | null;
  env: {
    aiProvider: LlmProviderChoice;
    deepseekApiKey: string | null;
    openaiApiKey: string | null;
    deepseekBaseUrl: string | null;
    deepseekModel: string | null;
    openaiModel: string | null;
    tavilyApiKey: string | null;
    firecrawlApiKey: string | null;
    githubToken: string | null;
  };
};

function trimOrNull(value: string | null | undefined) {
  const v = value?.trim();
  return v ? v : null;
}

function asProvider(value: string | null | undefined): LlmProviderChoice | null {
  const v = value?.trim().toLowerCase();
  if (v === "deepseek" || v === "openai" || v === "auto") return v;
  return null;
}

export function maskSecret(value: string | null | undefined) {
  const v = value?.trim();
  if (!v) return null;
  if (v.length <= 4) return "••••";
  return `••••${v.slice(-4)}`;
}

export async function loadUserCredentialFields(
  userId: string
): Promise<UserCredentialFields> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      llmProvider: true,
      llmApiKey: true,
      llmBaseUrl: true,
      llmModel: true,
      tavilyApiKey: true,
      firecrawlApiKey: true,
      githubToken: true,
    },
  });
  // Decrypt at read time; lazily re-encrypt plaintext leftovers when key is set
  const llmApiKey = decryptSecret(user?.llmApiKey);
  const tavilyApiKey = decryptSecret(user?.tavilyApiKey);
  const firecrawlApiKey = decryptSecret(user?.firecrawlApiKey);
  const githubToken = decryptSecret(user?.githubToken);

  void maybePersistUpgradedSecrets(userId, {
    llmApiKey: user?.llmApiKey,
    tavilyApiKey: user?.tavilyApiKey,
    firecrawlApiKey: user?.firecrawlApiKey,
    githubToken: user?.githubToken,
  });

  return {
    llmProvider: asProvider(user?.llmProvider),
    llmApiKey: trimOrNull(llmApiKey),
    llmBaseUrl: trimOrNull(user?.llmBaseUrl),
    llmModel: trimOrNull(user?.llmModel),
    tavilyApiKey: trimOrNull(tavilyApiKey),
    firecrawlApiKey: trimOrNull(firecrawlApiKey),
    githubToken: trimOrNull(githubToken),
  };
}

async function maybePersistUpgradedSecrets(
  userId: string,
  stored: {
    llmApiKey?: string | null;
    tavilyApiKey?: string | null;
    firecrawlApiKey?: string | null;
    githubToken?: string | null;
  }
) {
  const data: Record<string, string | null> = {};
  for (const [field, value] of Object.entries(stored) as [
    keyof typeof stored,
    string | null | undefined,
  ][]) {
    if (!value || isEncryptedSecret(value)) continue;
    const upgraded = maybeUpgradeSecret(value);
    if (upgraded && upgraded !== value) {
      data[field] = upgraded;
    }
  }
  if (Object.keys(data).length === 0) return;
  try {
    await prisma.user.update({ where: { id: userId }, data });
  } catch {
    // best-effort migration
  }
}

/** Encrypt secrets before writing to the database. */
export function prepareSecretForStorage(plaintext: string | null): string | null {
  return encryptSecret(plaintext);
}

export async function resolveCredentials(
  userId?: string | null
): Promise<ResolvedCredentials> {
  let uid = userId ?? credentialUserId() ?? null;
  if (!uid) {
    const session = await getServerSession(authOptions);
    uid = session?.user?.id ?? null;
  }
  const user = uid ? await loadUserCredentialFields(uid) : null;
  return {
    user,
    env: {
      aiProvider: asProvider(process.env.AI_PROVIDER) ?? "auto",
      deepseekApiKey: trimOrNull(process.env.DEEPSEEK_API_KEY),
      openaiApiKey: trimOrNull(process.env.OPENAI_API_KEY),
      deepseekBaseUrl:
        trimOrNull(process.env.DEEPSEEK_BASE_URL) ?? "https://api.deepseek.com",
      deepseekModel: trimOrNull(process.env.DEEPSEEK_MODEL) ?? "deepseek-chat",
      openaiModel: trimOrNull(process.env.OPENAI_MODEL) ?? "gpt-4o-mini",
      tavilyApiKey: trimOrNull(process.env.TAVILY_API_KEY),
      firecrawlApiKey: trimOrNull(process.env.FIRECRAWL_API_KEY),
      githubToken: trimOrNull(process.env.GITHUB_TOKEN),
    },
  };
}

export function resolveTavilyApiKey(creds: ResolvedCredentials) {
  return creds.user?.tavilyApiKey ?? creds.env.tavilyApiKey;
}

export function resolveFirecrawlApiKey(creds: ResolvedCredentials) {
  return creds.user?.firecrawlApiKey ?? creds.env.firecrawlApiKey;
}

export function resolveGithubToken(creds: ResolvedCredentials) {
  return creds.user?.githubToken ?? creds.env.githubToken;
}

export type ApiKeySettingsPublic = {
  llm_provider: LlmProviderChoice;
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
    llm_source: "user" | "env" | "none";
    tavily_configured: boolean;
    tavily_source: "user" | "env" | "none";
    firecrawl_configured: boolean;
    firecrawl_source: "user" | "env" | "none";
    github_configured: boolean;
    github_source: "user" | "env" | "none";
  };
};

export async function getApiKeySettingsPublic(
  userId: string
): Promise<ApiKeySettingsPublic> {
  const creds = await resolveCredentials(userId);
  const user = creds.user;
  const llmConfigured = Boolean(
    user?.llmApiKey || creds.env.deepseekApiKey || creds.env.openaiApiKey
  );
  return {
    llm_provider: user?.llmProvider ?? "auto",
    llm_api_key_masked: maskSecret(user?.llmApiKey),
    llm_api_key_configured: Boolean(user?.llmApiKey),
    llm_base_url: user?.llmBaseUrl ?? null,
    llm_model: user?.llmModel ?? null,
    tavily_api_key_masked: maskSecret(user?.tavilyApiKey),
    tavily_configured: Boolean(user?.tavilyApiKey),
    firecrawl_api_key_masked: maskSecret(user?.firecrawlApiKey),
    firecrawl_configured: Boolean(user?.firecrawlApiKey),
    github_token_masked: maskSecret(user?.githubToken),
    github_configured: Boolean(user?.githubToken),
    effective: {
      llm_configured: llmConfigured,
      llm_source: user?.llmApiKey
        ? "user"
        : creds.env.deepseekApiKey || creds.env.openaiApiKey
          ? "env"
          : "none",
      tavily_configured: Boolean(resolveTavilyApiKey(creds)),
      tavily_source: user?.tavilyApiKey
        ? "user"
        : creds.env.tavilyApiKey
          ? "env"
          : "none",
      firecrawl_configured: Boolean(resolveFirecrawlApiKey(creds)),
      firecrawl_source: user?.firecrawlApiKey
        ? "user"
        : creds.env.firecrawlApiKey
          ? "env"
          : "none",
      github_configured: Boolean(resolveGithubToken(creds)),
      github_source: user?.githubToken
        ? "user"
        : creds.env.githubToken
          ? "env"
          : "none",
    },
  };
}
