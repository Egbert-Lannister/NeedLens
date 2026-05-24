import OpenAI from "openai";

export type AiProviderName = "openai" | "deepseek" | "mock";

export type AiClientConfig = {
  client: OpenAI | null;
  provider: AiProviderName;
  model: string;
  label: string;
};

function resolveProvider(): AiProviderName {
  const explicit = (process.env.AI_PROVIDER || "").toLowerCase();
  if (explicit === "openai" || explicit === "deepseek" || explicit === "mock") {
    return explicit as AiProviderName;
  }
  if (process.env.DEEPSEEK_API_KEY) return "deepseek";
  if (process.env.OPENAI_API_KEY) return "openai";
  return "mock";
}

export function getAiClient(): AiClientConfig {
  const provider = resolveProvider();

  if (provider === "deepseek") {
    const apiKey = process.env.DEEPSEEK_API_KEY;
    if (!apiKey) {
      return { client: null, provider: "mock", model: "mock", label: "mock" };
    }
    return {
      client: new OpenAI({
        apiKey,
        baseURL: process.env.DEEPSEEK_BASE_URL || "https://api.deepseek.com",
      }),
      provider: "deepseek",
      model: process.env.DEEPSEEK_MODEL || "deepseek-chat",
      label: `deepseek/${process.env.DEEPSEEK_MODEL || "deepseek-chat"}`,
    };
  }

  if (provider === "openai") {
    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) {
      return { client: null, provider: "mock", model: "mock", label: "mock" };
    }
    return {
      client: new OpenAI({ apiKey }),
      provider: "openai",
      model: process.env.OPENAI_MODEL || "gpt-4o-mini",
      label: `openai/${process.env.OPENAI_MODEL || "gpt-4o-mini"}`,
    };
  }

  return { client: null, provider: "mock", model: "mock", label: "mock" };
}
