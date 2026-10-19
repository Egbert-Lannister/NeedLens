import {defineConfig} from "vitest/config";
import path from "node:path";
import {fileURLToPath} from "node:url";
const scripts=path.dirname(fileURLToPath(import.meta.url)),offline=process.env.N2C_VERSIONED_OFFLINE==="1";
if(offline && process.env.NEED2CODE_VERSIONED_CONTINUATION==="1")throw Error("Offline tests cannot run a continuation");
const source=process.env.N2C_VERSIONED_ROOT || path.resolve(scripts,"../prisma/backups/verification/bench-v07/v3-repair-freeze-20260929-r4/current-source");
export default defineConfig({resolve:{alias:{"@":path.join(source,"src")}},test:{environment:"node",include:(offline?["versioned-repair-continuation-v07.offline.test.ts","continue-benchmark-v07.offline.test.ts"]:["versioned-repair-continuation-v07.worker.test.ts"]).map(f=>path.join(scripts,f).replaceAll("\\","/")),testTimeout:2_147_000_000,hookTimeout:120_000,fileParallelism:false,pool:"forks",maxWorkers:1}});
