import { defineConfig } from "vitest/config";
import path from "node:path";
import { fileURLToPath } from "node:url";
const scripts = path.dirname(fileURLToPath(import.meta.url));
const source = process.env.N2C_DEVELOPER_ROOT || path.resolve(scripts, "../prisma/backups/verification/bench-v07/provider-versioned-repair-20260929-r1/snapshot");
export default defineConfig({ resolve: { alias: { "@": path.join(source, "src") } }, test: { environment: "node", include: [path.join(scripts, "developer-model-continuation-v07.worker.test.ts").replaceAll("\\", "/")], testTimeout: 0, hookTimeout: 120_000, fileParallelism: false, pool: "forks", maxWorkers: 1 } });
