export type ResearchLanguage = "zh" | "en";
export type MarketScope = { language: ResearchLanguage; region?: string; priority: number };
export type UsageRecord = {
  purpose: string; model: string; inputTokens: number; outputTokens: number;
  totalTokens: number; durationMs: number; estimatedCostUsd: number | null;
  status: "success" | "failed"; createdAt: string;
};
export type ClarificationQuestion = { id: string; question: string; reason?: string };
export type ResearchHypothesis = {
  id: string; question: string; importance: "core" | "supporting";
  requiresDirectFeedback: boolean;
};
export type ResearchTaskSpec = {
  id: string; kind: "discover" | "extract"; sourceId: string;
  query?: string; url?: string; urls?: string[]; language: ResearchLanguage; region?: string;
  hypothesisIds: string[]; rationale: string;
};
export type ResearchPlan = {
  objective: string; targetUsers: string; markets: MarketScope[];
  hypotheses: ResearchHypothesis[]; sourceIds: string[];
  tasks: ResearchTaskSpec[]; assumptions: string[];
};
export type EvidenceKind = "user_statement" | "review" | "discussion" |
  "product_description" | "article" | "search_snippet" | "manual" | "survey";
export type EvidenceInput = {
  sourceId: string; externalId?: string; url: string; canonicalUrl?: string;
  title?: string; text: string; kind: EvidenceKind; author?: string | null;
  publishedAt?: string | null; retrievedAt: string; language: string;
  market?: string; method: string; completeness: "full" | "partial" | "snippet";
  parentId?: string; rating?: number | null; votes?: number | null;
  translation?: string; metadata?: Record<string, unknown>;
};
export type EvidenceRecord = EvidenceInput & {
  id: string; independentKey: string; contentHash: string;
  hypothesisIds: string[];
};
export type HypothesisEvaluation = {
  hypothesisId: string; status: "supported" | "refuted" | "conflicted" | "insufficient";
  supportingEvidenceIds: string[]; opposingEvidenceIds: string[];
  rationale: string; gaps: string[];
  citations?: Array<{ evidenceId: string; quote: string }>;
};
export type ResearchEvaluation = {
  hypotheses: HypothesisEvaluation[];
  sufficiency: "sufficient" | "partial" | "insufficient";
  opportunity: "promising" | "uncertain" | "unpromising";
  summary: string;
  marketFindings: Array<{ language: ResearchLanguage; summary: string; evidenceIds: string[] }>;
  conflicts: string[]; unknowns: string[]; nextActions: string[];
  needsUserEvidence: boolean; suggestedTasks: ResearchTaskSpec[];
};
export type SourceAvailability = "available" | "needs_configuration" | "needs_login" |
  "access_denied" | "rate_limited" | "blocked" | "partial" | "empty" | "unsupported" | "failed" | "unverified";
export type SourceDefinition = {
  id: string; name: string; domains: string[];
  discover: "native" | "site_search" | "url_only";
  extractKinds: EvidenceKind[];
  auth: "none" | "optional_key" | "api_key" | "browser" | "approval";
  replies?: "native" | "partial" | "unsupported";
  limitations: string[];
};
export type SourceStatus = {
  sourceId: string; status: SourceAvailability; message: string;
  checkedAt?: string; discovery?: SourceAvailability; detail?: SourceAvailability;
  replies?: SourceAvailability; verified?: boolean;
};
export type ConnectorContext = { userId: string; signal?: AbortSignal };
export type DiscoveryCandidate = {
  url: string; title: string; snippet?: string; sourceId: string;
  language: string; region?: string; discoveryMethod: string;
};
export type ConnectorResult = {
  status: SourceAvailability; candidates?: DiscoveryCandidate[];
  evidence?: EvidenceInput[]; nextCursor?: string; warnings: string[];
  error?: string; retryAfterMs?: number;
};
export type ResearchTaskView = ResearchTaskSpec & {
  key: string; status: string; attempts: number; round: number;
  error?: string | null; result?: ConnectorResult | null; nextAttemptAt?: string | null;
};
export type ResearchArtifacts = {
  report: string; actionPlan: string; prd?: string; prompt?: string;
  mode?: "report" | "mvp" | "experiment";
};
export type ResearchRunView = {
  id: string; project_id: string; engine_version: number; objective: string;
  status: string; current_stage: string; approval_status: string;
  error: string | null; server_advance: boolean; created_at: string; updated_at: string;
  research: {
    revision: number; inputKind: "idea" | "question"; questions: ClarificationQuestion[];
    answers: Record<string, string>; messages: Array<{role: string; content: string}>;
    plan: ResearchPlan | null; planVersion: number; planApproved: boolean;
    tasks: ResearchTaskView[]; evidence: EvidenceRecord[]; evaluation: ResearchEvaluation | null;
    snapshotId: string | null; round: number; noProgressRounds: number;
    stopReason: string | null; artifacts: ResearchArtifacts | null;
    sourceStatuses: SourceStatus[];
    usage: { calls: number; inputTokens: number; outputTokens: number; totalTokens: number;
      durationMs: number; estimatedCostUsd: number | null; unpricedCalls: number;
      knownCostUsd?: number; elapsedMs?: number; modelCalls?: number; toolCalls?: number };
    history: Array<{ revision: number; snapshotId: string; createdAt: string; artifacts: ResearchArtifacts | null }>;
  };
};
