import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import postcss from 'postcss';
import tailwind from '@tailwindcss/postcss';

// A read-only rendering of an exported ResearchRunView. No database, model call,
// generated research content or production route is involved.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const input = process.argv[2];
if (!input) throw new Error('Usage: node scripts/preview-decision-brief.mjs <final-run.json> [preview.html]');
const inputPath = path.resolve(input);
const outputPath = path.resolve(process.argv[3] ?? path.join(path.dirname(inputPath), 'decision-brief-preview.html'));
if (inputPath === outputPath) throw new Error('Preview must not overwrite its source JSON.');
const run = JSON.parse(await readFile(inputPath, 'utf8'));
if (!run?.research?.artifacts?.decisionBrief || !run.research.evaluation || !run.research.plan) {
  throw new Error('Input must be a ResearchRunView with a completed decision brief, plan and evaluation.');
}

const server = await createServer({
  configFile: false,
  envDir: false,
  root,
  cacheDir: path.join(root, 'scripts/.vite-decision-preview'),
  resolve: { alias: { '@': path.join(root, 'src') } },
  oxc: { jsx: { runtime: 'automatic' } },
  optimizeDeps: { noDiscovery: true, include: [] },
  server: { middlewareMode: true, hmr: false, watch: null },
});
try {
  const { researchResultView } = await server.ssrLoadModule('/src/components/agent/research-result-view.ts');
  const view = researchResultView(run);
  if (!view.decisionBrief || view.briefWithheld) throw new Error('Current UI visibility checks withheld this brief; preview was not created.');
  const { ResearchResultOverview } = await server.ssrLoadModule('/src/components/agent/ResearchResultOverview.tsx');
  const { LocaleProvider } = await server.ssrLoadModule('/src/components/locale-provider.tsx');
  const rendered = renderToStaticMarkup(createElement(LocaleProvider, null,
    createElement(ResearchResultOverview, { run, onEvidence: () => {} })));
  const cssPath = path.join(root, 'src/app/globals.css');
  // Bound the utility scan to this UI; do not traverse large research snapshots.
  // All existing design tokens and application CSS rules are retained verbatim.
  const sourceCss = (await readFile(cssPath, 'utf8')).replace(/@import "tailwindcss"[^;]*;/, '@import "tailwindcss" source(none);\n@source "../components/agent";');
  const css = await postcss([tailwind({ base: root, optimize: true })]).process(sourceCss, { from: cssPath });
  const title = `Need2Code 判断简报 · r${run.research.revision}`;
  const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>${css.css.replaceAll('</style', '<\\/style')}</style></head><body><main style="max-width:1120px;margin:32px auto;padding:0 24px"><aside style="margin-bottom:24px;padding:16px;border:1px solid #d6d3d1;border-radius:12px;background:white;font-size:14px;line-height:1.7"><strong>真实运行结果的只读静态预览</strong><br>页面复用当前结果概览组件与应用样式。原文折叠可展开；引用跳转、下载和其他操作需在应用中使用。本文件只验证布局与内容显示，不代表已完成人工质量验收。</aside>${rendered}</main></body></html>`;
  await mkdir(path.dirname(outputPath), { recursive: true });
  await writeFile(outputPath, html, { flag: 'wx' });
  console.log(JSON.stringify({ input: inputPath, output: outputPath, revision: run.research.revision, reviewedStatementCount: view.statements.length, staticPreview: true }));
} finally {
  await server.close();
}
