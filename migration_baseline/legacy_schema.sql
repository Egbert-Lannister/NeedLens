-- Frozen legacy migration: 20260524000100_baseline_v01

-- Baseline for the existing v0.1-alpha SQLite schema.
-- Existing local databases should mark this migration as applied.

CREATE TABLE "User" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "email" TEXT NOT NULL,
  "passwordHash" TEXT NOT NULL,
  "name" TEXT,
  "avatarUrl" TEXT,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" DATETIME NOT NULL
);

CREATE TABLE "Project" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "userId" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "ideaDescription" TEXT NOT NULL,
  "targetUsers" TEXT,
  "problemStatement" TEXT,
  "currentAlternatives" TEXT,
  "expectedSolution" TEXT,
  "expectedPricing" TEXT,
  "keyQuestions" TEXT,
  "status" TEXT NOT NULL DEFAULT 'draft',
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" DATETIME NOT NULL,
  CONSTRAINT "Project_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "Hypothesis" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "projectId" TEXT NOT NULL,
  "hypothesis" TEXT NOT NULL,
  "whyItMatters" TEXT,
  "validationMethod" TEXT,
  "riskLevel" TEXT,
  "relatedQuestions" TEXT NOT NULL DEFAULT '[]',
  "orderIndex" INTEGER NOT NULL DEFAULT 0,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" DATETIME NOT NULL,
  CONSTRAINT "Hypothesis_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "Survey" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "projectId" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "description" TEXT,
  "status" TEXT NOT NULL DEFAULT 'draft',
  "publicId" TEXT,
  "thankYouMessage" TEXT,
  "allowAnonymous" BOOLEAN NOT NULL DEFAULT true,
  "publishedAt" DATETIME,
  "closedAt" DATETIME,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" DATETIME NOT NULL,
  CONSTRAINT "Survey_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "SurveyQuestion" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "surveyId" TEXT NOT NULL,
  "type" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "description" TEXT,
  "required" BOOLEAN NOT NULL DEFAULT false,
  "options" TEXT NOT NULL DEFAULT '[]',
  "validationGoal" TEXT,
  "analysisHint" TEXT,
  "orderIndex" INTEGER NOT NULL DEFAULT 0,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" DATETIME NOT NULL,
  CONSTRAINT "SurveyQuestion_surveyId_fkey" FOREIGN KEY ("surveyId") REFERENCES "Survey" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "SurveyResponse" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "surveyId" TEXT NOT NULL,
  "respondentId" TEXT,
  "answers" TEXT NOT NULL,
  "source" TEXT,
  "referrer" TEXT,
  "ipHash" TEXT,
  "userAgent" TEXT,
  "submittedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SurveyResponse_surveyId_fkey" FOREIGN KEY ("surveyId") REFERENCES "Survey" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "ImportedResponseFile" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "projectId" TEXT NOT NULL,
  "surveyId" TEXT,
  "fileName" TEXT,
  "fileType" TEXT,
  "rowCount" INTEGER NOT NULL DEFAULT 0,
  "preview" TEXT,
  "status" TEXT NOT NULL DEFAULT 'uploaded',
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ImportedResponseFile_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "AiOutput" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "projectId" TEXT NOT NULL,
  "type" TEXT NOT NULL,
  "content" TEXT NOT NULL,
  "modelName" TEXT,
  "promptVersion" TEXT,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" DATETIME NOT NULL,
  CONSTRAINT "AiOutput_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "User_email_key" ON "User"("email");
CREATE UNIQUE INDEX "Survey_publicId_key" ON "Survey"("publicId");


-- Frozen legacy migration: 20260524000200_v02_lite_signals

CREATE TABLE "EvidenceSource" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "projectId" TEXT NOT NULL,
  "type" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "description" TEXT,
  "status" TEXT NOT NULL DEFAULT 'active',
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" DATETIME NOT NULL,
  CONSTRAINT "EvidenceSource_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "Competitor" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "projectId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "url" TEXT,
  "description" TEXT,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" DATETIME NOT NULL,
  CONSTRAINT "Competitor_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "PublicComment" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "projectId" TEXT NOT NULL,
  "sourceId" TEXT,
  "competitorId" TEXT,
  "sourceType" TEXT NOT NULL,
  "sourceName" TEXT NOT NULL,
  "content" TEXT NOT NULL,
  "author" TEXT,
  "rating" REAL,
  "url" TEXT,
  "publishedAt" DATETIME,
  "metadata" TEXT,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PublicComment_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "PublicComment_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "EvidenceSource" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "PublicComment_competitorId_fkey" FOREIGN KEY ("competitorId") REFERENCES "Competitor" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE TABLE "ValidationInsight" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "projectId" TEXT NOT NULL,
  "sourceId" TEXT,
  "type" TEXT NOT NULL,
  "content" TEXT NOT NULL,
  "rawOutput" TEXT,
  "summary" TEXT,
  "confidence" TEXT,
  "modelName" TEXT,
  "promptVersion" TEXT,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" DATETIME NOT NULL,
  CONSTRAINT "ValidationInsight_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ValidationInsight_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "EvidenceSource" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);


-- Frozen legacy migration: 20260524000300_v02_lite_import_drafts

CREATE TABLE "SignalImportDraft" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "projectId" TEXT NOT NULL,
  "sourceType" TEXT NOT NULL,
  "sourceName" TEXT NOT NULL,
  "fileName" TEXT,
  "headers" TEXT NOT NULL,
  "previewRows" TEXT NOT NULL,
  "rows" TEXT NOT NULL,
  "guessedMapping" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'preview',
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" DATETIME NOT NULL,
  CONSTRAINT "SignalImportDraft_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);


-- Frozen legacy migration: 20260524000400_v03_lite_discovery

-- CreateTable
CREATE TABLE "DiscoveryQuery" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "projectId" TEXT NOT NULL,
    "query" TEXT NOT NULL,
    "provider" TEXT NOT NULL DEFAULT 'tavily',
    "status" TEXT NOT NULL DEFAULT 'pending',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "DiscoveryQuery_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "DiscoveredSource" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "projectId" TEXT NOT NULL,
    "queryId" TEXT,
    "title" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "snippet" TEXT,
    "platform" TEXT,
    "sourceType" TEXT NOT NULL DEFAULT 'unknown',
    "relevanceScore" REAL,
    "selected" BOOLEAN NOT NULL DEFAULT false,
    "extracted" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "DiscoveredSource_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "DiscoveredSource_queryId_fkey" FOREIGN KEY ("queryId") REFERENCES "DiscoveryQuery" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "SearchDemandSignal" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "projectId" TEXT NOT NULL,
    "keyword" TEXT NOT NULL,
    "intent" TEXT,
    "strength" TEXT,
    "source" TEXT,
    "evidence" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SearchDemandSignal_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "DiscoveryQuery_projectId_createdAt_idx" ON "DiscoveryQuery"("projectId", "createdAt");

-- CreateIndex
CREATE INDEX "DiscoveredSource_projectId_queryId_idx" ON "DiscoveredSource"("projectId", "queryId");

-- CreateIndex
CREATE INDEX "DiscoveredSource_projectId_selected_idx" ON "DiscoveredSource"("projectId", "selected");

-- CreateIndex
CREATE INDEX "SearchDemandSignal_projectId_createdAt_idx" ON "SearchDemandSignal"("projectId", "createdAt");


-- Frozen legacy migration: 20260524000500_v03_beta_extract_github_alternatives

-- CreateTable
CREATE TABLE "ExtractedContent" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "projectId" TEXT NOT NULL,
    "discoveredSourceId" TEXT NOT NULL,
    "title" TEXT,
    "url" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "format" TEXT NOT NULL DEFAULT 'markdown',
    "provider" TEXT NOT NULL DEFAULT 'firecrawl',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ExtractedContent_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ExtractedContent_discoveredSourceId_fkey" FOREIGN KEY ("discoveredSourceId") REFERENCES "DiscoveredSource" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "AlternativeSignal" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "projectId" TEXT NOT NULL,
    "sourceId" TEXT,
    "description" TEXT NOT NULL,
    "toolOrMethod" TEXT,
    "painLevel" TEXT,
    "evidence" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AlternativeSignal_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "ExtractedContent_projectId_createdAt_idx" ON "ExtractedContent"("projectId", "createdAt");

CREATE INDEX "ExtractedContent_discoveredSourceId_idx" ON "ExtractedContent"("discoveredSourceId");

CREATE INDEX "AlternativeSignal_projectId_createdAt_idx" ON "AlternativeSignal"("projectId", "createdAt");


-- Frozen legacy migration: 20260717000100_validation_agent

-- CreateTable
CREATE TABLE "ValidationRun" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "projectId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "currentStage" TEXT NOT NULL DEFAULT 'planning',
    "objective" TEXT NOT NULL,
    "githubRepoUrl" TEXT,
    "config" TEXT NOT NULL DEFAULT '{}',
    "result" TEXT,
    "error" TEXT,
    "approvalStatus" TEXT NOT NULL DEFAULT 'not_requested',
    "startedAt" DATETIME,
    "completedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "ValidationRun_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "AgentStep" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "runId" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL,
    "stage" TEXT NOT NULL,
    "tool" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "input" TEXT NOT NULL DEFAULT '{}',
    "output" TEXT,
    "error" TEXT,
    "retryCount" INTEGER NOT NULL DEFAULT 0,
    "startedAt" DATETIME,
    "completedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "AgentStep_runId_fkey" FOREIGN KEY ("runId") REFERENCES "ValidationRun" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "AgentDecision" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "runId" TEXT NOT NULL,
    "decision" TEXT NOT NULL,
    "rationale" TEXT NOT NULL,
    "confidence" TEXT,
    "evidenceIds" TEXT NOT NULL DEFAULT '[]',
    "requiresApproval" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AgentDecision_runId_fkey" FOREIGN KEY ("runId") REFERENCES "ValidationRun" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "AgentStep_runId_sequence_key" ON "AgentStep"("runId", "sequence");

-- CreateIndex
CREATE INDEX "AgentStep_runId_status_idx" ON "AgentStep"("runId", "status");

-- CreateIndex
CREATE INDEX "AgentDecision_runId_createdAt_idx" ON "AgentDecision"("runId", "createdAt");


-- Frozen legacy migration: 20260811000100_agent_server_queue

-- AlterTable
ALTER TABLE "ValidationRun" ADD COLUMN "serverAdvance" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "ValidationRun" ADD COLUMN "leaseUntil" DATETIME;
ALTER TABLE "ValidationRun" ADD COLUMN "lastServerTickAt" DATETIME;

-- CreateIndex
CREATE INDEX "ValidationRun_status_serverAdvance_leaseUntil_idx" ON "ValidationRun"("status", "serverAdvance", "leaseUntil");


-- Frozen legacy migration: 20260928000100_research_engine

ALTER TABLE "ValidationRun" ADD COLUMN "engineVersion" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "ValidationRun" ADD COLUMN "researchState" TEXT NOT NULL DEFAULT '{}';
ALTER TABLE "ValidationRun" ADD COLUMN "leaseToken" TEXT;

CREATE TABLE "ResearchPlan" (
 "id" TEXT NOT NULL PRIMARY KEY, "runId" TEXT NOT NULL, "revision" INTEGER NOT NULL,
 "version" INTEGER NOT NULL, "data" TEXT NOT NULL, "approvedAt" DATETIME,
 "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT "ResearchPlan_runId_fkey" FOREIGN KEY ("runId") REFERENCES "ValidationRun"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "ResearchPlan_runId_revision_version_key" ON "ResearchPlan"("runId", "revision", "version");
CREATE TABLE "ResearchTask" (
 "id" TEXT NOT NULL PRIMARY KEY, "runId" TEXT NOT NULL, "revision" INTEGER NOT NULL,
 "taskKey" TEXT NOT NULL, "spec" TEXT NOT NULL, "round" INTEGER NOT NULL DEFAULT 1,
 "status" TEXT NOT NULL DEFAULT 'pending', "attempts" INTEGER NOT NULL DEFAULT 0,
 "result" TEXT, "error" TEXT, "nextAttemptAt" DATETIME, "startedAt" DATETIME,
 "completedAt" DATETIME, "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" DATETIME NOT NULL,
 CONSTRAINT "ResearchTask_runId_fkey" FOREIGN KEY ("runId") REFERENCES "ValidationRun"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "ResearchTask_runId_revision_taskKey_key" ON "ResearchTask"("runId", "revision", "taskKey");
CREATE INDEX "ResearchTask_runId_revision_status_idx" ON "ResearchTask"("runId", "revision", "status");
CREATE TABLE "ResearchEvidence" (
 "id" TEXT NOT NULL PRIMARY KEY, "runId" TEXT NOT NULL, "revision" INTEGER NOT NULL,
 "dedupeKey" TEXT NOT NULL, "contentHash" TEXT NOT NULL, "independentKey" TEXT NOT NULL,
 "sourceId" TEXT NOT NULL, "kind" TEXT NOT NULL, "url" TEXT NOT NULL,
 "data" TEXT NOT NULL, "hypothesisIds" TEXT NOT NULL DEFAULT '[]',
 "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT "ResearchEvidence_runId_fkey" FOREIGN KEY ("runId") REFERENCES "ValidationRun"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "ResearchEvidence_runId_revision_dedupeKey_key" ON "ResearchEvidence"("runId", "revision", "dedupeKey");
CREATE INDEX "ResearchEvidence_runId_revision_contentHash_idx" ON "ResearchEvidence"("runId", "revision", "contentHash");
CREATE TABLE "ResearchEvaluation" (
 "id" TEXT NOT NULL PRIMARY KEY, "runId" TEXT NOT NULL, "revision" INTEGER NOT NULL,
 "round" INTEGER NOT NULL, "data" TEXT NOT NULL, "newEvidenceCount" INTEGER NOT NULL,
 "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT "ResearchEvaluation_runId_fkey" FOREIGN KEY ("runId") REFERENCES "ValidationRun"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "ResearchEvaluation_runId_revision_round_key" ON "ResearchEvaluation"("runId", "revision", "round");
CREATE TABLE "ResearchSnapshot" (
 "id" TEXT NOT NULL PRIMARY KEY, "runId" TEXT NOT NULL, "revision" INTEGER NOT NULL,
 "plan" TEXT NOT NULL, "evidence" TEXT NOT NULL, "evaluation" TEXT NOT NULL, "report" TEXT NOT NULL,
 "artifacts" TEXT, "approvedAt" DATETIME, "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT "ResearchSnapshot_runId_fkey" FOREIGN KEY ("runId") REFERENCES "ValidationRun"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "ResearchSnapshot_runId_revision_key" ON "ResearchSnapshot"("runId", "revision");
CREATE TABLE "ResearchUsage" (
 "id" TEXT NOT NULL PRIMARY KEY, "runId" TEXT NOT NULL, "revision" INTEGER NOT NULL,
 "purpose" TEXT NOT NULL, "model" TEXT NOT NULL, "inputTokens" INTEGER NOT NULL DEFAULT 0,
 "outputTokens" INTEGER NOT NULL DEFAULT 0, "totalTokens" INTEGER NOT NULL DEFAULT 0,
 "durationMs" INTEGER NOT NULL, "estimatedCostUsd" REAL, "status" TEXT NOT NULL,
 "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT "ResearchUsage_runId_fkey" FOREIGN KEY ("runId") REFERENCES "ValidationRun"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "ResearchUsage_runId_revision_idx" ON "ResearchUsage"("runId", "revision");


-- Frozen legacy migration: 20260928000200_user_credentials_baseline

-- These optional fields existed in some db-push installations but were never
-- represented in migration history. The upgrade script verifies and baselines
-- this migration ONLY when all seven nullable TEXT columns already exist.
ALTER TABLE "User" ADD COLUMN "llmProvider" TEXT;
ALTER TABLE "User" ADD COLUMN "llmApiKey" TEXT;
ALTER TABLE "User" ADD COLUMN "llmBaseUrl" TEXT;
ALTER TABLE "User" ADD COLUMN "llmModel" TEXT;
ALTER TABLE "User" ADD COLUMN "tavilyApiKey" TEXT;
ALTER TABLE "User" ADD COLUMN "firecrawlApiKey" TEXT;
ALTER TABLE "User" ADD COLUMN "githubToken" TEXT;


-- Frozen legacy migration: 20260928000300_restore_discovery_indexes

-- Restore historical discovery indexes omitted from schema.prisma and therefore
-- potentially removed by db push. Fresh migration installs already contain them.
CREATE INDEX IF NOT EXISTS "DiscoveryQuery_projectId_createdAt_idx" ON "DiscoveryQuery"("projectId", "createdAt");
CREATE INDEX IF NOT EXISTS "DiscoveredSource_projectId_selected_idx" ON "DiscoveredSource"("projectId", "selected");
CREATE INDEX IF NOT EXISTS "DiscoveredSource_projectId_queryId_idx" ON "DiscoveredSource"("projectId", "queryId");
CREATE INDEX IF NOT EXISTS "SearchDemandSignal_projectId_createdAt_idx" ON "SearchDemandSignal"("projectId", "createdAt");
CREATE INDEX IF NOT EXISTS "ExtractedContent_projectId_createdAt_idx" ON "ExtractedContent"("projectId", "createdAt");
CREATE INDEX IF NOT EXISTS "ExtractedContent_discoveredSourceId_idx" ON "ExtractedContent"("discoveredSourceId");
CREATE INDEX IF NOT EXISTS "AlternativeSignal_projectId_createdAt_idx" ON "AlternativeSignal"("projectId", "createdAt");


-- Frozen legacy migration: 20260928000400_research_memory

CREATE TABLE "ResearchDocument" ("id" TEXT NOT NULL PRIMARY KEY,"userId" TEXT NOT NULL,"originProjectId" TEXT,"originKey" TEXT NOT NULL,"sourceUrl" TEXT NOT NULL,"visibility" TEXT NOT NULL DEFAULT 'private',"kind" TEXT NOT NULL DEFAULT 'evidence',"currentVersionId" TEXT,"revision" INTEGER NOT NULL DEFAULT 1,"deletedAt" DATETIME,"createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,"updatedAt" DATETIME NOT NULL);
CREATE UNIQUE INDEX "ResearchDocument_userId_originKey_key" ON "ResearchDocument"("userId","originKey");
CREATE INDEX "ResearchDocument_userId_originProjectId_idx" ON "ResearchDocument"("userId","originProjectId");
CREATE TABLE "ResearchDocumentVersion" ("id" TEXT NOT NULL PRIMARY KEY,"documentId" TEXT NOT NULL,"contentHash" TEXT NOT NULL,"data" TEXT NOT NULL,"createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,CONSTRAINT "ResearchDocumentVersion_documentId_fkey" FOREIGN KEY("documentId") REFERENCES "ResearchDocument"("id") ON DELETE CASCADE ON UPDATE CASCADE);
CREATE UNIQUE INDEX "ResearchDocumentVersion_documentId_contentHash_key" ON "ResearchDocumentVersion"("documentId","contentHash");
CREATE TABLE "ResearchEvidenceLink" ("id" TEXT NOT NULL PRIMARY KEY,"versionId" TEXT NOT NULL,"evidenceId" TEXT NOT NULL,"projectId" TEXT NOT NULL,"createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,CONSTRAINT "ResearchEvidenceLink_versionId_fkey" FOREIGN KEY("versionId") REFERENCES "ResearchDocumentVersion"("id") ON DELETE CASCADE ON UPDATE CASCADE);
CREATE UNIQUE INDEX "ResearchEvidenceLink_evidenceId_key" ON "ResearchEvidenceLink"("evidenceId");
CREATE INDEX "ResearchEvidenceLink_versionId_idx" ON "ResearchEvidenceLink"("versionId");
CREATE TABLE "ResearchProjectGroup" ("id" TEXT NOT NULL PRIMARY KEY,"userId" TEXT NOT NULL,"name" TEXT NOT NULL,"revision" INTEGER NOT NULL DEFAULT 1,"createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,"updatedAt" DATETIME NOT NULL);
CREATE INDEX "ResearchProjectGroup_userId_idx" ON "ResearchProjectGroup"("userId");
CREATE TABLE "ResearchGroupMembership" ("id" TEXT NOT NULL PRIMARY KEY,"userId" TEXT NOT NULL,"projectId" TEXT NOT NULL,"groupId" TEXT,"revision" INTEGER NOT NULL DEFAULT 1,"updatedAt" DATETIME NOT NULL);
CREATE UNIQUE INDEX "ResearchGroupMembership_projectId_key" ON "ResearchGroupMembership"("projectId");
CREATE INDEX "ResearchGroupMembership_userId_groupId_idx" ON "ResearchGroupMembership"("userId","groupId");
CREATE TABLE "ResearchMemoryGrant" ("id" TEXT NOT NULL PRIMARY KEY,"userId" TEXT NOT NULL,"documentId" TEXT NOT NULL,"groupId" TEXT NOT NULL,"explicitPrivate" BOOLEAN NOT NULL DEFAULT false,"revision" INTEGER NOT NULL DEFAULT 1,"revokedAt" DATETIME,"createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,"updatedAt" DATETIME NOT NULL,CONSTRAINT "ResearchMemoryGrant_documentId_fkey" FOREIGN KEY("documentId") REFERENCES "ResearchDocument"("id") ON DELETE CASCADE ON UPDATE CASCADE,CONSTRAINT "ResearchMemoryGrant_groupId_fkey" FOREIGN KEY("groupId") REFERENCES "ResearchProjectGroup"("id") ON DELETE CASCADE ON UPDATE CASCADE);
CREATE UNIQUE INDEX "ResearchMemoryGrant_documentId_groupId_key" ON "ResearchMemoryGrant"("documentId","groupId");
CREATE INDEX "ResearchMemoryGrant_userId_groupId_revokedAt_idx" ON "ResearchMemoryGrant"("userId","groupId","revokedAt");
CREATE TABLE "ResearchPreference" ("id" TEXT NOT NULL PRIMARY KEY,"userId" TEXT NOT NULL,"groupId" TEXT NOT NULL,"kind" TEXT NOT NULL,"text" TEXT NOT NULL,"confirmedAt" DATETIME NOT NULL,"revision" INTEGER NOT NULL DEFAULT 1,"revokedAt" DATETIME,"createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,"updatedAt" DATETIME NOT NULL);
CREATE INDEX "ResearchPreference_userId_groupId_revokedAt_idx" ON "ResearchPreference"("userId","groupId","revokedAt");
CREATE TABLE "ResearchMemoryUsage" ("id" TEXT NOT NULL PRIMARY KEY,"userId" TEXT NOT NULL,"documentId" TEXT NOT NULL,"versionId" TEXT NOT NULL,"targetProjectId" TEXT NOT NULL,"runId" TEXT,"rationale" TEXT NOT NULL,"createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX "ResearchMemoryUsage_documentId_targetProjectId_idx" ON "ResearchMemoryUsage"("documentId","targetProjectId");
CREATE TABLE "ResearchMemoryOperation" ("id" TEXT NOT NULL PRIMARY KEY,"userId" TEXT NOT NULL,"scope" TEXT NOT NULL,"key" TEXT NOT NULL,"requestHash" TEXT NOT NULL,"result" TEXT NOT NULL,"createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE UNIQUE INDEX "ResearchMemoryOperation_userId_scope_key_key" ON "ResearchMemoryOperation"("userId","scope","key");
CREATE TABLE "ResearchMemoryAudit" ("id" TEXT NOT NULL PRIMARY KEY,"userId" TEXT NOT NULL,"action" TEXT NOT NULL,"targetId" TEXT NOT NULL,"data" TEXT NOT NULL DEFAULT '{}',"createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX "ResearchMemoryAudit_userId_targetId_idx" ON "ResearchMemoryAudit"("userId","targetId");
-- Tokenized separately so Chinese bigrams work with SQLite's unicode tokenizer.
CREATE VIRTUAL TABLE "ResearchMemoryFts" USING fts5(versionId UNINDEXED, tokens, tokenize='unicode61');


-- Frozen legacy migration: 20260928000500_research_v3

-- Additive v0.7 research records. Existing engines and snapshots remain unchanged.
CREATE TABLE "ResearchClaimV3" ("id" TEXT NOT NULL PRIMARY KEY,"runId" TEXT NOT NULL,"revision" INTEGER NOT NULL,"hypothesisId" TEXT NOT NULL,"language" TEXT NOT NULL,"region" TEXT,"semanticKey" TEXT NOT NULL,"statement" TEXT NOT NULL,"data" TEXT NOT NULL,"createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE UNIQUE INDEX "ResearchClaimV3_runId_revision_hypothesisId_language_semanticKey_key" ON "ResearchClaimV3"("runId","revision","hypothesisId","language","semanticKey");
CREATE INDEX "ResearchClaimV3_runId_revision_idx" ON "ResearchClaimV3"("runId","revision");
CREATE TABLE "ResearchProcessedEvidenceV3" ("id" TEXT NOT NULL PRIMARY KEY,"runId" TEXT NOT NULL,"revision" INTEGER NOT NULL,"evidenceId" TEXT NOT NULL,"createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE UNIQUE INDEX "ResearchProcessedEvidenceV3_runId_revision_evidenceId_key" ON "ResearchProcessedEvidenceV3"("runId","revision","evidenceId");
CREATE TABLE "ResearchGapV3" ("id" TEXT NOT NULL PRIMARY KEY,"runId" TEXT NOT NULL,"revision" INTEGER NOT NULL,"gapKey" TEXT NOT NULL,"hypothesisId" TEXT NOT NULL,"kind" TEXT NOT NULL,"language" TEXT NOT NULL,"region" TEXT,"status" TEXT NOT NULL DEFAULT 'open',"data" TEXT NOT NULL,"updatedAt" DATETIME NOT NULL);
CREATE UNIQUE INDEX "ResearchGapV3_runId_revision_gapKey_key" ON "ResearchGapV3"("runId","revision","gapKey");
CREATE TABLE "CollectionCheckpointV3" ("id" TEXT NOT NULL PRIMARY KEY,"runId" TEXT NOT NULL,"revision" INTEGER NOT NULL,"taskKey" TEXT NOT NULL,"sourceId" TEXT NOT NULL,"request" TEXT NOT NULL,"state" TEXT NOT NULL,"status" TEXT NOT NULL DEFAULT 'available',"pagesRead" INTEGER NOT NULL DEFAULT 1,"createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,"updatedAt" DATETIME NOT NULL);
CREATE UNIQUE INDEX "CollectionCheckpointV3_runId_revision_taskKey_key" ON "CollectionCheckpointV3"("runId","revision","taskKey");
CREATE INDEX "CollectionCheckpointV3_runId_revision_status_idx" ON "CollectionCheckpointV3"("runId","revision","status");
CREATE TABLE "ResearchCorrectionV3" ("id" TEXT NOT NULL PRIMARY KEY,"runId" TEXT NOT NULL,"revision" INTEGER NOT NULL,"baseSnapshotId" TEXT NOT NULL,"version" INTEGER NOT NULL DEFAULT 1,"data" TEXT NOT NULL,"status" TEXT NOT NULL DEFAULT 'draft',"operationKey" TEXT NOT NULL,"appliedRevision" INTEGER,"createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,"updatedAt" DATETIME NOT NULL);
CREATE UNIQUE INDEX "ResearchCorrectionV3_runId_operationKey_key" ON "ResearchCorrectionV3"("runId","operationKey");
CREATE TABLE "ResearchExperimentV3" ("id" TEXT NOT NULL PRIMARY KEY,"runId" TEXT NOT NULL,"revision" INTEGER NOT NULL,"version" INTEGER NOT NULL DEFAULT 1,"data" TEXT NOT NULL,"status" TEXT NOT NULL DEFAULT 'draft',"createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,"updatedAt" DATETIME NOT NULL);
CREATE INDEX "ResearchExperimentV3_runId_revision_idx" ON "ResearchExperimentV3"("runId","revision");
CREATE TABLE "ResearchExperimentResultV3" ("id" TEXT NOT NULL PRIMARY KEY,"experimentId" TEXT NOT NULL,"runId" TEXT NOT NULL,"revision" INTEGER NOT NULL,"experimentVersion" INTEGER NOT NULL,"kind" TEXT NOT NULL,"data" TEXT NOT NULL,"operationKey" TEXT NOT NULL,"appliedRevision" INTEGER,"createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE UNIQUE INDEX "ResearchExperimentResultV3_experimentId_operationKey_key" ON "ResearchExperimentResultV3"("experimentId","operationKey");
CREATE TABLE "ResearchRevisionV3" ("id" TEXT NOT NULL PRIMARY KEY,"runId" TEXT NOT NULL,"revision" INTEGER NOT NULL,"parentRevision" INTEGER,"baseSnapshotId" TEXT,"kind" TEXT NOT NULL,"changedHypothesisIds" TEXT NOT NULL DEFAULT '[]',"data" TEXT NOT NULL DEFAULT '{}',"createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE UNIQUE INDEX "ResearchRevisionV3_runId_revision_key" ON "ResearchRevisionV3"("runId","revision");


-- Frozen legacy migration: 20260928000600_experiment_history

CREATE TABLE "ResearchExperimentVersionV3" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "experimentId" TEXT NOT NULL,
  "runId" TEXT NOT NULL,
  "revision" INTEGER NOT NULL,
  "version" INTEGER NOT NULL,
  "data" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'draft',
  "thresholdsConfirmedAt" DATETIME,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "ResearchExperimentVersionV3_experimentId_version_key" ON "ResearchExperimentVersionV3"("experimentId", "version");
CREATE INDEX "ResearchExperimentVersionV3_runId_revision_idx" ON "ResearchExperimentVersionV3"("runId", "revision");
INSERT INTO "ResearchExperimentVersionV3" ("id", "experimentId", "runId", "revision", "version", "data", "status", "createdAt")
  SELECT 'history-' || "id" || '-' || "version", "id", "runId", "revision", "version", "data", "status", "createdAt" FROM "ResearchExperimentV3";
