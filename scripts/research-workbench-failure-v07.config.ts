import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";
export default defineConfig({oxc:{jsx:{runtime:"automatic"}},resolve:{alias:{"@":fileURLToPath(new URL("../src",import.meta.url))}},test:{environment:"node",include:["scripts/research-workbench-failure-v07.test.ts"],fileParallelism:false,maxWorkers:1}});
