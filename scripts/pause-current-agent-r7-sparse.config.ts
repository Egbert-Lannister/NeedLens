import { defineConfig } from "vitest/config";
import path from "node:path";
import { fileURLToPath } from "node:url";
const scripts = path.dirname(fileURLToPath(import.meta.url));
export default defineConfig({ envDir: false, resolve: { alias: { "@": path.join(process.env.N2C_PAUSE_R7_SPARSE_SNAPSHOT || path.resolve(scripts, ".."), "src") } }, test: { environment: "node", include: [path.join(scripts, "pause-current-agent-r7-sparse.worker.test.ts").replaceAll("\\", "/")], testTimeout: 120_000, fileParallelism: false, pool: "forks", maxWorkers: 1 } });
