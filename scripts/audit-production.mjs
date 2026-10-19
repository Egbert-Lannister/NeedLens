// Capture the registry response, including network errors. Offline results are not valid audits.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const label = process.argv[2] || 'current';
if (!/^[a-z0-9-]+$/.test(label)) throw new Error('Invalid audit label');
const folder = resolve('docs/security-v07');
mkdirSync(folder, { recursive: true });
const output = resolve(folder, `audit-${label}.json`);
if (existsSync(output)) throw new Error('Audit label already exists; preserve the prior result and use a new label');
const env = { ...process.env, NPM_CONFIG_OFFLINE: 'false', HTTP_PROXY: '', HTTPS_PROXY: '', ALL_PROXY: '' };
const result = spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm',
  ['audit', '--omit=dev', '--json', '--offline=false', '--registry=https://registry.npmjs.org', '--proxy=null', '--https-proxy=null'],
  { env, encoding: 'utf8', timeout: 120_000, shell: process.platform === 'win32', windowsHide: true });
let response;
try { response = JSON.parse(result.stdout || '{}'); } catch { response = { invalidResponse: result.stdout }; }
const valid = response.auditReportVersion === 2 && Boolean(response.metadata?.vulnerabilities) && !response.error;
writeFileSync(output, JSON.stringify({
  checkedAt: new Date().toISOString(), node: process.version, platform: process.platform,
  command: 'npm audit --omit=dev --json --offline=false --registry=https://registry.npmjs.org --proxy=null --https-proxy=null',
  registry: 'https://registry.npmjs.org', valid, exitCode: result.status,
  error: result.error?.message || null, stdout: result.stdout, stderr: result.stderr, response,
}, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ valid, findings: response.metadata?.vulnerabilities, error: result.error?.message || response.message }));
process.exitCode = valid ? 0 : 1;
