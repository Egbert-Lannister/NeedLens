import { defineConfig } from "vitest/config";
import path from "node:path";
import { fileURLToPath } from "node:url";
const scripts=path.dirname(fileURLToPath(import.meta.url));
export default defineConfig({envDir:false,cacheDir:path.join(scripts,"../prisma/backups/verification/revision-locality-diagnostic-cache"),resolve:{alias:{"@":path.join(scripts,"../src")}},test:{environment:"node",include:[path.join(scripts,"revision-bound-locality-diagnostic-v07.test.ts").replaceAll("\\","/")],pool:"forks",maxWorkers:1,fileParallelism:false,testTimeout:30000}});
