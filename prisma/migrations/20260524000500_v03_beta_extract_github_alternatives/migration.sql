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
