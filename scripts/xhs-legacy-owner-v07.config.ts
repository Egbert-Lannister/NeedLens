/** Synthetic mocked ownership tests only; never load real dotenv configuration. */
import path from "node:path";
import { fileURLToPath } from "node:url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export default {
  envDir: false,
  cacheDir: path.join(root, "scripts/.vite-xhs-legacy-owner-cache"),
  resolve: { alias: { "@": path.join(root, "src") } },
  test: { environment: "node", pool: "forks", maxWorkers: 1, fileParallelism: false, include: ["src/lib/discovery/site-adapters/xiaohongshu-owner.test.ts", "src/lib/discovery/site-adapters/scrape-fallback.test.ts", "src/app/api/projects/[[]projectId[]]/discovery/extract/route.test.ts"] },
};
