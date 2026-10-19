import { defineConfig } from "vitest/config";
import path from "node:path";
import { fileURLToPath } from "node:url";
const scripts = path.dirname(fileURLToPath(import.meta.url));
export default defineConfig({ resolve: { alias: { "@": path.resolve(scripts, "../src") } }, test: { environment: "node", env: { N2C_OFFLINE_CONFIG_PID: String(process.pid), N2C_OFFLINE_CONFIG_PPID: String(process.ppid) }, include: [path.join(scripts, "correction-revision-acceptance-v07.offline.test.ts").replaceAll("\\", "/")], testTimeout: 60_000, fileParallelism: false, pool: "forks", maxWorkers: 1 } });
