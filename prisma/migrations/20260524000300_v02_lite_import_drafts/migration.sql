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
