import path from "node:path";
import { fileURLToPath } from "node:url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export default {
  envDir: false,
  cacheDir: path.join(root, "scripts/.vite-current-queue-readonly-cache"),
  test: { environment: "node", pool: "forks", maxWorkers: 1, fileParallelism: false,
    testTimeout: 60_000,
    include: [path.join(root, "scripts/current-queue-readonly-v07.test.ts").replaceAll("\\", "/")] },
};
