"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useLocale } from "@/components/locale-provider";
import type { SourceDefinition, SourceStatus } from "@/lib/research/types";
import type { DeepSourceStatus } from "@/lib/research/deep-connectors/types";

type SessionStatus = { loginOpen?: boolean; status?: string; session?: "authenticated" | "needs_login" | "unverified"; service?: string; qualification?: string; target?: string; checkedAt?: string; message?: string; configuredCookieAvailable?: boolean; configuredCookieOwnerBound?: boolean; configuredCookieReuseAllowed?: boolean; configuredCookieImported?: boolean };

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

  async function sessionAction(sourceId: string, action: "check" | "login" | "logout" | "reuse_cookie") {
    if (operation.current) return;
    if (action === "logout" && !window.confirm(t("research.connections.logoutConfirm"))) return;
    if (action === "reuse_cookie" && !window.confirm(t("research.connections.reuseCookieConfirm"))) return;
    operation.current = true;
    setBusy(sourceId);
    const controller = action === "check" ? new AbortController() : null;
    readController.current = controller;
    try {
      const response = await fetch(`/api/research/sources/${encodeURIComponent(sourceId)}/session`, {
        method: action === "check" ? "GET" : "POST",
        cache: "no-store",
        ...(action === "check" ? { signal: controller!.signal } : {
          headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, ...(action === "reuse_cookie" ? { confirmed: true } : {}) }),
        }),
      });
      const result = await response.json();
      if (!response.ok || result.ok === false) throw new Error(result.error || t("research.connections.failed"));
      if (!active.current) return;
      setSessions((items) => ({ ...items, [sourceId]: result }));
      setMessages((items) => ({ ...items, [sourceId]: t(action === "login" ? "research.connections.loginOpened" : action === "logout" ? "research.connections.loggedOut" : action === "reuse_cookie" ? "research.connections.cookieReused" : "research.connections.checked") }));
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
      const status = statuses.find((item) => item.sourceId === source.id) as DeepSourceStatus | undefined;
      const session = sessions[source.id];
      const authenticated = (session?.session || status?.session) === "authenticated";
      const needsLogin = (session?.session || status?.session) === "needs_login";
      return <div key={source.id} className="space-y-2 rounded-lg bg-stone-50 p-3 text-sm">
        <div className="flex flex-wrap justify-between gap-2"><span className="font-medium">{source.name}</span><span className="text-xs text-stone-500">{t(`research.connections.auth.${source.auth}`)}</span></div>
        {status && <p className="text-xs text-stone-600">{t(`research.sourceStatuses.${status.status}`)} · {status.message}</p>}
        {source.auth === "browser" ? <>
          {(session || status?.session) && <p className={`text-xs ${authenticated ? "text-teal-800" : "text-amber-800"}`}>{t(authenticated ? "research.connections.authenticated" : needsLogin ? "research.connections.needsLogin" : "research.connections.unverified")}{session?.loginOpen ? ` · ${t("research.connections.windowOpen")}` : ""}</p>}
          {(session?.checkedAt || status?.checkedAt) && <p className="text-xs text-stone-500">{t("research.connections.checkedAt")}: {new Date(session?.checkedAt || status!.checkedAt!).toLocaleString()}</p>}
          <p className="text-xs text-stone-500">{t("research.connections.scopeWarning")}</p>
          <div className="flex flex-wrap gap-2"><button type="button" className="btn btn-secondary text-xs" disabled={Boolean(busy)} onClick={() => void sessionAction(source.id, "login")}>{busy === source.id ? t("common.loading") : t("research.connections.login")}</button><button type="button" className="btn btn-secondary text-xs" disabled={Boolean(busy)} onClick={() => void sessionAction(source.id, "check")}>{t("research.connections.check")}</button><button type="button" className="btn btn-secondary text-xs" disabled={Boolean(busy)} onClick={() => void sessionAction(source.id, "logout")}>{t("research.connections.logout")}</button></div>
          {source.id === "xiaohongshu" && <div className="space-y-1 border-t border-stone-200 pt-2">
            <p className="text-xs text-stone-600">{t(session?.configuredCookieAvailable === true ? "research.connections.cookieConfigured" : session?.configuredCookieAvailable === false ? "research.connections.cookieMissing" : "research.connections.cookieUnchecked")}</p>
            {session?.configuredCookieOwnerBound === false && <p className="text-xs text-amber-800">{t("research.connections.cookieOwnerUnbound")}</p>}
            {session?.configuredCookieOwnerBound === true && session.configuredCookieReuseAllowed === false && <p className="text-xs text-amber-800">{t("research.connections.cookieOtherOwner")}</p>}
            <button type="button" className="btn btn-secondary text-xs" disabled={Boolean(busy) || session?.configuredCookieAvailable === false || session?.configuredCookieReuseAllowed !== true} onClick={() => void sessionAction(source.id, "reuse_cookie")}>{t("research.connections.reuseCookie")}</button>
            <p className="text-xs text-stone-500">{t("research.connections.cookieScope")}</p>
          </div>}
        </> : source.auth !== "none" && <Link href="/settings" className="text-xs text-teal-700 underline">{t("research.connections.keys")}</Link>}
        {session?.message && <p className="text-xs text-stone-600">{session.message}</p>}
        {source.limitations.length > 0 && <details><summary className="cursor-pointer text-xs text-stone-500">{t("research.connections.limitations")}</summary><ul className="mt-2 list-disc space-y-1 pl-4 text-xs text-stone-500">{source.limitations.map((limitation, index) => <li key={index}>{limitation}</li>)}</ul></details>}
        {messages[source.id] && <p role="status" className="text-xs text-stone-700">{messages[source.id]}</p>}
      </div>;
    })}</div>
  </details>;
}
