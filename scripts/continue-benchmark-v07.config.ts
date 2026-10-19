import { defineConfig } from "vitest/config";
import path from "node:path";
import { fileURLToPath } from "node:url";
const scripts = path.dirname(fileURLToPath(import.meta.url));
const source = path.resolve(scripts, "../prisma/backups/verification/bench-v07/v3-repair-freeze-20260929-r4/current-source");
const offline = process.env.N2C_CONTINUATION_OFFLINE === "1";
if (offline && process.env.NEED2CODE_PROVIDER_CONTINUATION === "1") throw Error("Offline checks cannot enable real continuation");
export default defineConfig({
  resolve: { alias: { "@": path.join(source, "src") } },
  test: { environment: "node", include: [path.join(scripts, offline ? "continue-benchmark-v07.offline.test.ts" : "continue-benchmark-v07.worker.test.ts").replaceAll("\\", "/")], testTimeout: 2_147_000_000, hookTimeout: 120_000, fileParallelism: false, pool: "forks", maxWorkers: 1 },
});
