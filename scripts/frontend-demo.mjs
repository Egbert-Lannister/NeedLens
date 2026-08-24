import { mkdirSync, writeFileSync } from "fs";
import path from "path";
import { chromium } from "playwright";

const BASE = process.env.DEMO_BASE_URL || "http://localhost:3000";
const OUT = path.join(process.cwd(), "docs", "artifacts", "frontend-demo");
mkdirSync(OUT, { recursive: true });

const email = `demo-walkthrough-${Date.now()}@need2code.local`;
const password = "demo123456";
const name = "Demo Walkthrough";

const steps = [];

async function shot(page, name, note) {
  const file = path.join(OUT, `${name}.png`);
  await page.screenshot({ path: file, fullPage: true });
  steps.push({
    name,
    note,
    file: path.relative(process.cwd(), file).replace(/\\/g, "/"),
    url: page.url(),
  });
  console.log(`SHOT ${name}: ${note} @ ${page.url()}`);
}

async function waitReady(page) {
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.waitForTimeout(800);
}

async function clickTab(page, pattern) {
  const tab = page.locator("button").filter({ hasText: new RegExp(pattern, "i") }).first();
  if ((await tab.count()) === 0) return false;
  await tab.click();
  await page.waitForTimeout(1000);
  return true;
}

async function clickTabGroup(page, pattern) {
  const group = page.locator("nav button").filter({ hasText: new RegExp(pattern, "i") }).first();
  if ((await group.count()) === 0) return false;
  await group.click();
  await page.waitForTimeout(600);
  return true;
}

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({
  viewport: { width: 1440, height: 900 },
  locale: "zh-CN",
});
page.setDefaultTimeout(30_000);

let projectId = null;
const report = { ok: false, email, projectId: null, steps, errors: [] };

try {
  await page.goto(BASE, { waitUntil: "networkidle" });
  await waitReady(page);
  await shot(page, "01-home", "首页落地");

  // Switch to Chinese
  const zh = page.getByRole("button", { name: /^中文$/ });
  if (await zh.count()) {
    await zh.click();
    await page.waitForTimeout(400);
  }

  await page.goto(`${BASE}/signup`, { waitUntil: "networkidle" });
  await waitReady(page);
  await page.locator("form button[type=submit]").waitFor({ state: "visible" });
  await shot(page, "02-signup", "注册页");

  await page.locator("form input").nth(0).fill(name);
  await page.locator('input[type="email"]').fill(email);
  await page.locator('input[type="password"]').fill(password);
  // Invite code: second non-email/password text input (after name)
  const inviteInput = page.locator("form input:not([type=email]):not([type=password])").nth(1);
  if (await inviteInput.count()) {
    await inviteInput.fill(process.env.DEMO_INVITE_CODE || "need2code-trial");
  }

  await Promise.all([
    page.waitForResponse(
      (r) => r.url().includes("/api/auth/signup") && r.request().method() === "POST",
      { timeout: 30_000 }
    ),
    page.locator("form button[type=submit]").click(),
  ]);
  await page.waitForURL(/\/projects\/new|\/dashboard/, { timeout: 30_000 });
  await waitReady(page);
  await shot(page, "03-after-signup", "注册成功后进入新建项目");

  await page.goto(`${BASE}/projects/new`, { waitUntil: "networkidle" });
  await waitReady(page);
  await page.locator("form input.input, form textarea").first().waitFor({ state: "visible" });
  await shot(page, "04-new-project", "新建项目表单");

  const values = [
    "Indie maintainer triage helper",
    "An AI workspace that clusters noisy GitHub Issues into bugs vs feature requests for open-source maintainers, then drafts a triage brief.",
    "Open-source maintainers and small DevTool teams",
    "Issue backlog is noisy; hard to prioritize real demand signals from feature asks.",
    "GitHub Projects, Linear, Notion, manual labels",
    "Free for public repos; Pro for private orgs",
    "Will maintainers pay for triage help? Which signals matter most?",
  ];
  // Title is a single-line input; remaining fields are textareas
  await page.locator("form input.input").first().fill(values[0]);
  const textareas = page.locator("form textarea");
  const taCount = await textareas.count();
  for (let i = 0; i < Math.min(taCount, values.length - 1); i++) {
    await textareas.nth(i).fill(values[i + 1]);
  }
  await shot(page, "05-new-project-filled", "已填写项目信息");

  const createRespPromise = page.waitForResponse(
    (r) =>
      r.url().endsWith("/api/projects") &&
      r.request().method() === "POST",
    { timeout: 60_000 }
  );
  await page.locator("form button[type=submit]").click();
  const createResp = await createRespPromise;
  const createBody = await createResp.json().catch(() => ({}));
  if (!createResp.ok() || !createBody.id) {
    throw new Error(
      `Create project failed (${createResp.status()}): ${JSON.stringify(createBody)}`
    );
  }
  projectId = createBody.id;
  report.projectId = projectId;
  try {
    await page.waitForURL(
      (url) => url.pathname === `/projects/${projectId}`,
      { timeout: 15_000 }
    );
  } catch {
    await page.goto(`${BASE}/projects/${projectId}`, { waitUntil: "networkidle" });
  }
  await waitReady(page);
  await shot(page, "06-project-overview", "项目概览");

  // Hypotheses
  await clickTab(page, "验证假设|Hypothes");
  const genHyp = page.getByRole("button", { name: /生成假设|Generate/i }).first();
  if (await genHyp.count()) {
    await Promise.all([
      page
        .waitForResponse(
          (r) => r.url().includes("/hypotheses") || r.url().includes("/ai"),
          { timeout: 60_000 }
        )
        .catch(() => null),
      genHyp.click(),
    ]);
    await page.waitForTimeout(3000);
  }
  await shot(page, "07-hypotheses", "验证假设");

  // Evidence group (discovery / public / board / agent)
  await clickTabGroup(page, "证据|Evidence|市场");
  await clickTab(page, "市场信号发现|Discovery");
  await page.waitForTimeout(1200);
  await shot(page, "08-discovery", "市场信号发现");

  const genKw = page.getByRole("button", { name: /生成关键词|Generate keyword/i }).first();
  if (await genKw.count()) {
    await genKw.click();
    await page.waitForTimeout(12000);
    await shot(page, "09-discovery-keywords", "关键词已生成");
  }

  const searchBtn = page.getByRole("button", { name: /^搜索$|开始搜索|Search/i }).first();
  if (await searchBtn.count()) {
    await searchBtn.click();
    await page.waitForTimeout(15000);
    await shot(page, "10-discovery-search", "搜索候选来源");
  }

  // Public signals
  await clickTab(page, "公开痛点|Public");
  await page.waitForTimeout(1000);
  await shot(page, "11-public-signals", "公开痛点");

  // Evidence
  await clickTab(page, "需求证据板|Evidence");
  await page.waitForTimeout(1000);
  await shot(page, "12-evidence-board", "需求证据板");

  // Agent
  await clickTab(page, "验证 Agent|Validation Agent|Agent");
  await page.waitForTimeout(1000);
  await shot(page, "13-agent", "Validation Agent");

  // Build group
  await clickTabGroup(page, "构建|Build|产出");
  await clickTab(page, "PRD");
  await page.waitForTimeout(800);
  await shot(page, "13c-prd", "PRD 产出");

  // Dashboard
  await page.goto(`${BASE}/dashboard`, { waitUntil: "networkidle" });
  await waitReady(page);
  await shot(page, "14-dashboard", "仪表盘项目列表");

  report.ok = true;
} catch (error) {
  report.errors.push(error instanceof Error ? error.message : String(error));
  try {
    await shot(page, "99-error", `失败: ${report.errors[0]}`);
  } catch {
    // ignore
  }
} finally {
  const md = [
    "# Frontend demo walkthrough / 前端全程演示",
    "",
    `- Time: ${new Date().toISOString()}`,
    `- Base: ${BASE}`,
    `- Account: \`${email}\``,
    `- Project ID: \`${projectId ?? "(none)"}\``,
    `- Result: **${report.ok ? "OK" : "PARTIAL/FAIL"}**`,
    "",
    projectId
      ? `打开项目: [${BASE}/projects/${projectId}](${BASE}/projects/${projectId})`
      : "",
    "",
    "## Steps",
    ...steps.map(
      (s, i) =>
        `${i + 1}. **${s.name}** — ${s.note}  \n   URL: \`${s.url}\`  \n   ![${s.name}](${path.basename(s.file)})`
    ),
    "",
    report.errors.length
      ? `## Errors\n\n${report.errors.map((e) => `- ${e}`).join("\n")}`
      : "",
  ].join("\n");
  writeFileSync(path.join(OUT, "DEMO_SUMMARY.md"), md, "utf8");
  writeFileSync(
    path.join(OUT, "demo-report.json"),
    JSON.stringify(report, null, 2),
    "utf8"
  );
  await browser.close();
  console.log(
    JSON.stringify(
      { ok: report.ok, projectId, steps: steps.length, out: OUT, errors: report.errors },
      null,
      2
    )
  );
}
