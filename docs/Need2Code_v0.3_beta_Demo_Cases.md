# Need2Code v0.3-beta 预置 Demo 案例

> **用途：** 真实案例测试阶段的 5 个待测产品方向。  
> 每个案例给出初始想法、推荐关键词、GitHub/搜索方向、验证重点与预期观察。  
> 测试时请复制 [Case Test Template](./Need2Code_v0.3_beta_Case_Test_Template.md) 或使用独立案例记录（Case 01 / Case 05 已提供完整模板）。

**建议测试顺序：** Case 1 ✅ → Case 5 ✅（部分通过；H4 已完成）→ Case 2–4 按兴趣 · 第二 repo / Tavily 待补

---

## Case 01 H4 结论摘要（已完成）

Case 01 meta validation + H4 对照实验（Need2Code vs Direct AI）已完成：

| 维度 | Need2Code | Direct AI |
|------|----------:|----------:|
| 七维均分 | **4.0** | **1.7** |

**结论：** Need2Code 在证据引用、风险披露、相关性控制和 patch_existing Cursor Prompt 可执行性方面 **明显优于** 直接问 AI。**H4 部分成立**；速度与 Tavily/Firecrawl 外部信号完整性仍为开放问题。

完整记录：[cases/Case_01_Need2Code_Meta_Validation.md](./cases/Case_01_Need2Code_Meta_Validation.md)

**为什么 Case 05 是下一优先级：** 当前 Need2Code 最成熟的自动信号能力是 **GitHub Issues + 替代方案 + patch_existing Prompt**，因此第二个案例应优先验证 **开发者 / maintainer 工具场景**，而不是 AI 简历等 GitHub 信号较弱的泛产品验证。

Case 05 记录模板：[cases/Case_05_Developer_Maintainer_Tool.md](./cases/Case_05_Developer_Maintainer_Tool.md)

---

## Case 1：Need2Code 自己（meta 案例）✅ 已完成

> **状态：** Case 01 主流程 + P0 复测 + Prompt polish + H4 对照已完成（2026-05-25）  
> **记录：** [Case_01_Need2Code_Meta_Validation.md](./cases/Case_01_Need2Code_Meta_Validation.md)

### 初始产品想法

**Need2Code / 问需 Code** — 面向 Vibe Coding 玩家和独立开发者的 AI 多信号需求验证工作台。在写代码之前，用问卷、市场搜索、URL 正文、GitHub 反馈和替代方案信号，判断一个产品想法是否值得做，并输出 MVP、PRD 和 Cursor Prompt。

**要验证的核心问题：** 开发者是否真的需要「验证先于编码」的工具，而不是直接让 AI 写 PRD？

### 推荐搜索关键词

- `AI product validation tool`
- `validate startup idea before building`
- `demand validation indie hacker`
- `Vibe Coding PRD generator`
- `问卷 需求验证 独立开发者`（中文 Tavily 结果可能较少，可中英混合）

### 推荐 GitHub repo 或搜索方向

| 方向 | 示例 |
|------|------|
| 竞品 / 邻近开源 | 搜索 `product discovery`, `customer development`, `lean startup` 相关 repo |
| Issues 关键词 | `feature request validation`, `survey`, `PRD`, `MVP scope` |
| 社区讨论 URL | Indie Hackers、Reddit r/SideProject、V2EX 创业版相关帖（通过 Tavily 搜到后抽取） |

**示例 repo（需测试时确认是否仍有活跃 issues）：**

- 与表单/调研工具相关的开源项目（如 form builder、user research tooling）
- Cursor / AI coding 生态周边工具的 GitHub Discussions / Issues

### 推荐验证重点

1. **搜索需求** 是否显示有人在找「验证想法 / PRD / MVP」类工具？
2. **URL 抽取** 竞品页是营销话术还是真实用户吐槽？
3. **替代方案** 用户是否用 Notion + ChatGPT + Google Forms 拼凑流程？
4. **问卷** 若发给 5–10 位开发者，他们是否认为「多信号证据板」比单问卷更有价值？

### 预期观察结果

| 信号 | 预期 |
|------|------|
| 搜索需求 | 中等 — 有「idea validation」搜索，但可能偏泛 |
| URL 抽取 | 竞品多、差异化需从「多信号 + 证据板 + Prompt 输出」提炼 |
| GitHub | 开发者工具类 repo 的 feature request 可能相关 |
| 替代方案 | 强 — 用户已有 ChatGPT + 表单 + 表格 workaround |
| 证据板结论 | 需求真实但 niche；MVP 应聚焦「最小多信号链路」而非全功能 |
| PRD 质量 | 若跑完全流程，PRD 应能明确 **不做** 支付、团队协作等 |

---

## Case 2：AI 简历优化工具

### 初始产品想法

一款面向 **应届生与转岗者** 的 AI 简历优化工具：上传 PDF/Word 简历 + 目标 JD，输出 tailored 简历要点、ATS 友好改写和模拟面试问题。区别于通用 ChatGPT，强调 **结构化输出 + 行业模板 + 一键导出**。

### 推荐搜索关键词

- `AI resume optimizer`
- `ATS friendly resume tool`
- `resume tailoring job description`
- `AI 简历优化`
- `resume builder AI 2025`

### 推荐 GitHub repo 或搜索方向

| 方向 | 示例 |
|------|------|
| 开源简历工具 | GitHub 搜 `resume builder`, `cv generator`, `ATS resume` |
| Issues 主题 | `PDF parse`, `job description match`, `OpenAI resume` |
| URL 抽取目标 | Product Hunt 上 resume AI 产品页、Reddit r/resumes 讨论帖 |

**示例搜索：** `github resume parser openai issues`

### 推荐验证重点

1. 搜索需求是否 **饱和**（红海）？
2. URL 抽取能否区分「用户抱怨 ATS」vs「产品营销」？
3. 替代方案：用户是否直接用 ChatGPT + 手工改 Word？
4. 问卷：目标用户愿否为「JD 匹配度报告」付费？（即使 v0.3 不做付费测试，也可在问卷中问意愿）

### 预期观察结果

| 信号 | 预期 |
|------|------|
| 搜索需求 | 高 — 关键词竞争激烈 |
| 替代方案 | 强 — ChatGPT + 模板网站 |
| GitHub | 可能有 parser/formatter 开源，差异化难 |
| 证据板 | 需求真实但 **值得做需看细分**（如垂直行业 JD 匹配） |
| PRD | 应建议极小 MVP：单 JD 输入 + 3 条改写建议，而非全功能编辑器 |

---

## Case 3：本地商家私域跟进工具

### 初始产品想法

面向 **中小实体店 / 餐饮 / 美容** 老板的轻量私域工具：微信/WhatsApp 客户标签、到店提醒、简单跟进话术模板、生日/复购提醒。不做完整 CRM，只做「老板 5 分钟能上手」的跟进助手。

### 推荐搜索关键词

- `small business CRM WeChat`
- `local shop customer follow up`
- `私域 运营 小商家`
- `restaurant customer retention tool`
- `WhatsApp business follow up template`

### 推荐 GitHub repo 或搜索方向

| 方向 | 示例 |
|------|------|
| 开源 CRM / 私域 | 搜 `wechat CRM`, `small business CRM`（可能较少优质开源） |
| 行业论坛 URL | 小红书/知乎无法专用抓取 — 用 Tavily 找 **可公开访问** 的论坛帖、博客 |
| 竞品页 | 有赞、微盟、简道云等私域相关 **公开介绍页**（抽取时注意营销 bias） |

### 推荐验证重点

1. 目标用户是否 **会在网上搜索** 这类工具？（ToB 本地商家搜索行为可能弱）
2. 替代方案：Excel + 微信群 + 老板手工记？
3. 问卷更适合此案例 — 若无法触达真实商家，需在记录中标注 **样本偏差**
4. 证据板可能 **搜索信号弱、替代方案强**

### 预期观察结果

| 信号 | 预期 |
|------|------|
| 搜索需求 | 中低 — 中文私域词可能有内容，但未必等于小老板主动搜 |
| URL 抽取 | 多营销/ SaaS 宣传，需人工甄别 |
| GitHub | 可能弱相关 |
| 证据板 | 需问卷补证；否则「值得做」结论不可靠 |
| 教训 | 演示 Need2Code 对 **非开发者、低线上搜索用户** 的局限 |

---

## Case 4：Chrome 插件 / 浏览器工具

### 初始产品想法

一款 **浏览器扩展**：在阅读 Product Hunt / Hacker News / GitHub Trending 时，一键把产品想法存入 Need2Code 式验证队列，并自动附带页面摘要和来源 URL，方便后续做需求验证。（也可换成：标签页管理、阅读模式、价格追踪等具体插件想法做对比测试。）

**本案例默认插件想法：** 「看到创业点子 → 一键加入验证 backlog + AI 初步评分」

### 推荐搜索关键词

- `Chrome extension idea validation`
- `browser extension save product ideas`
- `Product Hunt chrome extension`
- `indie hacker browser tool`
- `Chrome 插件 需求验证`

### 推荐 GitHub repo 或搜索方向

| 方向 | 示例 |
|------|------|
| 浏览器扩展模板 | `chrome-extension-boilerplate`, `plasmo` 相关 repo 的 issues |
| 类似产品 | GitHub 搜 `tab manager extension`, `read later extension` |
| URL | Chrome Web Store 公开 listing 页（抽取评论若可访问） |

### 推荐验证重点

1. 搜索需求：插件类 **长尾词** 是否有稳定搜索？
2. GitHub：扩展生态 issue 是否暴露「用户愿付费/愿安装」类反馈？
3. 替代方案：Notion Web Clipper + 书签 + ChatGPT？
4. MVP 边界：只做 Chrome + 单页 save，不做全平台 sync

### 预期观察结果

| 信号 | 预期 |
|------|------|
| 搜索需求 | 中 — 细分词有，总量不大 |
| GitHub | 中 — 开发者工具 repo 反馈较 relevant |
| 替代方案 | 中强 |
| 证据板 | 适合练 **多信号合并**；结论可能「有趣但需验证安装意愿」 |
| PRD | 应强调 Manifest V3、权限最小化、隐私说明 |

---

## Case 05 H4 结论摘要（已完成）

Case 05 developer/maintainer tool validation + H4 对照实验（Need2Code vs Direct AI）已完成：

| 维度 | Need2Code | Direct AI |
|------|----------:|----------:|
| 七维均分 | **4.0** | **1.9** |

**结论：** 在 GitHub-heavy maintainer 场景下，Need2Code 在证据引用（lazygit #5632/#5626）、风险披露、patch_existing Cursor Prompt 可执行性方面 **明显优于** 直接问 AI。**H4 部分成立**；PRD relevance 冲突、单 repo 偏差、Tavily/第二 repo 仍为 open 项，Case 05 整体 **部分通过**。

完整记录：[cases/Case_05_Developer_Maintainer_Tool.md](./cases/Case_05_Developer_Maintainer_Tool.md) · B 组全文：[Case_05_H4_B_Group_DeepSeek.md](./cases/Case_05_H4_B_Group_DeepSeek.md)

---

## Case 5：开发者工具 / 开源项目辅助工具 ✅ 部分通过

> **状态：** 🟢 实测 + H4 对照完成（2026-05-25）— 结论 **部分通过**  
> **记录：** [Case_05_Developer_Maintainer_Tool.md](./cases/Case_05_Developer_Maintainer_Tool.md)  
> **Repo：** `jesseduffield/lazygit` · 70 条 issue/comment · 七维均分 **4.0 vs 1.9**（Need2Code vs Direct AI）

### 初始产品想法

面向 **维护开源 repo 的开发者** 的工具：自动汇总新 Issues/Discussions 的主题聚类、识别重复 feature request、生成「需求优先级 + 贡献者友好回复草稿」。类似「开源 maintainer 的需求验证 Copilot」。

### 推荐搜索关键词

- `open source maintainer burnout`
- `GitHub issue triage tool`
- `feature request clustering`
- `开源 维护 issue 管理`
- `OSS maintainer productivity`

### 推荐 GitHub repo 或搜索方向

| 方向 | 示例 |
|------|------|
| **直接导入** | 选活跃的中型 OSS：`vercel/next.js`, `tailwindlabs/tailwindcss`, `prisma/prisma`（选 issues 多、讨论真实的） |
| Meta | 导入 **Need2Code 自身未来 repo**（若已公开） |
| 搜索 | Tavily 找 maintainer 抱怨 triage 负担的博客、HN 帖 |

**注意：** 大型 monorepo issues 噪音大，建议选 **100–5k stars** 量级、issues 语义清晰的 repo。

### 推荐验证重点

1. GitHub Issues 信号应 **最强** — 本案例专测 v0.3-beta GitHub 链路
2. 替代方案：GitHub Projects + Labels + 手工；或 ZenHub 等
3. 搜索需求 + GitHub 交叉验证「triage  pain」是否普遍
4. 问卷可发给 maintainer 社区（若样本可得）

### 预期观察结果

| 信号 | 预期 |
|------|------|
| GitHub Issues | 强 — 大量 feature request / pain |
| 搜索需求 | 中 |
| URL 抽取 | 博客/HN 讨论 maintainer 负担 |
| 替代方案 | 强 — 现有 GitHub 原生功能 + 第三方 |
| 证据板 | 需求 **真实**；差异化在于 AI 聚类 + 与 Need2Code 验证方法论结合 |
| PRD | MVP 应仅为「单 repo issue 导入 + 主题聚类 + Top 5 需求摘要」 |

---

## 测试执行 checklist

对每个案例：

- [ ] 创建 Need2Code 项目，填写概览
- [ ] 生成假设 + 问卷（可选发布）
- [ ] 市场信号发现：搜索 → 搜索需求分析
- [ ] 抽取 2–3 个 URL
- [ ] 导入 1 个 GitHub repo
- [ ] 提取替代方案
- [ ] 查看证据板 + AI 综合判断
- [ ] 生成 PRD + Prompt
- [ ] 填写 [Case Test Template](./Need2Code_v0.3_beta_Case_Test_Template.md)
- [ ] 对照 [QA Checklist](./Need2Code_v0.3_beta_QA_Checklist.md)

---

## 案例对比维度（全部完成后填写）

| 案例 | 搜索信号 | GitHub 信号 | 替代方案 | 最适合 Need2Code？ | 主要教训 |
|------|----------|-------------|----------|-------------------|----------|
| 1 Need2Code | | | | | |
| 2 AI 简历 | | | | | |
| 3 本地商家 | | | | | |
| 4 Chrome 插件 | | | | | |
| 5 开发者工具 | | | | | |

**汇总问题（5 案测完后回答）：**

1. 哪类产品的 **自动发现链路** 最有效？
2. 哪类产品 **必须依赖问卷** 才能下结论？
3. PRD / Prompt 相对「直接问 AI」的整体优势是否成立？
4. 是否应优先做 v0.4 访谈，还是先 productionize v0.3-beta？
