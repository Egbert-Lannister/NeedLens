"use client";

import Link from "next/link";
import { SiteHeader } from "@/components/site-header";
import { useLocale } from "@/components/locale-provider";
import { getProjectStatusLabel } from "@/i18n";

type ProjectItem = {
  id: string;
  title: string;
  ideaDescription: string;
  status: string;
  updatedAt: string;
  responseCount: number;
};

export function DashboardClient({ projects }: { projects: ProjectItem[] }) {
  const { t, messages, locale } = useLocale();

  return (
    <div className="min-h-screen">
      <SiteHeader signedIn />
      <main className="mx-auto max-w-5xl px-4 py-10">
        <div className="flex items-center justify-between">
          <h1 className="text-2xl font-bold">{t("dashboard.title")}</h1>
          <Link href="/projects/new" className="btn btn-primary">
            {t("header.newProject")}
          </Link>
        </div>
        {projects.length === 0 ? (
          <div className="card mt-8 text-center">
            <p className="text-stone-600">{t("dashboard.empty")}</p>
            <Link href="/projects/new" className="btn btn-primary mt-4 inline-flex">
              {t("dashboard.create")}
            </Link>
          </div>
        ) : (
          <div className="mt-6 grid gap-4">
            {projects.map((p) => (
              <Link
                key={p.id}
                href={`/projects/${p.id}`}
                className="card block transition hover:border-teal-300"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <h2 className="font-semibold">{p.title}</h2>
                  <span className="rounded-full bg-teal-50 px-2 py-0.5 text-xs text-teal-800">
                    {getProjectStatusLabel(messages, p.status)}
                  </span>
                </div>
                <p className="mt-2 line-clamp-2 text-sm text-stone-600">{p.ideaDescription}</p>
                <div className="mt-3 flex gap-4 text-xs text-stone-500">
                  <span>{t("dashboard.responses", { count: p.responseCount })}</span>
                  <span>
                    {t("dashboard.updated", {
                      date: new Date(p.updatedAt).toLocaleDateString(
                        locale === "zh" ? "zh-CN" : "en-US"
                      ),
                    })}
                  </span>
                </div>
              </Link>
            ))}
          </div>
        )}
      </main>
    </div>
  );
}
