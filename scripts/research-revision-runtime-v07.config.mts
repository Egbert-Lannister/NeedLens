/** ESM runtime boundary; all business modules resolve to the registered snapshot. */
import {defineConfig} from 'vitest/config';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {ACTION_WORKER} from './research-revision-action-v07.mjs';
const harness=path.dirname(fileURLToPath(import.meta.url)),folder=path.dirname(harness),snapshot=process.env.N2C_REVISION_SNAPSHOT;
if(process.env.N2C_REVISION_ACTION!==folder||!snapshot||!path.isAbsolute(snapshot))throw Error('REVISION_CONFIG_ENVIRONMENT');
export default defineConfig({root:folder,envDir:false,cacheDir:path.join(process.cwd(),'vite-cache'),resolve:{alias:{'@':path.join(snapshot,'src')}},test:{environment:'node',include:[path.join(harness,ACTION_WORKER).replaceAll('\\','/')],pool:'forks',maxWorkers:1,fileParallelism:false,testTimeout:2_147_000_000,hookTimeout:2_147_000_000}});
