import OpenAI from "openai";
import { resolveCredentials } from "@/lib/user-credentials";
import { normalizeLlmBaseUrl } from "@/lib/ai/llm-base-url";

export type AiProviderName = "openai" | "deepseek" | "mock";

export type AiClientConfig = {
  client: OpenAI | null;
  provider: AiProviderName;
  model: string;
  label: string;
};

export async function getAiClient(userId?: string): Promise<AiClientConfig> {
  const { user, env } = await resolveCredentials(userId);
  const choice = user?.llmProvider ?? env.aiProvider;

  const tryDeepseek = (): AiClientConfig | null => {
    const apiKey = user?.llmApiKey ?? env.deepseekApiKey;
    if (!apiKey) return null;
    const model = user?.llmModel ?? env.deepseekModel ?? "deepseek-chat";
    let baseURL =
      user?.llmBaseUrl ?? env.deepseekBaseUrl ?? "https://api.deepseek.com";
    try {
      baseURL = normalizeLlmBaseUrl(baseURL) || baseURL;
    } catch {
      // fall back to DeepSeek default if user URL is unsafe
      baseURL = env.deepseekBaseUrl ?? "https://api.deepseek.com";
    }
    return {
      client: new OpenAI({
        apiKey,
        baseURL,
      }),
      provider: "deepseek",
      model,
      label: `deepseek/${model}`,
    };
  };

  const tryOpenai = (): AiClientConfig | null => {
    const key =
      choice === "openai"
        ? user?.llmApiKey ?? env.openaiApiKey
        : env.openaiApiKey;
    if (!key) return null;
    const model = user?.llmModel ?? env.openaiModel ?? "gpt-4o-mini";
    return {
      client: new OpenAI({ apiKey: key }),
      provider: "openai",
      model,
      label: `openai/${model}`,
    };
  };

  if (choice === "deepseek") {
    return (
      tryDeepseek() ?? {
        client: null,
        provider: "mock",
        model: "mock",
        label: "mock",
      }
    );
  }
  if (choice === "openai") {
    return (
      tryOpenai() ?? {
        client: null,
        provider: "mock",
        model: "mock",
        label: "mock",
      }
    );
  }

  // auto: user-pasted key → DeepSeek-compatible; else env DeepSeek; else env OpenAI
  if (user?.llmApiKey) {
    return tryDeepseek()!;
  }
  return (
    tryDeepseek() ??
    tryOpenai() ?? {
      client: null,
      provider: "mock",
      model: "mock",
      label: "mock",
    }
  );
}
