"use client";

import Link from "next/link";
import { Suspense } from "react";
import { useParams, useSearchParams } from "next/navigation";
import { LanguageSwitch } from "@/components/language-switch";
import { useLocale } from "@/components/locale-provider";

function ThanksContent() {
  const { publicId } = useParams<{ publicId: string }>();
  const searchParams = useSearchParams();
  const { t } = useLocale();
  const raw = searchParams.get("msg");
  let message = t("thanks.defaultMessage");
  if (raw) {
    try {
      message = decodeURIComponent(raw);
    } catch {
      message = raw;
    }
  }

  return (
    <div className="flex min-h-screen flex-col">
      <div className="flex items-center justify-between px-4 py-4">
        <span className="text-sm font-bold text-teal-700">Need2Code</span>
        <LanguageSwitch />
      </div>
      <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
        <h1 className="text-2xl font-bold text-teal-800">{t("thanks.title")}</h1>
        <p className="mt-3 max-w-sm text-stone-600">{message}</p>
        <Link href={`/s/${publicId}`} className="mt-6 text-sm text-stone-500 hover:underline">
          {t("common.back")}
        </Link>
      </div>
    </div>
  );
}

export default function ThanksPage() {
  const { t } = useLocale();
  return (
    <Suspense fallback={<p className="p-8 text-center text-stone-500">{t("common.loading")}</p>}>
      <ThanksContent />
    </Suspense>
  );
}
