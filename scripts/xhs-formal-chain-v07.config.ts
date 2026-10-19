import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";
export default defineConfig({ envDir: false, cacheDir: "scripts/.vite-xhs-formal-chain-v07", resolve: { alias: { "@": fileURLToPath(new URL("../src", import.meta.url)) } }, test: { environment: "node", include: ["scripts/xhs-formal-chain-v07.worker.test.ts"], pool: "forks", maxWorkers: 1, fileParallelism: false, testTimeout: 480000, hookTimeout: 120000 } });
