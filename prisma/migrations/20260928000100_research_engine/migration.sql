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
