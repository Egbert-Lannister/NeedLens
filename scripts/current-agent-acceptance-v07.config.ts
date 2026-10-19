import { defineConfig } from "vitest/config";
import path from "node:path";
import { fileURLToPath } from "node:url";
const scripts = path.dirname(fileURLToPath(import.meta.url));
const snapshot = process.env.N2C_CURRENT_SNAPSHOT || path.resolve(scripts, "..");
export default defineConfig({
  resolve: { alias: { "@": path.join(snapshot, "src") } },
  test: { environment: "node", include: [path.join(scripts, "current-agent-acceptance-v07.worker.test.ts").replaceAll("\\", "/")], testTimeout: 2_147_000_000, hookTimeout: 120_000, fileParallelism: false, pool: "forks", maxWorkers: 1 },
});
