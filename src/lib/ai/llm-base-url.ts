import { assertSafePublicHttpUrl } from "@/lib/discovery/url-safety";

/**
 * User-supplied LLM base URLs must be https public hosts unless
 * ALLOW_PRIVATE_LLM_BASE_URL=1 (self-hosted lab).
 */
export function normalizeLlmBaseUrl(
  raw: string | null | undefined
): string | null {
  const text = raw?.trim() || "";
  if (!text) return null;

  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw new Error("llm_base_url must be a valid URL");
  }

  const allowPrivate = process.env.ALLOW_PRIVATE_LLM_BASE_URL === "1";
  if (url.protocol !== "https:" && !(allowPrivate && url.protocol === "http:")) {
    throw new Error("llm_base_url must use https");
  }

  if (!allowPrivate) {
    assertSafePublicHttpUrl(url.toString());
  }

  return url.toString().replace(/\/$/, "");
}
