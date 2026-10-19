import {defineConfig} from "vitest/config";
import path from "node:path";
import {fileURLToPath} from "node:url";
const scripts=path.dirname(fileURLToPath(import.meta.url)),offline=process.env.N2C_POLICY_TRANSITION_OFFLINE==="1";
if(offline&&process.env.NEED2CODE_POLICY_TRANSITION==="1")throw Error("Offline tests cannot launch a policy transition");
const source=process.env.N2C_POLICY_TRANSITION_ROOT||path.resolve(scripts,"..");
export default defineConfig({resolve:{alias:{"@":path.join(source,"src")}},test:{environment:"node",include:[path.join(scripts,offline?"policy-transition-continuation-v07.offline.test.ts":"policy-transition-continuation-v07.worker.test.ts").replaceAll("\\","/")],testTimeout:2_147_000_000,hookTimeout:120_000,fileParallelism:false,pool:"forks",maxWorkers:1}});
