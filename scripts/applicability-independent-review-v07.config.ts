import {defineConfig} from "vitest/config";
import path from "node:path";
import {fileURLToPath} from "node:url";
const scripts = path.dirname(fileURLToPath(import.meta.url));
export default defineConfig({resolve: {alias: {"@": path.join(scripts, "../src")}}, test: {environment: "node", include: [path.join(scripts, "applicability-independent-review-v07.test.ts").replaceAll("\\", "/")], fileParallelism: false, maxWorkers: 1, pool: "forks"}});
