import path from "node:path";
import { fileURLToPath } from "node:url";
const here = path.dirname(fileURLToPath(import.meta.url)), baseline = path.resolve(here, "../prisma/backups/verification/bench-v07/baseline-1008d3a");
export default {
  envDir: baseline,
  cacheDir: path.resolve(here, "../prisma/backups/verification/baseline-native-paths-v07-vite-cache"),
  resolve: { alias: { "@": path.join(baseline, "src"), vitest: path.join(baseline, "node_modules/vitest/dist/index.js") } },
  test: { environment: "node", include: [path.join(here, "baseline-native-paths-v07.test.ts").replaceAll("\\", "/")], testTimeout: 60_000, fileParallelism: false, pool: "forks", maxWorkers: 1 },
};
