import {defineConfig} from "vitest/config";
import path from "node:path";
export default defineConfig({envDir:false,resolve:{alias:{"@":path.resolve("src")}},test:{environment:"node",include:["scripts/ui-quote-failure-acceptance-v07.worker.test.ts"],fileParallelism:false,pool:"forks",maxWorkers:1,testTimeout:120_000}});
