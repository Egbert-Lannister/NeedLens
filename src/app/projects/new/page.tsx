"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import Link from "next/link";
import { SiteHeader } from "@/components/site-header";
import { useLocale } from "@/components/locale-provider";

const FIELD_KEYS = [
  "title",
  "target_users",
  "problem_statement",
  "current_alternatives",
  "expected_pricing",
  "key_questions",
] as const;

export default function NewProjectPage() {
  const router = useRouter();
  const { t } = useLocale();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [inputKind, setInputKind] = useState<"idea" | "question">("idea");
  const [createdProjectId, setCreatedProjectId] = useState<string | null>(null);
  const [form, setForm] = useState({
    title: "",
    idea_description: "",
    target_users: "",
    problem_statement: "",
    current_alternatives: "",
    expected_pricing: "",
    key_questions: "",
  });

  function set(field: string, value: string) {
    setForm((f) => ({ ...f, [field]: value }));
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (loading) return;

    setLoading(true);
    setError("");
    setSuccess("");

    try {
      const objective = form.idea_description.trim();
      if (!objective) throw new Error(t("projectNew.createFailed"));
      let projectId = createdProjectId;
      if (!projectId) {
        const res = await fetch("/api/projects", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...form, input_kind: inputKind, idea_description: objective,
            title: form.title.trim() || Array.from(objective.replace(/\s+/g, " ")).slice(0, 80).join("") }),
        });
        const data = await res.json();
        if (!res.ok || !data.id) throw new Error(data.error ?? t("projectNew.createFailed"));
        projectId = data.id as string;
        setCreatedProjectId(projectId);
      }
      const runResponse = await fetch(`/api/projects/${projectId}/agent/runs`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ objective, input_kind: inputKind }),
      });
      if (!runResponse.ok) {
        setError(t("research.runCreateFailed"));
        setLoading(false);
        return;
      }
      setSuccess(t("projectNew.createSuccess"));
      router.push(`/projects/${projectId}?tab=agent`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("projectNew.createFailed"));
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen">
      <SiteHeader signedIn />
      <main className="mx-auto max-w-2xl px-4 py-10">
        <h1 className="text-2xl font-bold">{t("research.projectTitle")}</h1>
        <p className="mt-2 text-sm text-stone-600">{t("research.projectHint")}</p>
        {error && (
          <div role="alert" className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800"><p>{error}</p>{createdProjectId && <Link className="mt-2 inline-block underline" href={`/projects/${createdProjectId}?tab=agent`}>{t("research.openWorkspace")}</Link>}</div>
        )}
        {success && (
          <p className="mt-4 rounded-lg bg-teal-50 px-3 py-2 text-sm text-teal-900">{success}</p>
        )}
        <form onSubmit={onSubmit} className="card mt-6 space-y-4">
          <fieldset className="flex flex-wrap gap-4 text-sm"><legend className="mb-2 font-medium">{t("research.inputKind")}</legend>{(["idea", "question"] as const).map((kind) => <label key={kind} className="flex items-center gap-2"><input type="radio" name="input-kind" checked={inputKind === kind} onChange={() => setInputKind(kind)} disabled={loading || Boolean(createdProjectId)} />{t(`research.kind.${kind}`)}</label>)}</fieldset>
          <label className="block space-y-1 text-sm"><span className="font-medium">{t("research.objective")}</span><textarea className="input min-h-36" value={form.idea_description} onChange={(event) => set("idea_description", event.target.value)} placeholder={t("research.objectivePlaceholder")} required disabled={loading || Boolean(createdProjectId)} /></label>
          <details className="rounded-lg border border-stone-200 p-3"><summary className="cursor-pointer text-sm font-medium">{t("research.projectDetails")}</summary><div className="mt-4 space-y-4">{FIELD_KEYS.map((key) => (
            <div key={key}>
              <label className="text-sm font-medium">
                {t(`projectNew.fields.${key}`)}
              </label>
              {key === "title" ? (
                <input
                  className="input mt-1"
                  value={form[key]}
                  onChange={(e) => set(key, e.target.value)}
                  disabled={loading || Boolean(createdProjectId)}
                />
              ) : (
                <textarea
                  className="input mt-1 min-h-[80px]"
                  value={form[key]}
                  onChange={(e) => set(key, e.target.value)}
                  disabled={loading || Boolean(createdProjectId)}
                />
              )}
            </div>
          ))}</div></details>
          <button type="submit" className="btn btn-primary w-full" disabled={loading || !form.idea_description.trim()}>
            {loading ? t("projectNew.creating") : t("research.createProject")}
          </button>
        </form>
      </main>
    </div>
  );
}
