import type { EvidenceBoardSummary } from "@/lib/ai/client";
import type { EvidenceCountSnapshot } from "@/lib/agent/policy";
import { decideEvidenceOutcome, directEvidenceVolume } from "@/lib/agent/policy";

export type WorthGrade = "STRONG_GO" | "WEAK_GO" | "WAIT" | "NO_GO";

export type WorthScoreBreakdownItem = {
  key: "coverage" | "volume" | "demand" | "corroboration" | "penalties";
  points: number;
  max: number;
  note: string;
};

export type WorthScore = {
  score: number;
  grade: WorthGrade;
  caps_applied: string[];
  breakdown: WorthScoreBreakdownItem[];
  one_liner: string;
  decision: string;
};

const DEMAND_POINTS: Record<EvidenceBoardSummary["demand_strength"], number> = {
  low: 5,
  medium: 12,
  medium_high: 18,
  high: 25,
};

function clamp(n: number, min: number, max: number) {
  return Math.min(Math.max(n, min), max);
}

function independentSignalCount(counts: EvidenceCountSnapshot) {
  return [
    counts.survey_responses > 0,
    counts.public_comments > 0,
    counts.search_signals > 0,
    counts.extracted_pages > 0,
    counts.github_records > 0,
    counts.alternatives > 0,
  ].filter(Boolean).length;
}

function scoreVolume(direct: number) {
  if (direct <= 0) return 0;
  if (direct < 5) return 6;
  if (direct < 20) return 12;
  if (direct < 50) return 18;
  return 25;
}

function gradeFromScore(score: number): WorthGrade {
  if (score >= 75) return "STRONG_GO";
  if (score >= 55) return "WEAK_GO";
  if (score >= 35) return "WAIT";
  return "NO_GO";
}

function oneLinerFor(grade: WorthGrade, score: number) {
  switch (grade) {
    case "STRONG_GO":
      return `Worth score ${score}/100 — strong go for a narrow MVP, subject to reviewing risks.`;
    case "WEAK_GO":
      return `Worth score ${score}/100 — cautious go; keep scope tight and validate remaining gaps.`;
    case "WAIT":
      return `Worth score ${score}/100 — wait; collect more independent evidence before building.`;
    case "NO_GO":
      return `Worth score ${score}/100 — do not build yet; evidence is empty or too weak.`;
  }
}

/**
 * Deterministic "is it worth building?" score from evidence counts + demand strength.
 * LLM labels can influence the demand bucket, but hard caps prevent empty-evidence inflation.
 */
export function computeWorthScore(input: {
  demand_strength: EvidenceBoardSummary["demand_strength"];
  counts: EvidenceCountSnapshot;
  /** Optional override; defaults to decideEvidenceOutcome(...).decision */
  decision?: string;
}): WorthScore {
  const { counts } = input;
  const decision =
    input.decision ??
    decideEvidenceOutcome(
      {
        demand_strength: input.demand_strength,
        main_evidence: [],
        risks: [],
        conflicts: [],
        recommended_next_steps: [],
        mvp_implications: [],
        summary: "",
      },
      counts
    ).decision;

  const signals = independentSignalCount(counts);
  const direct = directEvidenceVolume(counts);
  const caps_applied: string[] = [];
  const breakdown: WorthScoreBreakdownItem[] = [];

  const coveragePoints = clamp(Math.round((signals / 6) * 35), 0, 35);
  breakdown.push({
    key: "coverage",
    points: coveragePoints,
    max: 35,
    note: `${signals}/6 independent signal types present`,
  });

  const volumePoints = scoreVolume(direct);
  breakdown.push({
    key: "volume",
    points: volumePoints,
    max: 25,
    note: `${direct} direct survey/comment/issue records`,
  });

  const demandPoints = DEMAND_POINTS[input.demand_strength] ?? 5;
  breakdown.push({
    key: "demand",
    points: demandPoints,
    max: 25,
    note: `Clamped demand strength: ${input.demand_strength}`,
  });

  let corroboration = 0;
  const corrNotes: string[] = [];
  if (counts.github_repos >= 2 && counts.github_records > 0) {
    corroboration += 8;
    corrNotes.push("multi-repo GitHub");
  }
  if (counts.alternatives >= 2) {
    corroboration += 5;
    corrNotes.push("alternatives≥2");
  } else if (counts.alternatives === 1) {
    corroboration += 2;
    corrNotes.push("one alternative signal");
  }
  if (counts.survey_responses > 0 && counts.github_records > 0) {
    corroboration += 2;
    corrNotes.push("survey+github");
  }
  corroboration = clamp(corroboration, 0, 15);
  breakdown.push({
    key: "corroboration",
    points: corroboration,
    max: 15,
    note: corrNotes.length > 0 ? corrNotes.join(", ") : "no cross-signal corroboration yet",
  });

  let penalty = 0;
  const penaltyNotes: string[] = [];
  if (signals === 0) {
    penalty += 20;
    penaltyNotes.push("empty evidence");
  }
  const singleRepoOnly =
    counts.github_repos === 1 &&
    signals === 1 &&
    counts.survey_responses === 0;
  if (singleRepoOnly) {
    penalty += 12;
    penaltyNotes.push("single-repo-only");
  }
  if (counts.alternatives === 0 && signals > 0) {
    penalty += 4;
    penaltyNotes.push("no workarounds detected");
  }
  if (decision === "COLLECT_MORE_EVIDENCE") {
    penalty += 8;
    penaltyNotes.push("policy: collect more evidence");
  }
  penalty = Math.min(penalty, 40);
  breakdown.push({
    key: "penalties",
    points: -penalty,
    max: 0,
    note: penaltyNotes.length > 0 ? penaltyNotes.join(", ") : "none",
  });

  let score = coveragePoints + volumePoints + demandPoints + corroboration - penalty;
  score = clamp(Math.round(score), 0, 100);

  if (signals === 0) {
    caps_applied.push("empty_evidence_cap_25");
    if (score > 25) score = 25;
  } else if (singleRepoOnly) {
    if (score > 55) {
      caps_applied.push("single_repo_cap_55");
      score = 55;
    }
  }

  let grade = gradeFromScore(score);
  if (decision === "COLLECT_MORE_EVIDENCE") {
    if (grade === "STRONG_GO" || grade === "WEAK_GO") {
      caps_applied.push("collect_more_blocks_go");
      grade = "WAIT";
      if (score > 54) {
        caps_applied.push("collect_more_score_cap_54");
        score = 54;
      }
    }
  }

  return {
    score,
    grade,
    caps_applied,
    breakdown,
    one_liner: oneLinerFor(grade, score),
    decision,
  };
}

export function isWorthScore(value: unknown): value is WorthScore {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.score === "number" &&
    typeof v.grade === "string" &&
    Array.isArray(v.breakdown)
  );
}
