import { defineConfig } from "vitest/config";
import path from "node:path";
export default defineConfig({
  envDir: false,
  resolve: { alias: { "@": path.resolve("src") } },
  test: { environment: "node", include: ["src/lib/research/v3/execution-policy.test.ts", "src/lib/research/v3/bound-controller.test.ts", "scripts/research-policy-r6-offline-v07.worker.test.ts"], pool: "forks", execArgv: ["--require", path.resolve("scripts/research-same-material-run-v07.preload.cjs")], maxWorkers: 1, fileParallelism: false },
});
