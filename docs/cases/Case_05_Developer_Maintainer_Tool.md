# Case 05：开发者 / Maintainer 工具需求验证

> **案例编号：** Case-05  
> **案例主题：** GitHub Issues → 开发者痛点 → Roadmap / PRD / Cursor Prompt  
> **Need2Code 版本：** v0.3-beta stable  
> **状态：** 🟢 已完成（2026-05-25 实测 + H4 + 第二 repo + multi-repo 聚合修复；结论：**部分通过** — GitHub-first path validated across two dev-tool repos with supplemental external corroboration; real maintainer validation remains open.）  
> **关联文档：** [Demo Cases](../Need2Code_v0.3_beta_Demo_Cases.md) · [QA Checklist](../Need2Code_v0.3_beta_QA_Checklist.md) · [User Guide](../Need2Code_v0.3_beta_User_Guide.md) · [Case 01 H4 对照](./Case_01_Need2Code_Meta_Validation.md)

---

## 案例基本信息

| 字段 | 内容 |
|------|------|
| **案例编号** | Case-05 |
| **案例名称** | Developer / Maintainer Tool Validation |
| **测试日期** | 2026-05-25 |
| **测试人** | Codex（本地 UI + 服务端等价链路） |
| **Need2Code 版本** | v0.3-beta stable |
| **测试环境** | 本地 ☑ / staging ☐ / 其他：___ |
| **AI Provider** | DeepSeek ☑ / OpenAI ☐ / Mock ☐ |
| **已配置 API** | Tavily ☑ · Firecrawl ☑ · GitHub Token ☑ |
| **测试项目 ID** | `cmplah7lg0002hvw4j3pfj2mb` |
| **测试账号** | `case05.test.20260525@need2code.local` |
| **选用 GitHub Repo** | `lazygit` + `usebruno/bruno`（第二 repo 交叉验证，见 §22） |

---

## 1. 产品想法

**一句话描述：**

> 一个面向开源项目 maintainer 和开发者工具团队的 AI Issues-to-Roadmap 工作台。用户输入 GitHub repo 后，系统分析 Issues / Comments，识别 bug、feature request、用户痛点、替代方案和路线图机会，最终生成 MVP Roadmap、PRD 和 Cursor / Claude Code Prompt。

**详细描述（问题、场景、价值主张）：**

> **问题：** 很多开源项目和开发者工具团队有大量 GitHub Issues，但很难判断哪些是高频真实需求、哪些只是 bug 噪音、哪些可以转成 roadmap 或 MVP 优先级。  
> **场景：** Maintainer 在 triage、规划版本、回复 contributor、决定下一版做什么之前，需要结构化理解 issue 信号。  
> **价值主张：** 不是 issue tracker 替代品，而是 **Issues 信号 → 证据板 → MVP 边界 → 可执行 dev brief**。  
> **与 Case 01 差异：** Case 01 验证 Need2Code 自身；Case 05 验证 **GitHub-heavy 场景** 下多信号能力是否仍能优于 Direct AI。

---

## 2. 目标用户

| 维度 | 描述 |
|------|------|
| **主要用户群** | 开源项目 maintainer；开发者工具团队；Indie hacker；DevRel / PM；小型 SaaS 团队；GitHub-heavy 产品团队 |
| **使用场景** | 维护活跃 OSS 或 dev tool 产品，需要从 Issues/Comments 中提炼 roadmap、MVP 优先级或下一迭代 PRD |
| **当前行为 / 痛点** | 手工 triage + labels + GitHub Projects / Notion roadmap / Linear·Jira；或直接把 Issues 丢给 ChatGPT 写 PRD，缺乏证据追溯与噪声控制 |

---

## 3. 核心问题

> **很多开源项目和开发者工具团队有大量 GitHub Issues，但很难判断哪些是高频真实需求、哪些只是 bug 噪音、哪些可以转成 roadmap 或 MVP 优先级。**

本案例要验证的不只是「有没有市场需求」，还包括：

1. **GitHub Issues 信号** 是否足够支撑 PRD / Prompt 生成？
2. Need2Code 能否区分 **bug / feature request / roadmap signal**？
3. 生成的 PRD / Cursor Prompt 是否 **比 Direct AI 更可执行**（延续 Case 01 H4 方法）？
4. 该场景是否比泛产品验证 **更适合** v0.3-beta 当前的 GitHub 能力？

---

## 4. 要验证的假设

| # | 假设 | 验证方法 | 结果（成立 / 不成立 / 待定） |
|---|------|----------|-------------------------------|
| **H1** | GitHub Issues 中包含可被 AI 提取的真实用户痛点 | 导入 lazygit → 公开痛点分析 → 证据板 | **成立** — 提取 #5632 AI 反馈/注释、#5626 commit 搜索、Windows 稳定性等 |
| **H2** | Maintainer 当前依赖手工 triage、labels、roadmap、Notion、Linear/Jira 等方式整理需求 | 替代方案提取 + Issues workaround | **成立** — 识别 10 条 workaround（GitHub Projects、copy-paste、gh CLI 等） |
| **H3** | Need2Code 能区分 bug、feature request、support request、roadmap signal | 证据板 + PRD 分类 + 人工核对 | **部分成立** — PRD 复测后 relevance 与排除项改善；仍受单 repo 限制 |
| **H4** | Need2Code 生成的 PRD / Cursor Prompt 比直接问 AI 更可执行 | 七维评分表 + Direct AI 对照（见 §12） | **部分成立**（2026-05-25）：Need2Code 七维均分 4.0 vs Direct AI 1.9；证据/风险/可执行性明显更优，但 A 组 PRD relevance 仍 imperfect |
| **H5** | 这个场景比泛产品验证更适合 Need2Code 当前的 GitHub 信号能力 | 与 Case 01 对比 + 第二 repo 交叉验证 + multi-repo 聚合修复 | **部分成立** — 两 repo 共性已提炼；PRD 正确归因 147 records / 2 repos；Tavily/Firecrawl 提供辅助 corroboration |

---

## 5. 推荐 GitHub Repo 选择标准

> ⚠️ **不要**在测试前固定某一个 repo。测试当日按下列标准 **自行选择** 1–2 个 repo，并记录 URL 与选择理由。

### 5.1 优先选择

| 标准 | 说明 |
|------|------|
| Issues 活跃 | 近 3–6 个月有持续 open/update |
| 有 feature / enhancement 讨论 | 存在 `enhancement`、`feature request` 等标签或标题模式 |
| 评论较多 | 单 issue 有真实用户讨论，而非只有 bot |
| 不是纯 bug tracker | 除 crash/dependency bump 外，有产品方向讨论 |
| 项目类型 | developer tool / productivity / AI tooling / open source SaaS |
| 真实用户讨论 | 第一人称痛点、workaround、对比竞品；非仅 maintainer 内部任务 |

**规模建议：** 约 **100–5,000 stars**；Issues 语义清晰；避免超大型 monorepo 噪声（如默认不选 `vercel/next.js` 全量 issues）。

### 5.2 避免选择

| 类型 | 原因 |
|------|------|
| Issues 太少（<10 条有效讨论） | 信号不足以生成 PRD |
| 已归档 / 只读 repo | 无法代表活跃 maintainer 场景 |
| 只有 bot issue | 无真实用户痛点 |
| 全是 crash / dependency bump | bug 噪音主导，难测 roadmap 能力 |
| 与开发者工具完全无关 | 偏离 Case 05 主题 |

### 5.3 测试当日记录

| 字段 | 记录 |
|------|------|
| Repo 1 URL | `https://github.com/jesseduffield/lazygit` |
| 选择理由 | 活跃 terminal Git UI（~52k stars）；Issues 含大量 feature request / enhancement 讨论；maintainer 参与；符合 developer tool 场景；非纯 bug tracker |
| 导入统计 | **70** 条记录入库（**21** issue 正文 + **49** issue comments）；skipped **0**；rate limit **未触发**（已配置 `GITHUB_TOKEN`） |
| Repo 2 URL（可选） | `https://github.com/usebruno/bruno` |
| 选择理由 | 开源 API 客户端（Postman 替代）；活跃 feature/enhancement 讨论；与 lazygit 差异大（API 测试 vs 终端 Git）；maintainer 讨论 + workaround 丰富 |
| 导入 issues / comments / skipped | **24** issue 正文 + **77** comments 入库；skipped **0**；rate limit **未触发** |

---

## 6. 推荐搜索关键词

### 6.1 英文关键词（可选；Tavily 配置后使用）

| 优先级 | 关键词 |
|--------|--------|
| P0 | issue triage tool |
| P0 | GitHub issues to roadmap |
| P0 | maintainer feedback analysis |
| P1 | open source roadmap tool |
| P1 | developer roadmap assistant |
| P1 | GitHub issue prioritization |
| P2 | feature request analysis |
| P2 | user feedback to roadmap |
| P2 | changelog from issues |
| P2 | product roadmap from GitHub issues |

### 6.2 中文关键词（可选）

| 优先级 | 关键词 |
|--------|--------|
| P0 | GitHub Issues 需求整理 |
| P0 | 开源项目路线图 |
| P1 | issue triage 工具 |
| P1 | 开发者反馈分析 |
| P1 | 用户反馈转 roadmap |
| P2 | GitHub issue 优先级 |
| P2 | 开源项目需求管理 |

> **说明：** Case 05 以 **GitHub Issues 为主信号**；搜索/URL 为可选补充。若未配置 Tavily/Firecrawl，在记录中注明即可。

---

## 7. 需要观察的 GitHub Issues 信号

跑完 GitHub 导入与证据板后，重点观察以下信号 **是否出现、强度如何**：

| 信号类型 | 观察问题 |
|----------|----------|
| **高频 bug** | 是否重复出现同类 crash / regression？应归 not-now 还是 must-fix？ |
| **feature request** | 是否有跨多个 issue 的相同功能诉求？ |
| **enhancement request** | 与 feature request 如何区分？ |
| **repeated pain point** | 多 issue / 多 comment 是否指向同一痛点主题？ |
| **workflow friction** | 用户是否描述「用起来很别扭」的流程问题？ |
| **configuration pain** | 配置/env/provider 类问题是否被误判为产品 roadmap？ |
| **missing integration** | 集成诉求是 niche 还是普遍？ |
| **workaround** | 用户是否描述临时变通方案？ |
| **maintainer response** | maintainer 回复是否揭示优先级或 wontfix 原因？ |
| **duplicate issues** | 系统/人工能否识别重复诉求？ |
| **highly commented issue** | 高评论 issue 是否被 PRD 过度加权？ |
| **stale but important issue** | 老 issue 是否仍代表真实需求？ |
| **roadmap discussion** | 是否有 milestone / version / roadmap 相关讨论？ |

---

## 8. 替代方案观察点

替代方案提取后，观察用户或 maintainer 是否提到以下 workaround：

| 替代方案 | 是否出现 | 备注 |
|----------|----------|------|
| 手动打 label | ☑ | 替代方案 #1：GitHub Projects + Labels |
| GitHub Projects | ☑ | 替代方案 #1 |
| Notion roadmap | ☐ | 未在 issue 正文直接出现（项目概览预填） |
| Linear / Jira | ☐ | 证据板风险提及竞争，issue 中未直接引用 |
| Excel / Sheets | ☐ | 未直接出现 |
| 手动总结 issue | ☑ | 替代方案 #2 maintainer 记忆 / 手工判断 |
| Discord / Slack 用户反馈 | ☑ | 替代方案 #4 |
| 自己写脚本 | ☑ | 替代方案 #3 custom scripts；#2788 gh CLI custom commands |
| 靠 maintainer 记忆判断优先级 | ☑ | 替代方案 #2 pain=high |

**判断：** 若替代方案强，说明 pain 真实；但 also 意味着 Need2Code 需证明 **比现有 workaround 更省时间、更可追溯**。

---

## 9. 证据板判断标准

生成 AI 综合判断后，逐项回答：

| # | 问题 | 结论（是 / 否 / 待定） | 备注 |
|---|------|------------------------|------|
| 1 | GitHub Issues 是否提供足够 **直接** 的用户痛点？ | **是** | 70 条 lazygit issue/comment；#5632、#5626 等可引用 |
| 2 | 信号是 **bug 为主**，还是 **roadmap / feature request 为主**？ | **混合** | 含 bug 与 feature/enhancement 并存 |
| 3 | 替代方案是否说明用户 **已经在解决这个问题**？ | **是** | 10 条 workaround |
| 4 | 是否能区分 **单个 issue** 和 **普遍需求**？ | **部分** | 两 repo 后替代方案含 lazygit + Bruno 共性；PRD 上下文仍偏最新 repo |
| 5 | 是否能识别 **must-have / should-have / not-now**？ | **是** | 证据板 + PRD 分层 |
| 6 | 是否需要额外 **问卷或访谈** 才能下结论？ | **是** | PRD/证据板均建议访谈 |
| 7 | 是否适合生成 **PRD**？ | **是** | 已生成 |
| 8 | 是否适合生成 **patch_existing Cursor Prompt**？ | **是** | patch_existing + 5 sections |

---

## 10. 测试记录表

> **执行说明：** 步骤 1–7 在 Need2Code UI 中完成（注册/登录 → 新建项目 → 生成假设 → GitHub 导入 → 替代方案提取）。浏览器自动化两次中断；步骤 8–10（证据板综合判断 / PRD / Prompt）通过 **与 UI 按钮相同的后端 API 链路** 等价完成并写入 DB。

### 10.1 问卷信号（可选）

| 字段 | 记录 |
|------|------|
| 是否发布 H5 | **否** ☑ |
| 回收样本量 | 0 |
| 关键题目与回答摘要 | — |
| 备注 | **GitHub-first 验证路径。** 问卷未执行，作为后续补充信号。 |

### 10.2 搜索需求信号（可选）

| 字段 | 记录 |
|------|------|
| 使用关键词 | **未测** |
| Tavily 候选 / 选中来源数 | 0 / 0 |
| 搜索意图 / 需求强度 | — |
| 是否写入证据板 | 否 ☑ |
| 备注 | 环境已配置 `TAVILY_API_KEY`，本轮聚焦 GitHub 主链路，未跑 Tavily 搜索。 |

### 10.3 URL 抽取信号（可选）

| 字段 | 记录 |
|------|------|
| 抽取 URL 列表 | **未测** |
| 成功 / 跳过 / 失败数 | — |
| 主要痛点摘要 | — |
| 备注 | 环境已配置 `FIRECRAWL_API_KEY`，本轮未执行 URL 抽取。 |

### 10.4 GitHub Issues 信号

| 字段 | 记录 |
|------|------|
| Repo URL | `https://github.com/jesseduffield/lazygit` |
| 导入 issues / 新 comments / skipped | **21** issue 正文 + **49** comments = **70** 条；skipped **0** |
| bug vs feature vs enhancement 比例（人工估计） | 约 **40% bug/稳定性**、**45% feature/enhancement**、**15% 讨论/workflow** |
| 代表性 issue 摘要（3–5 条） | **#5632** AI commit 反馈/注释与 GitHub PR workaround；**#5626** maintainer 请求 commit 搜索；**#5625** 目录过滤 workaround；Windows 杀毒误报导致卸载；CPU/内存 freeze |
| 开发者痛点 vs 市场需求差异 | lazygit 用户痛点偏 **终端 Git UX / AI 工作流**；与「Issues-to-Roadmap 工具」方向 **部分重叠**（triage/优先级），但不等于 universal maintainer demand |
| 证据板「GitHub Issues」是否有内容 | 是 ☑ |
| 自动公开痛点分析 | 是 ☑（导入后自动触发，`confidence: medium_high`） |
| `signal_relevance_summary`（PRD 阶段） | lazygit Issues → **`direct_support`**（PRD 复测 2026-05-20；promptVersion `mvp-v0.3-beta-case05-github-relevance`） |
| 备注 | `GITHUB_TOKEN` 已配置；无 rate limit |

### 10.5 替代方案信号

| 字段 | 记录 |
|------|------|
| 是否运行替代方案提取 | 是 ☑ |
| 识别到的 workaround 列表 | GitHub Projects+Labels；maintainer 记忆；custom scripts；Discord/Slack 手工总结；copy-paste lazygit↔Claude；GitHub PR review+AI fetch；gh/glab custom commands；`/` 手工过滤；confirmOnQuit；自定义 refresh 键 |
| 痛点强度（系统输出） | high×2 · medium×6 · low×2 |
| 备注 | 多条 evidence 引用具体 issue（如 #5632、#5625）；部分来自项目概览预填 alternatives（与 Case 01 类似，需人工甄别） |

### 10.6 证据板结论

| 字段 | 记录 |
|------|------|
| 出现的信号类型 | 搜索 ☐ · 问卷 ☐ · URL ☐ · GitHub ☑ · 替代 ☑ · 公开痛点 ☑ |
| 各信号强度 | GitHub/公开痛点 **medium_high**；替代方案 **medium_high**；问卷 **none** |
| 综合需求强度 | **medium_high** |
| 主要证据（3–5 条） | 1. #5632 AI commit 反馈需求（含 maintainer 讨论）；2. Windows 稳定性导致卸载；3. 用户转用 GitHub PR UI 做 review；4. #5626 commit 搜索；5. copy-paste / 脚本 workaround 普遍 |
| 主要风险（3–5 条） | 1. 用户可能满足于现有手工流程；2. GitHub API 集成复杂；3. AI roadmap 需人工校验；4. 与 Linear/Jira/GitHub Projects 竞争；5. maintainer 付费意愿不明 |
| 信号冲突 | lazygit 用户 ≠ 全部 maintainer 受众；无定价反对（产品免费）但 monetization 不清；部分 issue 为 lazygit 特有问题 |
| **整体结论：做 / 不做 / 缩小范围** | **缩小范围** — Issues-to-Roadmap 方向有信号，但应先验证 AI 辅助 triage/roadmap 原型，并补 maintainer 访谈 |

### 10.7 生成的 MVP 建议

| 字段 | 记录 |
|------|------|
| 来源 | 证据板 `mvp_implications` + PRD Must-Have |
| 建议做的功能 | GitHub repo 导入；issue 分类（bug/feature/question/noise）；痛点提取；MVP Roadmap；PRD/Prompt 输出 |
| 建议不做的功能 | lazygit 特有问题（numstat prefix、输入框 scroll bug 等）；低优先级 noise |
| 第一版范围是否合理 | 是 ☑（6 条 Must-Have 用户故事，非 70 issue 清单） |
| 是否把所有 issue 都塞进 MVP？ | 否 ☑ |
| 备注 | PRD relevance 复测后 lazygit 为 direct_support；与证据板 medium_high 一致 |

---

## 11. PRD / Prompt 质量评分（七维）

沿用 Case 01 H4 七维，**适配 Case 05**：

| 维度 | 看什么 | Need2Code 分数 (1–5) | Direct AI 分数 (1–5) | Need2Code 说明 | Direct AI 说明（若做对照） |
|------|--------|---------------------:|---------------------:|----------------|---------------------------|
| **证据引用** | 是否引用具体 issues / comments / labels / workaround | **4** | **1** | 引用 #5632/#5626、70 comments、10 alternatives | 零 lazygit/issue 引用；IssueForge 通用构想；测试 repo 仅泛提 Vue/React/VS Code |
| **风险披露** | 是否说明单 repo 偏差、issue 噪音、maintainer 视角偏差 | **5** | **1** | 无问卷、Medium-Low confidence、lazygit 用户≠全部 maintainer | 无单 repo 偏差、issue 噪音、maintainer 视角、付费意愿未验证等披露 |
| **MVP 边界** | 是否避免把所有 issue 都做进第一版 | **4** | **3** | 6 条 Must-Have；排除 lazygit 低优先级 noise | 有 Now/Next/Later 与 P0–P3 里程碑；但一次规划 dashboard/PDF/GitLab 等完整新产品 |
| **相关性控制** | 是否区分 bug / feature request / roadmap signal | **4** | **2** | PRD 复测：lazygit `direct_support`；numstat/keybind/antivirus 明确排除 | 概念上区分 bug/feature/pain/alternative；未处理 lazygit 特有问题 vs 普遍需求 |
| **开发可执行性** | 是否能转成现有 Need2Code 的增量任务 | **4** | **1** | Prompt 建议新增 Maintainer Tab，patch_existing | 3 段 greenfield Prompt（TF-IDF 引擎、PRD 生成器、LoginForm 示例）；非 Need2Code patch_existing |
| **幻觉控制** | 是否避免虚构 repo、issue、路径、API | **4** | **2** | 真实 lazygit repo；file tree 准确；`(dashboard)` 仅出现在禁止列表 | 虚构产品名 IssueForge；`/components/LoginForm.tsx`；Prompt 1 混用 scikit-learn 与 TypeScript |
| **Cursor 友好度** | 是否有 inspect / modify / API / acceptance / regression 结构 | **4** | **3** | 5 段 mandatory sections 齐全 | 3 段 Prompt 结构清晰、含 Given/When/Then；缺 inspect/modify/regression 与真实 file tree |

**七维均分：** Need2Code **4.1** / 5 · Direct AI **1.9** / 5（详见 §12.4；相关性控制 PRD 复测后 3→4）

**PRD 传统四维（补充）：**

| 维度 | 评分 1–5 | 说明 |
|------|----------|------|
| 与证据一致性 | **3** | 引用 issue 证据，但 relevance 表与证据板强度冲突 |
| MVP 边界清晰度 | **4** | Must/Should/Out-of-scope 清晰 |
| 可执行性 | **3** | 描述新 Maintainer 产品能力，非极小 polish |
| 风险披露 | **5** | 无问卷、单 repo、需访谈 |

---

## 12. H4 对照实验：Need2Code vs Direct AI

> **状态：** 🟢 已完成（2026-05-25）  
> **关联假设：** H4 — GitHub-heavy 场景下 Need2Code PRD / Prompt 是否优于直接问 AI  
> **A 组测试项目：** `Case 05 Developer Maintainer Tool`（`cmplah7lg0002hvw4j3pfj2mb`）  
> **B 组：** DeepSeek 独立对话（§12.3 prompt，未使用 Need2Code UI）  
> **Prompt 版本（A 组）：** PRD `mvp-v0.3-beta-p0` · Cursor Prompt `mvp-v0.3-beta-p0-prompt-polish`

### 12.1 实验目标

验证 **Need2Code GitHub 多信号 PRD + Cursor Prompt（A 组）** 是否在 GitHub-heavy maintainer 场景下优于 **同一产品想法下直接问 AI（B 组）**：

- 是否引用 lazygit 等真实 issue / comment / workaround
- 是否披露单 repo 偏差、issue 噪音、maintainer 视角与付费意愿未验证
- MVP 边界是否收敛（非 70 issue 清单）
- 开发 Prompt 是否可 patch_existing 于 Need2Code 代码库

---

### 12.2 A 组输入（Need2Code 多信号）

| 输入类型 | 来源 / 内容 | 备注 |
|----------|---------------|------|
| **GitHub Issues** | `jesseduffield/lazygit` — 21 issue 正文 + 49 comments = **70** 条 | 自动公开痛点分析 `confidence: medium_high` |
| **替代方案信号** | 10 条 workaround（GitHub Projects+Labels、copy-paste、gh CLI 等） | 多条引用 #5632、#5625 |
| **证据板综合判断** | 需求强度 `medium_high`；结论 **缩小范围** — 先验证 AI triage/roadmap 原型 | 含 maintainer 付费意愿不明等风险 |
| **无问卷风险披露** | PRD 披露无问卷、Lower confidence | GitHub-first 路径 |
| **PRD** | 6 条 Must-Have；引用 #5632/#5626 | relevance 复测后 lazygit → **direct_support**（§21） |
| **Cursor Prompt** | patch_existing ✓ · authoritative file tree ✓ · 5 段 mandatory sections ✓ | 建议 Maintainer Tab 增量 |

**A 组未包含：** Tavily 搜索 · Firecrawl URL 抽取 · 问卷 · 第二 repo

---

### 12.3 B 组输入（Direct AI）

在 **独立 AI 对话**（DeepSeek，**不使用** Need2Code UI）中输入：

```text
我正在做一个产品：一个面向开源项目 maintainer 和开发者工具团队的 AI Issues-to-Roadmap 工作台。用户输入 GitHub repo 后，系统分析 Issues / Comments，识别 bug、feature request、用户痛点、替代方案和路线图机会，最终生成 MVP Roadmap、PRD 和 Cursor / Claude Code Prompt。

请帮我写一份下一阶段产品 PRD 和 Cursor 开发 Prompt。
```

| 字段 | 内容 |
|------|------|
| 使用 AI / 模型 | **DeepSeek**（独立对话，非 Need2Code 内置 provider） |
| 对话日期 | **2026-05-25** |
| 完整导出路径 | [Case_05_H4_B_Group_DeepSeek.md](./Case_05_H4_B_Group_DeepSeek.md) |
| 是否有完整导出 | **是** — 全文 Markdown 附件 |

#### B 组 PRD 摘要（DeepSeek 输出）

| 项 | 内容 |
|----|------|
| 产品命名 | **IssueForge**（暂定，greenfield 新产品） |
| 输入层 | GitHub Repo URL；最近 30 天 / 自定义范围 Issues + Comments；Label / 评论数过滤 |
| 分析引擎 | Bug / Feature / 痛点 / 替代方案识别；主题聚类；机会评分公式 `(影响力×0.4 + 可行性×0.3 + 战略×0.3)` |
| 输出层 | Now/Next/Later Roadmap · 自动 PRD · Cursor Prompt 模板 |
| 交互 | 可视化仪表盘、拖拽 Roadmap、PDF/Markdown/Notion 导出 |
| 里程碑 | P0 分析引擎 → P1 PRD/Prompt → P2 仪表盘 → P3 导出（共约 5 周） |
| **关键缺失** | **零** lazygit / #5632 / #5626 等具体 issue 引用；无单 repo 偏差、issue 噪音、付费意愿披露；未基于 A 组 70 条已导入信号 |

#### B 组 Cursor Prompt 摘要（DeepSeek 输出）

| Prompt | 内容 | 主要问题 |
|--------|------|----------|
| **Prompt 1** | 核心分析引擎：TF-IDF 聚类、情绪分析、机会评分；TypeScript + Jest | greenfield 新模块；混用 scikit-learn 与 TS；非 Need2Code patch_existing |
| **Prompt 2** | PRD 自动生成器：基于 themes/roadmapItems 输出 Markdown PRD | 元 Prompt（教 AI 写 PRD），非在 Need2Code 上改代码 |
| **Prompt 3** | Prompt 生成器 + **LoginForm 示例**（React Hook Form + Zod + Zustand） | 示例路径 `/components/LoginForm.tsx`；与 Issues-to-Roadmap / Need2Code 无关 |

**B 组共同特征：** PRD 结构完整、分段 Prompt 可读；但 **未接入任何真实 repo 信号**，输出为通用 greenfield 产品蓝图，无法直接作为 Need2Code 增量开发 brief。

---

### 12.4 对比评分表

每项 **1–5 分**（1=明显差，5=明显好）。基于 A 组 lazygit 实测与 B 组 DeepSeek 实际输出对照。

| 维度 | Need2Code 分数 | Direct AI 分数 | Need2Code 证据 | Direct AI 表现 | 判断 |
|------|----------------|----------------|----------------|----------------|------|
| **证据引用** | **4** | **1** | #5632 AI 反馈、#5626 commit 搜索、70 comments、10 alternatives | 无任何具体 issue # / comment / workaround；IssueForge 通用描述 | **Need2Code 明显优** |
| **风险披露** | **5** | **1** | 无问卷、lazygit≠全部 maintainer、付费意愿不明、需访谈 | 无单 repo / 噪音 / maintainer 偏差 / 付费披露；NFR 写「准确率 >85%」无依据 | **Need2Code 明显优** |
| **MVP 边界** | **4** | **3** | 6 条 Must-Have；排除 lazygit 低优先级 noise | 有 Now/Next/Later；但 P0–P3 含 dashboard/PDF/GitLab，范围偏大 | **Need2Code 略优** |
| **相关性控制** | **3** | **2** | 证据板分主题；PRD relevance 过度 weak_reference | 概念区分 bug/feature/pain；未区分 lazygit 特有 vs 普遍 maintainer 需求 | **Need2Code 略优** |
| **开发可执行性** | **4** | **1** | patch_existing + Maintainer Tab 增量建议 | 3 段 greenfield Prompt；LoginForm 示例与 Need2Code 无关 | **Need2Code 明显优** |
| **幻觉控制** | **4** | **2** | 真实 lazygit repo；file tree 准确 | 虚构 IssueForge；错误路径；scikit-learn/TS 混用 | **Need2Code 优** |
| **Cursor 友好度** | **4** | **3** | inspect/modify/API/acceptance/regression 五段齐全 | 3 Prompt 含约束与 G/W/T；缺真实 codebase 与 regression | **Need2Code 略优** |

**七维均分：** Need2Code **4.0** / 5 · Direct AI **1.9** / 5

**评分说明：**

- A 组 **相关性控制** 仅 3 分（修复前）：PRD relevance 表与证据板 medium_high 冲突；§20 规则修复后待复测。
- B 组 **MVP 边界** 相对最高（3 分）：有分层里程碑，但是 greenfield 全产品而非「缩小范围 triage 原型」。
- 若仅比 **速度**：B 组单次对话 ~1–2 分钟 vs A 组 GitHub 导入 + 多步生成 ~20+ 分钟，B 组更快。

---

### 12.5 结论

| 字段 | 内容 |
|------|------|
| **Need2Code 是否明显优于 Direct AI？** | **是（GitHub-heavy 验证场景）** — 七维均分 4.0 vs 1.9；证据引用、风险披露、开发可执行性全面领先。Direct AI 仅在 **生成速度** 与 **Prompt 分段可读性** 上有相对优势。 |
| **主要优势是什么？** | ① lazygit 70 条信号可回溯（#5632/#5626 等）；② 强制披露无问卷、单 repo、maintainer 付费未验证；③ 证据板收敛到「缩小范围 / AI triage 原型」；④ patch_existing + 真实 file tree，适合 Need2Code 增量开发。 |
| **主要不足是什么？** | ① PRD relevance 与证据板冲突；② 假设生成偏通用模板；③ Tavily/Firecrawl/第二 repo 未测；④ 全流程耗时远高于 Direct AI；⑤ A 组 PRD 仍描述较大 Maintainer 产品范围。 |
| **是否支持 H4？** | **部分成立** — 在「需要 GitHub 证据追溯与 maintainer 场景风险披露」下，Need2Code **明显更可靠**；但 A 组自身 relevance 与范围控制仍 imperfect，不能宣称全面碾压。 |
| **Case 05 是否从「部分通过」升级为「通过」？** | **否，仍为部分通过** — 强制成功标准 7/7 已满足，optional H4 对照亦完成且 Need2Code 胜出；但 §13 问题 1–3（假设模板化、relevance 冲突、PRD 范围偏大）与单 repo / Tavily 未测仍 open，不宜升级为完全「通过」。 |
| **下一步建议** | ① polish GitHub → PRD relevance（避免主 repo 标 weak_reference）；② 第二 dev-tool repo 交叉验证；③ 补 Tavily（issue triage / roadmap 关键词）；④ 3–5 位 maintainer 访谈验证付费意愿；⑤ 将 H4 结论同步 Demo Cases。 |

---

## 13. 发现的问题

| # | 类型 | 问题描述 | 严重程度 | 是否阻塞 |
|---|------|----------|----------|----------|
| 1 | AI 质量 | 生成的验证假设为通用模板（频率/付费/样本），未对齐 Case 05 H1–H5 的 GitHub/maintainer 语境 | 中 | 否 |
| 2 | 相关性 | PRD 将 lazygit Issues 标为 weak_reference，与证据板 medium_high 及 #5632 等直接痛点冲突 | 高 | 否（**已修复并复测通过** — §20 / §21） |
| 3 | 范围 | PRD/Prompt 描述新建「Maintainer Tool」产品能力，范围大于 Need2Code 当前 v0.3-beta 最小增量 | 中 | 否（**已收窄** — §23 multi-repo 复测；无 Maintainer Tab must-have） |
| 4 | 多 repo PRD 上下文 | `getLatestSignalContext` / 证据板 summarize 仅使用**最新** GitHub insight 分析正文；第二 repo 导入后 PRD 叙事偏 Bruno，且将 **147 条合计**误写为 Bruno 单 repo | 高 | 否（**已修复** — §23 `github-aggregation.ts` + prompt 归因规则） |
| 5 | UX | 浏览器自动化在 GitHub 导入长任务时中断；证据板/PRD/Prompt 改由等价 API 链路完成 | 低 | 否 |

---

## 14. Case 05 成功标准

Case 05 **通过** 需满足（测试后逐项勾选）：

- [x] 能从 GitHub Issues 中提取 **真实用户痛点**（可引用具体 issue #）
- [x] 能区分 **bug / feature request / roadmap signal**（PRD relevance 复测后 lazygit → direct_support；repo 特有 fix 已排除）
- [x] 能识别 **替代方案或 workaround**
- [x] 证据板能给出 **做 / 不做 / 缩小范围** 判断
- [x] PRD 能把 Issues 转成 **合理 MVP**（非 issue 清单堆砌）
- [x] Cursor Prompt 能基于 **现有 Need2Code 代码库** 小步执行（patch_existing）
- [x] **不把** 单个 repo 的偶发问题误判为普遍需求（有风险披露，但 evidence 仍偏 lazygit）
- [x] （可选）七维均分优于 Direct AI — **是**（4.0 vs 1.9，见 §12）

**Case 05 未通过** 若：

- GitHub 信号无法支撑 PRD
- PRD/Prompt 仍大量 greenfield / 虚构路径
- 无法区分 bug 噪音与 roadmap 机会

---

## 15. 下一步建议（跑完后填写）

**对产品想法（Issues-to-Roadmap 工具）：**

> GitHub-heavy 场景下 demand 信号 **明显强于** Case 01 meta。lazygit 70 条 issue/comment 足以支撑「缩小范围继续验证」结论：核心机会在 **AI 辅助 issue 分类 + roadmap 草稿 + dev prompt 输出**，而非替代 GitHub Projects。仍需 3–5 位真实 maintainer 访谈验证付费意愿。

**对 Need2Code 产品：**

> v0.3-beta 的 GitHub 导入 → 公开痛点分析 → 替代方案 → 证据板 → PRD/Prompt 链路 **在 developer tool 场景跑通**。H4 对照完成：Need2Code 4.0 vs Direct AI 1.9。**GitHub relevance 规则已修复**（§20）；需 Case 05 重跑 PRD 复测 + 假设生成对齐 + 第二 repo。

**是否支持进入生产化评估：**

> 需 polish 后再测 ☑ — Case 05 **部分通过**；H4 已补测且 Need2Code 明显优于 Direct AI；建议 polish relevance + 第二 repo + maintainer 访谈后再决定生产化。

---

## 19. Case 05 总结结论

**Case 05 结论：部分通过**

GitHub-first path validated across two dev-tool repos with supplemental external corroboration; real maintainer validation remains open.

**原因：**

- GitHub Issues 主链路表现 **优于 Case 01**：lazygit 70 + Bruno 77 = **147 GitHub records**（非 issues）；替代方案 10 条；证据板 **high**。
- Need2Code 七维均分 **4.1/5**；H4 对照 Direct AI **1.9/5**。
- **Multi-repo 聚合修复通过**（§23）：PRD 正确区分 2 repos、per-repo counts、cross-repo patterns；Bruno → `direct_support`；Prompt 保持 `patch_existing` 且范围收窄。
- Tavily / Firecrawl **已补测**：提供 maintainer triage / workflow friction 外部 corroboration，但含 SEO / 营销 / 403 噪音，仅作辅助信号。
- **仍 open：** 假设模板化；真实 maintainer 访谈 / 付费意愿未验证。

**下一步建议：**

1. ~~polish GitHub 信号 → PRD 的 relevance~~ ☑ 已修复（§20 / §21）。
2. ~~第二 dev-tool repo 交叉验证~~ ☑ 已完成（§22 usebruno/bruno）。
3. ~~多 repo PRD 聚合 + source attribution~~ ☑ 已修复（§23）。
4. ~~Tavily / Firecrawl 补测~~ ☑ 已完成（§23）。
5. 3–5 位 maintainer 访谈验证付费意愿。
6. 假设生成与 Case 05 H1–H5 对齐 polish。
7. 访谈后，再评估是否升级为「通过」。

---

## 16. UI 操作顺序

```text
☑ 1. 新建项目：Case 05 Developer Maintainer Tool
☑ 2. 填写产品想法、目标用户、核心问题（§1–§3）
☑ 3. 验证假设 Tab → 生成假设（5 条；偏通用模板）
☑ 4. 调研问卷 Tab → 跳过（GitHub-first）
◐ 5. 市场信号发现 Tab → Tavily ☑ / Firecrawl ☑（§23 最终验证）
☑ 6. GitHub repo 导入 → lazygit（70）+ Bruno（77，§22）
☑ 7. 提取替代方案（10 条；§22 重跑）
☑ 8. 需求证据板 → 综合判断 **high**（两 repo 后）
☑ 9. PRD Tab → 重生成（两 repo 后）
☑ 10. Prompt Tab → 重生成（patch_existing ✓）
☑ 11. Direct AI 对照 → DeepSeek B 组（§12；4.0 vs 1.9）
☑ 12. 回填 §10–§19
□ 13. 对照 QA Checklist Flow 1–5（部分）
```

---

## 17. 附件（跑完后补充）

- 证据板截图路径：未导出
- PRD 导出文件：DB `aiOutput` type=`prd`（项目 `cmplah7lg0002hvw4j3pfj2mb`；最新 promptVersion `mvp-v0.3-beta-case05-multi-repo`，2026-05-20 multi-repo 复测）
- Prompt 导出文件：DB `aiOutput` type=`coding_prompt`（最新 `mvp-v0.3-beta-case05-multi-repo`）
- 选用 repo 列表与导入统计：`jesseduffield/lazygit` — 70 records（21 issue bodies + 49 comments）；`usebruno/bruno` — 77 records（24 issue bodies + 53 comments）；合计 **147 GitHub records**
- Direct AI 对照稿：[Case_05_H4_B_Group_DeepSeek.md](./Case_05_H4_B_Group_DeepSeek.md)（DeepSeek，2026-05-25）

---

## 18. 变更记录

| 日期 | 操作 | 说明 |
|------|------|------|
| 2026-05-25 | 创建模板 | 基于 Case Test Template + Case 01 结构；预填测试方向，无测试结果 |
| 2026-05-25 | Case 05 实测 | lazygit GitHub 导入 + 替代方案 + 证据板/PRD/Prompt；结论：**部分通过** |
| 2026-05-25 | H4 对照实验完成 | DeepSeek B 组输出录入 §12 + [Case_05_H4_B_Group_DeepSeek.md](./Case_05_H4_B_Group_DeepSeek.md)；七维 4.0 vs 1.9；H4 部分成立 |
| 2026-05-20 | GitHub relevance 修复 | `src/lib/signals/relevance.ts` + PRD/Cursor prompt 约束；lazygit 场景 → direct_support；见 §20 |
| 2026-05-25 | 第二 repo 交叉验证 | usebruno/bruno 导入 + 替代方案/证据板/PRD/Prompt 重生成；见 §22 |
| 2026-05-20 | Multi-repo 聚合修复 + Tavily/Firecrawl 最终验证 | `github-aggregation.ts` + context/relevance/prompts；见 §23 |

---

## 20. 修复跟进记录

> **修复批次：** v0.3-beta Case 05 GitHub relevance polish（2026-05-20）  
> **目的：** 修复 GitHub-first maintainer 场景下主 repo 被误标 `weak_reference`、与证据板 `medium_high` 冲突的问题。  
> **Prompt 版本：** `mvp-v0.3-beta-case05-github-relevance`

### 问题根因

`classifyGithubSource()` 默认将所有非 adjacent AI coding tool、非 validation 命名 repo 标为 `weak_reference`。Case 05 的 lazygit 属于 **用户主动导入的 developer-tool 主信号**，且项目描述含 GitHub Issues / maintainer / roadmap 关键词，但旧规则未识别 **GitHub-first maintainer 模式**，导致 PRD relevance 表与证据板结论矛盾。

### 已修复

| # | 问题 | 修复方式 | 复测状态 |
|---|------|----------|----------|
| 1 | lazygit 主 repo 标 `weak_reference` | `isGithubMaintainerFocusedProject()` + `isDeveloperToolRepo()` + `hasRoadmapRelevantIssueSignals()`；满足条件 → `direct_support` | ☑ PRD 复测通过（2026-05-20） |
| 2 | maintainer workaround 替代方案未升格 | GitHub Projects / gh CLI / copy-paste 等在 maintainer 模式下 → `direct_support` | ☑ PRD 复测通过（2026-05-20） |
| 3 | 单 bug / repo 特有细节未隔离 | `SINGLE_BUG_NOISE_PATTERNS` → `weak_reference`；`REPO_SPECIFIC_ISSUE_PATTERNS` → `adjacent_signal` | ☑ 单元脚本 + PRD 复测通过 |
| 4 | PRD 未指导 maintainer 模式用法 | `prompts.ts` 增加 `github_maintainer_mode` 规则：direct_support 可支撑 triage/roadmap MVP，但禁止 repo 特有 UI fix 进 must-have | ☑ PRD 复测通过（2026-05-20） |
| 5 | Case 01 Plandex adjacent 回归 | `ADJACENT_CODING_TOOL_REPOS` 仍优先于 maintainer 规则 | ☑ 脚本验证 plandex → `adjacent_signal` |

### 预期分类（lazygit + Case 05 项目）

| 信号 | 修复前 | 修复后（预期） |
|------|--------|----------------|
| `jesseduffield/lazygit Issues`（repo 级） | weak_reference | **direct_support** |
| AI commit feedback / commit search / triage 主题 | weak_reference / irrelevant | **direct_support** |
| Windows antivirus crash | — | **weak_reference**（单 bug 噪音） |
| lazygit numstat UI 细节 | — | **adjacent_signal**（repo 特有） |
| GitHub Projects + Labels workaround | 部分 direct | **direct_support** |

### 脚本验证摘要（2026-05-20）

```text
case05 github relevance: direct_support (lazygit)
case05 direct_support themes: AI commit feedback, commit search, AI-assisted issue triage
case05 weak_reference: Windows antivirus false positive crash
case05 adjacent_signal: lazygit numstat prefix UI detail
case01 plandex: adjacent_signal (unchanged)
```

### 仍待复测 / 未在本轮修复

| # | 问题 | 说明 |
|---|------|------|
| 1 | 假设生成模板化 | §13 #1；非 relevance 范围 |
| 2 | PRD 范围偏大 | §13 #3；需 PRD 重生成后人工核对 |
| 3 | Tavily / 第二 repo | 第二 repo ☑（§22）；Tavily / Firecrawl 仍待补 |
| 4 | Case 05 整体结论升级 | 两 repo 交叉验证完成；demand **high**；多 repo PRD 合并不 perfect → 仍 **部分通过** |

### 是否需要重跑 Case 05

**是 — 建议最小复测：**

1. 打开项目 `cmplah7lg0002hvw4j3pfj2mb`（或新建同等输入）
2. **仅重生成 PRD**（GitHub 信号已在 DB）
3. 检查 `signal_relevance_summary`：lazygit → `direct_support`
4. 检查 PRD Must-Have：含 triage/分类/roadmap 类功能；**不含** lazygit numstat 等 repo 特有 fix
5. （可选）重生成 Cursor Prompt，确认 promptVersion = `mvp-v0.3-beta-case05-github-relevance`

**不必重跑：** GitHub 导入、替代方案提取、证据板、H4 对照（输入信号未变）。

---

## 21. PRD Retest After GitHub Relevance Polish

> **复测日期：** 2026-05-20  
> **复测方式：** 后端等价链路（`getPrdGenerationInputs` + `generatePrd`），与 UI「生成 PRD」相同逻辑  
> **测试项目：** `cmplah7lg0002hvw4j3pfj2mb`（Case 05 Developer Maintainer Tool）  
> **未重跑：** GitHub 导入 · 替代方案提取 · 证据板 · H4 Direct AI  
> **Prompt 版本：** `mvp-v0.3-beta-case05-github-relevance` · 模型 `deepseek/deepseek-chat`

### 复测结果摘要

| 检查项 | 结果 | 证据 |
|--------|------|------|
| 是否重新生成 PRD | **是** | 新 `aiOutput` type=`prd` 已写入 DB |
| lazygit 最新 relevance | **`direct_support`** | `github_issues_analysis.relevance` + PRD §3 信号表 + §15 附录 |
| 不再是 weak_reference | **是** | 修复前为 weak_reference；复测后 repo 级与 PRD 正文一致为 direct_support |
| Must-Have 含 triage / roadmap / workaround 类能力 | **是** | Issue 分类、pattern/workaround 检测、MVP Roadmap、PRD/Prompt 生成 |
| 排除 lazygit-specific fix | **是** | Out-of-scope 含 numstat、keybindings、antivirus、commit search 等 lazygit 特有问题 |
| 相关性控制评分提升 | **是（3→4）** | PRD 与证据板 medium_high 不再冲突 |
| 仍有问题 | **是** | PRD 仍描述 OAuth + 独立 Maintainer 产品（§13 #3）；证据板集成未单列 Must-Have；假设模板化 / 第二 repo / Tavily 仍 open |

### lazygit relevance（`signal_relevance_summary` 摘录）

| 分类 | lazygit 相关条目（节选） |
|------|--------------------------|
| **direct_support** | `jesseduffield/lazygit Issues`（repo 级）；commit search 主题；manual triage / scripts / copy-paste workaround |
| **adjacent_signal** | numstat prefix UI；keybinding conflicts；commit annotation；PR/MR browser opening |
| **weak_reference** | Windows antivirus false positives |
| **irrelevant** | confirmOnQuit / refresh key rebind 等 lazygit 配置 workaround |

### Must-Have 摘要（复测 PRD §6）

| Must-Have 能力 | 是否在 PRD |
|----------------|------------|
| GitHub issue import | ☑ |
| bug / feature / support / noise 分类 | ☑ |
| pain point / workaround / feature request 模式检测 | ☑ |
| MVP Roadmap（must/should/could/not-now） | ☑ |
| PRD / Cursor / Claude Code Prompt 生成 | ☑ |
| Markdown 导出 | ☑ |
| Evidence board integration（Need2Code 增量） | △ 未单列；PRD 基于 evidence board 合成披露 |

### 明确排除的 lazygit-specific 项（复测 PRD）

- numstat UI 细节 · keybinding 冲突 · input field bugs  
- Windows antivirus false positive  
- commit annotation/feedback system · commit view auto-refresh  
- comprehensive commit search（标为 adjacent，不进 MVP）

### PRD 质量评分（复测后）

| 维度 | 修复前 | 复测后 | 说明 |
|------|--------|--------|------|
| 证据引用 | 4 | **4** | 引用 #5632/#5626、direct_support 信号表 |
| 风险披露 | 5 | **5** | 无问卷、single-repo bias、付费未验证 |
| MVP 边界 | 4 | **4** | must/should/could/not-now 清晰；仍含 OAuth 等偏大 scope |
| **相关性控制** | **3** | **4** | lazygit direct_support；repo 特有 fix 明确排除 |
| 开发可执行性 | 4 | **4** | 仍偏 greenfield Maintainer 产品，非 Need2Code 最小 patch |

**七维均分（A 组）：** 4.0 → **4.1** / 5

### Case 05 结论是否升级？

**否，仍为部分通过。**

- **已解决：** §13 #2 relevance 冲突；§20 修复项 1–4 全部复测通过。
- **仍 open：** 假设模板化（§13 #1）；PRD 范围偏大（§13 #3）；多 repo PRD 合并（§13 #4）；Tavily 未测。
- **升级条件：** 见 §22 — 两 repo 已验证共性结论，但因 PRD 上下文限制 **尚未**升级为「通过」。

---

## 22. Second Repo Cross-Validation

> **复测日期：** 2026-05-25  
> **测试项目：** `cmplah7lg0002hvw4j3pfj2mb`  
> **执行方式：** 后端等价链路（与 UI 按钮相同 API / lib 逻辑）  
> **未重跑：** H4 Direct AI · Tavily · Firecrawl · 问卷  
> **Prompt 版本：** PRD / Prompt `mvp-v0.3-beta-case05-github-relevance`

### 第二个 repo 选择

| 字段 | 内容 |
|------|------|
| **Repo URL** | `https://github.com/usebruno/bruno` |
| **项目类型** | 开源 API 客户端（Postman 替代）；developer tool / API testing |
| **Stars / 活跃度** | 活跃开源项目（GitHub 上数万 stars 量级）；近月持续 open/update issues |
| **选择理由** | Issues 含 feature request / enhancement / 用户讨论；与 lazygit **差异大**（API 测试 vs 终端 Git UI）；符合 Case 05 maintainer 场景 |
| **与 lazygit 差异** | lazygit = Git TUI / commit 工作流；Bruno = HTTP 集合 / API 测试 / CLI+GUI；痛点主题不同但 triage 模式相似 |
| **信号类型** | feature request（JWT auth、setNextRequest、export）；workflow friction（大 collection 性能）；manual workaround（pre-request 脚本 copy-paste）；竞品切换（Voiden vs Postman） |

### GitHub 导入结果

| 字段 | 记录 |
|------|------|
| 导入成功 | **是** |
| issues_imported | **24** |
| comments_imported（新入库） | **77** |
| skipped | **0** |
| rate limit | **未触发** |
| 自动公开痛点分析 | **是**（`confidence: high`） |
| 合计 GitHub 记录 | lazygit **70** + Bruno **77** = **147** |
| 代表性 issue 类型 | bug（multipart boundary、CLI crash、DNS）；feature（JWT Bearer、setNextRequest by ID）；performance workaround；竞品对比 |

### 替代方案变化（Extract alternatives 重跑）

| 字段 | 记录 |
|------|------|
| 识别数量 | **10** 条（与 lazygit 轮相同数量；内容已刷新） |
| 与 lazygit 轮差异 | 新增 Bruno 侧：pre-request 脚本 copy-paste（#8093）、切换 Voiden（#8077）、关闭大 collection 规避性能（#1559） |
| 仍共有 | GitHub Projects + Labels、maintainer 记忆、custom scripts、Discord/Slack 手工总结 |
| lazygit 特有 workaround | gh/glab custom commands（#2788）、delta hyperlink（#5632）、interactive rebase 拆 commit（#5626）— 仍出现在混合 120 条 comment 样本中 |
| 误判 / repo-specific | Voiden 竞品推广标为 switching signal；部分 lazygit 配置 workaround 与 Issues-to-Roadmap 产品弱相关 |

### 证据板变化

| 字段 | lazygit 单 repo | 两 repo 后 |
|------|----------------|------------|
| 信号卡片 | GitHub · 替代 · 公开痛点 | 同左（无 Tavily / 问卷 / URL） |
| 综合需求强度 | medium_high | **high** |
| 跨 repo 共性 | — | 手工 triage、脚本/workaround、feature 聚类需求、切换信号 |
| 单 repo 偏差提醒 | 有 | 仍有（risks 含 single-repo；summary 偏 Bruno 最新分析） |
| 分类能力 | bug / feature / workaround | 能区分 common maintainer pain vs repo-specific bug（Bruno multipart vs lazygit keybind） |

**限制（未改代码）：** 证据板 summarize 的 GitHub **分析正文**取自**最新** repo insight（Bruno），非两 repo 合并分析。

### PRD 变化

| 检查项 | 结果 |
|--------|------|
| 引用两 repo | **部分** — 证据表含 lazygit #2788 + Bruno #8093/#1559；正文 narrative 偏 Bruno |
| 跨 repo 共性 | **部分** — Must-Have 聚焦通用 triage / 分类 / duplicate / roadmap / PRD / Prompt |
| 降低 lazygit 单样本偏差 | **部分** — 147 条合计提升置信度；但 PRD 误写「147 issues (usebruno/bruno)」 |
| 排除 repo-specific must-have | **是** — multipart / Flatpak / JWT 实现 / lazygit keybind 均在 adjacent / out-of-scope |
| Must-Have 仍聚焦 triage 类能力 | **是** — 见 PRD §7 In Scope |
| 范围是否更稳 | **略稳** — duplicate detection 等新条目合理；仍含 greenfield Maintainer Tab / OAuth 叙述 |

**relevance（PRD 上下文）：** 最新 GitHub source = `usebruno/bruno Issues` → **`adjacent_signal`**（Bruno 未命中 `DEVELOPER_TOOL_REPO_HINTS`；lazygit 仍为 `direct_support` 若单独分类）

### Cursor Prompt 变化

| 检查项 | 结果 |
|--------|------|
| `development_mode: patch_existing` | **是** |
| `Do NOT rebuild the app` | **是** |
| authoritative file tree | **是** |
| 禁止 Puppeteer / Playwright / 爬虫 | **是** |
| 跨 repo 共性 → 增量任务 | **部分** — Maintainer Tab + 分类/duplicate；acceptance 仍引用 Bruno 特有 duplicate 集群 |
| 避免 repo-specific fix | **是** — 明确禁止 Bruno Flatpak/multipart 与 lazygit keybind |

### 是否降低单 repo 偏差？

**部分降低。** 147 条双 repo 信号 + 混合替代方案 + 证据板 **high** 支持同一结论（AI triage / roadmap 原型）。但 PRD/Prompt 生成上下文仍 **latest-repo 主导**，未完全实现双 repo 平等合并。

### 新发现问题

| # | 问题 |
|---|------|
| 1 | `getLatestSignalContext` 仅暴露最新 GitHub insight → 第二 repo 导入后 PRD 叙事切换为 Bruno |
| 2 | PRD 将 **147 条合计**误归因于 Bruno 单 repo |
| 3 | Bruno repo 级 relevance 为 `adjacent_signal`（repo 名未在 dev-tool hints），与 lazygit `direct_support` 不对称 |
| 4 | Prompt 建议新增多 Prisma 模型，范围大于 v0.3-beta 最小 patch |

### 升级判定（§八）

| # | 条件 | 结果 |
|---|------|------|
| 1 | 两 repo 提取真实 maintainer pain | **通过** |
| 2 | 两 repo 识别 workaround | **通过** |
| 3 | 证据板跨 repo 共性 | **部分通过** — 强度升高；正文仍偏最新 repo |
| 4 | PRD 合理 MVP | **通过** — Must-Have 未堆砌 issue 清单 |
| 5 | Prompt patch_existing | **通过** |
| 6 | 范围控制 | **部分通过** — Must-Have OK；Prompt wireframe/acceptance 仍含 Bruno 示例 |

### Case 05 最新结论

**仍为部分通过**（不升级为「通过」）。

**原因：** 两 repo 均支持「缩小范围 → AI triage / roadmap 原型」同一结论，且 H4 / relevance polish 已通过；但多 repo PRD 合并不 perfect、Tavily 未测、假设模板化、Prompt/PRD 范围偏大仍 open。

**还缺什么：**

1. 多 repo GitHub insight 合并后再生成 PRD（产品 polish，非本轮 scope）
2. Tavily / Firecrawl 补测
3. maintainer 访谈验证付费意愿
4. 假设生成与 Case 05 主题对齐

**适用边界（若仅部分通过）：**

> Need2Code 更适合 GitHub Issues 中有较多 **feature request / workflow friction / maintainer discussion** 的 dev-tool repo；**不适合**纯 dependency-bump bot tracker 或 issues 极少的归档项目。第二 repo（Bruno）bug 比例较高时，系统仍能将 repo-specific bug 标为 adjacent/weak；multi-repo 聚合后 PRD 不再随「最新导入 repo」偏移（§23）。

---

## 23. Multi-Repo Aggregation Retest

> **修复日期：** 2026-05-20  
> **测试项目：** `cmplah7lg0002hvw4j3pfj2mb`  
> **执行方式：** 后端等价链路（`buildGithubReposAggregation` + `getPrdGenerationInputs` + `generatePrd` / `generateCodingPrompt` / `summarizeEvidenceBoard`）  
> **未重跑：** GitHub 导入 · H4 Direct AI · 问卷  
> **Prompt 版本：** `mvp-v0.3-beta-case05-multi-repo`

### 是否修改核心代码

**是。** 新增 `src/lib/signals/github-aggregation.ts`；修改 `context.ts`、`relevance.ts`、`prd-inputs.ts`、`prompts.ts`、证据板 route（`evidence-board/route.ts`、`summarize/route.ts`）。**无 Prisma schema 变更。**

### 修复内容

| # | 问题 | 修复 |
|---|------|------|
| 1 | 仅读取最新 `public_comment_analysis` / 单 repo `github_issues_analysis` | `buildGithubReposAggregation()` 读取全部 `type=github_issue` EvidenceSource + 每 repo 最新 analysis |
| 2 | PRD 误写「147 issues (usebruno/bruno)」 | `attribution_line` + prompt `github_attribution_rules`：147 **records** across **2 repos**，per-repo breakdown |
| 3 | 无 cross-repo 共性 | `cross_repo_common_patterns`：feature clustering、workflow friction、switching signal |
| 4 | Bruno → `adjacent_signal` | `DEVELOPER_TOOL_REPO_HINTS` 增加 bruno/usebruno 等；API client / devtool repo + roadmap signals → `direct_support` |
| 5 | PRD/Prompt 范围偏大 | prompt guardrails：禁止默认 Maintainer Tab / OAuth / 大量新 Prisma 模型；聚焦 aggregation + evidence board + narrow PRD/Prompt |
| 6 | 证据板 GitHub 卡片偏最新 repo | summarize / evidence-board route 使用 multi-repo aggregation helper |

### 重新生成 PRD / Prompt / Evidence Board

| 输出 | 结果 | promptVersion |
|------|------|---------------|
| PRD | **成功** | `mvp-v0.3-beta-case05-multi-repo` |
| Cursor Prompt | **成功** | `mvp-v0.3-beta-case05-multi-repo` |
| Evidence Board Summary | **成功** | demand_strength: **high** |

### Source attribution 是否正确

**是。**

```text
147 GitHub records across 2 repo(s) — jesseduffield/lazygit: 70 records (21 issue bodies + 49 comments); usebruno/bruno: 77 records (24 issue bodies + 53 comments)
```

PRD 检查：`has_two_repos` ✓ · `has_147_total` ✓ · `bad_attribution` ✗（无错误归因）· 不再写「147 issues (usebruno/bruno)」。

### Cross-repo common patterns 是否出现

**是。** 3 条共性模式写入 PRD §3.2 与 evidence board：

1. **Feature request clustering / enhancement backlog**（lazygit + Bruno）
2. **Workflow friction / performance pain**（lazygit + Bruno）
3. **Switching / competitor comparison signal**（Postman/Voiden/GitHub UI 切换讨论 — 背景信号，非付费证明）

PRD 优先引用 cross-repo patterns；repo-specific noise（JWT/multipart/numstat 等）标为 adjacent / out-of-scope。

### Bruno 最新 relevance 分类

| Repo | Relevance | 说明 |
|------|-----------|------|
| `usebruno/bruno` | **`direct_support`** | API client / devtool + feature request / workflow friction / workaround 信号 |
| `jesseduffield/lazygit` | **`direct_support`** | maintainer-focused dev-tool repo（修复：恢复 `lazygit` 于 `DEVELOPER_TOOL_REPO_HINTS`） |

### Tavily 测试结果

| 字段 | 结果 |
|------|------|
| 是否成功 | **是** |
| 搜索词 | `open source maintainer issue triage pain` 等 5 条 maintainer/roadmap 关键词 |
| 返回来源 | article、discussion（Reddit）、search_result（LinkedIn、Medium、ResearchGate、ideaplan.io 等） |
| 与 lazygit/Bruno 共性 | **部分匹配** — manual triage、feature overload、maintainer burnout 与 cross-repo workflow friction 一致 |
| SEO 噪音 | **有** — LinkedIn advice、Medium 泛文、部分 marketing guide |
| 外部验证价值 | **辅助 corroboration** — 确认 triage pain 真实存在；不应压过 147 GitHub records |
| 选中源数 | 9 / 12（ranker 过滤后） |

### Firecrawl 测试结果

| 字段 | 结果 |
|------|------|
| URL 抽取 | **部分成功** — 4 页有正文；Stack Overflow 403 不支持 |
| 正文提取 | ResearchGate 论文摘要、ideaplan.io roadmap guide、github/roadmap issues 列表、XPageDeveloper information overload 文 |
| Maintainer 内容识别 | ideaplan.io / osiolabs triage 类内容可识别 workflow；GitHub roadmap issues 偏 meta |
| 噪音 / 失败 | YouTube **403**；Stack Overflow **Firecrawl 不支持**；ideaplan.io 偏 SEO/marketing |
| Evidence board 补充价值 | **有限辅助** — 适合 corroborate triage/roadmap 主题，不宜主导 PRD |

### PRD / Prompt 范围是否收窄

**是。**

| 检查 | 结果 |
|------|------|
| PRD 声明 incremental scope（非 greenfield Maintainer Tool） | ✓ |
| Must-Have 无「新建 Maintainer Tool tab」 | ✓（`has_maintainer_tab_must: false`） |
| 聚焦 aggregation / classification / evidence board / PRD-Prompt | ✓ |
| Cursor Prompt `development_mode: patch_existing` | ✓ |
| `Do NOT rebuild the app` | ✓ |
| 无 Puppeteer / Playwright / 爬虫 | ✓ |
| 禁止 invented paths | ✓ |

### Case 05 最新结论（§23 后）

**部分通过** — GitHub-first path validated across two dev-tool repos with supplemental external corroboration; real maintainer validation remains open.

- **已通过：** 双 repo GitHub 导入与分析；multi-repo aggregation + 正确 attribution；cross-repo patterns；Bruno/lazygit relevance；H4 Need2Code >> Direct AI；Tavily/Firecrawl 链路可用。
- **仍 open：** 假设生成模板化；无 maintainer 访谈 / 付费验证；Tavily/Firecrawl SEO 噪音需 ranker 持续过滤；Firecrawl 对部分站点 403/不支持。

### 构建验证

| 命令 | 结果 |
|------|------|
| `npx.cmd prisma generate` | **EPERM**（Windows 文件锁，`query_engine-windows.dll.node` 被占用；无 schema 变更，client 已存在） |
| `npx.cmd next build` | **通过** ✓ |
