import { defineConfig } from "vitest/config";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export default defineConfig({ envDir: false, resolve: { alias: { "@": path.join(root, "prisma/backups/verification/bench-v07/current-production-20261004-r8/current-source/src") } }, test: { environment: "node", include: ["scripts/continue-failed-r8-sparse-v07.worker.test.ts"], testTimeout: 120_000, fileParallelism: false, pool: "forks", maxWorkers: 1 } });
