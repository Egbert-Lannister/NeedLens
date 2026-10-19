/** Pure native normalization/analysis registration; no model, DB or network. */
import {defineConfig} from 'vitest/config';
import path from 'node:path';
const root=path.resolve(import.meta.dirname,'..');
export default defineConfig({envDir:false,cacheDir:path.join(root,'prisma/backups/verification/revision-result-analysis-test-cache'),resolve:{alias:{'@':path.join(root,'src')}},test:{environment:'node',include:[path.join(root,'scripts/research-revision-result-analysis-v07.test.ts').replaceAll('\\','/')],pool:'forks',maxWorkers:1,fileParallelism:false,testTimeout:30000}});
