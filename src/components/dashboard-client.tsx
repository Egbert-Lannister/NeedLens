"use client";

import Link from "next/link";
import { SiteHeader } from "@/components/site-header";
import { useLocale } from "@/components/locale-provider";
import { getProjectStatusLabel } from "@/i18n";
import { useState } from "react";
import { useRouter } from "next/navigation";

type DeletionPreview = { projectId: string; expectedRevision: number; impactToken: string; runCount: number;
  retainPublicDocumentIds: string[]; privateDocumentIds: string[]; purgeDocumentIds: string[]; affectedReuseProjectIds: string[]; notice: string };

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
  const router = useRouter();
  const [deletePreview, setDeletePreview] = useState<DeletionPreview | null>(null);
  const [deleteMode, setDeleteMode] = useState<"retain_shared_public" | "purge">("retain_shared_public");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const label = (cn: string, en: string) => locale === "zh" ? cn : en;
  async function showDeletion(projectId: string) {
    setBusy(true); setError("");
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}?deletionPreview=true`);
      const result = await response.json(); if (!response.ok) throw new Error(result.error);
      setDeletePreview(result); setDeleteMode("retain_shared_public");
    } catch (e) { setError(e instanceof Error ? e.message : "Failed to load deletion impact"); }
    finally { setBusy(false); }
  }
  async function confirmDeletion() {
    if (!deletePreview) return;
    setBusy(true); setError("");
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(deletePreview.projectId)}`, { method: "DELETE", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirmed: true, mode: deleteMode, expectedRevision: deletePreview.expectedRevision, impactToken: deletePreview.impactToken, idempotencyKey: crypto.randomUUID() }) });
      const result = await response.json(); if (!response.ok) throw new Error(result.error);
      setDeletePreview(null); router.refresh();
    } catch (e) { setError(e instanceof Error ? e.message : "Deletion failed"); }
    finally { setBusy(false); }
  }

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
        {error && <p role="alert" className="mt-4 text-sm text-red-700">{error}</p>}
        {deletePreview && <section className="card mt-5 border-amber-300" aria-label={label("删除项目影响确认", "Project deletion impact")}>
          <h2 className="font-semibold">{label("确认删除前，请检查共享资料与历史研究的影响", "Review shared material and research impact before deleting")}</h2>
          <p className="mt-2 text-sm">{label("将删除研究记录：", "Research runs to remove: ")}{deletePreview.runCount} · {label("已共享公开资料：", "Shared public material: ")}{deletePreview.retainPublicDocumentIds.length} · {label("私有材料：", "Private material: ")}{deletePreview.privateDocumentIds.length}</p>
          <p className="mt-2 text-sm text-stone-600">{label("受既往资料复用影响的项目数：", "Projects with prior reuse: ")}{deletePreview.affectedReuseProjectIds.length}。{label("私有及未共享材料会被删除。删除原文可能使其他项目的引用及衍生产物失效；应用外导出、独立备份和第三方副本不会同步删除。", "Private and unshared material is removed. Purging sources may invalidate citations and derived outputs in other projects. External exports, backups and provider copies are not deleted.")}</p>
          <label className="mt-3 flex gap-2 text-sm"><input type="radio" name="delete-mode" checked={deleteMode === "retain_shared_public"} onChange={() => setDeleteMode("retain_shared_public")} />{label("删除项目，但保留已共享的公开资料（默认）", "Delete project; retain already shared public material (default)")}</label>
          <label className="mt-2 flex gap-2 text-sm"><input type="radio" name="delete-mode" checked={deleteMode === "purge"} onChange={() => setDeleteMode("purge")} />{label("撤回共享，并彻底删除此项目的全部研究资料", "Revoke sharing and permanently purge all project research material")}</label>
          <details className="mt-3 text-xs"><summary>{label("查看具体影响 ID", "Inspect affected IDs")}</summary><pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap">{JSON.stringify(deletePreview, null, 2)}</pre></details>
          <div className="mt-4 flex gap-2"><button className="btn border border-red-300 text-red-700" disabled={busy} onClick={confirmDeletion}>{label("确认删除项目", "Confirm project deletion")}</button><button className="btn" disabled={busy} onClick={() => setDeletePreview(null)}>{label("取消", "Cancel")}</button></div>
        </section>}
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
              <article
                key={p.id}
                className="card block transition hover:border-teal-300"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <h2 className="font-semibold"><Link href={`/projects/${p.id}`} className="hover:text-teal-700">{p.title}</Link></h2>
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
                <button className="mt-3 text-xs text-red-700 hover:underline disabled:opacity-50" disabled={busy} onClick={() => showDeletion(p.id)}>{label("查看删除影响…", "Preview deletion…")}</button>
              </article>
            ))}
          </div>
        )}
      </main>
    </div>
  );
}
