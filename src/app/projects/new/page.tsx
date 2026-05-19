"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { SiteHeader } from "@/components/site-header";

export default function NewProjectPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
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
    setLoading(true);
    const res = await fetch("/api/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(form),
    });
    const data = await res.json();
    setLoading(false);
    if (res.ok) router.push(`/projects/${data.id}`);
  }

  const fields = [
    ["title", "Project name", true],
    ["idea_description", "Product idea", true],
    ["target_users", "Target users", false],
    ["problem_statement", "Problem to solve", false],
    ["current_alternatives", "Current alternatives", false],
    ["expected_pricing", "Expected pricing", false],
    ["key_questions", "What do you want to validate most?", false],
  ] as const;

  return (
    <div className="min-h-screen">
      <SiteHeader signedIn />
      <main className="mx-auto max-w-2xl px-4 py-10">
        <h1 className="text-2xl font-bold">New validation project</h1>
        <form onSubmit={onSubmit} className="card mt-6 space-y-4">
          {fields.map(([key, label, required]) => (
            <div key={key}>
              <label className="text-sm font-medium">{label}</label>
              <textarea
                className="input mt-1 min-h-[80px]"
                value={form[key]}
                onChange={(e) => set(key, e.target.value)}
                required={required}
              />
            </div>
          ))}
          <button type="submit" className="btn btn-primary w-full" disabled={loading}>
            {loading ? "Creating…" : "Create project"}
          </button>
        </form>
      </main>
    </div>
  );
}
