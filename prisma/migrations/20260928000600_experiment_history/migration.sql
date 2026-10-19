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
