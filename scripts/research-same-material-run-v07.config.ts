import { defineConfig } from "vitest/config";
import path from "node:path";
import { fileURLToPath } from "node:url";
const scripts=path.dirname(fileURLToPath(import.meta.url)),snapshot=process.env.N2C_SAME_SNAPSHOT||path.resolve(scripts,"..");
export default defineConfig({root:path.resolve(scripts,".."),envDir:false,cacheDir:path.join(process.cwd(),"vite-cache"),resolve:{alias:{"@":path.join(snapshot,"src")}},test:{environment:"node",include:["research-same-material-run-v07.worker.test.ts","research-same-material-run-v07.lease.test.ts"].map(file=>path.join(scripts,file).replaceAll("\\","/")),pool:"forks",maxWorkers:1,fileParallelism:false,testTimeout:2_147_000_000,hookTimeout:120_000}});
