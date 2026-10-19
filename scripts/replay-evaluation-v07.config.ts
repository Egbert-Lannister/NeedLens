import { defineConfig } from "vitest/config";
import path from "node:path";
import { fileURLToPath } from "node:url";
const scripts = path.dirname(fileURLToPath(import.meta.url));
const offlineCacheChecks = process.env.N2C_REPLAY_CACHE_TESTS === "1";
if (offlineCacheChecks && process.env.NEED2CODE_EVALUATION_REPLAY === "1") throw Error("Offline cache checks must never enable real model replay");
export default defineConfig({
  resolve: { alias: { "@": path.join(process.env.N2C_REPLAY_SOURCE_ROOT || path.resolve(scripts, ".."), "src") } },
  // One isolated replay process. Semantic review batches run sequentially so each
  // successful batch's reviewed claims and usage are saved before the next call.
  test: { environment: "node", include: (offlineCacheChecks ? ["replay-evaluation-v07-partial-cache.test.ts", "replay-evaluation-v07-complete-cache-chain.test.ts"] : ["replay-evaluation-v07.worker.test.ts"]).map(file => path.join(scripts, file).replaceAll("\\", "/")), testTimeout: 2_147_000_000, hookTimeout: 120_000, fileParallelism: false, pool: "forks", maxWorkers: 1 },
});
