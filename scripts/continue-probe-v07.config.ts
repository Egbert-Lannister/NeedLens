import {defineConfig} from "vitest/config";
import path from "node:path";
import {fileURLToPath} from "node:url";
const scripts=path.dirname(fileURLToPath(import.meta.url)),offline=process.env.N2C_PROBE_CONTINUATION_OFFLINE==="1";
if(offline && process.env.NEED2CODE_PROBE_CONTINUATION==="1")throw Error("Offline test cannot launch continuation");
const source=process.env.N2C_PROBE_CONTINUATION_ROOT || path.resolve(scripts,"../prisma/backups/verification/bench-v07/provider-versioned-repair-20260929-r1/snapshot");
export default defineConfig({resolve:{alias:{"@":path.join(source,"src")}},test:{environment:"node",include:[path.join(scripts,offline?"continue-probe-v07.offline.test.ts":"continue-probe-v07.worker.test.ts").replaceAll("\\","/")],testTimeout:2_147_000_000,hookTimeout:120_000,fileParallelism:false,pool:"forks",maxWorkers:1}});
