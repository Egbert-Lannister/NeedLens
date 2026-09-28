-- Restore historical discovery indexes omitted from schema.prisma and therefore
-- potentially removed by db push. Fresh migration installs already contain them.
CREATE INDEX IF NOT EXISTS "DiscoveryQuery_projectId_createdAt_idx" ON "DiscoveryQuery"("projectId", "createdAt");
CREATE INDEX IF NOT EXISTS "DiscoveredSource_projectId_selected_idx" ON "DiscoveredSource"("projectId", "selected");
CREATE INDEX IF NOT EXISTS "DiscoveredSource_projectId_queryId_idx" ON "DiscoveredSource"("projectId", "queryId");
CREATE INDEX IF NOT EXISTS "SearchDemandSignal_projectId_createdAt_idx" ON "SearchDemandSignal"("projectId", "createdAt");
CREATE INDEX IF NOT EXISTS "ExtractedContent_projectId_createdAt_idx" ON "ExtractedContent"("projectId", "createdAt");
CREATE INDEX IF NOT EXISTS "ExtractedContent_discoveredSourceId_idx" ON "ExtractedContent"("discoveredSourceId");
CREATE INDEX IF NOT EXISTS "AlternativeSignal_projectId_createdAt_idx" ON "AlternativeSignal"("projectId", "createdAt");
