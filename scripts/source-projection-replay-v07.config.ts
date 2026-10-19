import {defineConfig} from "vitest/config";
import path from "node:path";
import {fileURLToPath} from "node:url";
const scripts=path.dirname(fileURLToPath(import.meta.url)),contracts=process.env.N2C_SOURCE_PROJECTION_CONTRACTS==="1";
if(contracts&&process.env.NEED2CODE_SOURCE_PROJECTION_REPLAY==="1")throw Error("Offline contracts cannot enable a real stage replay");
export default defineConfig({resolve:{alias:{"@":path.join(process.env.N2C_SOURCE_PROJECTION_RUNTIME||path.resolve(scripts,".."),"src")}},test:{environment:"node",include:[path.join(scripts,contracts?"source-projection-replay-v07.contract.test.ts":"source-projection-replay-v07.worker.test.ts").replaceAll("\\","/")],testTimeout:2_147_000_000,hookTimeout:120000,fileParallelism:false,pool:"forks",maxWorkers:1}});
