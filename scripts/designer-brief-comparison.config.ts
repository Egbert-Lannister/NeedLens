import { defineConfig } from 'vitest/config';
import path from 'node:path';
export default defineConfig({
  envDir: process.env.N2C_DESIGNER_FOLDER ? path.join(process.env.N2C_DESIGNER_FOLDER, 'tmp') : false,
  resolve: { alias: { '@': path.join(process.env.N2C_DESIGNER_SNAPSHOT || process.cwd(), 'src') } },
  test: { include: ['scripts/designer-brief-comparison.worker.test.ts'], pool: 'threads', maxWorkers: 1, fileParallelism: false,
    testTimeout: 3_700_000, hookTimeout: 90_000, reporters: ['default'] },
});
