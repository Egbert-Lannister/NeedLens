import {fileURLToPath} from 'node:url';
import {defineConfig} from 'vitest/config';
export default defineConfig({envDir:false,resolve:{alias:{'@':fileURLToPath(new URL('../src',import.meta.url))}},test:{environment:'node',include:['src/lib/research/v3/bound-controller.test.ts'],fileParallelism:false,pool:'forks',maxWorkers:1,testTimeout:30_000,hookTimeout:120_000,clearMocks:true}});
