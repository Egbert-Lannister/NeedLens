import { createHash } from "crypto";
import { nanoid } from "nanoid";

export function cn(...classes: (string | false | null | undefined)[]) {
  return classes.filter(Boolean).join(" ");
}

export function hashIp(ip: string): string {
  return createHash("sha256").update(ip).digest("hex").slice(0, 32);
}

export function generatePublicId(): string {
  return nanoid(12);
}

export function parseJson<T>(value: string, fallback: T): T {
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

export function appUrl(path = ""): string {
  const base =
    process.env.NEXT_PUBLIC_APP_URL ||
    process.env.NEXTAUTH_URL ||
    "http://localhost:3000";
  return `${base.replace(/\/$/, "")}${path}`;
}

export const PROJECT_STATUSES: Record<string, string> = {
  draft: "Draft",
  hypotheses_generated: "Hypotheses ready",
  survey_generated: "Survey ready",
  survey_published: "Survey published",
  responses_collected: "Responses collected",
  analysis_generated: "Analysis ready",
  prd_generated: "PRD ready",
  archived: "Archived",
};
