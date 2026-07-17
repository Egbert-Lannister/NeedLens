# Need2Code v0.3-beta Alpha Readiness Checklist

> **Purpose:** Alpha 前稳定化清单 — 在邀请真实 maintainer 试用前需完成的 polish 项  
> **Version:** v0.3-beta stable  
> **Created:** 2026-05-20  
> **Last updated:** 2026-05-20（Alpha P0 polish + maintainer alpha materials）  
> **Related:** [Validation Summary](./Need2Code_v0.3_beta_Validation_Summary.md) · [Case 05](./cases/Case_05_Developer_Maintainer_Tool.md) · [QA Checklist](./Need2Code_v0.3_beta_QA_Checklist.md)

---

## 使用说明

- **P0：** Alpha 前必须完成或确认；阻塞 maintainer 试用
- **P1：** Alpha 期间强烈建议完成；不阻塞首次试用，但影响体验与信任
- **Not required：** 明确不在 alpha 前做；避免 scope creep

状态标记：`done` · `verified` · `pending` · `not required`

---

## P0 before alpha

| # | 项 | 说明 | 状态 |
|---|-----|------|------|
| 1 | Fix hypothesis generation template for GitHub / maintainer cases | `scenario-detection.ts` + maintainer hypothesis prompt/fallback | **done** |
| 2 | Polish evidence board `recommended_next_steps` wording | Evidence board summarize prompt + maintainer mock fallback | **done** |
| 3 | Add README note for Prisma Windows EPERM file lock | README Database 节已补充 | **verified** |
| 4 | Confirm GitHub import rate limit behavior | API 429 + `GITHUB_RATE_LIMIT`；UI 显示完整 error；无 token 时 hint | **verified** |
| 5 | Confirm no duplicate repo import issues | `commentDedupeKey` + `skipped` 返回；UI 全重复时专用文案 | **verified** |
| 6 | Confirm PRD / Prompt generation works without survey | Case 05 等价脚本复测通过 | **verified** |
| 7 | Confirm `patch_existing` prompt generated consistently | `development_mode` · `Do NOT rebuild` · file tree · 5 sections | **verified** |

### P0 验证参考

- Case 05 项目：`cmplah7lg0002hvw4j3pfj2mb`
- Prompt 版本：`mvp-v0.3-beta-alpha-p0`
- 等价链路脚本：`tmp-alpha-p0-verify.ts`（2026-05-20 通过）

---

## P1 before alpha

| # | 项 | 说明 | 状态 |
|---|-----|------|------|
| 1 | Improve Tavily SEO noise filtering | LinkedIn advice、Medium 泛文、marketing guide 应降权 | **pending** |
| 2 | Improve Firecrawl failure messages | UI 显示失败数量、最多两条具体原因，并明确失败页面不能计入证据 | **done** |
| 3 | Add clearer UI copy for search signal vs GitHub signal strength | Evidence Board 显示“辅助发现线索 / 仓库特定反馈 / 跨仓库交叉印证”等证据角色 | **done** |
| 4 | Add explicit “single repo bias” warning | Discovery 导入区与 Evidence Board 均显式提示单仓偏差及交叉验证要求 | **done** |
| 5 | Add sample project walkthrough | lazygit + Bruno 或 maintainer 自用 repo 最短路径 | **pending** |

---

## Not required before alpha

以下项 **明确不在 alpha 前做**（**not required**）：

| 类别 | 项 |
|------|-----|
| **Database** | PostgreSQL migration |
| **Monetization** | Payment / quota / billing |
| **Collaboration** | Team accounts / RBAC / sharing |
| **Discovery** | Multiple search providers (Exa / Brave / SerpApi) |
| **Product** | v0.4 interview module |
| **Infrastructure** | Production deployment / CDN / monitoring |
| **Platform** | WeChat mini program |
| **Version** | v0.3-full provider abstraction |
| **Marketing** | Landing page A/B test |

---

## Alpha P0 Polish Results

> **Polish 日期：** 2026-05-20  
> **Prompt 版本：** `mvp-v0.3-beta-alpha-p0`  
> **范围：** 仅 P0 polish — 无新模块、无 Provider、无 schema 变更

### 修复内容

| # | 项 | 实现 |
|---|-----|------|
| 1 | Maintainer 假设生成 | 新增 `src/lib/signals/scenario-detection.ts`；`hypothesesUserPrompt` + `MAINTAINER_HYPOTHESES_SYSTEM` + maintainer mock fallback |
| 2 | Evidence board next_steps | `evidenceBoardSummaryPrompt` 增加 validation-oriented 约束；maintainer mock fallback 6 条验证建议 |
| 3 | Prisma EPERM 文档 | README §Database 已含 Windows 文件锁说明（上轮 validation summary 阶段完成） |
| 4–5 | GitHub import 行为 | 代码已具备 dedupe + skipped + rate limit；UI 增强：rate limit 显示 API error 全文；全重复导入专用 i18n |
| 6–7 | 无问卷 PRD/Prompt | `getPrdGenerationInputs` 已支持 multi-signal 路径；Case 05 脚本复测通过 |

### 验证方式

| 验证 | 方式 | 结果 |
|------|------|------|
| Maintainer 假设 | Case 05 项目 + `generateHypotheses` | 7 条假设，含 GitHub Issues / maintainer triage / classification / single-repo bias |
| 无问卷 PRD | `getPrdGenerationInputs` + `generatePrd` | `has_survey_analysis: false`；PRD 含 no-survey 披露；2 repos 归因 ✓ |
| patch_existing Prompt | `generateCodingPrompt` | 全部 mandatory sections ✓；Prompt 在禁止条款中提及 Puppeteer（预期行为） |
| GitHub dedupe | 阅读 `discovery/github/route.ts` + UI | per-issue/comment key dedupe；`skipped` 返回并展示 |
| GitHub rate limit | 阅读 `github-provider.ts` + UI | 429 + `GITHUB_RATE_LIMIT` + token hint |
| 构建 | `npx next build` | 见下方构建结果 |

### 剩余问题

| # | 问题 | 优先级 |
|---|------|--------|
| 1 | P1：Tavily SEO 噪音过滤 | P1 |
| 2 | P1：Firecrawl 失败 UI 提示 | **done** |
| 3 | P1：搜索 vs GitHub 信号强度 UI copy | **done** |
| 4 | P1：single-repo bias 显式 UI 警告 | **done** |
| 5 | P1：sample walkthrough | P1 |
| 6 | 真实 maintainer 访谈 / 付费意愿 | Alpha 阶段目标 |
| 7 | Windows `prisma generate` EPERM（无 schema 变更时非阻塞） | 环境 |

### 是否可以进入 maintainer alpha

**是 — 可以进入 limited maintainer alpha（3–5 人）。**

P0 项已全部 **done** 或 **verified**。建议 alpha 期间并行推进 P1 polish，但不阻塞首次 maintainer 试用。

Alpha 试用路径见下方「Alpha 试用最小路径」。

---

## Maintainer Alpha Materials

| 材料 | 路径 | 状态 |
|------|------|------|
| Maintainer Alpha Plan | [Need2Code_Maintainer_Alpha_Plan.md](./Need2Code_Maintainer_Alpha_Plan.md) | **done** |
| Session Template | [alpha/Maintainer_Alpha_Session_Template.md](./alpha/Maintainer_Alpha_Session_Template.md) | **done** |
| Outreach Message | [alpha/Maintainer_Alpha_Outreach.md](./alpha/Maintainer_Alpha_Outreach.md) | **done** |
| **Ready to recruit** | — | **yes** |

---

## Alpha 试用最小路径（建议给 maintainer）

```text
1. 创建项目 → 填写 maintainer / dev-tool 产品想法
2. 跳过问卷（或仅作补充）
3. 导入 1–2 个 GitHub repo（issues + comments）
4. 提取替代方案（可选）
5. 证据板 → 生成综合判断
6. 生成 PRD → 生成 Cursor Prompt
7. 用 Prompt 在 Cursor 完成一次小增量任务
8. 反馈：是否愿意继续使用？是否愿意付费或深度试用？
```

---

## Decision gate（alpha → productionization）

Alpha 结束后，仅当 [Validation Summary §7](./Need2Code_v0.3_beta_Validation_Summary.md#7-decision-gate) 全部条件满足时，才进入生产化评估。

---

## 变更记录

| 日期 | 操作 |
|------|------|
| 2026-05-20 | 初版 — v0.3-beta validation complete 后创建 |
| 2026-05-20 | Alpha P0 polish 完成 — 新增 §Alpha P0 Polish Results；P0 全部 done/verified |
| 2026-05-20 | Maintainer alpha 材料就绪 — Plan / Session Template / Outreach；Ready to recruit: yes |
