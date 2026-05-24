"use client";

import { useLocale } from "@/components/locale-provider";
import type { Locale } from "@/i18n";

export function LanguageSwitch() {
  const { locale, setLocale, t } = useLocale();

  return (
    <div
      className="flex items-center rounded-lg border border-stone-200 bg-stone-50 p-0.5 text-xs font-medium"
      role="group"
      aria-label="Language"
    >
      {(["en", "zh"] as Locale[]).map((code) => (
        <button
          key={code}
          type="button"
          onClick={() => setLocale(code)}
          className={`rounded-md px-2.5 py-1 transition ${
            locale === code
              ? "bg-white text-teal-800 shadow-sm"
              : "text-stone-500 hover:text-stone-800"
          }`}
        >
          {t(`lang.${code}`)}
        </button>
      ))}
    </div>
  );
}
