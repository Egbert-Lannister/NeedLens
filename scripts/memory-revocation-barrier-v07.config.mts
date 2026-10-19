import {defineConfig} from 'vitest/config';
import path from 'node:path';
const root=path.resolve(import.meta.dirname,'..');
export default defineConfig({envDir:false,cacheDir:path.join(root,'prisma/backups/verification/memory-barrier-test-cache'),resolve:{alias:{'@':path.join(root,'src')}},test:{environment:'node',include:[path.join(root,'scripts/memory-revocation-barrier-v07.test.ts').replaceAll('\\','/')],pool:'forks',maxWorkers:1,fileParallelism:false,testTimeout:60000,hookTimeout:60000}});
