import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';
export default defineConfig({
  envDir: false,
  resolve: { alias: { '@': fileURLToPath(new URL('../prisma/backups/verification/bench-v07/same-material-bound-20261015-r2-sparse/current-source/src', import.meta.url)) } },
  test: { environment: 'node', include: ['scripts/same-material-finalization-diagnostic-v07.test.ts'], maxWorkers: 1, fileParallelism: false, testTimeout: 30_000 },
});
