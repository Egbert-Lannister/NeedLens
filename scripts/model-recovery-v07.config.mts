import {defineConfig} from 'vitest/config';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
export default defineConfig({root,envDir:false,resolve:{alias:{'@':path.join(root,'src')}},test:{environment:'node',include:['src/lib/research/model-recovery.test.ts'],fileParallelism:false,pool:'forks',maxWorkers:1,testTimeout:30000,hookTimeout:120000}});
