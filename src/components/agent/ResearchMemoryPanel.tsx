"use client";

import { useCallback, useEffect, useState } from "react";
import { useLocale } from "@/components/locale-provider";

type Group = { id: string; name: string; revision: number; projectIds: string[] };
type Document = { id: string; originProjectId: string | null; sourceUrl: string; visibility: string; kind: string; revision: number; currentVersionId: string | null;
  versions: Array<{ id: string; createdAt: string }>; grants: Array<{ groupId: string; revokedAt: string | null }> };
type Preference = { id: string; groupId: string; kind: "research_preference" | "trusted_source" | "exclusion"; text: string; revision: number; revokedAt: string | null };
type Memory = { documents: Document[]; membership: { groupId: string | null; revision: number } | null; preferences: Preference[] };
type Preview = { data: Record<string, unknown>; action: Record<string, unknown> };
const field = "rounded border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 dark:border-gray-700 dark:bg-gray-950 dark:text-gray-100";
const button = "rounded border border-gray-300 px-3 py-1.5 text-sm disabled:opacity-50 dark:border-gray-700";

export function ResearchMemoryPanel({ projectId }: { projectId: string }) {
  const { locale } = useLocale();
  const zh = locale === "zh";
  const label = (cn: string, en: string) => zh ? cn : en;
  const [groups, setGroups] = useState<Group[]>([]);
  const [memory, setMemory] = useState<Memory | null>(null);
  const [groupName, setGroupName] = useState("");
  const [selectedGroup, setSelectedGroup] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [detail, setDetail] = useState<unknown>(null);
  const [preference, setPreference] = useState<{ id?: string; kind: Preference["kind"]; text: string; revision: number }>({ kind: "research_preference", text: "", revision: 0 });
  const load = useCallback(async () => {
    const responses = await Promise.all([fetch("/api/research/groups"), fetch(`/api/research/memory?projectId=${encodeURIComponent(projectId)}`)]);
    const results = await Promise.all(responses.map(r => r.json()));
    for (let i = 0; i < responses.length; i++) if (!responses[i].ok) throw new Error(results[i].error);
    setGroups(results[0].groups); setMemory(results[1]); setSelectedGroup(results[1].membership?.groupId || "");
  }, [projectId]);
  useEffect(() => { load().catch(e => setError(e.message)); }, [load]);
  async function operation(fn: () => Promise<void>) {
    setBusy(true); setError("");
    try { await fn(); } catch (e) { setError(e instanceof Error ? e.message : "Operation failed"); } finally { setBusy(false); }
  }
  async function post(body: Record<string, unknown>, path = "/api/research/memory") {
    const response = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const value = await response.json(); if (!response.ok) throw new Error(value.error); return value;
  }
  const guard = (expectedRevision: number) => ({ expectedRevision, idempotencyKey: crypto.randomUUID() });
  async function inspect(body: Record<string, unknown>, action: Record<string, unknown>) {
    const data = await post(body); setPreview({ data, action: { ...action, expectedRevision: data.expectedRevision } });
  }
  const currentGroup = memory?.membership?.groupId;
  return <details className="mt-5 rounded-xl border border-gray-200 p-4 dark:border-gray-800">
    <summary className="cursor-pointer font-medium">{label("研究记忆与共享范围", "Research memory & sharing")}</summary>
    <p className="my-3 text-sm text-gray-500">{label("默认仅当前项目可用。加入项目组后共享公开资料；私有导入、访谈和问卷逐份授权。历史结论与原始证据分开，不会直接继承旧判断。", "Private to this project by default. Joining a group shares public materials; private imports, interviews and surveys require per-item permission. Historical conclusions are not inherited as evidence.")}</p>
    {error && <p role="alert" className="mb-3 text-sm text-red-600">{error}</p>}
    <div className="flex flex-wrap gap-2">
      <input aria-label={label("项目组名称", "Group name")} className={field} value={groupName} onChange={e => setGroupName(e.target.value)} placeholder={label("新项目组名称", "New group name")} />
      <button className={button} disabled={busy || !groupName.trim()} onClick={() => operation(async () => { await post({ name: groupName, ...guard(0) }, "/api/research/groups"); setGroupName(""); await load(); })}>{label("创建组", "Create group")}</button>
      <select aria-label={label("共享项目组", "Sharing group")} className={field} value={selectedGroup} onChange={e => setSelectedGroup(e.target.value)}>
        <option value="">{label("不共享（仅当前项目）", "No sharing (this project only)")}</option>{groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
      </select>
      <button className={button} disabled={busy || (currentGroup || "") === selectedGroup} onClick={() => operation(() => inspect({ action: "preview_move", projectId, groupId: selectedGroup || null }, { action: "move", projectId, groupId: selectedGroup || null }))}>{label("预览共享变化", "Preview sharing change")}</button>
      <button className={button} disabled={busy} onClick={() => operation(async () => { await post({ action: "backfill", projectId, ...guard(0) }); await load(); })}>{label("整理历史材料", "Index existing material")}</button>
    </div>
    {preview && <section aria-label={label("共享操作确认", "Sharing confirmation")} className="my-4 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-gray-900">
      <p className="font-medium">{label("请检查影响范围后确认", "Review impact before confirming")}</p>
      <pre className="my-2 max-h-56 overflow-auto whitespace-pre-wrap text-xs">{JSON.stringify(preview.data, null, 2)}</pre>
      <div className="flex gap-2"><button className={button} disabled={busy} onClick={() => operation(async () => {
        await post({ ...preview.action, idempotencyKey: crypto.randomUUID(), ...(preview.action.action === "purge" ? { confirmed: true } : {}) });
        setPreview(null); setDetail(null); await load();
      })}>{label("确认应用", "Confirm change")}</button><button className={button} onClick={() => setPreview(null)}>{label("取消", "Cancel")}</button></div>
    </section>}
    <h4 className="mb-2 mt-5 font-medium">{label("可用材料与内容版本", "Available material & versions")}</h4>
    <div className="max-h-96 space-y-2 overflow-auto">
      {!memory?.documents.length && <p className="text-sm text-gray-500">{label("暂无材料。新研究会自动归档；旧研究可点击“整理历史材料”。", "No material yet. New research is archived automatically; index existing material for older runs.")}</p>}
      {memory?.documents.map(doc => <article key={doc.id} className="rounded border border-gray-200 p-3 text-sm dark:border-gray-800">
        <p className="break-all">{doc.sourceUrl || label("已确认的历史结论", "Confirmed historical conclusion")}</p>
        <p className="mb-2 text-xs text-gray-500">{doc.kind} · {doc.visibility} · {doc.versions.length} {label("内容版本", "content versions")} · {doc.originProjectId === projectId ? label("本项目", "This project") : label("组内共享", "Group material")}</p>
        <div className="flex flex-wrap gap-2">
          <select aria-label={label("查看内容版本", "Inspect content version")} className={field} defaultValue="" onChange={e => { const versionId = e.target.value; if (versionId) operation(async () => {
            const r = await fetch(`/api/research/memory?projectId=${encodeURIComponent(projectId)}&versionId=${encodeURIComponent(versionId)}`); const d = await r.json(); if (!r.ok) throw new Error(d.error); setDetail(d);
          }); }}><option value="">{label("查看原文／旧版本", "Inspect source / version")}</option>{doc.versions.map(v => <option key={v.id} value={v.id}>{new Date(v.createdAt).toLocaleString()}</option>)}</select>
          {currentGroup && <button className={button} disabled={busy} onClick={() => setPreview({ data: { documentId: doc.id, visibility: doc.visibility, groupId: currentGroup, notice: label("此次确认只授权这一份材料共享到当前项目组；未来新增私有材料仍需单独确认。", "This confirmation authorizes only this material in the current group. Other private materials still need separate approval.") }, action: { action: "share", documentId: doc.id, groupId: currentGroup, allowPrivate: doc.visibility === "private", expectedRevision: doc.revision } })}>{label("授权／恢复共享", "Share / restore")}</button>}
          <button className={button} disabled={busy} onClick={() => operation(() => inspect({ action: "preview_revoke", documentId: doc.id }, { action: "revoke", documentId: doc.id }))}>{label("撤回共享", "Revoke sharing")}</button>
          <button className={`${button} text-red-600`} disabled={busy} onClick={() => operation(() => inspect({ action: "preview_purge", documentId: doc.id }, { action: "purge", documentId: doc.id }))}>{label("永久删除材料", "Permanently purge")}</button>
        </div>
      </article>)}
    </div>
    {detail != null && <div className="mt-3"><button className={button} onClick={() => setDetail(null)}>{label("关闭原文", "Close source")}</button><pre className="mt-2 max-h-96 overflow-auto whitespace-pre-wrap rounded bg-gray-50 p-3 text-xs dark:bg-gray-900">{JSON.stringify(detail, null, 2)}</pre></div>}
    {currentGroup && <section className="mt-5">
      <h4 className="mb-2 font-medium">{label("明确确认的组内研究偏好", "Explicitly confirmed group preferences")}</h4>
      {memory?.preferences.map(p => <div key={p.id} className="mb-2 flex flex-wrap items-center gap-2 text-sm"><span className={p.revokedAt ? "text-gray-400 line-through" : ""}>{p.kind}: {p.text}</span>
        <button className={button} disabled={busy} onClick={() => setPreference({ id: p.id, kind: p.kind, text: p.text, revision: p.revision })}>{label("编辑", "Edit")}</button>
        <button className={button} disabled={busy} onClick={() => operation(async () => { await post({ action: "preference", id: p.id, groupId: p.groupId, kind: p.kind, text: p.text, confirmed: true, revoke: !p.revokedAt, ...guard(p.revision) }); await load(); })}>{p.revokedAt ? label("恢复", "Restore") : label("撤销", "Revoke")}</button>
      </div>)}
      <div className="flex flex-wrap gap-2"><select className={field} value={preference.kind} onChange={e => setPreference({ ...preference, kind: e.target.value as Preference["kind"] })}>
        <option value="research_preference">{label("研究偏好", "Research preference")}</option><option value="trusted_source">{label("可信来源", "Trusted source")}</option><option value="exclusion">{label("排除规则", "Exclusion rule")}</option>
      </select><input className={`${field} min-w-64 flex-1`} aria-label={label("偏好内容", "Preference content")} value={preference.text} onChange={e => setPreference({ ...preference, text: e.target.value })} />
        <button className={button} disabled={busy || !preference.text.trim()} onClick={() => operation(async () => { await post({ action: "preference", id: preference.id, groupId: currentGroup, kind: preference.kind, text: preference.text, confirmed: true, ...guard(preference.revision) }); setPreference({ kind: "research_preference", text: "", revision: 0 }); await load(); })}>{label("确认并保存偏好", "Confirm & save preference")}</button>
      </div>
    </section>}
  </details>;
}
