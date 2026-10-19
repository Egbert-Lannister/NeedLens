import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";
export default defineConfig({resolve:{alias:{"@":fileURLToPath(new URL("../src",import.meta.url))}},test:{environment:"node",include:["scripts/evaluation-envelope-r5-v07.test.ts"],fileParallelism:false,maxWorkers:1}});
