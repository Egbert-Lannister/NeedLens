import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";
export default defineConfig({ envDir: false, resolve: { alias: { "@": fileURLToPath(new URL("../src", import.meta.url)) } }, test: { environment: "node", include: ["src/lib/research/model-recovery-usage.test.ts"], fileParallelism: false, pool: "forks", maxWorkers: 1, testTimeout: 30000, hookTimeout: 120000 } });
