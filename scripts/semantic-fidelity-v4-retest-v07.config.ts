import { defineConfig } from "vitest/config";
import path from "node:path";
import { fileURLToPath } from "node:url";
const scripts=path.dirname(fileURLToPath(import.meta.url)),contracts=process.env.N2C_FIDELITY_V4_CONTRACT_TESTS==="1";
if(contracts&&process.env.NEED2CODE_SEMANTIC_FIDELITY_V4_RETEST==="1")throw Error("Offline contracts cannot enable real calls");
export default defineConfig({resolve:{alias:{"@":path.join(process.env.N2C_FIDELITY_V4_RUNTIME||path.resolve(scripts,".."),"src")}},test:{environment:"node",include:[path.join(scripts,contracts?"semantic-fidelity-v4-retest-v07.contract.test.ts":"semantic-fidelity-v4-retest-v07.worker.test.ts").replaceAll("\\","/")],testTimeout:2_147_000_000,hookTimeout:120000,fileParallelism:false,pool:"forks",maxWorkers:1}});
