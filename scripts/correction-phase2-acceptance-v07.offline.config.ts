import { defineConfig } from "vitest/config";
import path from "node:path";
import { fileURLToPath } from "node:url";
const scripts = path.dirname(fileURLToPath(import.meta.url));
export default defineConfig({resolve: {alias: {"@": path.join(scripts, "../src")}}, test: {environment: "node", include: [path.join(scripts, "correction-phase2-acceptance-v07.offline.test.ts").replaceAll("\\", "/")], fileParallelism: false, pool: "forks", maxWorkers: 1}});
