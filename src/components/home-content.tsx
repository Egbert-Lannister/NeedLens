"use client";

import Link from "next/link";
import { SiteHeader } from "@/components/site-header";
import { SiteFooter } from "@/components/site-footer";
import { useLocale } from "@/components/locale-provider";

export function HomeContent({ signedIn }: { signedIn: boolean }) {
  const { t } = useLocale();

  const steps = [
    { step: "1", title: t("home.step1Title"), desc: t("home.step1Desc") },
    { step: "2", title: t("home.step2Title"), desc: t("home.step2Desc") },
    { step: "3", title: t("home.step3Title"), desc: t("home.step3Desc") },
  ];

  return (
    <div className="min-h-screen">
      <SiteHeader signedIn={signedIn} />
      <main>
        <section className="mx-auto max-w-4xl px-4 py-20 text-center">
          <p className="mb-3 inline-flex items-center rounded-full bg-teal-50 px-3 py-1 text-xs font-semibold uppercase tracking-wide text-teal-800">
            {t("home.badge")}
          </p>
          <h1 className="mt-4 text-4xl font-bold tracking-tight text-stone-900 sm:text-5xl">
            {t("home.tagline")}
          </h1>
          <p className="mx-auto mt-6 max-w-2xl text-lg text-stone-600">{t("home.subtitle")}</p>
          <div className="mt-10 flex flex-wrap justify-center gap-4">
            <Link
              href={signedIn ? "/projects/new" : "/signup"}
              className="btn btn-primary px-6 py-3"
            >
              {t("home.ctaStart")}
            </Link>
            <Link href="/login" className="btn btn-secondary px-6 py-3">
              {t("home.ctaLogin")}
            </Link>
          </div>
        </section>

        <section className="border-t border-stone-200 bg-white py-16">
          <div className="mx-auto grid max-w-5xl gap-8 px-4 md:grid-cols-3">
            {steps.map((item) => (
              <div key={item.step} className="card">
                <span className="flex h-10 w-10 items-center justify-center rounded-full bg-teal-50 text-lg font-bold text-teal-700">
                  {item.step}
                </span>
                <h3 className="mt-3 font-semibold">{item.title}</h3>
                <p className="mt-2 text-sm text-stone-600">{item.desc}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="mx-auto max-w-3xl px-4 py-16">
          <h2 className="text-center text-2xl font-bold">{t("home.faqTitle")}</h2>
          <dl className="mt-8 space-y-6">
            <div className="card">
              <dt className="font-medium">{t("home.faq1Q")}</dt>
              <dd className="mt-1 text-sm text-stone-600">{t("home.faq1A")}</dd>
            </div>
            <div className="card">
              <dt className="font-medium">{t("home.faq2Q")}</dt>
              <dd className="mt-1 text-sm text-stone-600">{t("home.faq2A")}</dd>
            </div>
          </dl>
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}
