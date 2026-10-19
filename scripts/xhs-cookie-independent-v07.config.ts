/** Exact mocked proxy tests only; never load root dotenv configuration. */
import path from "node:path";
import { fileURLToPath } from "node:url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export default {
  envDir: false,
  cacheDir: path.join(root, "scripts/.vite-xhs-cookie-independent-cache"),
  resolve: { alias: { "@": path.join(root, "src") } },
  test: {
    environment: "node", pool: "forks", maxWorkers: 1, fileParallelism: false,
    include: [path.join(root, "src/app/api/research/sources/[sourceId]/session/route.test.ts").replaceAll("\\", "/").replace("[sourceId]", "[[]sourceId[]]")],
  },
};
