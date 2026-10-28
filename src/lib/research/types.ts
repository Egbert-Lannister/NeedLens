export type ResearchLanguage = "zh" | "en";
export type MarketScope = { language: ResearchLanguage; region?: string; priority: number };
export type UsageRecord = {
  purpose: string; model: string; inputTokens: number; outputTokens: number;
  totalTokens: number; durationMs: number; estimatedCostUsd: number | null;
  status: "success" | "failed"; createdAt: string;
  /** Numeric token fields are known subtotals, not estimates for unreported calls. */
  usageAvailability?: "reported" | "partial" | "unknown";
  requestCount?: number;
  unknownUsageCalls?: number;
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
  gapId?: string; expectedInformation?: string; intent?: "support" | "challenge" | "context";
  checkpointId?: string;
};
export type ResearchPlan = {
  objective: string; targetUsers: string; markets: MarketScope[];
  hypotheses: ResearchHypothesis[]; sourceIds: string[];
  tasks: ResearchTaskSpec[]; assumptions: string[];
  /** Explicitly approved decision scope; absent on historical plans. */
  decisionFrame?: import("./decision-contract").DecisionFrame;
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
  /** Original background only; never contributes verdict support, market sufficiency or information gain. */
  contextCitations?: Array<{ evidenceId: string; quote: string }>;
};
export type SemanticReviewAudit = {
  textPolicy?: import("./text-contract").ResearchTextPolicy;
  hypothesisId: string; evidenceId: string; quote: string; originalStatement: string;
  groundedStatement?: string; audienceFit: "match" | "mismatch" | "uncertain" | "not_required";
  grounding: "explicit" | "qualified" | "unsupported";
  role: "support" | "oppose" | "context" | "irrelevant";
  reason: string; limitations: string[]; model: string; reviewedAt: string;
  quoteFidelity?: import("./v3/types").QuoteFidelityCheck;
  quoteFidelityFailure?: import("./v3/types").QuoteFidelityFailure;
};
export type SemanticReviewSummary = {
  semanticReviewFailures?: import("./v3/semantic-review-failure").SemanticReviewFailureSummary;
  reviewer: "ai"; protocolVersion: 1; totalCitationUnits: number; reviewedCitationUnits: number;
  pendingCitationUnits: number; limitations: string[]; audits: SemanticReviewAudit[];
  quoteFidelity?: {policyRevision:string;total:number;pending:number;passed:number;rejected:number;uncertain:number;technicalFailed?:number};
};
/** Server-created repair provenance, not model evidence or a semantic approval. */
export type ResearchModelRepairAudit = import("./model-field-repair").FieldRepairAudit;
export type ResearchEvaluation = {
  hypotheses: HypothesisEvaluation[];
  sufficiency: "sufficient" | "partial" | "insufficient";
  opportunity: "promising" | "uncertain" | "unpromising";
  summary: string;
  marketFindings: Array<{ language: ResearchLanguage; summary: string; evidenceIds: string[] }>;
  conflicts: string[]; unknowns: string[]; nextActions: string[];
  needsUserEvidence: boolean; suggestedTasks: ResearchTaskSpec[];
  /** v3: public follow-up may remain useful even when payment/behavior also needs user evidence. */
  needsPublicEvidence?: boolean;
  /** Auditable AI interpretation check, not a primary fact or human validation. */
  semanticReviewSummary?: SemanticReviewSummary;
  /** Only present when a registered-field repair produced this evaluation. */
  modelRepairAudit?: ResearchModelRepairAudit;
  /** Server-written wire-protocol provenance, never a model-controlled field. */
  modelSelectionProtocol?: string;
  /** Server-owned input projection policy; old findings remain readable, not silently upgraded. */
  evaluationInputPolicy?: string;
  /** Server-only bounded candidate/repair diagnostics; never raw model prose. */
  modelValidationTrace?: import("./model").ResearchValidationTrace;
  /** Server-only accounting; a compatibility baseline has an unknown delta. */
  informationGainAudit?: import("./v3/information-progress").InformationGainAudit;
  /** Server-compiled, source-bound evaluation. Absence denotes the archived protocol. */
  boundEvaluation?: import("./v3/bound-evaluation-types").BoundEvaluationSeal;
  /** Server accounting is rendered separately from the sealed model conclusions. */
  processNotices?: string[];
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
  /** Separately reviewed action synthesis; never changes the underlying evidence seal. */
  decisionBrief?: import("./decision-contract").DecisionBrief;
  decisionBriefMarkdown?: string;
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
    evaluationProgress?: {
      protocol: string; stage: string; status: string;
      completedTasks: number; totalTasks: number; statements: number; reviewedStatements: number;
      errorCode?: string;
    };
    usage: { calls: number; inputTokens: number; outputTokens: number; totalTokens: number;
      durationMs: number; estimatedCostUsd: number | null; unpricedCalls: number;
      knownCostUsd?: number; elapsedMs?: number; modelCalls?: number; toolCalls?: number;
      /** Recovery-enabled runs count registered attempts, including unsettled
       * reservations. Actual dispatch/usage of these reservations is unknown. */
      modelAttemptLedger?: import("./model-recovery-usage").ModelAttemptLedgerSummary;
      recordedCalls?: number; actualCallsLowerBound?: number; actualModelCallsLowerBound?: number;
      callCountAvailability?: "recorded" | "unknown"; unknownOutcomeModelCalls?: number;
      tokenTotalsAreRecordedOnly?: boolean; zeroRecordedTokenModelCalls?: number };
    history: Array<{ revision: number; snapshotId: string; createdAt: string; artifacts: ResearchArtifacts | null }>;
  };
};
