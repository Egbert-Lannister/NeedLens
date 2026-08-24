"use client";

import { useLocale } from "@/components/locale-provider";

export function SiteFooter() {
  const { t } = useLocale();
  return (
    <footer className="border-t border-stone-200 bg-white">
      <div className="mx-auto flex max-w-6xl flex-col gap-2 px-4 py-8 text-sm text-stone-500 sm:flex-row sm:items-center sm:justify-between">
        <p>Need2Code · {t("home.badge")}</p>
        <p>{t("home.footerBlurb")}</p>
      </div>
    </footer>
  );
}
