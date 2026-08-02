import { mkdirSync, writeFileSync, readFileSync } from "fs";
import path from "path";
import { chromium } from "playwright";

const BASE = process.env.DEMO_BASE_URL || "http://localhost:3000";
const OUT = path.join(process.cwd(), "docs", "artifacts", "frontend-demo");
mkdirSync(OUT, { recursive: true });

const reportPath = path.join(OUT, "demo-report.json");
const prior = JSON.parse(readFileSync(reportPath, "utf8"));
const projectId = process.env.DEMO_PROJECT_ID || prior.projectId;
if (!projectId) throw new Error("No projectId");

// Re-login with last demo email if present; else use cookie-less API path via signup fresh then open project won't work for other user.
// Prefer reading email from report and logging in — but we don't have password uniqueness issue: password is always demo123456
const email = prior.email;
const password = "demo123456";

const steps = [];
async function shot(page, name, note) {
  const file = path.join(OUT, `${name}.png`);
  await page.screenshot({ path: file, fullPage: true });
  steps.push({ name, note, url: page.url(), file });
  console.log(`SHOT ${name}: ${note}`);
}

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: "zh-CN" });

try {
  await page.goto(`${BASE}/login`, { waitUntil: "networkidle" });
  await page.waitForTimeout(600);
  await page.locator('input[type="email"]').fill(email);
  await page.locator('input[type="password"]').fill(password);
  await page.locator("form button[type=submit]").click();
  await page.waitForURL(/dashboard|projects/, { timeout: 30000 });

  await page.goto(`${BASE}/projects/${projectId}`, { waitUntil: "networkidle" });
  await page.getByText("Indie maintainer triage helper").waitFor({ timeout: 30000 });
  await page.waitForTimeout(1000);
  await shot(page, "06b-project-loaded", "项目加载完成");

  // Click tabs by exact Chinese labels from workspace
  const tabs = [
    ["验证假设", "07b-hypotheses"],
    ["市场信号发现", "08b-discovery"],
    ["公开痛点", "11b-public"],
    ["需求证据板", "12b-evidence"],
    ["验证 Agent", "13b-agent"],
  ];

  for (const [label, file] of tabs) {
    await page.getByRole("button", { name: label, exact: true }).click();
    await page.waitForTimeout(1200);
    await shot(page, file, `切换到「${label}」`);
  }

  // Generate hypotheses
  await page.getByRole("button", { name: "验证假设", exact: true }).click();
  await page.waitForTimeout(500);
  const gen = page.getByRole("button", { name: /生成假设/ }).first();
  if (await gen.count()) {
    await gen.click();
    await page.waitForTimeout(20000);
    await shot(page, "07c-hypotheses-generated", "生成假设后");
  }

  // Discovery keywords + search
  await page.getByRole("button", { name: "市场信号发现", exact: true }).click();
  await page.waitForTimeout(800);
  const kw = page.getByRole("button", { name: /生成关键词/ }).first();
  if (await kw.count()) {
    await kw.click();
    await page.waitForTimeout(20000);
    await shot(page, "09b-keywords", "生成关键词后");
  }
  const search = page.getByRole("button", { name: /搜索市场|开始搜索|^搜索$/ }).first();
  if (await search.count()) {
    await search.click();
    await page.waitForTimeout(25000);
    await shot(page, "10b-search-results", "市场搜索结果");
  }

  writeFileSync(
    path.join(OUT, "CONTINUE_SUMMARY.md"),
    [
      `# Continue demo`,
      ``,
      `- Project: ${BASE}/projects/${projectId}`,
      `- Account: ${email}`,
      ``,
      ...steps.map((s, i) => `${i + 1}. ${s.name} — ${s.note}`),
    ].join("\n"),
    "utf8"
  );
  console.log(JSON.stringify({ ok: true, projectId, steps: steps.length }, null, 2));
} catch (e) {
  console.log(JSON.stringify({ ok: false, error: String(e) }, null, 2));
  await page.screenshot({ path: path.join(OUT, "99b-error.png"), fullPage: true }).catch(() => {});
  process.exitCode = 1;
} finally {
  await browser.close();
}
