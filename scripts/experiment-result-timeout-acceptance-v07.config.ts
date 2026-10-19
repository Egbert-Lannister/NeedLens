import path from "node:path";
import { fileURLToPath } from "node:url";
const scripts = path.dirname(fileURLToPath(import.meta.url));
const runtime = process.env.N2C_EXPERIMENT_SNAPSHOT || path.resolve(scripts, "..");
export default { envDir: false, cacheDir:path.join(scripts,"..",".vite-experiment-cache"), resolve: { alias: { "@": path.join(runtime, "src"), vitest:path.join(runtime,"node_modules/vitest/dist/index.js") } }, test: { environment: "node", include: [path.join(scripts, "experiment-result-timeout-acceptance-v07.worker.test.ts").replaceAll("\\", "/")], testTimeout: 2_147_000_000, fileParallelism: false, pool: "forks", maxWorkers: 1 } };
