"use client";

import { useCallback, useEffect, useState } from "react";
import { useLocale } from "@/components/locale-provider";
import { LegacyValidationAgentPanel } from "./LegacyValidationAgentPanel";
import { ResearchAgentPanel } from "./ResearchAgentPanel";
import { updateRunHistory, type RunSummary } from "./legacy-panel-state";

export function ValidationAgentPanel(props: {
  projectId: string;
  projectTitle: string;
  defaultDevelopmentMode?: "greenfield" | "patch_existing";
}) {
  const { t } = useLocale();
  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const [panelKey, setPanelKey] = useState(0);
  const [defaultEngine, setDefaultEngine] = useState(3);
  const [upgrading,setUpgrading]=useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setLoaded(false);
    fetch(`/api/projects/${props.projectId}/agent/runs`, { cache: "no-store", signal: controller.signal })
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || t("research.requestFailed"));
        const items: RunSummary[] = Array.isArray(data.runs) ? data.runs : [];
        setDefaultEngine(data.default_engine === 1 ? 1 : data.default_engine === 2 ? 2 : 3);
        setRuns(items);
        setSelectedId(items[0]?.id ?? null);
      })
      .catch((cause: unknown) => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : t("research.requestFailed")); })
      .finally(() => { if (!controller.signal.aborted) setLoaded(true); });
    return () => controller.abort();
  }, [props.projectId, t]);

  const changed = useCallback((run: RunSummary) => {
    setRuns((items) => updateRunHistory(items, run));
    setSelectedId(run.id);
  }, []);

  if (!loaded) return <p className="card text-sm text-stone-500">{t("common.loading")}</p>;
  const selected = runs.find((run) => run.id === selectedId);
  const isLegacy = selected && (selected.engine_version ?? 1) === 1;
  return <div className="space-y-4">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <label className="min-w-0 flex-1 space-y-1 text-sm">
        <span className="font-medium">{t("research.history")}</span>
        <select className="input" value={selectedId ?? ""} onChange={(event) => { setSelectedId(event.target.value || null); setPanelKey((value) => value + 1); }}>
          <option value="">{t("research.newRun")}</option>
          {runs.map((run) => <option key={run.id} value={run.id}>v{run.engine_version || 1} · {run.objective.slice(0, 90)}</option>)}
        </select>
      </label>
      <button type="button" className="btn btn-secondary" onClick={() => { setSelectedId(null); setPanelKey((value) => value + 1); }}>{t("research.newRun")}</button>
      {selected&&(selected.engine_version||1)<3&&["completed","awaiting_approval"].includes(selected.status)&&<button type="button" className="btn btn-secondary" disabled={upgrading} onClick={async()=>{
        setUpgrading(true);setError("");
        try{const endpoint=`/api/projects/${props.projectId}/agent/runs/${selected.id}`;const old=await fetch(endpoint,{cache:"no-store"}).then(r=>r.json());const response=await fetch(`${endpoint}/upgrade`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({expectedRevision:old.run?.research?.revision||0,idempotencyKey:crypto.randomUUID()})});const data=await response.json();if(!response.ok)throw Error(data.error||"Upgrade failed");changed(data.run);setPanelKey(v=>v+1);}catch(error){setError(String(error));}finally{setUpgrading(false);}
      }}>{upgrading?"创建中…":"基于旧报告创建 v3 研究（保留历史）"}</button>}
    </div>
    {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>}
    {isLegacy || (!selectedId && defaultEngine === 1)
      ? <LegacyValidationAgentPanel key={panelKey} {...props} selectedRunId={selected?.id} readOnly={defaultEngine !== 1} onRunChange={changed} />
      : <ResearchAgentPanel key={panelKey} projectId={props.projectId} projectTitle={props.projectTitle} runId={selectedId} onRunChange={changed} />}
  </div>;
}
