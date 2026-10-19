import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";
export default defineConfig({resolve:{alias:{"@":fileURLToPath(new URL("../src",import.meta.url))}},test:{environment:"node",include:["scripts/quote-fidelity-r7-repair-v07.test.ts"],fileParallelism:false,maxWorkers:1}});
