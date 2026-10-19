import type { ResearchPlan, ResearchRunView } from "@/lib/research/types";

export type CancellationIntent = { runId: string; revision: number };

/** Consume the exact displayed confirmation against synchronous state, not a stale render. */
export function consumeCancellationIntent<T extends Pick<ResearchRunView, "id" | "status"> & { research: { revision: number } }>(
  intent: { current: CancellationIntent | null }, displayed: CancellationIntent | null, current: T | null,
): T | null {
  const confirmed = intent.current;
  intent.current = null;
  if (!confirmed || confirmed !== displayed || !current || confirmed.runId !== current.id
    || confirmed.revision !== current.research.revision || ["completed", "cancelled"].includes(current.status)) return null;
  return current;
}

export function waitForNext(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    if (signal.aborted) return resolve();
    const finish = () => { clearTimeout(timer); signal.removeEventListener("abort", finish); resolve(); };
    const timer = setTimeout(finish, ms);
    signal.addEventListener("abort", finish, { once: true });
  });
}

export function retryDelay(response: Response, attempt: number): number {
  const header = response.headers.get("Retry-After");
  if (header) {
    const seconds = Number(header);
    if (Number.isFinite(seconds)) return Math.max(1000, seconds * 1000);
    const timestamp = Date.parse(header);
    if (Number.isFinite(timestamp)) return Math.max(1000, timestamp - Date.now());
  }
  return Math.min(30000, 1500 * 2 ** Math.min(attempt, 5));
}

export function isLeaseConflict(status: number, data: Record<string, unknown>) {
  if (status !== 409) return false;
  const code = String(data.code ?? "").toLowerCase();
  if (code) return ["lease_busy", "lease_held", "run_locked", "run_lease_held"].includes(code);
  return /lease.*(held|busy|locked|active)|another.*(worker|request).*lease/i.test(String(data.error ?? ""));
}

const object = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === "object" && !Array.isArray(value));
const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every((item) => typeof item === "string");
const optionalString = (value: unknown) => value === undefined || typeof value === "string";
const language = (value: unknown) => value === "zh" || value === "en";

/** Client-side structural guard only; the server remains the authority for plan semantics. */
export function isEditablePlan(value: unknown): value is ResearchPlan {
  if (!object(value) || typeof value.objective !== "string" || typeof value.targetUsers !== "string"
    || !strings(value.sourceIds) || !strings(value.assumptions)) return false;
  if (!Array.isArray(value.markets) || !value.markets.every((item) => object(item) && language(item.language)
    && optionalString(item.region) && typeof item.priority === "number" && Number.isFinite(item.priority))) return false;
  if (!Array.isArray(value.hypotheses) || !value.hypotheses.every((item) => object(item) && typeof item.id === "string"
    && typeof item.question === "string" && ["core", "supporting"].includes(String(item.importance))
    && typeof item.requiresDirectFeedback === "boolean")) return false;
  return Array.isArray(value.tasks) && value.tasks.every((item) => object(item) && typeof item.id === "string"
    && ["discover", "extract"].includes(String(item.kind)) && typeof item.sourceId === "string"
    && language(item.language) && optionalString(item.region) && optionalString(item.query) && optionalString(item.url)
    && strings(item.hypothesisIds) && typeof item.rationale === "string");
}
