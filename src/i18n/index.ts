import en, { type Messages } from "./en";
import zh from "./zh";

export type Locale = "en" | "zh";

export const LOCALES: Locale[] = ["en", "zh"];
export const LOCALE_STORAGE_KEY = "n2c_locale";
export const DEFAULT_LOCALE: Locale = "zh";

const catalogs = { en, zh } as Record<Locale, Messages>;

export function getMessages(locale: Locale): Messages {
  return catalogs[locale] ?? catalogs[DEFAULT_LOCALE];
}

export type { Messages };

/** Resolve dot path e.g. "workspace.saveSurvey" with optional {{var}} interpolation */
export function translate(
  messages: Messages,
  key: string,
  vars?: Record<string, string | number>
): string {
  const parts = key.split(".");
  let node: unknown = messages;
  for (const part of parts) {
    if (node && typeof node === "object" && part in node) {
      node = (node as Record<string, unknown>)[part];
    } else {
      return key;
    }
  }
  let text = typeof node === "string" ? node : key;
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      text = text.replaceAll(`{{${k}}}`, String(v));
    }
  }
  return text;
}

export function getProjectStatusLabel(messages: Messages, status: string): string {
  const map = messages.status as Record<string, string>;
  return map[status] ?? status;
}

export function detectBrowserLocale(): Locale {
  if (typeof navigator === "undefined") return DEFAULT_LOCALE;
  return navigator.language.toLowerCase().startsWith("zh") ? "zh" : "en";
}
