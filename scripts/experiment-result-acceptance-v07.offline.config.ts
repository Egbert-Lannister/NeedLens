import path from "node:path";
import { fileURLToPath } from "node:url";
const scripts = path.dirname(fileURLToPath(import.meta.url));
export default { envDir: false, cacheDir: path.join(scripts, ".vite-experiment-offline-cache"), resolve: { alias: { "@": path.join(scripts, "../src") } }, test: { environment: "node", include: [path.join(scripts, "experiment-result-acceptance-v07.offline.test.ts").replaceAll("\\", "/")], fileParallelism: false, pool: "forks", maxWorkers: 1 } };
