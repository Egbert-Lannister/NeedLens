import path from "node:path";
import { fileURLToPath } from "node:url";
const here = path.dirname(fileURLToPath(import.meta.url)), source = process.env.N2C_V3_NATIVE_SOURCE;
if (!source || !path.isAbsolute(source)) throw Error("EXPLICIT_V3_NATIVE_SOURCE_REQUIRED");
export default {
  envDir: path.join(here, ".no-env-allowed"),
  cacheDir: path.join(source, "prisma/backups/verification/v3-native-paths-vite-cache"),
  resolve: { alias: { "@": path.join(source, "src"), vitest: path.join(source, "node_modules/vitest/dist/index.js") } },
  test: { environment: "node", include: [path.join(here, "comparison-v3-native-paths-v07.test.ts").replaceAll("\\", "/")], testTimeout: 60_000, fileParallelism: false, pool: "forks", maxWorkers: 1 },
};
