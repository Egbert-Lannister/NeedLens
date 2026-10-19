import {defineConfig} from 'vitest/config';
import {readFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const here=path.dirname(fileURLToPath(import.meta.url)),spec=JSON.parse(readFileSync(process.env.N2C_INTERRUPTION_PROJECTION_SPEC!,'utf8'));
if(process.env.N2C_INTERRUPTION_PROJECTION!=='1'||spec.kind!=='interruption_source_projection_v1')throw Error('INTERRUPTION_OFFLINE_PROJECTION_REQUIRED');
export default defineConfig({root:spec.workspaceRoot,envDir:false,cacheDir:path.join(path.dirname(spec.output),spec.safetyProbe?'probe-vite-cache':'projection-vite-cache'),resolve:{alias:{'@':path.join(spec.newSource,'src')}},test:{environment:'node',include:[path.join(here,spec.safetyProbe?'research-acceptance-inflight-probe-v07.worker.test.ts':'research-acceptance-interruption-projection-v07.worker.test.ts').replaceAll('\\','/')],fileParallelism:false,pool:'forks',maxWorkers:1,testTimeout:120000,hookTimeout:120000}});
