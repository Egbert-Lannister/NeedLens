import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";
export default defineConfig({ resolve: { alias: { "@": fileURLToPath(new URL("../src", import.meta.url)) } }, test: { environment: "node", include: ["scripts/source-depth-acceptance-v07.worker.test.ts"], pool: "forks", maxWorkers: 1, fileParallelism: false, testTimeout: 180_000, hookTimeout: 120_000 } });
