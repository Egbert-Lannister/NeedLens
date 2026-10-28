import { createHash, createDecipheriv } from 'node:crypto';
import { mkdir, readFile, writeFile, readdir, lstat, cp, access } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import { spawn } from 'node:child_process';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const HOME = path.join(ROOT, 'prisma/backups/verification/designer-brief-comparison');
export const OWNER = 'designer-comparison-isolated-owner';
export const KIND = 'designer-fixed-excerpt-comparison-v1';
export const sha = value => createHash('sha256').update(value).digest('hex');
export const ensure = (condition, code) => { if (!condition) throw new Error(code); };
export const exists = async file => access(file).then(() => true, () => false);
export async function digestTree(folder) {
  const entries = [];
  async function walk(relative = '') {
    for (const name of (await readdir(path.join(folder, relative))).sort()) {
      const next = path.join(relative, name), stat = await lstat(path.join(folder, next));
      ensure(!stat.isSymbolicLink(), 'SNAPSHOT_SYMLINK_FORBIDDEN');
      if (stat.isDirectory()) await walk(next);
      else entries.push([next.replaceAll('\\', '/'), sha(await readFile(path.join(folder, next)))]);
    }
  }
  await walk(); return sha(JSON.stringify(entries));
}
export function noSecrets(bytes, secrets) {
  const text = bytes.toString();
  ensure(!secrets.filter(Boolean).some(secret => text.includes(secret)), 'SECRET_IN_ARTIFACT_FORBIDDEN');
}
export async function writeJson(file, value, secrets = []) {
  const bytes = Buffer.from(JSON.stringify(value, null, 2) + '\n'); noSecrets(bytes, secrets);
  await writeFile(file, bytes);
}
export function fixedPlan() {
  return {
    objective: '设计师处理客户修改意见：从固定公开原文判断，是否值得投入一轮真实项目核对。请用中文输出研究判断，保持英文原文引用。',
    targetUsers: '为客户制作视觉内容的小型设计团队或代理公司；每条材料的人群适用性必须单独判断。',
    markets: [{ language: 'zh', priority: 1 }, { language: 'en', priority: 1 }],
    hypotheses: [{ id: 'workflow', question: '公开材料具体描述了哪些修改意见、版本确认与交付问题，以及哪些已有处理办法？', importance: 'core', requiresDirectFeedback: false }],
    sourceIds: ['reddit', 'web'], tasks: [],
    assumptions: [
      '本轮仅比较预先固定的公开原文短摘录；不是完整页面、代表性抽样或当前全网检索。',
      '论坛和博客是作者自述，事件和身份未独立核实；官方文档只说明其自称具备的功能。',
      '中文与英文分别保留，语言不能推断地理市场；未提供访谈、真实项目记录、行为观察或付费证据。',
      '公开来源补采在本轮刻意关闭以保持前后材料一致，仍需保留未解决问题，不得据此宣布证据已充分。',
    ],
    decisionFrame: {
      protocol: 'decision-frame-v1', stage: 'explore',
      question: '是否值得为设计师处理客户修改意见这个方向，投入一轮真实项目核对？',
      scope: '小型设计团队的客户修改意见、版本确认与发布交接；只判断下一步取证，不判断市场普遍性。',
      investmentLimit: '当前最多投入一轮小规模真实项目核对；不直接开发完整产品，不承诺市场需求或付费。',
      options: [
        { id: 'public_research', label: '先补采公开资料', action: 'public_research' },
        { id: 'project_check', label: '核对真实项目', action: 'user_validation' },
        { id: 'prototype', label: '试做小原型', action: 'prototype' },
        { id: 'hold', label: '暂缓该方向', action: 'hold' },
      ],
    },
  };
}
export async function safeFolder(name) {
  ensure(/^[a-zA-Z0-9_-]+$/.test(name), 'INVALID_RUN_NAME');
  const folder = path.join(HOME, name);
  ensure(path.dirname(folder) === HOME, 'PATH_OUTSIDE_COMPARISON_HOME');
  return folder;
}
async function prepare(name) {
  const folder = await safeFolder(name); ensure(!await exists(folder), 'RUN_ALREADY_PREPARED');
  await mkdir(folder, { recursive: true });
  const fixture = JSON.parse(await readFile(path.join(ROOT, 'src/lib/research/v3/fixtures/designer-feedback/materials.json'), 'utf8'));
  const materials = { ...fixture, sources: fixture.sources.map(source => ({ ...source,
    excerptHashes: source.excerpts.map(text => sha(text)), sourceExcerptHash: sha(JSON.stringify(source.excerpts)),
  })) };
  const input = { materials, plan: fixedPlan() }, inputSha256 = sha(JSON.stringify(input));
  await writeJson(path.join(folder, 'input.json'), input);
  await writeJson(path.join(folder, 'manifest.json'), { kind: KIND, name, inputSha256, preparedAt: new Date().toISOString(),
    scope: 'fixed original excerpts through actual extraction, semantic review, quote fidelity and bound evaluation; same sealed evaluation to old report and new brief; no discovery or planning comparison',
    sourceCount: materials.sources.length, excerptCount: materials.sources.reduce((n, source) => n + source.excerpts.length, 0),
    qualityAcceptance: false, humanReview: 'not_performed',
  });
  const md = ['# 固定公开原文摘录（非全文）', fixture.notice,
    '发表日期未确认时保留 null；相对日期只记录当次页面显示，不换算成虚构精确日期。原文可能已编辑。此次短摘录不代表原帖所有观点。',
    ...materials.sources.flatMap(s => [`## ${s.title}`, `作者/发布方：${s.author}；[原始来源](${s.url})；语言：${s.language}；性质：${s.sourceNature}`,
      `发表日期：${s.publishedAt || '未知'}；观察到的相对时间：${s.publishedLabelObserved || '未显示'}；采集日期：${fixture.retrievedAt}。`,
      ...s.excerpts.map((text, index) => text.split('\n').map(line => '> ' + line).join('\n') + '\n\nSHA-256: ' + s.excerptHashes[index])])];
  await writeFile(path.join(folder, 'materials.md'), md.join('\n\n') + '\n');
  console.log(JSON.stringify({ status: 'prepared_no_model_calls', folder, inputSha256, sources: materials.sources.length, excerpts: materials.sources.reduce((n, s) => n + s.excerpts.length, 0) }));
}
async function prepareBrief(name, parentName) {
  const folder = await safeFolder(name), parentFolder = await safeFolder(parentName);
  ensure(!await exists(folder), 'RUN_ALREADY_PREPARED');
  ensure(!await exists(path.join(parentFolder, 'active.lock')), 'PARENT_RUN_STILL_ACTIVE');
  const parent = JSON.parse(await readFile(path.join(parentFolder, 'manifest.json'), 'utf8'));
  const latest = JSON.parse(await readFile(path.join(parentFolder, 'latest.json'), 'utf8'));
  ensure(parent.kind === KIND && path.resolve(latest.output).startsWith(parentFolder + path.sep), 'INVALID_PARENT_COMPARISON');
  const sealedBytes = await readFile(path.join(latest.output, 'sealed-evaluation.json'));
  const sealed = JSON.parse(sealedBytes.toString());
  ensure(sealed.evaluation?.boundEvaluation && sealed.sha256 === sha(JSON.stringify(sealed.evaluation)), 'PARENT_SEAL_CHANGED');
  const inputBytes = await readFile(path.join(parentFolder, 'input.json')), input = JSON.parse(inputBytes.toString());
  ensure(sha(JSON.stringify(input)) === parent.inputSha256, 'PARENT_INPUT_CHANGED');
  const view = JSON.parse(await readFile(path.join(latest.output, 'final-run.json'), 'utf8'));
  ensure(view.id === latest.runId && view.current_stage === 'reporting' && view.status === 'failed', 'PARENT_NOT_STOPPED_AT_REPORTING');
  ensure(sha(JSON.stringify(view.research.plan)) === sha(JSON.stringify(sealed.plan)) && sha(JSON.stringify(view.research.evidence)) === sha(JSON.stringify(sealed.evidence))
    && sha(JSON.stringify(view.research.evaluation)) === sealed.sha256, 'PARENT_FINAL_INPUTS_CHANGED');
  await mkdir(folder, { recursive: true });
  await writeFile(path.join(folder, 'input.json'), inputBytes);
  await writeFile(path.join(folder, 'sealed-parent.json'), sealedBytes);
  await cp(path.join(parentFolder, 'materials.md'), path.join(folder, 'materials.md'));
  const parentMetrics = JSON.parse(await readFile(path.join(latest.output, 'metrics.json'), 'utf8'));
  await writeJson(path.join(folder, 'manifest.json'), { kind: KIND, mode: 'sealed_evaluation_replay', name, preparedAt: new Date().toISOString(),
    inputSha256: parent.inputSha256, sourceCount: parent.sourceCount, excerptCount: parent.excerptCount,
    parent: { runName: parentName, runId: latest.runId, sourceSha256: parent.sourceSha256, sealedFileSha256: sha(sealedBytes),
      planSha256: sha(JSON.stringify(sealed.plan)), evidenceSha256: sha(JSON.stringify(sealed.evidence)), evaluationSha256: sealed.sha256,
      sealCompileHash: sealed.evaluation.boundEvaluation.compileHash, physicalAttempts: parentMetrics.physicalRequestsCumulative,
      stopReason: view.research.stopReason, originalOutcome: latest.status },
    scope: 'New version report-stage comparison over unchanged machine-sealed inputs in a fresh isolated database. Not automatic recovery of the rejected parent run. No extracted/reviewed outputs are fabricated.',
    maxPhysicalCalls: 8, maxMinutes: 10, qualityAcceptance: false, humanReview: 'not_performed' });
  console.log(JSON.stringify({ status: 'brief_replay_prepared_no_model_calls', folder, parentRunId: latest.runId, parentEvaluationSha256: sealed.sha256, inputSha256: parent.inputSha256 }));
}
function decrypt(stored, rawKey) {
  if (!stored?.startsWith('enc:v1:')) return stored;
  ensure(rawKey, 'ENCRYPTION_KEY_REQUIRED');
  let key = /^[a-fA-F0-9]{64}$/.test(rawKey) ? Buffer.from(rawKey, 'hex') : Buffer.from(rawKey, 'base64');
  if (key.length !== 32) key = createHash('sha256').update(rawKey).digest();
  const data = Buffer.from(stored.slice(7), 'base64'), cipher = createDecipheriv('aes-256-gcm', key, data.subarray(0, 12));
  cipher.setAuthTag(data.subarray(12, 28)); return Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]).toString();
}
async function credentials(email) {
  let env = { ...process.env };
  for (const name of ['.env', '.env.local']) if (await exists(path.join(ROOT, name))) env = { ...env, ...parseEnv(await readFile(path.join(ROOT, name), 'utf8')) };
  const databaseUrl = env.DATABASE_URL || 'file:./dev.db'; ensure(databaseUrl.startsWith('file:'), 'SQLITE_CONFIG_REQUIRED');
  const file = databaseUrl.slice(5); ensure(!file.includes('?'), 'DATABASE_QUERY_UNSUPPORTED');
  const actualPath = path.isAbsolute(file) ? file : path.resolve(ROOT, 'prisma', file);
  ensure(await exists(actualPath), 'CONFIG_DATABASE_MISSING');
  const { PrismaClient } = await import('@prisma/client');
  const db = new PrismaClient({ datasourceUrl: `file:${actualPath.replaceAll('\\', '/')}` });
  let user;
  try {
    await db.$executeRawUnsafe('PRAGMA query_only = ON');
    user = await db.user.findUnique({ where: { email }, select: { llmProvider: true, llmApiKey: true, llmBaseUrl: true, llmModel: true } });
  } finally { await db.$disconnect(); }
  ensure(user, 'CONFIG_ACCOUNT_NOT_FOUND');
  const userKey = decrypt(user.llmApiKey, env.CREDENTIALS_ENCRYPTION_KEY), choice = user.llmProvider || env.AI_PROVIDER || 'auto';
  const useOpenai = choice === 'openai' || (choice === 'auto' && !userKey && !env.DEEPSEEK_API_KEY);
  const apiKey = useOpenai ? (choice === 'openai' ? userKey || env.OPENAI_API_KEY : env.OPENAI_API_KEY) : userKey || env.DEEPSEEK_API_KEY;
  const model = user.llmModel || (useOpenai ? env.OPENAI_MODEL || 'gpt-4o-mini' : env.DEEPSEEK_MODEL || 'deepseek-chat');
  let endpoint = useOpenai ? 'https://api.openai.com/v1' : user.llmBaseUrl || env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com';
  endpoint = endpoint.replace(/\/+$/, '').replace(/\/chat\/completions$/i, '');
  const target = new URL(endpoint); ensure(target.protocol === 'https:' && !target.username && !target.password && !target.search && !target.hash, 'SAFE_MODEL_ENDPOINT_REQUIRED');
  ensure(apiKey && model, 'REAL_MODEL_CONFIGURATION_REQUIRED');
  return { apiKey, model, endpoint };
}
async function run(name, options) {
  const folder = await safeFolder(name), manifestPath = path.join(folder, 'manifest.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8')), input = JSON.parse(await readFile(path.join(folder, 'input.json'), 'utf8'));
  ensure(manifest.kind === KIND && manifest.inputSha256 === sha(JSON.stringify(input)), 'FIXTURE_CHANGED');
  if (manifest.mode === 'sealed_evaluation_replay') {
    ensure(options.maxCalls <= 8 && options.maxMinutes <= 10, 'BRIEF_REPLAY_BUDGET_EXCEEDS_8_CALLS_10_MINUTES');
    ensure(sha(await readFile(path.join(folder, 'sealed-parent.json'))) === manifest.parent.sealedFileSha256, 'REPLAY_SEALED_INPUT_CHANGED');
  }
  const lock = path.join(folder, 'active.lock');
  const lockHandle = await import('node:fs/promises').then(fs => fs.open(lock, 'wx'));
  try {
    const snapshot = path.join(folder, 'snapshot');
    if (!manifest.sourceSha256) {
      ensure(!options.resume && !await exists(snapshot), 'PARTIAL_SNAPSHOT_REQUIRES_NEW_RUN');
      await mkdir(path.join(snapshot, 'prisma'), { recursive: true });
      await cp(path.join(ROOT, 'src'), path.join(snapshot, 'src'), { recursive: true });
      await cp(path.join(ROOT, 'prisma/schema.prisma'), path.join(snapshot, 'prisma/schema.prisma'));
      await cp(path.join(ROOT, 'prisma/migrations'), path.join(snapshot, 'prisma/migrations'), { recursive: true });
      manifest.sourceSha256 = await digestTree(path.join(snapshot, 'src'));
      manifest.schemaSha256 = await digestTree(path.join(snapshot, 'prisma'));
      await writeJson(manifestPath, manifest);
    }
    ensure(manifest.sourceSha256 === await digestTree(path.join(snapshot, 'src')) && manifest.schemaSha256 === await digestTree(path.join(snapshot, 'prisma')), 'SNAPSHOT_CHANGED');
    const config = await credentials(options.email), target = { model: config.model, endpoint: config.endpoint, host: new URL(config.endpoint).host };
    // Fail before creating a research checkpoint when the sandbox cannot reach
    // the configured host. No credential or research text is sent in this probe.
    try {
      const probe = await fetch(`${config.endpoint}/models`, { signal: AbortSignal.timeout(10_000), redirect: 'error' });
      await probe.body?.cancel(); console.log(JSON.stringify({ status: 'gateway_network_probe', httpStatus: probe.status, authenticated: false }));
    } catch (error) { throw new Error(`GATEWAY_NETWORK_PROBE_${/^[A-Z0-9_]+$/.test(error?.cause?.code || '') ? error.cause.code : 'FAILED'}`); }
    if (manifest.target) ensure(JSON.stringify(manifest.target) === JSON.stringify(target), 'RESUME_MODEL_CONFIGURATION_CHANGED');
    manifest.target = target; await writeJson(manifestPath, manifest, [config.apiKey]);
    const temp = path.join(folder, 'tmp'); await mkdir(temp, { recursive: true });
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => /^(PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|USERPROFILE|APPDATA|LOCALAPPDATA|PROGRAMDATA|HOMEDRIVE|HOMEPATH|NUMBER_OF_PROCESSORS|PROCESSOR_ARCHITECTURE|CI)$/i.test(key)));
    Object.assign(env, { TEMP: temp, TMP: temp, NODE_ENV: 'test', DEBUG: 'false', CHECKPOINT_DISABLE: '1', PRISMA_HIDE_UPDATE_MESSAGE: '1',
      DATABASE_URL: `file:${path.join(folder, 'research.db').replaceAll('\\', '/')}`, AI_PROVIDER: 'deepseek', DEEPSEEK_API_KEY: config.apiKey,
      DEEPSEEK_BASE_URL: config.endpoint, DEEPSEEK_MODEL: config.model, RESEARCH_AGENT_ENGINE: 'v3',
      N2C_DESIGNER_ENABLED: '1', N2C_DESIGNER_FOLDER: folder, N2C_DESIGNER_SNAPSHOT: snapshot, N2C_DESIGNER_RESUME: options.resume ? '1' : '0',
      N2C_DESIGNER_MAX_CALLS: String(options.maxCalls), N2C_DESIGNER_MAX_MINUTES: String(options.maxMinutes),
      N2C_DESIGNER_BRIEF_ONLY: manifest.mode === 'sealed_evaluation_replay' ? '1' : '0',
    });
    console.log(JSON.stringify({ status: 'starting_actual_model', folder, target, inputSha256: manifest.inputSha256, sourceSha256: manifest.sourceSha256, maxCallsCumulative: options.maxCalls, maxMinutesThisExecution: options.maxMinutes, resume: options.resume }));
    const code = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, ['--require', path.join(ROOT, 'scripts/designer-brief-comparison.preload.cjs'), path.join(ROOT, 'node_modules/vitest/vitest.mjs'), 'run', '--config', path.join(ROOT, 'scripts/designer-brief-comparison.config.ts')], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
      const forward = chunk => { noSecrets(chunk, [config.apiKey]); process.stdout.write(chunk); };
      child.stdout.on('data', forward); child.stderr.on('data', forward); child.on('error', reject); child.on('exit', resolve);
    });
    process.exitCode = code || 0;
  } finally { await lockHandle.close(); await import('node:fs/promises').then(fs => fs.unlink(lock)); }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2), action = args[0], name = args[1];
  const option = (key, fallback) => { const i = args.indexOf(key); return i < 0 ? fallback : args[i + 1]; };
  try {
    if (action === '--prepare') await prepare(name);
    else if (action === '--prepare-brief') await prepareBrief(name, option('--parent', ''));
    else if (action === '--run' || action === '--resume') {
      const maxCalls = Number(option('--max-calls', 100)), maxMinutes = Number(option('--max-minutes', 30));
      ensure(Number.isInteger(maxCalls) && maxCalls > 0 && maxCalls <= 300 && maxMinutes > 0 && maxMinutes <= 60, 'INVALID_BUDGET');
      await run(name, { resume: action === '--resume', maxCalls, maxMinutes, email: option('--account', 'case05.test.20260525@need2code.local') });
    } else throw new Error('USE_--prepare_OR_--run_OR_--resume_AND_RUN_NAME');
  } catch (error) { console.error('COMPARISON_ABORTED', /^[A-Z0-9_-]+$/.test(error?.message || '') ? error.message : error?.code || 'UNEXPECTED_ERROR_DETAILS_WITHHELD'); process.exitCode = 1; }
}
