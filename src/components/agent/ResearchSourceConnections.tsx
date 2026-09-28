"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useLocale } from "@/components/locale-provider";
import type { SourceDefinition, SourceStatus } from "@/lib/research/types";

type SessionStatus = { loginOpen?: boolean; sessionPresent?: boolean; profilePresent?: boolean; status?: string };

export function ResearchSourceConnections({ sources, statuses }: {
  sources: SourceDefinition[]; statuses: SourceStatus[];
}) {
  const { t } = useLocale();
  const [sessions, setSessions] = useState<Record<string, SessionStatus>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [messages, setMessages] = useState<Record<string, string>>({});
  const active = useRef(true);
  const operation = useRef(false);
  const readController = useRef<AbortController | null>(null);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; readController.current?.abort(); };
  }, []);

  async function sessionAction(sourceId: string, action: "check" | "login" | "logout") {
    if (operation.current) return;
    if (action === "logout" && !window.confirm(t("research.connections.logoutConfirm"))) return;
    operation.current = true;
    setBusy(sourceId);
    const controller = action === "check" ? new AbortController() : null;
    readController.current = controller;
    try {
      const response = await fetch(`/api/research/sources/${encodeURIComponent(sourceId)}/session`, {
        method: action === "check" ? "GET" : "POST",
        cache: "no-store",
        ...(action === "check" ? { signal: controller!.signal } : {
          headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action }),
        }),
      });
      const result = await response.json();
      if (!response.ok || result.ok === false) throw new Error(result.error || t("research.connections.failed"));
      if (!active.current) return;
      setSessions((items) => ({ ...items, [sourceId]: result }));
      setMessages((items) => ({ ...items, [sourceId]: t(action === "login" ? "research.connections.loginOpened" : action === "logout" ? "research.connections.loggedOut" : "research.connections.checked") }));
    } catch (cause) {
      if (active.current && !controller?.signal.aborted) setMessages((items) => ({ ...items, [sourceId]: cause instanceof Error ? cause.message : t("research.connections.failed") }));
    } finally {
      operation.current = false;
      if (active.current) setBusy(null);
      if (readController.current === controller) readController.current = null;
    }
  }

  if (!sources.length) return null;
  return <details className="rounded-lg border border-stone-200 p-3">
    <summary className="cursor-pointer text-sm font-medium">{t("research.connections.title")}</summary>
    <p className="my-3 text-xs text-stone-600">{t("research.connections.hint")}</p>
    <div className="grid gap-3 lg:grid-cols-2">{sources.map((source) => {
      const status = statuses.find((item) => item.sourceId === source.id);
      const session = sessions[source.id];
      const hasProfile = session?.sessionPresent || session?.profilePresent;
      return <div key={source.id} className="space-y-2 rounded-lg bg-stone-50 p-3 text-sm">
        <div className="flex flex-wrap justify-between gap-2"><span className="font-medium">{source.name}</span><span className="text-xs text-stone-500">{t(`research.connections.auth.${source.auth}`)}</span></div>
        {status && <p className="text-xs text-stone-600">{t(`research.sourceStatuses.${status.status}`)} · {status.message}</p>}
        {source.auth === "browser" ? <>
          {session && <p className="text-xs text-amber-800">{t(session.loginOpen ? "research.connections.windowOpen" : hasProfile ? "research.connections.unverified" : "research.connections.noProfile")}</p>}
          <div className="flex flex-wrap gap-2"><button type="button" className="btn btn-secondary text-xs" disabled={Boolean(busy)} onClick={() => void sessionAction(source.id, "login")}>{busy === source.id ? t("common.loading") : t("research.connections.login")}</button><button type="button" className="btn btn-secondary text-xs" disabled={Boolean(busy)} onClick={() => void sessionAction(source.id, "check")}>{t("research.connections.check")}</button><button type="button" className="btn btn-secondary text-xs" disabled={Boolean(busy)} onClick={() => void sessionAction(source.id, "logout")}>{t("research.connections.logout")}</button></div>
        </> : source.auth !== "none" && <Link href="/settings" className="text-xs text-teal-700 underline">{t("research.connections.keys")}</Link>}
        {source.limitations.length > 0 && <details><summary className="cursor-pointer text-xs text-stone-500">{t("research.connections.limitations")}</summary><ul className="mt-2 list-disc space-y-1 pl-4 text-xs text-stone-500">{source.limitations.map((limitation, index) => <li key={index}>{limitation}</li>)}</ul></details>}
        {messages[source.id] && <p role="status" className="text-xs text-stone-700">{messages[source.id]}</p>}
      </div>;
    })}</div>
  </details>;
}
