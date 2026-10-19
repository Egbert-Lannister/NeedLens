/** Client-only protocol helpers; no API writes or engine dispatch defaults. */
export type RunSummary = { id: string; engine_version?: number; objective: string; status: string };
type AgentStep = { id: string; sequence: number; stage: string; tool: string; status: string; error: string | null; retry_count: number };
type Worth = { score: number; grade: "STRONG_GO" | "WEAK_GO" | "WAIT" | "NO_GO"; one_liner?: string; breakdown?: Array<{ key: string; points: number; max: number; note: string }> };
export type LegacyRun = RunSummary & {
  current_stage: string; server_advance?: boolean; last_server_tick_at?: string | null; error: string | null; steps: AgentStep[];
  result: { summary?: { summary?: string; demand_strength?: string }; worth_score?: Worth;
    action_plan?: { markdown?: string; grade?: string; score?: number; allows_prd?: boolean; allows_prompt?: boolean };
    recommendation?: { decision?: string; rationale?: string; worth_score?: Worth } } | null;
};
export function asLegacyRun(value: unknown, expectedId?: string): LegacyRun | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  // Missing engine_version is only for historical legacy API serialization.
  // Explicit v2/v3 (or unknown versions) can never enter the legacy panel.
  if (row.engine_version !== undefined && row.engine_version !== 1) return null;
  if (typeof row.id !== "string" || !row.id || (expectedId !== undefined && row.id !== expectedId)
    || typeof row.objective !== "string" || typeof row.status !== "string" || typeof row.current_stage !== "string") return null;
  if (row.steps !== undefined && !Array.isArray(row.steps)) return null;
  const steps = (row.steps ?? []) as unknown[];
  if (steps.some(value => { if (!value || typeof value !== "object") return true; const step = value as Record<string, unknown>; return typeof step.id !== "string" || typeof step.sequence !== "number" || ["stage", "tool", "status"].some(key => typeof step[key] !== "string"); })) return null;
  return { ...row, engine_version: 1, steps } as LegacyRun;
}
export function selectedLegacyRun(rows: unknown, selectedId?: string): LegacyRun | null {
  // No selected ID means the new-run form, never "most recent" history.
  if (!selectedId || !Array.isArray(rows)) return null;
  const raw = rows.find(value => !!value && typeof value === "object" && (value as { id?: unknown }).id === selectedId);
  return asLegacyRun(raw, selectedId);
}
export function updateRunHistory(rows: RunSummary[], next: RunSummary): RunSummary[] {
  return [next, ...rows.filter(row => row.id !== next.id)];
}
type SelectionToken = { id: string | undefined; epoch: number; read?: number };
export function createLegacySelection(initialId?: string) {
  let id = initialId, epoch = 0, read = 0;
  return {
    get id() { return id; },
    select(nextId?: string) { if (id !== nextId) { id = nextId; epoch++; read++; } },
    capture(): SelectionToken { return { id, epoch }; },
    beginRead(): SelectionToken { return { id, epoch, read: ++read }; },
    accepts(token: SelectionToken) { return token.id === id && token.epoch === epoch && (token.read === undefined || token.read === read); },
    invalidateReads() { read++; },
    invalidate() { epoch++; read++; },
  };
}
