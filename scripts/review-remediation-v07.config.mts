import {fileURLToPath} from 'node:url';
import {defineConfig} from 'vitest/config';
export default defineConfig({envDir:false,resolve:{alias:{'@':fileURLToPath(new URL('../src',import.meta.url))}},test:{environment:'node',testTimeout:30_000,include:['src/lib/research/v3/bound-counterevidence-policy.test.ts','src/lib/research/v3/report-audit-bundle.test.ts','src/lib/research/v3/bound-evaluation*.test.ts','src/lib/research/v3/bound-review-failure*.test.ts','src/lib/research/v3/bound-sufficiency-policy.test.ts','src/lib/research/v3/report-source-provenance.test.ts'],clearMocks:true}});
