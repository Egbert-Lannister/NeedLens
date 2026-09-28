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
