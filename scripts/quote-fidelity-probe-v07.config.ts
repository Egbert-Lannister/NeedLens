import { defineConfig } from "vitest/config";
import path from "node:path";
import { fileURLToPath } from "node:url";
const scripts=path.dirname(fileURLToPath(import.meta.url));
const offline=process.env.N2C_QUOTE_FIDELITY_OFFLINE==="1";
if(offline&&process.env.NEED2CODE_QUOTE_FIDELITY_PROBE==="1")throw Error("Offline quote contracts cannot enable real calls");
export default defineConfig({resolve:{alias:{"@":path.join(process.env.N2C_QUOTE_FIDELITY_RUNTIME||path.resolve(scripts,".."),"src")}},test:{environment:"node",include:[path.join(scripts,offline?"quote-fidelity-probe-v07.contract.test.ts":"quote-fidelity-probe-v07.worker.test.ts").replaceAll("\\","/")],testTimeout:2_147_000_000,hookTimeout:120000,fileParallelism:false,maxWorkers:1,pool:"forks"}});
