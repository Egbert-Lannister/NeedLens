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
