"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { SiteHeader } from "@/components/site-header";
import { useLocale } from "@/components/locale-provider";

const FIELD_KEYS = [
  "title",
  "idea_description",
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
      const res = await fetch("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      const data = await res.json();

      if (!res.ok || !data.id) {
        setError(data.error ?? t("projectNew.createFailed"));
        setLoading(false);
        return;
      }

      setSuccess(t("projectNew.createSuccess"));
      router.push(`/projects/${data.id}`);
    } catch {
      setError(t("projectNew.createFailed"));
      setLoading(false);
    }
  }

  const requiredFields = new Set(["title", "idea_description"]);

  return (
    <div className="min-h-screen">
      <SiteHeader signedIn />
      <main className="mx-auto max-w-2xl px-4 py-10">
        <h1 className="text-2xl font-bold">{t("projectNew.title")}</h1>
        {error && (
          <p className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>
        )}
        {success && (
          <p className="mt-4 rounded-lg bg-teal-50 px-3 py-2 text-sm text-teal-900">{success}</p>
        )}
        <form onSubmit={onSubmit} className="card mt-6 space-y-4">
          {FIELD_KEYS.map((key) => (
            <div key={key}>
              <label className="text-sm font-medium">
                {t(`projectNew.fields.${key}`)}
              </label>
              {key === "title" ? (
                <input
                  className="input mt-1"
                  value={form[key]}
                  onChange={(e) => set(key, e.target.value)}
                  required={requiredFields.has(key)}
                  disabled={loading}
                />
              ) : (
                <textarea
                  className="input mt-1 min-h-[80px]"
                  value={form[key]}
                  onChange={(e) => set(key, e.target.value)}
                  required={requiredFields.has(key)}
                  disabled={loading}
                />
              )}
            </div>
          ))}
          <button type="submit" className="btn btn-primary w-full" disabled={loading}>
            {loading ? t("projectNew.creating") : t("projectNew.create")}
          </button>
        </form>
      </main>
    </div>
  );
}
