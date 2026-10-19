/** Offline independent review only: exact mocked tests, no dotenv/live probe. */
import path from "node:path";
import { fileURLToPath } from "node:url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export default {
  envDir: false,
  cacheDir: path.join(root, "scripts/.vite-zhihu-independent-cache"),
  resolve: { alias: { "@": path.join(root, "src") } },
  test: {
    environment: "node", pool: "forks", maxWorkers: 1, fileParallelism: false,
    include: ["src/lib/research/connectors/zhihu-official.test.ts", "src/lib/discovery/zhihu-openapi.test.ts"].map(file => path.join(root, file).replaceAll("\\", "/")),
  },
};
