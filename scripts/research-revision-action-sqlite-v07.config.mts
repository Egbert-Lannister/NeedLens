/** Offline current frozen-source integration; never a real execution config. */
import {defineConfig} from 'vitest/config';
import path from 'node:path';
const root=path.resolve(import.meta.dirname,'..');
export default defineConfig({envDir:false,cacheDir:path.join(root,'prisma/backups/verification/revision-action-test-cache'),resolve:{alias:{'@':path.join(root,'src')}},test:{environment:'node',include:[path.join(root,'scripts/research-revision-action-sqlite-v07.test.ts').replaceAll('\\','/')],pool:'forks',maxWorkers:1,fileParallelism:false,testTimeout:60000,hookTimeout:120000}});
