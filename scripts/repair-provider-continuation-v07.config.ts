import { defineConfig } from "vitest/config";
import path from "node:path";
import { fileURLToPath } from "node:url";
const scripts = path.dirname(fileURLToPath(import.meta.url));
const offline = process.env.N2C_REPAIR_OFFLINE === "1";
if (offline && process.env.NEED2CODE_REPAIR_CONTINUATION === "1") throw Error("Offline checks cannot run a repair");
const source = process.env.N2C_REPAIR_ROOT || path.resolve(scripts, "../prisma/backups/verification/bench-v07/v3-repair-freeze-20260929-r4/current-source");
export default defineConfig({ resolve: { alias: { "@": path.join(source, "src") } }, test: { environment: "node", include: (offline ? ["repair-provider-continuation-v07.offline.test.ts", "continue-benchmark-v07.offline.test.ts"] : ["repair-provider-continuation-v07.worker.test.ts"]).map(f => path.join(scripts, f).replaceAll("\\", "/")), testTimeout: 2_147_000_000, hookTimeout: 120_000, fileParallelism: false, pool: "forks", maxWorkers: 1 } });
