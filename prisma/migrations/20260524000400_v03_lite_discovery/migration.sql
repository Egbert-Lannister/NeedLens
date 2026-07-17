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
