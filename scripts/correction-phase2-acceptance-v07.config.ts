import { defineConfig } from "vitest/config";
import path from "node:path";
import { fileURLToPath } from "node:url";
const scripts = path.dirname(fileURLToPath(import.meta.url));
export default defineConfig({ envDir: false, resolve: { alias: { "@": path.join(process.env.N2C_CORRECTION_V2_SNAPSHOT || path.resolve(scripts, ".."), "src") } }, test: { environment: "node", include: [path.join(scripts, "correction-phase2-acceptance-v07.worker.test.ts").replaceAll("\\", "/")], testTimeout: 2_147_000_000, fileParallelism: false, pool: "forks", maxWorkers: 1 } });
