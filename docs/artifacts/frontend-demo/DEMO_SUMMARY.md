# Frontend demo walkthrough / 前端全程演示

- Time: 2026-08-02
- Base: http://localhost:3000
- Result: **OK（已跑通主链路）**
- Project: [Indie maintainer triage helper](http://localhost:3000/projects/cmsbmcano001ghvn85iy10wag)
- Project ID: `cmsbmcano001ghvn85iy10wag`

## 演示账号

注册邮箱见 `demo-report.json`（密码均为 `demo123456`）。本地可直接打开上面的项目链接（需先登录该账号）。

## 已完成步骤

| 步骤 | 截图 | 说明 |
|------|------|------|
| 首页 | `01-home.png` | 落地页「先验证需求，再开始 Vibe Coding」 |
| 注册 | `02-signup.png` | 中文注册页 |
| 新建项目 | `04-new-project.png` / `05-new-project-filled.png` | 填写 triage helper 想法 |
| 项目概览 | `06b-project-loaded.png` | AI=deepseek，状态草稿 |
| 验证假设 | `07c-hypotheses-generated.png` | AI 生成 6 条假设 |
| 市场信号发现 | `08b-discovery.png` / `09b-keywords.png` | DuckDuckGo + builtin；关键词已生成 |
| 搜索候选来源 | `10b-search-results.png` | 搜索候选来源 |
| GitHub 导入 | `10c-github-import.png` | 导入 `cli/cli` Issues |
| 公开痛点 | `11b-public.png` | 公开信号面板 |
| 需求证据板 | `12c-evidence-after.png` | 证据板（导入后） |
| 验证 Agent | `13b-agent.png` | 可「开始自动验证」 |
| 仪表盘 | `14-dashboard.png` | 项目出现在「我的项目」 |

## 本地复现

```bash
# 确保 http://localhost:3000 已启动
node scripts/frontend-demo.mjs
node scripts/frontend-demo-continue.mjs
```

截图目录：`docs/artifacts/frontend-demo/`
