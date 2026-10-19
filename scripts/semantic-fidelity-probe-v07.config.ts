import { defineConfig } from "vitest/config";
import path from "node:path";
import { fileURLToPath } from "node:url";
const scripts = path.dirname(fileURLToPath(import.meta.url));
const contracts = process.env.N2C_FIDELITY_CONTRACT_TESTS === "1";
if (contracts && process.env.NEED2CODE_SEMANTIC_FIDELITY === "1") throw Error("Offline contracts cannot enable real model calls");
export default defineConfig({
  resolve: { alias: { "@": path.join(process.env.N2C_FIDELITY_RUNTIME || path.resolve(scripts, ".."), "src") } },
  test: { environment: "node", include: [path.join(scripts, contracts ? "semantic-fidelity-probe-v07.contract.test.ts" : "semantic-fidelity-probe-v07.worker.test.ts").replaceAll("\\", "/")], testTimeout: 2_147_000_000, hookTimeout: 120_000, fileParallelism: false, pool: "forks", maxWorkers: 1 },
});
