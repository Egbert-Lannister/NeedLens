"use client";

import Link from "next/link";
import { LanguageSwitch } from "@/components/language-switch";
import { useLocale } from "@/components/locale-provider";

export function SiteHeader({ signedIn }: { signedIn?: boolean }) {
  const { t } = useLocale();

  return (
    <header className="border-b border-stone-200 bg-white/80 backdrop-blur">
      <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-4">
        <Link href="/" className="text-lg font-bold text-teal-700">
          Need2Code
        </Link>
        <nav className="flex items-center gap-3 text-sm">
          <LanguageSwitch />
          {signedIn ? (
            <>
              <Link href="/dashboard" className="text-stone-600 hover:text-teal-700">
                {t("header.dashboard")}
              </Link>
              <Link href="/settings" className="text-stone-600 hover:text-teal-700">
                {t("header.settings")}
              </Link>
              <Link href="/projects/new" className="btn btn-primary">
                {t("header.newProject")}
              </Link>
            </>
          ) : (
            <>
              <Link href="/login" className="text-stone-600 hover:text-teal-700">
                {t("header.login")}
              </Link>
              <Link href="/signup" className="btn btn-primary">
                {t("header.signup")}
              </Link>
            </>
          )}
        </nav>
      </div>
    </header>
  );
}
