import {defineConfig} from "vitest/config";
import path from "node:path";
import {fileURLToPath} from "node:url";
const scripts=path.dirname(fileURLToPath(import.meta.url)),offline=process.env.N2C_FIELD_REPAIR_OFFLINE==="1";
if(offline && process.env.NEED2CODE_FIELD_REPAIR==="1")throw Error("Offline test cannot launch field repair");
const source=process.env.N2C_FIELD_REPAIR_ROOT || path.resolve(scripts,"../prisma/backups/verification/bench-v07/provider-versioned-repair-20260929-r1/snapshot");
export default defineConfig({resolve:{alias:{"@":path.join(source,"src")}},test:{environment:"node",include:[path.join(scripts,offline?"field-repair-continuation-v07.offline.test.ts":"field-repair-continuation-v07.worker.test.ts").replaceAll("\\","/")],testTimeout:2_147_000_000,hookTimeout:120_000,fileParallelism:false,pool:"forks",maxWorkers:1}});
