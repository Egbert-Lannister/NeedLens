import path from "node:path";
import { fileURLToPath } from "node:url";
const here = path.dirname(fileURLToPath(import.meta.url)), baseline = process.env.N2C_BASELINE_SOURCE;
if (!baseline || !path.isAbsolute(baseline)) throw Error("EXPLICIT_BASELINE_RUNTIME_REQUIRED");
export default {
  envDir: baseline,
  cacheDir: path.join(here, ".vite-cache"),
  resolve: { alias: { "@": path.join(baseline, "src"), vitest: path.join(baseline, "node_modules/vitest/dist/index.js") } },
  test: { environment: "node", include: [path.join(here, "baseline-arm-runner-v07.worker.test.ts").replaceAll("\\", "/")], testTimeout: 2_147_000_000, hookTimeout: 120_000, fileParallelism: false, pool: "forks", maxWorkers: 1 },
};
