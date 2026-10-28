"use client";

import { useCallback, useEffect, useState } from "react";
import ReactMarkdown from "react-markdown";
import { parseJson, appUrl } from "@/lib/utils";
import { surveyToMarkdown, surveyToPlainText } from "@/lib/survey-export";
import { downloadTextFile } from "@/lib/client-download";
import type { ShareCopyType } from "@/lib/share-templates";
import { LanguageSwitch } from "@/components/language-switch";
import { useLocale } from "@/components/locale-provider";
import { getProjectStatusLabel } from "@/i18n";
import { PublicSignalPanel } from "@/components/signals/PublicSignalPanel";
import { EvidenceBoardPanel } from "@/components/signals/EvidenceBoardPanel";
import { MarketSignalDiscoveryPanel } from "@/components/discovery/MarketSignalDiscoveryPanel";
import { ValidationAgentPanel } from "@/components/agent/ValidationAgentPanel";
import { ResearchAgentPanel } from "@/components/agent/ResearchAgentPanel";
import { ProjectResearchView } from "@/components/agent/ProjectResearchView";
import type { ResearchRunView } from "@/lib/research/types";
import { isMaintainerScenario } from "@/lib/signals/scenario-detection";
import { formatMvpPriorities, friendlyLabel } from "@/lib/ui/labels";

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
  thankYouMessage?: string | null;
  questions: Question[];
  _count?: { responses: number };
};

type AiOutput = { type: string; content: string };

type Project = {
  id: string;
  title: string;
  ideaDescription: string;
  targetUsers?: string | null;
  problemStatement?: string | null;
  currentAlternatives?: string | null;
  status: string;
  hypotheses: Hypothesis[];
  surveys: Survey[];
  aiOutputs: AiOutput[];
};

const TAB_KEYS = [
  "overview",
  "hypotheses",
  "survey",
  "responses",
  "analysis",
  "agent",
  "discovery",
  "publicSignals",
  "evidenceBoard",
  "prd",
  "prompt",
] as const;

type TabKey = (typeof TAB_KEYS)[number];
type TabGroup = "validate" | "evidence" | "build";

const TAB_GROUPS: Record<TabGroup, TabKey[]> = {
  validate: ["overview", "hypotheses", "survey", "responses", "analysis"],
  evidence: ["discovery", "publicSignals", "evidenceBoard", "agent"],
  build: ["prd", "prompt"],
};

function groupForTab(key: TabKey): TabGroup {
  if (TAB_GROUPS.evidence.includes(key)) return "evidence";
  if (TAB_GROUPS.build.includes(key)) return "build";
  return "validate";
}

const QUESTION_TYPES = ["single_choice", "multiple_choice", "text", "rating", "number"];

export function ProjectWorkspace({ projectId }: { projectId: string }) {
  const { t, locale, messages } = useLocale();
  const [project, setProject] = useState<Project | null>(null);
  const [tab, setTab] = useState<TabKey>("overview");
  const [tabGroup, setTabGroup] = useState<TabGroup>("validate");
  const [researchRuns,setResearchRuns]=useState<ResearchRunView[]>([]);
  const [researchId,setResearchId]=useState<string|null>(null);
  const [researchLoaded,setResearchLoaded]=useState(false);
  const [researchError,setResearchError]=useState("");
  const [showLegacy,setShowLegacy]=useState(false);
  const selectedResearch=researchRuns.find(run=>run.id===researchId);
  const updateResearch=useCallback((run:ResearchRunView)=>{
    setResearchRuns(items=>[run,...items.filter(item=>item.id!==run.id)]);
    setResearchId(run.id);
  },[]);
  const navigateResearch=(next:string)=>{
    if(!TAB_KEYS.includes(next as TabKey))return;
    setTab(next as TabKey);setTabGroup(groupForTab(next as TabKey));
    const url=new URL(window.location.href);url.searchParams.set("tab",next);
    window.history.replaceState(null,"",url);
  };
  useEffect(()=>{
    const controller=new AbortController();
    // Re-read through the authorized run endpoint when changing pages. Never
    // copy snapshots into the unrelated legacy survey/signal tables.
    setResearchLoaded(false);setResearchError("");
    fetch(`/api/projects/${projectId}/agent/runs`,{cache:"no-store",signal:controller.signal})
      .then(async response=>{if(!response.ok)throw Error("无法读取研究结果，请刷新重试。");return response.json();})
      .then(data=>{const runs=(data.runs??[]).filter((run:ResearchRunView)=>run.engine_version===3&&run.research);setResearchRuns(runs);setResearchId(id=>runs.some((run:ResearchRunView)=>run.id===id)?id:runs[0]?.id??null);})
      .catch(error=>{if(!controller.signal.aborted){setResearchError(String(error));setResearchRuns([]);}})
      .finally(()=>{if(!controller.signal.aborted)setResearchLoaded(true);});
    return()=>controller.abort();
  },[projectId,tab]);
  useEffect(() => {
    const requested = new URLSearchParams(window.location.search).get("tab");
    if (requested && TAB_KEYS.includes(requested as TabKey)) {
      setTab(requested as TabKey);
      setTabGroup(groupForTab(requested as TabKey));
    }
  }, []);
  const [editingPrdSource, setEditingPrdSource] = useState(false);
  const [loading, setLoading] = useState("");
  const [message, setMessage] = useState("");
  const [aiProvider, setAiProvider] = useState("");
  const [importPreview, setImportPreview] = useState<{
    import_id: string;
    preview: Record<string, string>[];
  } | null>(null);
  const [publicUrl, setPublicUrl] = useState("");
  const [thankYouMessage, setThankYouMessage] = useState("");
  const [shareCopy, setShareCopy] = useState<{ type: string; copy: string } | null>(null);
  const [editingPrd, setEditingPrd] = useState("");
  const [localPromptMarkdown, setLocalPromptMarkdown] = useState("");
  const [hasMultiSignalContext, setHasMultiSignalContext] = useState(false);
  const [developmentMode, setDevelopmentMode] = useState<
    "greenfield" | "patch_existing"
  >("greenfield");
  const [actionPlanMarkdown, setActionPlanMarkdown] = useState("");

  const load = useCallback(async () => {
    const res = await fetch(`/api/projects/${projectId}`, { cache: "no-store" });
    const data = await res.json();
    if (data.project) {
      setProject(data.project);
      const sv = data.project.surveys?.[0];
      if (sv?.thankYouMessage) setThankYouMessage(sv.thankYouMessage);
      if (sv?.publicId) setPublicUrl(appUrl(`/s/${sv.publicId}`));
      setDevelopmentMode(
        isMaintainerScenario(data.project) ? "patch_existing" : "greenfield"
      );
      const planOut = (data.project.aiOutputs as AiOutput[] | undefined)?.find(
        (o) => o.type === "action_plan"
      );
      if (planOut) {
        const parsed = parseJson<{ markdown?: string }>(planOut.content, {});
        setActionPlanMarkdown(parsed.markdown ?? planOut.content);
      }
    }
  }, [projectId]);

  useEffect(() => {
    load();
    fetch("/api/ai/status")
      .then((r) => r.json())
      .then((d) => setAiProvider(d.label ?? d.provider ?? "unknown"));
    fetch(`/api/projects/${projectId}/evidence-board`)
      .then((r) => r.json())
      .then((d) => {
        const signals = Array.isArray(d.signals) ? d.signals : [];
        setHasMultiSignalContext(
          signals.some((s: { type?: string }) => s.type !== "survey")
        );
      })
      .catch(() => {
        setHasMultiSignalContext(false);
      });
  }, [load, projectId]);

  const survey = project?.surveys?.[0];
  const analysisOut = project?.aiOutputs?.find((o) => o.type === "analysis_report");
  const mvpOut = project?.aiOutputs?.find((o) => o.type === "mvp_features");
  const prdOut = project?.aiOutputs?.find((o) => o.type === "prd");
  const promptOut = project?.aiOutputs?.find((o) => o.type === "coding_prompt");

  useEffect(() => {
    if (!promptOut) return;
    const markdown =
      parseJson<{ markdown?: string }>(promptOut.content, {}).markdown ?? promptOut.content;
    setLocalPromptMarkdown(markdown);
  }, [promptOut]);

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
    if (!res.ok) {
      setLoading("");
      if (res.status === 409 && typeof data.action_plan_markdown === "string") {
        setActionPlanMarkdown(data.action_plan_markdown);
        setMessage(
          data.error
            ? `${data.error} ${t("workspace.seeActionPlan")}`
            : t("workspace.buildBlockedSeePlan")
        );
        return;
      }
      setMessage(data.error || t("workspace.requestFailed"));
      return;
    }

    if (label === "PRD" && typeof data.prd === "string") {
      setEditingPrd(data.prd);
      setProject((prev) =>
        prev
          ? {
              ...prev,
              status: "prd_generated",
              aiOutputs: [
                { type: "prd", content: JSON.stringify({ markdown: data.prd }) },
                ...prev.aiOutputs.filter((output) => output.type !== "prd"),
              ],
            }
          : prev
      );
    }

    if (label === "Prompt" && typeof data.prompt === "string") {
      setLocalPromptMarkdown(data.prompt);
      setProject((prev) =>
        prev
          ? {
              ...prev,
              aiOutputs: [
                {
                  type: "coding_prompt",
                  content: JSON.stringify({
                    markdown: data.prompt,
                    tool: data.tool ?? body.tool ?? "cursor",
                  }),
                },
                ...prev.aiOutputs.filter((output) => output.type !== "coding_prompt"),
              ],
            }
          : prev
      );
    }

    setLoading("");
    setMessage(`${label} ${t("common.done")}`);
    await load();
  }

  async function saveHypotheses() {
    if (!project) return;
    const items = project.hypotheses.map((h, i) => ({
      hypothesis: h.hypothesis,
      why_it_matters: h.whyItMatters,
      validation_method: h.validationMethod,
      risk_level: h.riskLevel ?? "medium",
      related_questions: parseJson<string[]>(h.relatedQuestions ?? "[]", []),
      order_index: i,
    }));
    await fetch("/api/hypotheses", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ project_id: projectId, hypotheses: items }),
    });
    setMessage(t("workspace.hypothesesSaved"));
  }

  function addHypothesis() {
    if (!project) return;
    setProject({
      ...project,
      hypotheses: [
        ...project.hypotheses,
        {
          hypothesis: t("workspace.newHypothesis"),
          whyItMatters: "",
          validationMethod: "",
          riskLevel: "medium",
          relatedQuestions: "[]",
        },
      ],
    });
  }

  function removeHypothesis(index: number) {
    if (!project) return;
    setProject({
      ...project,
      hypotheses: project.hypotheses.filter((_, i) => i !== index),
    });
  }

  async function saveSurvey() {
    if (!survey || !project) return;
    setLoading("save-survey");
    const questions = survey.questions.map((q, i) => ({
      type: q.type,
      title: q.title,
      description: q.description,
      required: q.required,
      options: parseJson<string[]>(q.options, []),
      validation_goal: q.validationGoal,
      order_index: i,
    }));
    const res = await fetch(`/api/surveys/${survey.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: survey.title,
        description: survey.description,
        thank_you_message: thankYouMessage,
        questions,
      }),
    });
    setLoading("");
    if (res.ok) {
      setMessage(t("workspace.surveySaved"));
      await load();
    }
  }

  function updateQuestion(index: number, patch: Partial<Question>) {
    if (!survey || !project) return;
    const questions = [...survey.questions];
    questions[index] = { ...questions[index], ...patch };
    const surveys = [{ ...survey, questions }];
    setProject({ ...project, surveys });
  }

  function addQuestion() {
    if (!survey || !project) return;
    const surveys = [
      {
        ...survey,
        questions: [
          ...survey.questions,
          {
            type: "text",
            title: t("workspace.newQuestion"),
            required: false,
            options: "[]",
            validationGoal: "",
          },
        ],
      },
    ];
    setProject({ ...project, surveys });
  }

  function removeQuestion(index: number) {
    if (!survey || !project) return;
    const surveys = [
      {
        ...survey,
        questions: survey.questions.filter((_, i) => i !== index),
      },
    ];
    setProject({ ...project, surveys });
  }

  async function publishSurvey() {
    if (!survey) return;
    setLoading("publish");
    const res = await fetch(`/api/surveys/${survey.id}/publish`, { method: "POST" });
    const data = await res.json();
    setLoading("");
    if (res.ok) {
      setPublicUrl(data.public_url);
      setMessage(t("workspace.surveyPublished"));
      await load();
    }
  }

  async function closeSurvey() {
    if (!survey) return;
    await fetch(`/api/surveys/${survey.id}/close`, { method: "POST" });
    setMessage(t("workspace.surveyClosed"));
    await load();
  }

  async function loadShareCopy(type: ShareCopyType) {
    const res = await fetch(
      `/api/projects/${projectId}/share-copy?type=${type}&lang=${locale}`
    );
    const data = await res.json();
    if (res.ok) setShareCopy({ type: data.label, copy: data.copy });
  }

  async function handleImport(file: File) {
    if (!survey) {
      setMessage(t("workspace.generateSurveyFirst"));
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
      setMessage(t("workspace.importedRows", { count: data.imported }));
      setImportPreview(null);
      await load();
    }
  }

  function copyText(text: string) {
    navigator.clipboard.writeText(text);
    setMessage(t("workspace.copied"));
  }

  function exportSurveyMarkdown() {
    if (!survey) return;
    const qs = survey.questions as Parameters<typeof surveyToMarkdown>[2];
    downloadTextFile(
      `survey-${survey.id}.md`,
      surveyToMarkdown(survey.title, survey.description ?? null, qs)
    );
    setMessage(t("workspace.downloadedMd"));
  }

  if (!project) {
    return <p className="p-8 text-stone-500">{t("workspace.loading")}</p>;
  }

  const analysis = analysisOut ? parseJson<Record<string, unknown>>(analysisOut.content, {}) : null;
  const mvp = mvpOut ? parseJson(mvpOut.content, {}) : null;
  const prdMarkdown = prdOut
    ? parseJson<{ markdown?: string }>(prdOut.content, {}).markdown ?? prdOut.content
    : "";
  const promptMarkdown =
    localPromptMarkdown ||
    (promptOut
      ? parseJson<{ markdown?: string }>(promptOut.content, {}).markdown ?? promptOut.content
      : "");

  const displayPrd = editingPrd || prdMarkdown;

  return (
    <div>
      <div className="border-b border-stone-200 bg-white">
        <div className="mx-auto max-w-6xl px-4 py-6">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-bold">{project.title}</h1>
            <span className="rounded-full bg-teal-50 px-3 py-1 text-xs font-medium text-teal-800">
              {getProjectStatusLabel(messages, project.status)}
            </span>
          </div>
          <p className="mt-1 text-sm text-stone-500">{project.ideaDescription}</p>
          <nav className="mt-4 space-y-2">
            <div className="flex flex-wrap gap-2">
              {(Object.keys(TAB_GROUPS) as TabGroup[]).map((group) => (
                <button
                  key={group}
                  type="button"
                  className={`rounded-full px-3 py-1 text-sm font-medium ${
                    tabGroup === group
                      ? "bg-teal-700 text-white"
                      : "bg-stone-100 text-stone-600 hover:bg-stone-200"
                  }`}
                  onClick={() => {
                    setTabGroup(group);
                    if (!TAB_GROUPS[group].includes(tab)) {
                      setTab(TAB_GROUPS[group][0]);
                    }
                  }}
                >
                  {t(`tabGroups.${group}`)}
                </button>
              ))}
              <LanguageSwitch />
            </div>
            <div className="flex flex-wrap items-center gap-1">
              {TAB_GROUPS[tabGroup].map((key) => (
                <button
                  key={key}
                  type="button"
                  className={`tab ${tab === key ? "tab-active" : ""}`}
                  onClick={() => {
                    navigateResearch(key);
                  }}
                >
                  {selectedResearch&&!showLegacy&&locale==="zh"?({hypotheses:"研究问题",analysis:"研究报告",discovery:"采集记录",publicSignals:"公开材料"} as Partial<Record<TabKey,string>>)[key]??t(`tabs.${key}`):t(`tabs.${key}`)}
                </button>
              ))}
            </div>
          </nav>
        </div>
      </div>

      <div className="mx-auto max-w-6xl px-4 py-6">
        {message && (
          <p className="mb-4 rounded-lg bg-teal-50 px-3 py-2 text-sm text-teal-900">{message}</p>
        )}

        {selectedResearch&&<div className="mb-4 flex flex-wrap items-center gap-3 text-sm"><button className="btn btn-secondary" onClick={()=>setShowLegacy(value=>!value)}>{showLegacy?(locale==="zh"?"返回统一研究结果":"Return to research results"):(locale==="zh"?"打开独立问卷与旧工作区":"Open separate surveys and legacy workspace")}</button><span>{locale==="zh"?"问卷、独立采集和旧产物保留原记录，不与当前研究混算。":"Separate surveys, collections and legacy outputs retain their own records."}</span></div>}
        {!researchLoaded ? <p className="card" role="status">{locale==="zh"?"正在读取当前研究版本…":"Loading research revision…"}</p> : researchError ? <p className="card" role="alert">{researchError}</p> : selectedResearch&&!showLegacy ? <div className="space-y-5">
          <section className="card space-y-3">
            <label className="block text-sm font-medium">{locale==="zh"?"各页面共用的研究":"Research shared across pages"}<select className="input mt-2" value={researchId??""} onChange={event=>setResearchId(event.target.value)}>{researchRuns.map(run=><option key={run.id} value={run.id}>{run.objective}</option>)}</select></label>
            <p className="text-xs text-stone-600">r{selectedResearch.research.revision} · {selectedResearch.research.snapshotId?`${locale==="zh"?"快照":"Snapshot"} ${selectedResearch.research.snapshotId}`:locale==="zh"?"尚未封存快照":"No snapshot yet"} · {selectedResearch.status==="awaiting_approval"?(locale==="zh"?"模型审核完成，待人工确认":"Model reviewed; awaiting confirmation"):selectedResearch.status}</p>
          </section>
          {tab==="agent"?<ResearchAgentPanel key={selectedResearch.id} projectId={projectId} projectTitle={project.title} runId={selectedResearch.id} onRunChange={updateResearch}/>:<ProjectResearchView run={selectedResearch} tab={tab} navigate={navigateResearch}/>}
        </div> : <>
        {tab === "overview" && (
          <div className="card space-y-4">
            <p className="text-sm text-stone-600">{t("workspace.workflow")}</p>
            <p className="text-xs text-stone-500">
              {t("workspace.aiProvider", { label: aiProvider || t("common.loading") })}
            </p>
            <ol className="list-decimal space-y-2 pl-5 text-sm">
              <li>
                {t("workspace.status")}:{" "}
                <strong>{getProjectStatusLabel(messages, project.status)}</strong>
              </li>
              <li>
                {t("workspace.hypothesesCount")}: {project.hypotheses.length}
              </li>
              <li>
                {t("workspace.questionsCount")}: {survey?.questions.length ?? 0}
              </li>
              <li>
                {t("workspace.responsesCount")}: {survey?._count?.responses ?? 0}
              </li>
            </ol>
          </div>
        )}

        {tab === "hypotheses" && (
          <div className="space-y-4">
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className="btn btn-primary"
                disabled={!!loading}
                onClick={() =>
                  runAi("/api/ai/generate-hypotheses", { project_id: projectId }, "Hypotheses")
                }
              >
                {loading === "Hypotheses"
                  ? t("workspace.generatingHypotheses")
                  : t("workspace.generateHypotheses")}
              </button>
              <button type="button" className="btn btn-secondary" onClick={addHypothesis}>
                {t("workspace.addHypothesis")}
              </button>
            </div>
            {project.hypotheses.map((h, i) => (
              <div key={h.id ?? i} className="card space-y-2">
                <textarea
                  className="input min-h-[60px]"
                  placeholder={t("workspace.newHypothesis")}
                  value={h.hypothesis}
                  onChange={(e) => {
                    const next = [...project.hypotheses];
                    next[i] = { ...h, hypothesis: e.target.value };
                    setProject({ ...project, hypotheses: next });
                  }}
                />
                <textarea
                  className="input min-h-[40px] text-sm"
                  placeholder={t("workspace.whyItMatters")}
                  value={h.whyItMatters ?? ""}
                  onChange={(e) => {
                    const next = [...project.hypotheses];
                    next[i] = { ...h, whyItMatters: e.target.value };
                    setProject({ ...project, hypotheses: next });
                  }}
                />
                <div className="flex flex-wrap gap-2">
                  <select
                    className="input w-auto"
                    value={h.riskLevel ?? "medium"}
                    onChange={(e) => {
                      const next = [...project.hypotheses];
                      next[i] = { ...h, riskLevel: e.target.value };
                      setProject({ ...project, hypotheses: next });
                    }}
                  >
                    <option value="high">{t("workspace.riskHigh")}</option>
                    <option value="medium">{t("workspace.riskMedium")}</option>
                    <option value="low">{t("workspace.riskLow")}</option>
                  </select>
                  <button
                    type="button"
                    className="text-sm text-red-600"
                    onClick={() => removeHypothesis(i)}
                  >
                    {t("common.delete")}
                  </button>
                </div>
              </div>
            ))}
            <button type="button" className="btn btn-secondary" onClick={saveHypotheses}>
              {t("workspace.saveHypotheses")}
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
                {loading === "Survey"
                  ? t("workspace.generatingSurvey")
                  : t("workspace.generateSurvey")}
              </button>
              {survey && (
                <>
                  <button type="button" className="btn btn-secondary" onClick={saveSurvey}>
                    {t("workspace.saveSurvey")}
                  </button>
                  <button type="button" className="btn btn-secondary" onClick={publishSurvey}>
                    {t("workspace.publishSurvey")}
                  </button>
                  {survey.status === "published" && (
                    <button type="button" className="btn btn-secondary" onClick={closeSurvey}>
                      {t("workspace.closeSurvey")}
                    </button>
                  )}
                  <button type="button" className="btn btn-secondary" onClick={exportSurveyMarkdown}>
                    {t("workspace.exportMarkdown")}
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => {
                      if (!survey) return;
                      const qs = survey.questions as Parameters<typeof surveyToPlainText>[2];
                      copyText(surveyToPlainText(survey.title, survey.description ?? null, qs));
                    }}
                  >
                    {t("workspace.copyAsText")}
                  </button>
                  <button type="button" className="btn btn-secondary" onClick={addQuestion}>
                    {t("workspace.addQuestion")}
                  </button>
                </>
              )}
            </div>

            {survey && (
              <div className="card space-y-3">
                <label className="text-sm font-medium">{t("workspace.thankYouLabel")}</label>
                <input
                  className="input"
                  value={thankYouMessage}
                  onChange={(e) => setThankYouMessage(e.target.value)}
                  placeholder={t("workspace.thankYouPlaceholder")}
                />
              </div>
            )}

            {publicUrl && (
              <p className="text-sm">
                {t("workspace.surveyLink")}:{" "}
                <a href={publicUrl} className="text-teal-700 underline" target="_blank" rel="noreferrer">
                  {publicUrl}
                </a>
              </p>
            )}

            <div className="card">
              <h3 className="font-semibold">{t("workspace.shareTemplates")}</h3>
              <div className="mt-2 flex flex-wrap gap-2">
                {(
                  [
                    ["moments", "workspace.shareMoments"],
                    ["dm", "workspace.shareDm"],
                    ["interview", "workspace.shareInterview"],
                  ] as const
                ).map(([shareType, labelKey]) => (
                  <button
                    key={shareType}
                    type="button"
                    className="btn btn-secondary text-xs"
                    onClick={() => loadShareCopy(shareType)}
                  >
                    {t(labelKey)}
                  </button>
                ))}
              </div>
              {shareCopy && (
                <div className="mt-3">
                  <p className="text-xs text-stone-500">{shareCopy.type}</p>
                  <pre className="mt-2 whitespace-pre-wrap rounded bg-stone-50 p-3 text-xs">
                    {shareCopy.copy}
                  </pre>
                  <button
                    type="button"
                    className="btn btn-primary mt-2"
                    onClick={() => copyText(shareCopy.copy)}
                  >
                    {t("workspace.copyShare")}
                  </button>
                </div>
              )}
            </div>

            {survey?.questions.map((q, i) => (
              <div key={q.id ?? i} className="card space-y-2">
                <div className="flex flex-wrap gap-2">
                  <select
                    className="input w-auto text-xs"
                    value={q.type}
                    onChange={(e) => updateQuestion(i, { type: e.target.value })}
                  >
                    {QUESTION_TYPES.map((qt) => (
                      <option key={qt} value={qt}>
                        {friendlyLabel(t, "labels.questionType", qt)}
                      </option>
                    ))}
                  </select>
                  <label className="flex items-center gap-1 text-xs">
                    <input
                      type="checkbox"
                      checked={q.required}
                      onChange={(e) => updateQuestion(i, { required: e.target.checked })}
                    />
                    {t("common.required")}
                  </label>
                  <button
                    type="button"
                    className="text-xs text-red-600"
                    onClick={() => removeQuestion(i)}
                  >
                    {t("common.delete")}
                  </button>
                </div>
                <input
                  className="input"
                  value={q.title}
                  onChange={(e) => updateQuestion(i, { title: e.target.value })}
                />
                <input
                  className="input text-sm"
                  placeholder={t("workspace.optionsPlaceholder")}
                  value={parseJson<string[]>(q.options, []).join(", ")}
                  onChange={(e) =>
                    updateQuestion(i, {
                      options: JSON.stringify(
                        e.target.value.split(",").map((s) => s.trim()).filter(Boolean)
                      ),
                    })
                  }
                />
                <input
                  className="input text-xs"
                  placeholder={t("workspace.validationGoal")}
                  value={q.validationGoal ?? ""}
                  onChange={(e) => updateQuestion(i, { validationGoal: e.target.value })}
                />
              </div>
            ))}
          </div>
        )}

        {tab === "responses" && (
          <div className="card space-y-4">
            <p className="text-sm text-stone-600">{t("workspace.responsesIntro")}</p>
            <input
              type="file"
              accept=".csv,.xlsx,.xls"
              onChange={(e) => e.target.files?.[0] && handleImport(e.target.files[0])}
            />
            {importPreview && (
              <div>
                <p className="text-sm">
                  {t("workspace.previewRows", { count: importPreview.preview.length })}
                </p>
                <div className="mt-2 overflow-auto rounded border border-stone-200">
                  <table className="min-w-full text-left text-xs">
                    <thead className="bg-stone-50">
                      <tr>
                        {Object.keys(importPreview.preview[0] ?? {}).map((header) => (
                          <th key={header} className="px-3 py-2 font-medium">
                            {header}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {importPreview.preview.slice(0, 8).map((row, index) => (
                        <tr key={index} className="border-t border-stone-100">
                          {Object.keys(importPreview.preview[0] ?? {}).map((header) => (
                            <td key={header} className="max-w-[240px] truncate px-3 py-2">
                              {String(row[header] ?? "")}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <button type="button" className="btn btn-primary mt-2" onClick={confirmImport}>
                  {t("workspace.confirmImport")}
                </button>
              </div>
            )}
            <p>{t("workspace.totalResponses", { count: survey?._count?.responses ?? 0 })}</p>
            {survey && (survey._count?.responses ?? 0) > 0 && (
              <a
                href={`/api/surveys/${survey.id}/responses/export`}
                className="btn btn-secondary inline-flex"
              >
                {t("workspace.exportResponsesCsv")}
              </a>
            )}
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
              {loading === "Analysis"
                ? t("workspace.analyzing")
                : t("workspace.generateAnalysis")}
            </button>
            {analysis && (
              <div className="card prose-output">
                <p>
                  <strong>{t("workspace.conclusion")}:</strong> {String(analysis.conclusion ?? "")}
                </p>
                <ReactMarkdown>
                  {String(analysis.full_markdown ?? analysis.executive_summary ?? "")}
                </ReactMarkdown>
                {mvp && (
                  <div className="mt-6">
                    <h3 className="font-semibold">{t("workspace.mvpPriorities")}</h3>
                    {formatMvpPriorities(mvp).map((section, index) => (
                      <div key={`${section.title}-${index}`} className="mt-2">
                        {section.title ? (
                          <p className="text-xs font-medium uppercase tracking-wide text-stone-500">
                            {section.title}
                          </p>
                        ) : null}
                        <ul className="mt-1 list-disc space-y-1 pl-5 text-sm">
                          {section.items.map((item, itemIndex) => (
                            <li key={itemIndex}>{item}</li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </div>
                )}
                <div className="mt-4 flex gap-2">
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => copyText(String(analysis.full_markdown ?? ""))}
                  >
                    {t("workspace.copyReport")}
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() =>
                      downloadTextFile(
                        `analysis-${projectId}.md`,
                        String(analysis.full_markdown ?? JSON.stringify(analysis, null, 2))
                      )
                    }
                  >
                    {t("workspace.downloadReportMd")}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {tab === "prd" && (
          <div className="space-y-4">
            {actionPlanMarkdown && (
              <div className="card space-y-3 border-teal-200 bg-teal-50">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-semibold">{t("workspace.actionPlanTitle")}</h3>
                  <button
                    type="button"
                    className="btn btn-secondary text-xs"
                    onClick={() => copyText(actionPlanMarkdown)}
                  >
                    {t("common.copy")}
                  </button>
                </div>
                <pre className="max-h-64 overflow-auto whitespace-pre-wrap text-xs text-stone-800">
                  {actionPlanMarkdown}
                </pre>
              </div>
            )}
            {hasMultiSignalContext && (
              <p className="rounded-lg bg-teal-50 px-3 py-2 text-sm text-teal-900">
                {t("workspace.multiSignalPrdHint")}
              </p>
            )}
            <p className="text-sm text-stone-600">{t("workspace.prdGateHint")}</p>
            <button
              type="button"
              className="btn btn-primary"
              disabled={!!loading}
              onClick={() =>
                runAi("/api/ai/generate-prd", { project_id: projectId }, "PRD")
              }
            >
              {loading === "PRD" ? t("workspace.generatingPrd") : t("workspace.generateNarrowPrd")}
            </button>
            {displayPrd && (
              <div className="card space-y-3">
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className="btn btn-secondary text-xs"
                    onClick={() => setEditingPrdSource((v) => !v)}
                  >
                    {editingPrdSource
                      ? t("workspace.showPrdPreview")
                      : t("workspace.editPrdSource")}
                  </button>
                  <button type="button" className="btn btn-secondary" onClick={() => copyText(displayPrd)}>
                    {t("workspace.copyPrd")}
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => downloadTextFile(`prd-${projectId}.md`, displayPrd)}
                  >
                    {t("workspace.downloadPrdMd")}
                  </button>
                </div>
                {editingPrdSource ? (
                  <textarea
                    className="input min-h-[300px] font-mono text-xs"
                    value={displayPrd}
                    onChange={(e) => setEditingPrd(e.target.value)}
                  />
                ) : (
                  <div className="prose-output">
                    <ReactMarkdown>{displayPrd}</ReactMarkdown>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {tab === "discovery" && project && (
          <MarketSignalDiscoveryPanel
            projectId={projectId}
            project={{
              title: project.title,
              ideaDescription: project.ideaDescription,
              targetUsers: project.targetUsers,
              problemStatement: project.problemStatement,
              currentAlternatives: project.currentAlternatives,
            }}
          />
        )}

        {tab === "agent" && (
          <ValidationAgentPanel
            projectId={projectId}
            projectTitle={project.title}
            defaultDevelopmentMode={
              project && isMaintainerScenario(project)
                ? "patch_existing"
                : "greenfield"
            }
          />
        )}

        {tab === "publicSignals" && <PublicSignalPanel projectId={projectId} />}

        {tab === "evidenceBoard" && <EvidenceBoardPanel projectId={projectId} />}

        {tab === "prompt" && (
          <div className="space-y-4">
            {hasMultiSignalContext && (
              <p className="rounded-lg bg-teal-50 px-3 py-2 text-sm text-teal-900">
                {t("workspace.multiSignalPromptHint")}
              </p>
            )}
            <label className="block max-w-md space-y-1 text-sm">
              <span className="font-medium">{t("workspace.developmentMode")}</span>
              <select
                className="input"
                value={developmentMode}
                onChange={(e) =>
                  setDevelopmentMode(
                    e.target.value === "patch_existing"
                      ? "patch_existing"
                      : "greenfield"
                  )
                }
              >
                <option value="greenfield">{t("workspace.modeGreenfield")}</option>
                <option value="patch_existing">{t("workspace.modePatchExisting")}</option>
              </select>
              <span className="text-xs text-stone-500">
                {t("workspace.developmentModeHint")}
              </span>
            </label>
            <p className="text-sm text-stone-600">{t("workspace.promptGateHint")}</p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className="btn btn-primary"
                disabled={!!loading}
                onClick={() =>
                  runAi("/api/ai/generate-coding-prompt", {
                    project_id: projectId,
                    tool: "cursor",
                    development_mode: developmentMode,
                  }, "Prompt")
                }
              >
                {t("workspace.generateCursor")}
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={!!loading}
                onClick={() =>
                  runAi("/api/ai/generate-coding-prompt", {
                    project_id: projectId,
                    tool: "claude",
                    development_mode: developmentMode,
                  }, "Prompt")
                }
              >
                {t("workspace.generateClaude")}
              </button>
            </div>
            {promptMarkdown && (
              <div className="card">
                <pre className="max-h-[500px] overflow-auto whitespace-pre-wrap text-xs">
                  {promptMarkdown}
                </pre>
                <div className="mt-4 flex gap-2">
                  <button type="button" className="btn btn-primary" onClick={() => copyText(promptMarkdown)}>
                    {t("workspace.copyPrompt")}
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => downloadTextFile(`coding-prompt-${projectId}.md`, promptMarkdown)}
                  >
                    {t("workspace.downloadPromptMd")}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
        </>}
      </div>
    </div>
  );
}
