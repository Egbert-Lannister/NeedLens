/** Explicit ESM: imported frozen helpers use top-level await. */
import {defineConfig} from 'vitest/config';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {workerAdapterResolution,WORKER,GUARD} from './research-acceptance-runtime-contract-v07.mjs';
const harness=path.dirname(fileURLToPath(import.meta.url)),folder=path.dirname(harness),snapshot=path.join(folder,'current-source');
if(process.env.N2C_ACCEPTANCE_RUNTIME!==folder||process.env.N2C_CURRENT_SNAPSHOT!==snapshot)throw Error('VERSIONED_RUNTIME_CONFIG_REQUIRED');
export default defineConfig({root:folder,envDir:false,cacheDir:path.join(process.cwd(),'vite-cache'),plugins:[{name:'explicit-acceptance-runtime-adapter-v1',enforce:'pre',resolveId(source,importer){return workerAdapterResolution(source,importer,harness);}}],resolve:{alias:{'@':path.join(snapshot,'src')}},test:{environment:'node',include:[path.join(harness,WORKER).replaceAll('\\','/')],setupFiles:[path.join(harness,GUARD)],testTimeout:2_147_000_000,hookTimeout:2_147_000_000,fileParallelism:false,pool:'forks',maxWorkers:1}});
