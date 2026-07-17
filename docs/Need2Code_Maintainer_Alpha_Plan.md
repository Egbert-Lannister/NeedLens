# Need2Code Maintainer Alpha Plan

> **Version:** v0.3-beta stable  
> **Status:** Ready for limited maintainer alpha (target: 3–5 participants)  
> **Related:** [Validation Summary](./Need2Code_v0.3_beta_Validation_Summary.md) · [Alpha Readiness Checklist](./Need2Code_v0.3_beta_Alpha_Readiness_Checklist.md) · [Case 05](./cases/Case_05_Developer_Maintainer_Tool.md) · [Session Template](./alpha/Maintainer_Alpha_Session_Template.md) · [Outreach](./alpha/Maintainer_Alpha_Outreach.md)

---

## 1. Alpha Goal

**目标：**

验证真实 maintainer 是否愿意把自己的 GitHub repo 导入 Need2Code，并使用 evidence board / PRD / Cursor Prompt 来辅助 **issue triage、roadmap planning 或下一步开发**。

**不是本轮目标：**

- 证明大规模付费转化
- 验证非 GitHub 场景
- 扩展新功能或新 Provider
- 生产部署或 billing

**Strongest wedge（已内部验证）：**

```text
GitHub Issues → AI triage → Evidence Board → Roadmap / PRD → patch_existing Cursor Prompt
```

**Alpha 要回答的核心问题：**

1. Maintainer 是否愿意导入自己的 repo？
2. AI 输出是否比手工整理 Issues 更有用、更可执行？
3. 是否有人愿意再次使用，或愿意为更完整版本付费 / 深度试用？

---

## 2. Target Participants

### 目标用户

- 开源项目 **maintainer**
- **devtool indie hacker**（CLI、API client、productivity tool 等）
- 有活跃 GitHub Issues 的 **小型 SaaS / devtool 团队**
- 经常用 **Cursor / Claude Code** 开发的人
- 有 **30+ open issues** 或明显 **feature request / enhancement backlog** 的项目

### 优先找

- 维护 **developer tool / CLI / API tool / productivity tool / docs tool / AI dev workflow tool** 的人
- 有真实用户 issue 和 comments 的项目
- **Maintainer 本人**会参与 roadmap / triage（不是只写代码、不管 backlog 的 contributor）

### 暂不适合

- 纯 **bot issue** 项目（dependency bump、automated crash reports 为主）
- 几乎没有 issues 的 **归档 / 低活跃** repo
- **大型基础设施**项目（issues 体量与 triage 模式差异大）
- 只有 dependency bump / crash report、缺少 feature discussion 的 repo
- **非 GitHub** 为主要 issue 工作流的团队

### 参考（内部已验证，非 alpha 必用）

Case 05 已在 `jesseduffield/lazygit` + `usebruno/bruno` 上跑通 GitHub-first 路径；alpha 应使用 **participant 自己的 repo**，而非复用 Case 05 数据。

---

## 3. Alpha Success Criteria

进入 **productionization assessment** 的条件（与 [Validation Summary §7](./Need2Code_v0.3_beta_Validation_Summary.md#7-decision-gate) 一致）：

| # | 条件 |
|---|------|
| 1 | 至少 **3 个 maintainer** 跑通完整流程（import → evidence board → PRD → Prompt） |
| 2 | 至少 **1–2 个 maintainer** 表示愿意 **继续使用** |
| 3 | 至少 **1 个 maintainer** 表示愿意为更完整版本 **付费、预约深度试用或提供持续反馈** |
| 4 | 至少 **1 次** PRD / Prompt 被用于 **真实开发任务** |
| 5 | **没有新的 P0 阻塞问题**（import 崩溃、错误归因回归、Prompt 无法生成等） |

**Partial success：** 流程跑通但反馈 mixed → 继续 polish evidence board / PRD / Prompt，再扩 alpha。

**Fail：** 多数 maintainer 认为 GitHub Projects / labels 已够用，或不愿导入 repo → 收窄 repo 类型或回退内部工具路径。

---

## 4. Alpha Session Flow

**建议每次 30–45 分钟**（可远程屏幕共享）

| Step | 内容 | 时长（约） |
|------|------|------------|
| 1 | 简短了解 repo 和 maintainer **当前 triage 流程** | 5 min |
| 2 | 在 Need2Code 创建项目，填写产品想法 / maintainer 场景 | 3 min |
| 3 | **导入 GitHub repo**（issues + comments） | 5 min |
| 4 | 查看 **GitHub Issues 分析**（pain points / feature requests） | 5 min |
| 5 | （可选）**提取替代方案 / workaround** | 3 min |
| 6 | 查看 **Evidence Board** → 生成综合判断 | 5 min |
| 7 | 生成 **Roadmap / PRD** | 5 min |
| 8 | 生成 **Cursor / Claude Code Prompt** | 3 min |
| 9 | Maintainer **反馈**（见下方问题） | 10 min |

**Session 结束时请 maintainer 判断：**

- 哪些结论 **有用**？
- 哪些结论 **错误**？
- 哪些 issue 被 **误判**（bug vs feature vs noise）？
- 是否能用于 **真实下一步开发**？
- 是否 **愿意再次使用**？

**记录模板：** [Maintainer_Alpha_Session_Template.md](./alpha/Maintainer_Alpha_Session_Template.md)

---

## 5. What To Observe

每场 session 记录（详见 session template）：

| 维度 | 观察点 |
|------|--------|
| **Import** | 是否成功；rate limit；skipped 重复项 |
| **Classification** | Issues 是否被正确分为 bug / feature / support / roadmap / noise |
| **Signal quality** | 是否识别真实 feature request / workflow friction |
| **Workarounds** | 是否识别 labels、Projects、脚本、copy-paste 等替代方案 |
| **Evidence Board** | 综合判断是否可信；next_steps 是否像验证建议而非“直接开工” |
| **PRD** | 范围是否过大或过小；是否误把 repo 特有 bug 写进 must-have |
| **Prompt** | 是否为 `patch_existing`；能否用于真实代码任务 |
| **Workflow fit** | 用户是否愿意复制 Prompt 到 Cursor |
| **Time saved** | 用户是否认为比手工 triage 省时间 |
| **Retention / payment** | 是否愿意继续使用 / 付费 / 深度试用 |

---

## 6. Alpha Risks

| 风险 | 说明 | 缓解 |
|------|------|------|
| GitHub Issues **噪音太多** | bot、单 bug、无关 discussion | relevance 规则 + maintainer 人工核对 top themes |
| **单 repo 偏差** | 一个 repo 不能代表普遍需求 | 鼓励 import 第二 repo 或明确标注 single-repo bias |
| AI **误判 issue 类型** | feature 标成 bug 等 | session 中逐条核对 sample |
| PRD **仍偏泛** | greenfield 或过大 scope | incremental scope guardrails（已 polish） |
| Maintainer **不愿导入 repo** | 隐私或信任顾虑 | 仅用公开 repo；无需 OAuth；本地/自托管可选说明 |
| Prompt **不能直接用于代码** | 路径虚构或范围过大 | patch_existing + file tree（已 polish） |
| **GitHub labels / Projects 已够用** | 无额外工具需求 | 记录具体 gap；不强行推销 |

---

## 7. Decision After Alpha

### 如果成功（Decision Gate 满足）

- 进入 **productionization assessment**
- 评估：**PostgreSQL / 部署 / auth hardening / billing experiment**
- 保留 GitHub-first wedge；P1 polish（Tavily 过滤、Firecrawl 提示等）按反馈优先级排期

### 如果不成功

- 回到 **evidence board / PRD / Prompt polish**
- **收窄**到更具体的 repo 类型（如 API client、CLI、maintainer-heavy OSS）
- 或回退到 **内部工具 / agency workflow**（Need2Code 自用验证链）

### 无论结果

- 汇总所有 session 记录
- 更新 [Validation Summary](./Need2Code_v0.3_beta_Validation_Summary.md) 与 Case 文档（如有新发现）
- 不在 alpha 期间做 v0.3-full、v0.4、production deployment

---

## 附录：Alpha 运营清单

| 项 | 文档 |
|----|------|
| 招募话术 | [Maintainer_Alpha_Outreach.md](./alpha/Maintainer_Alpha_Outreach.md) |
| 单场记录 | [Maintainer_Alpha_Session_Template.md](./alpha/Maintainer_Alpha_Session_Template.md) |
| P0 就绪状态 | [Alpha Readiness Checklist](./Need2Code_v0.3_beta_Alpha_Readiness_Checklist.md) |
| 用户操作指南 | [User Guide](./Need2Code_v0.3_beta_User_Guide.md) |

**目标人数：** 3–5 maintainer  
**建议周期：** 2–4 周完成全部 session  
**负责人：** ___（填写）
