"use client";

import { useCallback, useEffect, useState } from "react";
import ReactMarkdown from "react-markdown";
import { parseJson } from "@/lib/utils";

type Hypothesis = {
  id?: string;
  hypothesis: string;
  whyItMatters?: string | null;
  validationMethod?: string | null;
  riskLevel?: string | null;
  relatedQuestions?: string;
  orderIndex?: number;
};

type Question = {
  id?: string;
  type: string;
  title: string;
  description?: string | null;
  required: boolean;
  options: string;
  validationGoal?: string | null;
  orderIndex?: number;
};

type Survey = {
  id: string;
  title: string;
  description?: string | null;
  status: string;
  publicId?: string | null;
  questions: Question[];
  _count?: { responses: number };
};

type AiOutput = { type: string; content: string };

type Project = {
  id: string;
  title: string;
  ideaDescription: string;
  status: string;
  hypotheses: Hypothesis[];
  surveys: Survey[];
  aiOutputs: AiOutput[];
};

const TABS = [
  "overview",
  "hypotheses",
  "survey",
  "responses",
  "analysis",
  "prd",
  "prompt",
] as const;

export function ProjectWorkspace({ projectId }: { projectId: string }) {
  const [project, setProject] = useState<Project | null>(null);
  const [tab, setTab] = useState<(typeof TABS)[number]>("overview");
  const [loading, setLoading] = useState("");
  const [message, setMessage] = useState("");
  const [importPreview, setImportPreview] = useState<{
    import_id: string;
    preview: Record<string, string>[];
  } | null>(null);
  const [publicUrl, setPublicUrl] = useState("");

  const load = useCallback(async () => {
    const res = await fetch(`/api/projects/${projectId}`);
    const data = await res.json();
    if (data.project) setProject(data.project);
  }, [projectId]);

  useEffect(() => {
    load();
  }, [load]);

  const survey = project?.surveys?.[0];
  const analysisOut = project?.aiOutputs?.find((o) => o.type === "analysis_report");
  const mvpOut = project?.aiOutputs?.find((o) => o.type === "mvp_features");
  const prdOut = project?.aiOutputs?.find((o) => o.type === "prd");
  const promptOut = project?.aiOutputs?.find((o) => o.type === "coding_prompt");

  async function runAi(
    endpoint: string,
    body: Record<string, string>,
    label: string
  ) {
    setLoading(label);
    setMessage("");
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    setLoading("");
    if (!res.ok) {
      setMessage(data.error || "Request failed");
      return;
    }
    setMessage(`${label} done`);
    await load();
  }

  async function saveHypotheses() {
    if (!project) return;
    const items = project.hypotheses.map((h, i) => ({
      hypothesis: h.hypothesis,
      why_it_matters: h.whyItMatters,
      validation_method: h.validationMethod,
      risk_level: h.riskLevel,
      related_questions: parseJson<string[]>(h.relatedQuestions ?? "[]", []),
      order_index: i,
    }));
    await fetch("/api/hypotheses", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ project_id: projectId, hypotheses: items }),
    });
    setMessage("Hypotheses saved");
  }

  async function publishSurvey() {
    if (!survey) return;
    setLoading("publish");
    const res = await fetch(`/api/surveys/${survey.id}/publish`, { method: "POST" });
    const data = await res.json();
    setLoading("");
    if (res.ok) {
      setPublicUrl(data.public_url);
      setMessage("Survey published");
      await load();
    }
  }

  async function handleImport(file: File) {
    if (!survey) {
      setMessage("Generate survey first");
      return;
    }
    const fd = new FormData();
    fd.append("project_id", projectId);
    fd.append("survey_id", survey.id);
    fd.append("file", file);
    const res = await fetch("/api/imports/responses", { method: "POST", body: fd });
    const data = await res.json();
    if (res.ok) setImportPreview({ import_id: data.import_id, preview: data.preview });
    else setMessage(data.error);
  }

  async function confirmImport() {
    if (!importPreview) return;
    const res = await fetch(`/api/imports/${importPreview.import_id}/confirm`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    const data = await res.json();
    if (res.ok) {
      setMessage(`Imported ${data.imported} rows`);
      setImportPreview(null);
      await load();
    }
  }

  function copyText(text: string) {
    navigator.clipboard.writeText(text);
    setMessage("Copied to clipboard");
  }

  if (!project) {
    return <p className="p-8 text-stone-500">Loading project…</p>;
  }

  const analysis = analysisOut ? parseJson(analysisOut.content, {}) : null;
  const mvp = mvpOut ? parseJson(mvpOut.content, {}) : null;
  const prdMarkdown = prdOut
    ? parseJson<{ markdown?: string }>(prdOut.content, {}).markdown ?? prdOut.content
    : "";
  const promptMarkdown = promptOut
    ? parseJson<{ markdown?: string }>(promptOut.content, {}).markdown ?? promptOut.content
    : "";

  return (
    <div>
      <div className="border-b border-stone-200 bg-white">
        <div className="mx-auto max-w-6xl px-4 py-6">
          <h1 className="text-2xl font-bold">{project.title}</h1>
          <p className="mt-1 text-sm text-stone-500">{project.ideaDescription}</p>
          <nav className="mt-4 flex flex-wrap gap-1">
            {TABS.map((t) => (
              <button
                key={t}
                type="button"
                className={`tab capitalize ${tab === t ? "tab-active" : ""}`}
                onClick={() => setTab(t)}
              >
                {t}
              </button>
            ))}
          </nav>
        </div>
      </div>

      <div className="mx-auto max-w-6xl px-4 py-6">
        {message && (
          <p className="mb-4 rounded-lg bg-teal-50 px-3 py-2 text-sm text-teal-900">{message}</p>
        )}

        {tab === "overview" && (
          <div className="card space-y-4">
            <p className="text-sm text-stone-600">
              Workflow: generate hypotheses → survey → collect responses → analysis → PRD →
              coding prompt.
            </p>
            <ol className="list-decimal space-y-2 pl-5 text-sm">
              <li>Status: <strong>{project.status}</strong></li>
              <li>Hypotheses: {project.hypotheses.length}</li>
              <li>Survey questions: {survey?.questions.length ?? 0}</li>
              <li>Responses: {survey?._count?.responses ?? 0}</li>
            </ol>
          </div>
        )}

        {tab === "hypotheses" && (
          <div className="space-y-4">
            <button
              type="button"
              className="btn btn-primary"
              disabled={!!loading}
              onClick={() =>
                runAi("/api/ai/generate-hypotheses", { project_id: projectId }, "Hypotheses")
              }
            >
              {loading === "Hypotheses" ? "Generating…" : "Generate hypotheses"}
            </button>
            {project.hypotheses.map((h, i) => (
              <div key={h.id ?? i} className="card space-y-2">
                <textarea
                  className="input min-h-[60px]"
                  value={h.hypothesis}
                  onChange={(e) => {
                    const next = [...project.hypotheses];
                    next[i] = { ...h, hypothesis: e.target.value };
                    setProject({ ...project, hypotheses: next });
                  }}
                />
                <p className="text-xs text-stone-500">
                  Risk: {h.riskLevel} · {h.whyItMatters}
                </p>
              </div>
            ))}
            <button type="button" className="btn btn-secondary" onClick={saveHypotheses}>
              Save edits
            </button>
          </div>
        )}

        {tab === "survey" && (
          <div className="space-y-4">
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className="btn btn-primary"
                disabled={!!loading}
                onClick={() =>
                  runAi("/api/ai/generate-survey", { project_id: projectId }, "Survey")
                }
              >
                {loading === "Survey" ? "Generating…" : "Generate survey"}
              </button>
              {survey && (
                <>
                  <button type="button" className="btn btn-secondary" onClick={publishSurvey}>
                    Publish H5 link
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => {
                      const md = survey.questions
                        .map((q, i) => `${i + 1}. ${q.title}`)
                        .join("\n");
                      copyText(md);
                    }}
                  >
                    Copy as text
                  </button>
                </>
              )}
            </div>
            {publicUrl && (
              <p className="text-sm">
                H5 link:{" "}
                <a href={publicUrl} className="text-teal-700 underline" target="_blank" rel="noreferrer">
                  {publicUrl}
                </a>
              </p>
            )}
            {survey?.questions.map((q, i) => (
              <div key={q.id ?? i} className="card">
                <p className="text-xs text-teal-700">{q.type} · {q.validationGoal}</p>
                <p className="font-medium">{q.title}</p>
                <p className="text-sm text-stone-500">
                  {parseJson<string[]>(q.options, []).join(" · ")}
                </p>
              </div>
            ))}
          </div>
        )}

        {tab === "responses" && (
          <div className="card space-y-4">
            <p className="text-sm text-stone-600">
              Upload CSV or Excel from Tencent Survey, Google Forms, etc. Or publish H5 to collect
              responses automatically.
            </p>
            <input
              type="file"
              accept=".csv,.xlsx,.xls"
              onChange={(e) => e.target.files?.[0] && handleImport(e.target.files[0])}
            />
            {importPreview && (
              <div>
                <p className="text-sm">Preview ({importPreview.preview.length} rows shown)</p>
                <pre className="mt-2 max-h-40 overflow-auto rounded bg-stone-50 p-2 text-xs">
                  {JSON.stringify(importPreview.preview.slice(0, 3), null, 2)}
                </pre>
                <button type="button" className="btn btn-primary mt-2" onClick={confirmImport}>
                  Confirm import
                </button>
              </div>
            )}
            <p>Total responses: {survey?._count?.responses ?? 0}</p>
          </div>
        )}

        {tab === "analysis" && (
          <div className="space-y-4">
            <button
              type="button"
              className="btn btn-primary"
              disabled={!!loading || !survey}
              onClick={() =>
                runAi("/api/ai/analyze-responses", {
                  project_id: projectId,
                  survey_id: survey!.id,
                }, "Analysis")
              }
            >
              {loading === "Analysis" ? "Analyzing…" : "Generate analysis report"}
            </button>
            {analysis && (
              <div className="card prose-output">
                <p>
                  <strong>Conclusion:</strong> {(analysis as { conclusion?: string }).conclusion}
                </p>
                <ReactMarkdown>
                  {(analysis as { full_markdown?: string }).full_markdown ??
                    (analysis as { executive_summary?: string }).executive_summary ??
                    ""}
                </ReactMarkdown>
                {mvp && (
                  <div className="mt-6">
                    <h3 className="font-semibold">MVP priorities</h3>
                    <pre className="mt-2 overflow-auto rounded bg-stone-50 p-3 text-xs">
                      {JSON.stringify(mvp, null, 2)}
                    </pre>
                  </div>
                )}
                <button
                  type="button"
                  className="btn btn-secondary mt-4"
                  onClick={() =>
                    copyText((analysis as { full_markdown?: string }).full_markdown ?? "")
                  }
                >
                  Copy report
                </button>
              </div>
            )}
          </div>
        )}

        {tab === "prd" && (
          <div className="space-y-4">
            <button
              type="button"
              className="btn btn-primary"
              disabled={!!loading}
              onClick={() =>
                runAi("/api/ai/generate-prd", { project_id: projectId }, "PRD")
              }
            >
              {loading === "PRD" ? "Generating…" : "Generate PRD"}
            </button>
            {prdMarkdown && (
              <div className="card prose-output">
                <ReactMarkdown>{prdMarkdown}</ReactMarkdown>
                <button
                  type="button"
                  className="btn btn-secondary mt-4"
                  onClick={() => copyText(prdMarkdown)}
                >
                  Copy PRD
                </button>
              </div>
            )}
          </div>
        )}

        {tab === "prompt" && (
          <div className="space-y-4">
            <div className="flex gap-2">
              <button
                type="button"
                className="btn btn-primary"
                disabled={!!loading}
                onClick={() =>
                  runAi("/api/ai/generate-coding-prompt", {
                    project_id: projectId,
                    tool: "cursor",
                  }, "Prompt")
                }
              >
                Generate Cursor prompt
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={!!loading}
                onClick={() =>
                  runAi("/api/ai/generate-coding-prompt", {
                    project_id: projectId,
                    tool: "claude",
                  }, "Prompt")
                }
              >
                Generate Claude Code prompt
              </button>
            </div>
            {promptMarkdown && (
              <div className="card">
                <pre className="max-h-[500px] overflow-auto whitespace-pre-wrap text-xs">
                  {promptMarkdown}
                </pre>
                <button
                  type="button"
                  className="btn btn-primary mt-4"
                  onClick={() => copyText(promptMarkdown)}
                >
                  Copy prompt
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
