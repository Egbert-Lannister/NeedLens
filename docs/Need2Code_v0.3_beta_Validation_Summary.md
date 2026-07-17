# Need2Code v0.3-beta Validation Summary

> **Version:** v0.3-beta stable  
> **Summary date:** 2026-05-20  
> **Status:** Validation complete — **partially validated**; alpha readiness planning next  
> **Related:** [Case 01](./cases/Case_01_Need2Code_Meta_Validation.md) · [Case 05](./cases/Case_05_Developer_Maintainer_Tool.md) · [Full Roadmap](./Need2Code_Version_Upgrade_Full_Roadmap.md) · [Alpha Readiness Checklist](./Need2Code_v0.3_beta_Alpha_Readiness_Checklist.md)

---

## 1. 当前阶段结论

Need2Code v0.3-beta 已完成两类关键验证：

- **Case 01：meta validation** — 验证 Need2Code 是否比 Direct AI 更能生成证据驱动 PRD / Cursor Prompt
- **Case 05：developer / maintainer scenario** — 验证 GitHub Issues → evidence board → PRD / Prompt 的场景迁移能力

### 总体结论

Need2Code 的核心价值 **部分成立**。

它在需要 **证据引用、风险披露、相关性控制和 patch_existing Cursor Prompt** 的场景中，明显优于直接问 AI。当前最强切入点 **不是** 泛用问卷工具，而是 **GitHub-first 的 developer / maintainer 需求验证工作流**。

| 维度 | 判断 |
|------|------|
| 多信号 PRD / Prompt 质量 | **部分成立** — Case 01 H4：4.0 vs 1.7；Case 05 H4：4.0 vs 1.9 |
| 场景迁移（meta → dev-tool） | **部分成立** — Case 05 双 repo GitHub 路径跑通 |
| 外部搜索 / URL 信号 | **辅助可用** — Tavily / Firecrawl 已补测，但有 SEO / 403 噪音 |
| 真实用户 / 付费验证 | **未验证** — 尚无 maintainer 访谈或 alpha 试用 |
| 生产化就绪 | **否** — 需 alpha 前 polish + 真实 maintainer 验证 |

**English summary:**

> Need2Code v0.3-beta is partially validated. Its strongest wedge is a GitHub-first workflow for developer / maintainer demand validation — not a generic survey tool. Multi-signal PRD and patch_existing prompts outperform Direct AI on evidence and execution quality. Real maintainer validation and production readiness remain open.

---

## 2. Case 01 Summary

| 字段 | 内容 |
|------|------|
| **测试主题** | Need2Code meta validation — 用 Need2Code 验证 Need2Code 自身 |
| **测试日期** | 2026-05-25 |
| **项目** | Need2Code 自身产品想法 |

### 输入信号

| 信号类型 | 结果 |
|----------|------|
| 问卷 | 1 条内部 QA 响应（链路验证，非外部样本） |
| Tavily 搜索 | **未执行** — Case 01 时未配置 `TAVILY_API_KEY` |
| Firecrawl URL | **未执行** — 未配置 `FIRECRAWL_API_KEY` |
| GitHub Issues | `plandex-ai/plandex` — 24 issues + 52 comments（adjacent AI coding tool 信号） |
| 替代方案 | 10 条 workaround（ChatGPT + Notion + Forms/Sheets + Manual Search 等） |
| 证据板 | demand_strength: **medium** |

### H4 分数

| 组 | 七维均分 |
|----|----------|
| Need2Code (A) | **4.0 / 5** |
| Direct AI (B) | **1.7 / 5** |

| 维度 | Need2Code | Direct AI |
|------|----------:|----------:|
| Evidence citation | 4 | 1 |
| Risk disclosure | 5 | 1 |
| MVP scope control | 3 | 2 |
| Relevance control | 4 | 1 |
| Dev executability | 4 | 2 |
| Hallucination control | 4 | 2 |
| Cursor friendliness | 4 | 3 |

### 主要优势

- 证据引用与风险披露明显优于 Direct AI
- 相关性控制（adjacent signal 隔离，如 Plandex 特有问题）
- `patch_existing` Cursor Prompt 基于真实代码库，可执行性更高
- 幻觉控制更好 — Direct AI PRD 零证据、虚构模型路径

### 主要限制

- 全流程耗时远高于 Direct AI（速度 tradeoff 未解决）
- Tavily / Firecrawl 在 Case 01 中 **未完整补测**
- PRD 仍有范围错位（部分已实现能力写 out-of-scope）
- 问卷链路仍影响 PRD 生成门槛（“Generate analysis first”）
- 仅 1 条内部问卷，不能支撑 demand 结论

### 结论

**H4 部分成立** — 在「需要证据追溯与风险披露的需求验证 PRD」场景下，Need2Code 明显更可靠；尚不能宣称全面碾压 Direct AI。

完整记录：[Case_01_Need2Code_Meta_Validation.md](./cases/Case_01_Need2Code_Meta_Validation.md)

---

## 3. Case 05 Summary

| 字段 | 内容 |
|------|------|
| **测试主题** | Developer / Maintainer Tool — GitHub Issues → Roadmap / PRD / Cursor Prompt |
| **测试日期** | 2026-05-25（含 multi-repo 聚合修复复测 2026-05-20） |
| **项目 ID** | `cmplah7lg0002hvw4j3pfj2mb` |

### GitHub 信号

| Repo | Records | 构成 |
|------|---------|------|
| `jesseduffield/lazygit` | **70** | 21 issue bodies + 49 comments |
| `usebruno/bruno` | **77** | 24 issue bodies + 53 comments |
| **合计** | **147 GitHub records across 2 repos** | 非 issues 计数 |

### Tavily / Firecrawl 辅助验证

| Provider | 结论 |
|----------|------|
| **Tavily** | 成功返回 maintainer triage / roadmap / feature overload 相关来源（article、Reddit、ResearchGate 等）；与 lazygit / Bruno workflow friction **部分一致**；存在 LinkedIn / Medium / marketing SEO 噪音；**辅助 corroboration**，不应压过 GitHub 主信号 |
| **Firecrawl** | 部分 URL 正文抽取成功（ResearchGate、ideaplan.io、github/roadmap）；YouTube **403**；Stack Overflow **站点不支持**；**有限辅助**，不宜主导 PRD |

### Multi-repo aggregation 修复

- 新增 `github-aggregation.ts` — 读取全部 GitHub EvidenceSource，每 repo 独立 analysis
- 修复 PRD 误写「147 issues (usebruno/bruno)」→ 正确 per-repo attribution
- 提炼 cross-repo common patterns（feature clustering、workflow friction、switching signal）
- lazygit / Bruno 均为 **`direct_support`**
- Prompt 版本：`mvp-v0.3-beta-case05-multi-repo`

### PRD / Prompt 收窄

- PRD 声明 **incremental scope**，非 greenfield Maintainer Tool
- Must-Have 不含新建 Maintainer Tab / OAuth / 大量新 Prisma 模型
- Cursor Prompt：`development_mode: patch_existing` · `Do NOT rebuild the app`
- 证据板 demand_strength: **high**

### H4（Case 05）

| 组 | 七维均分 |
|----|----------|
| Need2Code | **4.0 / 5** |
| Direct AI | **1.9 / 5** |

### 结论

**部分通过** — GitHub-first path validated across two dev-tool repos with supplemental external corroboration; real maintainer validation remains open.

完整记录：[Case_05_Developer_Maintainer_Tool.md](./cases/Case_05_Developer_Maintainer_Tool.md)（§19、§23）

---

## 4. Strongest Wedge

### 当前最强 wedge

```text
GitHub Issues
  → AI triage / pain analysis
  → Evidence Board (multi-repo aggregation)
  → Roadmap / PRD
  → patch_existing Cursor Prompt
```

### 为什么比泛「问卷需求验证」更强

| 原因 | 说明 |
|------|------|
| **数据源更容易获得** | 公开 GitHub repo 无需招募受访者 |
| **真实行为痕迹** | Issues / comments 是用户真实反馈，不是 hypotheticals |
| **Maintainer 有明确整理成本** | manual triage、labels、Projects、copy-paste workaround 是已验证 pain |
| **输出直接进入开发工作流** | PRD + patch_existing Prompt 可粘贴到 Cursor / Claude Code |
| **Need2Code 差异化更明显** | Direct AI 难以做多 repo 归因、cross-repo pattern、relevance 隔离 |
| **Case 05 已验证迁移** | 147 records / 2 repos + cross-repo patterns + incremental PRD |

问卷链路仍可用，但在 Case 01 / Case 05 中 **不是最强信号来源**。Alpha 阶段应优先面向 **GitHub-heavy maintainer / dev-tool** 用户，而非泛 indie hacker 问卷场景。

---

## 5. What Is Still Unvalidated

| # | 未验证项 | 说明 |
|---|----------|------|
| 1 | **真实 maintainer 付费意愿** | 无访谈、无支付行为、无 LOI |
| 2 | **多用户真实使用** | 仅开发者自测 + 等价 API 链路 |
| 3 | **长期留存** | 无 repeat usage 数据 |
| 4 | **非 GitHub 场景泛化** | Case 01 偏 meta；Case 05 偏 dev-tool；Consumer / B2B 非 GitHub 场景未测 |
| 5 | **搜索 / URL 信号稳定性** | Tavily SEO 噪音；Firecrawl 站点限制；跨行业稳定性未知 |
| 6 | **生产环境稳定性** | SQLite 本地 dev；无 load / uptime 验证 |
| 7 | **PostgreSQL / 部署 / 权限安全** | 未迁移；无 HTTPS 生产配置；无 RBAC / team |
| 8 | **假设生成质量** | Case 05 假设仍偏通用模板 |
| 9 | **速度 vs Direct AI** | 全流程耗时仍高于单次 ChatGPT 对话 |

---

## 6. Recommended Next Step

下一步 **不是** v0.3-full 或 v0.4，而是：

```text
1. Alpha 前小修（见 Alpha Readiness Checklist）
2. 3–5 位真实 maintainer 访谈 / 试用
3. 根据反馈决定是否进入生产化评估
```

### Alpha 前小修（P0 优先）

- 假设生成模板对齐 GitHub / maintainer case
- 证据板 `recommended_next_steps` 措辞 polish
- README 补充 Prisma Windows EPERM 说明
- 确认 GitHub import rate limit / 重复导入 / 无问卷 PRD 生成 / patch_existing 一致性

### Maintainer alpha 试用建议

- 目标用户：维护 1–3 个活跃 OSS dev-tool repo 的 maintainer
- 试用路径：导入自家 repo → 证据板 → PRD → 用 Prompt 完成一次真实小任务
- 收集：是否愿意继续使用？是否愿意为更完整版本付费或预约深度试用？

---

## 7. Decision Gate

进入 **productionization（生产化评估）** 需满足 **全部** 以下条件：

| # | 条件 |
|---|------|
| 1 | 至少 **3 个真实 maintainer** 跑通 GitHub import → evidence board → PRD / Prompt |
| 2 | 至少 **1–2 个用户** 明确表示愿意 **继续使用** |
| 3 | 至少 **1 个用户** 愿意为更完整版本 **付费或预约深度试用** |
| 4 | PRD / Prompt 被 **真实用于一次开发任务**（非自测脚本） |
| 5 | **没有新的 P0 阻塞问题**（import 失败、PRD 生成崩溃、错误归因回归等） |

若未满足，保持 **v0.3-beta stable + alpha polish**，暂缓：

- PostgreSQL migration
- Production deployment
- Payment / quota
- v0.4 interview module
- v0.3-full multi-provider
- Landing page / WeChat mini program

---

## 附录：验证时间线

| 日期 | 里程碑 |
|------|--------|
| 2026-05-25 | Case 01 实测 + H4 对照（4.0 vs 1.7） |
| 2026-05-20 | Case 01 GitHub relevance polish |
| 2026-05-25 | Case 05 lazygit 导入 + H4（4.0 vs 1.9） |
| 2026-05-25 | Case 05 第二 repo（Bruno）交叉验证 |
| 2026-05-20 | Multi-repo aggregation + Tavily / Firecrawl 最终验证 |
| 2026-05-20 | v0.3-beta validation summary + alpha readiness planning |

---

## 相关文档

| 文档 | 用途 |
|------|------|
| [Case_01_Need2Code_Meta_Validation.md](./cases/Case_01_Need2Code_Meta_Validation.md) | Meta validation 完整记录 |
| [Case_05_Developer_Maintainer_Tool.md](./cases/Case_05_Developer_Maintainer_Tool.md) | Maintainer scenario 完整记录 |
| [Need2Code_v0.3_beta_Alpha_Readiness_Checklist.md](./Need2Code_v0.3_beta_Alpha_Readiness_Checklist.md) | Alpha 前稳定化 checklist |
| [Need2Code_Version_Upgrade_Full_Roadmap.md](./Need2Code_Version_Upgrade_Full_Roadmap.md) | 完整版本路线图 |
