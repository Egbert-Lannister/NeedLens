# Case 01：Need2Code 自身需求验证（Meta Validation）

> **案例编号：** Case-01  
> **案例主题：** 用 Need2Code 验证 Need2Code 自己  
> **Need2Code 版本：** v0.3-beta stable  
> **状态：** 🟢 Case 01 主流程 + P0 复测 + H4 对照已完成（2026-05-25）；Tavily / Firecrawl 搜索与 URL 链路仍待配置后补测  
> **关联文档：** [Demo Cases](../Need2Code_v0.3_beta_Demo_Cases.md) · [QA Checklist](../Need2Code_v0.3_beta_QA_Checklist.md) · [User Guide](../Need2Code_v0.3_beta_User_Guide.md)

---

## 案例基本信息

| 字段 | 内容 |
|------|------|
| **案例编号** | Case-01 |
| **案例名称** | Need2Code Meta Validation |
| **测试日期** | 2026-05-25 |
| **测试人** | Codex（本地 UI 真实操作） |
| **Need2Code 版本** | v0.3-beta stable |
| **测试环境** | 本地 ☑ / staging ☐ / 其他：___ |
| **AI Provider** | DeepSeek ☑ / OpenAI ☐ / Mock ☐ |
| **已配置 API** | Tavily ☐ · Firecrawl ☐ · GitHub Token ☐（GitHub 匿名导入可用） |

---

## 1. 产品想法

**一句话描述：**

> Need2Code 是一个给 Vibe Coding 玩家使用的 AI 多信号需求验证工作台。用户输入一个产品想法后，系统自动生成调研问卷，发现公开市场信号，分析评论、搜索需求、GitHub Issues 和替代方案，最终生成 MVP、PRD 和 Cursor / Claude Code Prompt。

**详细描述（问题、场景、价值主张）：**

> **问题：** 很多人现在可以用 AI 快速写代码，但不知道自己做的东西有没有真实需求，也不知道如何把调研反馈转成开发需求。  
> **场景：** 独立开发者 / Vibe Coding 玩家在「有一个想法」和「打开 Cursor 开写」之间缺少结构化验证步骤。  
> **价值主张：** 不是问卷工具，也不是 PRD 生成器——而是 **多信号证据 → 综合判断 → 可执行开发 brief** 的工作台。  
> **差异化：** 自动发现市场信号（搜索 / URL / GitHub / 替代方案）+ 证据板 + 多信号 PRD/Prompt，而非单次 ChatGPT 对话。

---

## 2. 目标用户

| 维度 | 描述 |
|------|------|
| **主要用户群** | Vibe Coding 玩家；独立开发者；产品副业人群；小型外包团队；早期创业者；AI 编程社群用户 |
| **使用场景** | 有一个 SaaS / 工具 / 插件想法，准备用 Cursor / Claude Code 开写之前，想先验证需求是否真实、第一版该做什么 |
| **当前行为 / 痛点** | 直接让 AI 写 PRD 和代码 → 做出没人要的产品；或用手工方式（ChatGPT + 问卷 + Excel + Notion + Google 搜索）拼凑验证，流程散、证据不可追溯 |

---

## 3. 核心问题

> **很多人现在可以用 AI 快速写代码，但不知道自己做的东西有没有真实需求，也不知道如何把调研反馈转成开发需求。**

本案例要验证的不只是「Need2Code 有没有市场」，还包括：

1. **Need2Code 作为工具**，能否在自己的产品想法上跑通 v0.3-beta 全流程？
2. **多信号证据板** 的结论，是否比「直接问 AI 写 Need2Code 的 PRD」更可信、更可执行？
3. **第一版 MVP 边界** 是否应聚焦「证据板 → PRD → Cursor Prompt」，而非问卷生成？

---

## 4. 要验证的假设

| # | 假设 | 验证方法 | 结果（成立 / 不成立 / 待定） |
|---|------|----------|-------------------------------|
| **H1** | Vibe Coding 玩家确实会因为缺少需求验证而做出没人要的产品 | 搜索需求分析 + URL 抽取（失败复盘 / 吐槽帖）+ 可选问卷 | 待定：仅 1 条内部问卷响应；搜索与 URL 抽取被 API 配置阻塞 |
| **H2** | 他们现在通常用 ChatGPT、问卷、Excel、Notion、手动搜索等方式凑合验证 | 替代方案识别 + URL 正文 + GitHub Issues 中的 workaround 描述 | 部分成立：系统识别到 ChatGPT + Notion + Forms/Sheets + Manual Search，但其中部分来自项目输入而非独立发现 |
| **H3** | 他们愿意使用一个能自动发现市场信号并生成 PRD / Prompt 的工具 | 搜索需求强度 + URL 竞品讨论 + 问卷（若发布）| 待定：内部响应表示 likely to pay，尚无外部样本或直接市场信号 |
| **H4** | 多信号生成的 PRD 比直接让 AI 写 PRD 更可靠 | 对比实验：Need2Code 多信号 PRD vs 同提示词直接问 AI（见 §20）| **部分成立**（2026-05-25）：Need2Code 七维均分 4.0 vs Direct AI 1.7；证据/风险/相关性明显更优，但 A 组 PRD 仍有范围错位 |
| **H5** | 第一版最有价值的不是问卷生成，而是「证据板 → PRD → Cursor Prompt」 | 证据板综合判断 + 生成的 MVP/PRD 优先级 + Prompt 可执行性 | 部分成立：证据板能收敛到核心价值，但 PRD 仍依赖先有问卷分析，Prompt 需大量人工校正 |

---

## 5. 推荐搜索关键词

### 5.1 中文关键词（建议分批搜索，每批 3–5 个）

| 优先级 | 关键词 |
|--------|--------|
| P0 | vibe coding 需求验证 |
| P0 | AI 编程 产品需求 |
| P0 | 独立开发者 产品验证 |
| P1 | 如何验证产品想法 |
| P1 | MVP 需求验证 |
| P1 | Cursor 做产品 |
| P1 | Claude Code 做产品 |
| P2 | AI 写代码 没人用 |
| P2 | 产品调研转 PRD |
| P2 | 问卷分析转 PRD |

### 5.2 英文关键词（建议分批搜索）

| 优先级 | 关键词 |
|--------|--------|
| P0 | vibe coding product validation |
| P0 | AI coding product validation |
| P0 | validate startup idea before coding |
| P1 | MVP validation tool |
| P1 | product research to PRD |
| P1 | user feedback to product requirements |
| P2 | AI product manager tool |
| P2 | Cursor product development workflow |
| P2 | Claude Code PRD prompt |
| P2 | indie hacker validate idea |

### 5.3 搜索批次建议

| 批次 | 关键词组合 | 目的 |
|------|------------|------|
| Batch A | `vibe coding product validation` + `AI coding product validation` + `validate startup idea before coding` | 验证核心英文需求是否存在 |
| Batch B | `vibe coding 需求验证` + `独立开发者 产品验证` + `如何验证产品想法` | 验证中文讨论与场景 |
| Batch C | `MVP validation tool` + `product research to PRD` + `AI product manager tool` | 竞品 / 邻近产品线索 |
| Batch D | `Cursor 做产品` + `Claude Code 做产品` + `AI 写代码 没人用` | Vibe Coding 社群痛点 |
| Batch E | `indie hacker validate idea` + `问卷分析转 PRD` + `user feedback to product requirements` | 工作流与替代路径 |

---

## 6. 推荐搜索方向

跑 Tavily 搜索时，优先勾选以下 **类型** 的候选来源（而非只看标题）：

| 方向 | 说明 | 期望从来源中获得什么 |
|------|------|----------------------|
| Vibe Coding 讨论文章 | 博客、Medium、Dev.to、少数派等 | 「先验证再编码」是否被反复提及 |
| 独立开发者失败复盘 | Indie Hackers、即刻/V2EX 公开帖、个人博客 | H1：做出没人要的产品 |
| AI 编程工具使用心得 | Cursor / Claude Code / Copilot 工作流分享 | 用户是否卡在「不知道做什么」 |
| 产品验证方法论 | Lean Startup、Mom Test、JTBD 类文章 | 方法论需求 vs 工具需求 |
| MVP validation 工具 | 竞品介绍、对比文、Product Hunt | 市场是否已有同类、差异化在哪 |
| 用户反馈 → PRD 工具 | PM 工具、research synthesis 类产品页 | 邻近赛道与定位 |
| Product Hunt idea validation 产品 | PH listing、review | 营销话术 vs 用户评论（抽取后区分） |
| Reddit / HN / GitHub 讨论 | r/SideProject、r/Entrepreneur、HN Ask、GitHub Discussions 链接 | 真实开发者语气 vs 软文 |

**勾选原则：** 每批次至少选 **3–5 个** 来源再跑搜索需求分析；优先选 **讨论帖 / 复盘 / 对比文**，少选纯 SEO  landing page。

---

## 7. 推荐 GitHub / 开源方向

导入 GitHub Issues 时，按以下方向 **选 1–2 个 repo** 做深度信号（测试时确认 repo 仍有 open issues）：

### 7.1 主题方向

| 主题 | 搜索 / 筛选方式 | 观察重点 |
|------|-----------------|----------|
| AI coding agents | GitHub 搜 `cursor agent`, `coding agent`, `AI developer tool` | 用户要的是 agent 还是 validation？ |
| Cursor workflow tools | 与 Cursor 集成、rules、workflow 相关 repo | feature request 是否涉及需求/PRD |
| PRD generator | `PRD generator`, `product requirements AI` | 直接竞品信号 |
| Product requirements generator | 同上 | 功能边界、用户抱怨 |
| Survey analysis tools | `survey analysis`, `form response AI` | 问卷链路是否被单独需求 |
| Feedback analysis tools | `feedback analysis`, `user feedback AI` | 与公开痛点模块重叠度 |
| User research tools | `user research`, `UX research tool` | 是否偏设计师而非开发者 |
| Issue-to-roadmap tools | `issue triage`, `roadmap from issues`, `maintainer` | Case 5 邻近，可看 maintainer 痛点 |

### 7.2 候选 repo 类型（测试当日自行确认 URL）

> ⚠️ 以下仅为 **方向示例**，导入前请打开 repo 确认 issues 活跃、与主题相关。

| 类型 | 示例方向（需自行选定具体 repo） |
|------|----------------------------------|
| 表单 / 调研 | 开源 form builder、survey tooling |
| AI + 文档 | AI markdown / spec / docs generators |
| 开发者生产力 | 与 indie hacker / side project 相关的 OSS |
| Cursor 生态 | Cursor rules、prompt 模板类 repo 的 Issues |

**导入建议：**

- 第一次导入：选 **PRD / product requirements / validation** 主题 repo
- 可选第二次：选 **Cursor workflow / AI coding** 主题 repo，对比信号差异
- 记录 `comments_imported` / `skipped`；二次导入同一 repo 验证去重

---

## 8. 推荐抽取 URL 类型

Firecrawl 抽取时，从 Tavily 候选来源中优先选以下 URL **类型**（每类至少 1 个，共 3–6 个）：

| 类型 | 示例 | 抽取后重点看什么 |
|------|------|------------------|
| 竞品 / 邻近产品官网 | idea validation、PM AI、survey AI 类产品页 | 营销话术 vs 真实 use case |
| Product Hunt / 产品聚合页 | PH 上 validation / indie / AI PM 类产品 | 用户评论（若有）|
| 社区讨论帖 | Reddit、HN、Indie Hackers 公开帖 | 第一人称痛点、失败故事 |
| 方法论长文 | 「如何验证创业想法」「Vibe Coding 工作流」| 是否强调验证步骤 |
| 失败复盘 | 「我做了个没人用的 SaaS」类文章 | 支撑 H1 |
| 工具对比文 | ChatGPT vs 专用工具、Notion vs PRD 工具 | 支撑 H2、H3 |

**不建议优先抽取：** 纯导航页、无正文列表页、需登录的论坛页（Firecrawl 可能失败）。

---

## 9. 需要观察的证据信号

跑完全流程后，重点观察以下信号 **是否出现、强度如何、是否互相印证或冲突**：

| 信号类型 | 对应假设 | 观察问题 |
|----------|----------|----------|
| **搜索需求** | H1, H3 | 是否有人在搜 validation / PRD / MVP 工具？需求强度是否被高估？ |
| **URL 正文抽取** | H1, H3 | 讨论里是「验证需求」还是「快速出活」？营销页占比多少？ |
| **GitHub Issues** | H2, H3, H5 | 开发者是否在要 PRD/validation 功能，还是更要 coding agent？ |
| **替代方案** | H2 | 是否识别出 ChatGPT + Notion + Forms + Excel 组合？ |
| **问卷**（可选）| H3, H5 | 若发布，回收者是否认为证据板比单问卷更有价值？ |
| **证据板综合** | H4, H5 | 多信号合并后，结论是否指向「缩小 MVP」？ |
| **PRD** | H4, H5 | 是否明确第一版范围？是否引用实际信号？ |
| **Cursor Prompt** | H4, H5 | 能否直接开干？是否比裸 PRD 更可执行？ |

### 9.1 预期信号（仅供参考，**非测试结果**）

| 信号 | _hypothesis_（跑完后用实际结果替换） |
|------|--------------------------------------|
| 搜索需求 | 可能有中等「idea validation」搜索，但词可能偏泛 |
| URL 抽取 | 竞品多；需从多信号 + 证据板 + Prompt 提炼差异化 |
| GitHub | 开发者工具类 feature request 可能部分相关 |
| 替代方案 | 可能较强——用户已有 ChatGPT + 表单 + 表格 workaround |
| 证据板 | 需求可能真实但 niche；MVP 应聚焦最小多信号链路 |
| PRD | 理想情况下应明确 **不做** 支付、团队协作等 |

---

## 10. 测试记录表（2026-05-25 本地实测）

> 本节记录本次 UI 真实操作结果。未执行的步骤均明确标为阻塞或待补测，不以推测替代结果。

### 10.1 问卷信号

| 字段 | 记录 |
|------|------|
| 是否发布 H5 | 是 ☑ / 否 ☐；公开链接成功打开并可提交 |
| 回收样本量 | 1（内部 QA 自填，不视为外部市场样本） |
| 关键题目与回答摘要 | Indie developer / solo founder；过去 6 个月考虑 3-5 个想法；多数项目会在缺少验证时开工；当前验证满意度 2/5；最希望得到公开信号、证据板、自动 PRD |
| AI 分析报告要点 | 正确识别仅有 1 条内部响应和极高偏差风险；结论为 `Wait`，建议收集 30-50 条外部响应后再决策 |
| MVP 优先级 Top 3 | 1. Automated public market signals · 2. Visual evidence board · 3. Auto-generated MVP PRD |
| 信号强度自评 | 低：仅用于链路验证，不能用于需求结论 |
| 备注 | 自填回答明确声明为 internal QA self-response；该步骤用于解锁后续分析 / PRD / Prompt 验证 |

### 10.2 搜索需求信号

| 字段 | 记录 |
|------|------|
| 使用关键词（批次） | 系统生成示例：`vibe coding 需求验证`、`AI coding 需求验证`、`vibe coding evidence board`、`vibe coding MVP PRD`、`ChatGPT 需求验证`、`Google Forms 需求验证` |
| Tavily 候选来源数 | 0（未执行搜索） |
| 选中来源数 | 0 |
| 搜索意图摘要 | 无输出 |
| 需求强度（系统输出） | 无输出 |
| 内容 / SEO 机会 | 无输出 |
| 是否写入证据板 | 是 ☐ / 否 ☑ |
| 信号可信度自评 | 低（无实际搜索数据） |
| 备注 | UI 明确提示未配置 `TAVILY_API_KEY`，搜索按钮不可完成；提示清晰，需配置后补测 |

### 10.3 URL 抽取信号

| 字段 | 记录 |
|------|------|
| 抽取 URL 列表 | 无 |
| 成功 / 跳过 / 失败数 | 0 / 0 / 0（未执行） |
| 自动公开痛点分析 | 成功 ☐ / 失败 ☐ / 未执行 ☑ |
| 主要痛点摘要 | 无输出 |
| 营销内容 vs 用户反馈区分 | 未评估 |
| 证据板「URL 正文抽取」是否有内容 | 是 ☐ / 否 ☑ |
| 备注 | UI 明确提示未配置 `FIRECRAWL_API_KEY`；URL 正文抽取链路需配置后补测 |

### 10.4 GitHub Issues 信号

| 字段 | 记录 |
|------|------|
| Repo URL（可多条） | `https://github.com/plandex-ai/plandex` |
| 导入 issues / 新 comments / skipped | 24 issues / 52 new comments / 0 skipped |
| 代表性 issue 摘要 | nil pointer / API error panic；token limit overflow；自定义 model/provider 配置脆弱；terminal compatibility；Azure OpenAI / hooks / CLI flag 请求 |
| 开发者痛点 vs 市场需求差异 | 这是相邻 AI coding tool 的可靠性与配置痛点，不是 Need2Code 的 demand validation 直接需求；可作背景信号，不能直接转成产品范围 |
| 证据板「GitHub Issues」是否有内容 | 是 ☑ / 否 ☐ |
| 备注 | 未配置 `GITHUB_TOKEN` 时匿名导入仍成功；单个 repo 来源偏差明显 |

### 10.5 替代方案信号

| 字段 | 记录 |
|------|------|
| 是否运行替代方案提取 | 是 ☑ / 否 ☐ |
| 识别到的 workaround 列表 | ChatGPT + Notion + Forms/Sheets + Manual Search；built-in model packs；manual JSON editing + expect scripts；containerized instances / compose editing |
| 痛点强度（系统输出） | 手工验证组合为 high；Plandex 配置/自动化 workaround 多为 medium |
| 是否说明「用户已在解决问题」 | 是 ☑ / 否 ☐ |
| 备注 | 第一条与本项目初始填写的 alternatives 高度一致，不可当作独立发现；后几条是 Plandex 特定问题，相关性有限 |

### 10.6 证据板结论

| 字段 | 记录 |
|------|------|
| 出现的信号类型 | 搜索 ☐ · 问卷 ☑ · URL ☐ · GitHub ☑ · 替代 ☑ · 公开痛点 ☑（由 GitHub Issues 分析产生） |
| 各信号强度 | Survey feedback: low（1 条内部样本）；GitHub Issues: medium_high（52 条 comments，但间接相关）；替代方案: medium_high（来源混合） |
| 是否生成 AI 综合判断 | 是 ☑ / 否 ☐ |
| 综合需求强度 | `medium`（补入问卷分析后由先前的 `medium_high` 下调） |
| 主要证据（3–5 条） | 1. 内部响应报告验证流程痛苦、满意度 2/5、愿意考虑付费；2. Plandex 中 52 条评论反映 AI coding tool 可靠性问题；3. 手工组合 ChatGPT + Notion + Forms + Search 被识别为替代流程 |
| 主要风险（3–5 条） | 1. 问卷仅 1 条且为内部自测；2. Plandex 是其他产品，信号并非直接验证需求；3. 免费工具替代成本低；4. 所述付费意愿没有真实支付行为 |
| 信号冲突 | 问卷偏向“公开信号 + 证据板 + PRD”，Plandex 评论偏向“panic / token / terminal / provider 配置”；综合判断已指出该冲突，但仍混入部分 Plandex 解决建议 |
| **整体结论：做 / 不做 / 缩小范围** | 缩小范围：继续验证证据板到 PRD 的核心链路，先收集直接外部证据，不据此新增 coding tool 配置功能 |

### 10.7 生成的 MVP 建议

| 字段 | 记录 |
|------|------|
| 来源（分析报告 / 证据板 / PRD） | 分析报告 + 证据板 AI 综合判断 + 已生成 PRD |
| 建议做的功能 | Automated Market Signal Collection；Visual Evidence Board；MVP PRD Generator；Evidence Tagging & Filtering；Markdown export |
| 建议不做的功能 | PRD 明确排除 Plandex-specific features、复杂 predictive analytics、collaboration、mobile app、recurring monitoring |
| 第一版范围是否合理 | 是 ☐ / 否 ☑：主方向合理，但 PRD 把现有问卷能力写为 out of scope，并把尚未真实跑通的自动采集设为 P0 |
| **是否支持 H5（证据板 → PRD → Prompt 优先于问卷）？** | 是 ☐ / 否 ☐ / 待定 ☑ |
| 备注 | 在只有 GitHub/替代方案/证据板时，点击 PRD 返回 `Generate analysis first`；必须补入问卷分析后才可生成，故尚未证明“证据板优先于问卷” |

### 10.8 PRD 质量评价

| 维度 | 评分 1–5 | 说明 |
|------|----------|------|
| 与证据一致性 | 4 | 引用了 1 条内部问卷、Plandex 与替代方案，并说明间接性 |
| MVP 边界清晰度 | 3 | 明确排除了 Plandex-specific features，但与当前已实现问卷主链路冲突 |
| 可执行性 | 3 | 页面、flow、acceptance criteria 完整；范围不是针对当前代码的增量计划 |
| 风险披露 | 5 | 明确披露单样本、来源不匹配、付费意愿与免费替代风险 |
| **总分 / 5** | **3.75** | 可作为讨论稿，不能直接作为下一迭代开发清单 |

**优点：**

> 能将不同来源及冲突带进文档；明确说明 Plandex 特有问题不应进入 Need2Code MVP；风险披露比裸产品构想更具体。

**不足：**

> 忽略了当前产品已经具有问卷、证据板、PRD 与 Prompt 等能力，写成了从零建设的 PRD；将未被直接外部证据验证的自动市场采集放入 P0；需要更强的“现状能力 / 增量需求”约束。

### 10.9 Cursor Prompt 质量评价

| 维度 | 评分 1–5 | 说明 |
|------|----------|------|
| 上下文完整度 | 4 | 含证据、风险、MVP 理由及不做事项 |
| 技术可落地性 | 1 | 建议重建 Idea/Evidence/PRD 架构、引入 Puppeteer 抓取、改用不匹配的版本与路由 |
| 与 PRD 一致性 | 3 | 大体延续 PRD，但放大了未经验证的自动采集实现 |
| 可直接粘贴使用 | 1 | 直接执行会重写现有项目且违反“不做爬虫/不重构”的范围约束 |
| **总分 / 5** | **2.25** | 需加入现有代码上下文与禁止项后再用于开发 |

**优点：**

> 明确解释了为什么做 evidence board / PRD，以及为什么不能据 Plandex 信号扩展范围；生成结果在刷新页面后可以查看。

**不足：**

> Prompt 把成熟中的 Need2Code 当作新项目搭建；提出 Puppeteer 抓取、全新数据模型和路由，违背本轮范围约束。生成完成提示出现时内容未立即渲染，刷新项目页后才显示输出。

### 10.10 是否比直接问 AI 写 PRD 更好？（H4 对照摘要）

> **完整对照实验记录见 §20。** 本节保留首轮测试摘要；正式 A/B 评分与结论在 §20 填写。

**对照方法：** A 组 = Need2Code 多信号 PRD + Cursor Prompt；B 组 = 同产品想法下直接问 AI（见 §20 B 组 prompt）。

| 对比项 | 直接问 AI（B 组） | Need2Code v0.3-beta（A 组） | 更好的一方 |
|--------|-------------------|-----------------------------|------------|
| 需求真实性 | 无实际信号引用；PRD 基于产品构想与通用 PM 模板 | 引用 1 条内部问卷、52 条 adjacent GitHub comments 与替代方案；同时披露局限 | **Need2Code** |
| 证据可追溯 | 不可追溯；未引用任何问卷/GitHub/替代方案条目 | 可回溯到问卷 / GitHub / 替代方案 / 证据板卡片 | **Need2Code** |
| MVP 边界 | v0.5 一次提出 FR1–FR5（协作/Fork/快照/交叉验证/分步 Prompt），范围膨胀 | 排除 Plandex-specific features；adjacent 信号未进 must-have；仍有现状能力错位 | **Need2Code**（略优） |
| 开发 Prompt 质量 | 3 段 Prompt 结构清晰，但假设错误数据模型与 greenfield 架构 | Prompt polish 后含 patch_existing、file tree、5 段 sections | **Need2Code** |
| 花费时间 | 单次对话约 1–2 分钟（DeepSeek 独立对话） | 完整可执行部分约 25 分钟，AI 生成多次各需数十秒 | **Direct AI**（速度）· **Need2Code**（质量） |

**总结（2–3 句话）：**

> H4 正式对比完成（§20）：Need2Code 在证据引用、风险披露、相关性控制、开发可执行性与幻觉控制上 **明显优于** DeepSeek Direct AI（七维均分 4.0 vs 1.7）。Direct AI 输出速度快、Prompt 分段可读，但 PRD 零证据、范围跳至 v0.5 大功能包，Cursor Prompt 假设 `MarketReport`/`SurveyResult` 等不存在模型且未约束 patch_existing。**H4 部分成立**：多信号链路对「验证导向的 PRD」更可靠；Need2Code 自身 PRD 范围控制与增量表述仍需 polish。

---

## 11. 发现的问题（跑完后填写）

| # | 类型 | 问题描述 | 严重程度 | 是否阻塞 |
|---|------|----------|----------|----------|
| 1 | Bug / UX | 创建项目成功写入数据库后，页面仍停留在新建表单且无跳转/成功提示；需手工进入项目 URL | 高 | 是 |
| 2 | 流程限制 | 已有 GitHub + 替代方案 + 证据板综合判断时，PRD 仍提示 `Generate analysis first`；无法验证“仅公开信号”路线 | 高 | 是 |
| 3 | AI 质量 | 相邻仓库 Plandex 的 panic/token/config 痛点一度被转换为 Need2Code MVP 建议；重算后虽披露冲突，仍残留不相关建议 | 高 | 是 |
| 4 | 配置 / 可测性 | Tavily 与 Firecrawl 未配置时功能被正确阻止，但 Case 01 的搜索及 URL 证据无法完成 | 中 | 是（对完整 Case） |
| 5 | Prompt 质量 | Cursor Prompt 建议从零重建架构并使用 Puppeteer 抓取，违反当前约束；输出生成后需刷新才能显示 | 高 | 是 |

---

## 12. 下一步建议（跑完后填写）

**对 Need2Code 产品想法（是否值得继续做）：**

> 值得继续验证，但本次没有取得足够直接市场证据。系统能够识别样本偏差与信号冲突，说明“证据而非拍脑袋”方向有价值；当前只能支持一个收窄的验证结论，不能据此投入更多大功能。

**对 Need2Code 工具本身（产品体验与 roadmap）：**

> P0 应先修复项目创建跳转、允许无问卷但有合格公开证据时生成 PRD、为 GitHub/URL 信号增加“与目标问题相关性”门槛，并在 PRD/Prompt 中传入当前已实现能力与明确禁止重构/爬虫的约束。配置 Tavily/Firecrawl 后重跑本案例，补齐直接信号与 H4 对照。

**是否值得进入开发 / 继续迭代：**

> 做 ☐ · 缩小 MVP 再做 ☑ · 暂停 ☐ · 转向 ☐

---

## 13. UI 操作顺序（测试执行清单）

按以下顺序在 Need2Code 产品 UI 中操作（对应 [QA Checklist Flow 1–5](../Need2Code_v0.3_beta_QA_Checklist.md)）：

```text
☑ 0. 环境：`npm run dev` 已启动，AI Key 可用；Tavily / Firecrawl / GitHub Token 未配置（记录为阻塞）

☑ 1. 新建项目
     标题建议：Need2Code Meta Validation
     概览填写：§1 产品想法 + §2 目标用户 + §3 核心问题

☑ 2. 验证假设 Tab
     生成并编辑假设，对齐 §4 的 H1–H5

☑ 3. 调研问卷 Tab（已生成、发布并以内部 QA 身份提交 1 条回答）
     若跳过，在 §10.1 注明原因

◐ 4. 市场信号发现 Tab
     4a. 按 §5 批次添加关键词 → 搜索（Batch A → E）
     4b. 每批次勾选 3–5 个来源 → 生成搜索需求分析
     4c. 按 §8 勾选 URL → 抽取已选 URL（观察自动分析 toast）
     4d. 按 §7 导入 1–2 个 GitHub repo
     4e. 提取替代方案

☑ 5. 需求证据板 Tab
     确认 §9 中各信号卡片出现
     生成 AI 综合判断

☑ 6. PRD Tab → 生成 PRD（未另行导出）

☑ 7. Prompt Tab → 生成 Cursor Prompt（刷新后可见；未直接用于开发）

□ 8. 对照实验（H4，已完成 2026-05-25）
     DeepSeek 独立对话运行 §20 B 组 prompt → 已回填 §20 评分表与结论

☑ 9. 回填本文档 §10–§12
```

---

## 14. 跑完后应重点判断的问题

| # | 问题 | 关联假设 | 如何判断 |
|---|------|----------|----------|
| 1 | 搜索需求是否证明「有人在找 validation 工具」？ | H3 | 看搜索意图 + 需求强度；注意质量提示：≠ 付费意愿 |
| 2 | URL 正文里是用户吐槽多，还是竞品营销多？ | H1, H3 | 抽取摘要中第一人称 / 失败故事占比 |
| 3 | 替代方案是否指向 ChatGPT + Notion + 表单？ | H2 | 替代方案卡片 + 证据板综合 |
| 4 | GitHub 信号是否偏「coding agent」而非「validation」？ | H3, H5 | issue 主题聚类；是否说明定位需收窄 |
| 5 | 证据板是否给出「缩小 MVP」而非「做全功能」？ | H5 | 综合判断 + MVP 建议 + PRD 边界 |
| 6 | 多信号 PRD 是否引用了实际搜索/URL/GitHub 证据？ | H4 | PRD 正文 vs 证据板 main evidence；正式对比见 §20 |
| 7 | Cursor Prompt 是否可直接用于下一版开发？ | H4, H5 | 粘贴到 Cursor 试读；模块/约束是否清晰 |
| 8 | 全流程耗时 vs 直接问 AI，是否值得？ | H4 | §10.10 时间列 + §20 七维评分 |
| 9 | Need2Code 跑自己时，哪一步最卡 / 最空？ | 工具质量 | 记录到 §11 |
| 10 | meta 结论：Need2Code 是否「吃自己的狗粮」成功？ | 全部 | 能否用输出 PRD 指导真实 roadmap |

---

## 15. 附件（跑完后补充）

- 证据板截图路径：本次在 Codex Browser 会话中已截取（未写入仓库）
- PRD 导出文件：本次在 UI 中验证预览，未另行导出
- Prompt 导出文件：本次在 UI 中验证预览，未另行导出
- 问卷导出 CSV：未导出；UI 回收总数显示 1
- 直接问 AI 的 PRD 对照稿：DeepSeek 独立对话输出（2026-05-25；全文见 §20.3 B 组摘要）
- 直接问 AI 的 Cursor Prompt 对照稿：DeepSeek 输出 Prompt 1–3（信号交叉验证 / 分步 Prompt / 协作批注；见 §20.3）

---

## 16. 变更记录

| 日期 | 操作 | 说明 |
|------|------|------|
| 2026-05-20 | 创建文档 | 预填 Case 01 测试计划与空记录表，无实际测试结果 |
| 2026-05-25 | 本地执行 Case 01 | H5 发布与内部 QA 回答成功；GitHub 匿名导入成功；证据板、PRD、Cursor Prompt 已生成；记录配置阻塞与质量问题 |
| 2026-05-25 | H4 对照实验 | DeepSeek B 组 vs Need2Code A 组；七维均分 4.0 vs 1.7；H4 部分成立 |

---

## 17. 修复跟进记录

> **修复批次：** v0.3-beta stable P0（2026-05-25 代码修复）  
> **目的：** 针对 §11 中 P0 问题做最小修复，不扩展 v0.3-full 范围。

### 已修复（待复测）

| # | 问题 | 修复方式 | 复测状态 |
|---|------|----------|----------|
| 1 | 创建项目成功无跳转/反馈 | 新建页增加成功/失败提示；成功后 `router.push`；提交中禁用表单与按钮 | ☑ 复测通过（2026-05-25） |
| 2 | 无问卷分析时 PRD 被阻塞 | `generate-prd` 允许证据板/公开信号/搜索/GitHub/替代方案等多信号上下文生成 PRD；无问卷时强制披露风险 | ☑ 复测通过（2026-05-25） |
| 3 | 相邻 repo（Plandex）污染 MVP | `enrichSignalContextWithRelevance` 对 GitHub/替代方案做 direct/adjacent/weak/irrelevant 分类；PRD Prompt 禁止 adjacent 进 must-have | ☑ 复测通过（2026-05-25） |
| 4 | Cursor Prompt 建议 greenfield + Puppeteer | 默认 `patch_existing`；硬约束禁止重建架构/爬虫/无关依赖；Prompt polish 注入 authoritative file tree 与 5 段 mandatory sections | ☑ 复测通过（2026-05-25 Prompt polish 后） |
| 5 | Prompt/PRD 生成后不立即显示 | `runAi` 成功后乐观更新本地 state；`load()` 使用 `cache: no-store` | ☑ 复测通过（2026-05-25） |

### 仍待复测 / 未在本轮修复

| # | 问题 | 说明 |
|---|------|------|
| 4（配置） | Tavily / Firecrawl 未配置 | 属环境配置，非代码 P0；配置 `.env` 后重跑搜索与 URL 抽取 |
| H4 | 直接问 AI 写 PRD 对照 | ☑ 已完成（2026-05-25 DeepSeek B 组；见 §20） |
| H1/H3 | 缺少外部市场样本 | 配置 API 并重跑 Case 01 后更新假设结论 |

### 是否需要重跑 Case 01

**是 — 建议重跑，但可缩小范围。**

### 重跑重点

1. **项目创建：** 连续点击不应产生重复项目；成功后立即进入 workspace。
2. **无问卷 PRD 路线：** 新建项目 → 仅 GitHub + 替代方案 + 证据板 → 直接生成 PRD（不应再出现 `Generate analysis first`）。
3. **PRD 质量：** 检查是否披露「无问卷反馈」；Plandex 类 adjacent 信号是否被标注为相邻参考、未进入 must-have。
4. **Prompt 质量：** 是否默认 patch_existing；是否禁止 Puppeteer/重建架构；生成后是否立即可见/可复制。
5. **（可选）** 配置 Tavily/Firecrawl 后补测搜索与 URL 抽取链路。

**不必重跑：** 若仅验证 P0 修复，可跳过完整 H5 问卷与 H4 对照，用「无问卷 + GitHub + 替代方案」最短路径即可。

---

## 18. P0 Fix Retest Results

> **复测日期：** 2026-05-25  
> **复测人：** Codex（本地 UI + 服务端链路脚本）  
> **复测范围：** P0 修复项 1–5 中的最小 4 项（Retest 1–4）  
> **测试项目：**
> - Retest 1：`P0 Retest Create Project`（用户 `p0.retest.20260525@need2code.local`）
> - Retest 2–4：`P0 Retest No Survey PRD`（`cmpl2tml30004hvbg9xhfmyqd`）
> - Retest 2–4 信号准备：导入 `plandex-ai/plandex` GitHub Issues + 替代方案提取（无问卷 `analysis_report`）

### 4 项复测结果表

| 项 | 结果 | 证据摘要 | 仍存在的问题 |
|----|------|----------|--------------|
| **Retest 1：项目创建** | **通过** | 浏览器创建项目后 URL 跳转到 `/projects/cmpl2sk3l0002hvbgpw8dves2`；提交中按钮/表单 disabled；DB 中同名项目仅 1 条 | 成功 toast 可能在跳转瞬间可见性较短；未做连续双击压力测试 |
| **Retest 2：无问卷 PRD** | **通过** | `hasAnalysisReport=false` 且 `canGeneratePrd=true`；PRD 版本 `mvp-v0.3-beta-p0`；正文含「No Direct Survey Feedback Available」、Lower confidence、建议 interviews/surveys | UI 中点击「生成 PRD」的完整无问卷路径未单独再点一次（已通过 API/库函数等价验证） |
| **Retest 3：adjacent 信号** | **通过** | `signal_relevance_summary` 将 `plandex-ai/plandex Issues` 标为 `adjacent_signal`；PRD Must-Have 未含 Plandex 配置/可靠性功能；有「Explicit Exclusions (Adjacent Signal Rule)」表格 | PRD 背景/目标用户表仍提及 Plandex 作为 persona 参考（已标注 adjacent，可接受） |
| **Retest 4：Prompt patch_existing + 即时显示** | **通过**（Prompt polish 后） | Prompt Tab 打开即显示 Copy/Download（无需刷新）；Prompt 版本 `mvp-v0.3-beta-p0-prompt-polish`；见 §18「Prompt polish 复测记录」 | 无阻塞项；H4 正式对比仍待 B 组生成 |

### 修复是否通过（总评）

| P0 项 | 结论 |
|-------|------|
| 1 创建跳转/反馈 | **通过** |
| 2 无问卷 PRD | **通过** |
| 3 相关性门槛 | **通过** |
| 4 patch_existing Prompt | **通过**（Prompt polish 后；见 §18 Prompt polish 复测记录） |
| 5 即时显示 | **通过**（PRD/Prompt 打开 Tab 即可见；生成后乐观更新逻辑已合入） |

**整体：P0 修复已达标；Prompt polish 复测通过；H4 正式对比待 B 组 Direct AI 输出后评分。**

### Prompt polish 复测记录

> **复测日期：** 2026-05-25（Prompt polish 代码合入后）  
> **测试项目：** `P0 Retest No Survey PRD`（`cmpl2tml30004hvbg9xhfmyqd`）  
> **Prompt 版本：** `mvp-v0.3-beta-p0-prompt-polish`

| 检查项 | 结果 | 说明 |
|--------|------|------|
| Prompt 已包含 `development_mode: patch_existing` | ☑ 通过 | 生成结果开头固定出现该字面量 |
| Prompt 已包含 `Do NOT rebuild the app` | ☑ 通过 | 与 patch_existing 同段出现 |
| Prompt 已注入 authoritative file tree | ☑ 通过 | 含真实路径清单（如 `src/app/dashboard/page.tsx`、`src/components/project-workspace.tsx`） |
| Prompt 已禁止虚构路径 | ☑ 通过 | 不再输出 `src/app/(dashboard)/` 等；不确定路径时使用 find existing equivalent 策略 |
| Prompt 已禁止 Puppeteer / Playwright | ☑ 通过 | HARD CONSTRAINTS / Do-not-build 段明确禁止 |
| Prompt 含 5 段 mandatory sections | ☑ 通过 | Existing files to inspect / Files to modify / APIs / Acceptance / Regression |
| 生成后立即显示 | ☑ 通过 | 与 P0 Retest 5 一致，无需刷新 |
| **Prompt polish 状态** | **通过，待 H4 正式对比** | 输出质量 polish 完成；H4 A/B 评分仍待 §20 补全 |

### 仍存在的问题

1. **Tavily / Firecrawl 未配置：** 全量 Case 01 的搜索/URL 链路仍无法测（环境项，非本次 P0 代码问题）。
2. **H4 对照实验：** ☑ 已完成（§20）；B 组 DeepSeek 输出已评分。
3. **Retest 1：** 未验证连续快速双击是否 100% 防重复（仅验证单次创建 + DB 计数为 1）。

### 是否需要全量重跑 Case 01

**不需要立即全量重跑。**  
建议：**先完成 §20 H4 对照（B 组 Direct AI）**；可选配置 Tavily/Firecrawl 后补测搜索/URL 链路。

### 下一步建议

1. 配置 `TAVILY_API_KEY` / `FIRECRAWL_API_KEY`，补测 Case 01 §10.2–10.3。
2. ~~**执行 §20 H4 对照实验**~~ ☑ 已完成；结论见 §20.5。
3. 配置 `TAVILY_API_KEY` / `FIRECRAWL_API_KEY`，补测 Case 01 §10.2–10.3（可选，用于加强 A 组搜索/URL 证据维度）。
4. 通过后可进入 Case 2（AI 简历）或生产化评估。

---

## 20. H4 对照实验：Need2Code vs Direct AI

> **状态：** 🟢 已完成（2026-05-25）  
> **关联假设：** H4 — 多信号生成的 PRD / Prompt 是否优于直接问 AI  
> **A 组测试项目：** `P0 Retest No Survey PRD`（`cmpl2tml30004hvbg9xhfmyqd`）  
> **B 组：** DeepSeek 独立对话（同一 §20.3 prompt，未使用 Need2Code UI）  
> **Prompt 版本（A 组）：** PRD `mvp-v0.3-beta-p0` · Cursor Prompt `mvp-v0.3-beta-p0-prompt-polish`

### 1. 实验目标

验证 **Need2Code 多信号 PRD + Cursor Prompt（A 组）** 是否在以下方面优于 **同一产品想法下直接问 AI（B 组）**：

- 证据引用是否可追溯、可核对
- 风险与样本局限是否充分披露
- MVP 边界是否更清晰（含 adjacent 信号隔离）
- 开发 Prompt 是否更可执行（patch_existing、真实 file tree、禁止幻觉路径）
- 整体是否更适合作为 Cursor / Claude Code 的下一迭代 brief

**判定标准：** §20.4 七维评分表逐项 1–5 分；B 组生成后由测试人手动填分，不预先假定 H4 成立。

---

### 2. A 组输入（Need2Code 多信号）

以下为 Case 01 已跑通、可用于对照的 A 组材料摘要（来自 §10 实测 + §18 P0 复测）。

| 输入类型 | 来源 / 内容 | 备注 |
|----------|---------------|------|
| **GitHub Issues** | Repo：`https://github.com/plandex-ai/plandex`；24 issues / 52 comments | 经 `enrichSignalContextWithRelevance` 标为 **adjacent_signal**；非 Need2Code 直接需求 |
| **替代方案信号** | ChatGPT + Notion + Forms/Sheets + Manual Search（high）；Plandex 配置 workaround（medium） | 第一条与项目初始填写高度一致；后几条为 adjacent |
| **证据板综合判断** | 需求强度 `medium`；主要证据 3 条；风险 4 条；信号冲突已记录 | 综合判断将问卷 vs Plandex 冲突写入结论 |
| **无问卷风险披露** | PRD 含「No Direct Survey Feedback Available」、Lower confidence、建议 interviews/surveys | Retest 2 通过；`hasAnalysisReport=false` 仍可生成 PRD |
| **adjacent signal 分类** | `signal_relevance_summary`：`plandex-ai/plandex Issues` → adjacent_signal | PRD Must-Have 未含 Plandex 配置/可靠性功能；有 Explicit Exclusions 表 |
| **PRD** | Need2Code UI 生成；版本 `mvp-v0.3-beta-p0` | 含证据引用、冲突、out of scope；§10.8 自评 3.75/5 |
| **Cursor Prompt** | Need2Code UI 生成；版本 `mvp-v0.3-beta-p0-prompt-polish` | 含 patch_existing、authoritative file tree、5 段 mandatory sections；§18 Prompt polish 通过 |

**A 组未包含（环境阻塞，不影响本轮 H4 最小对照）：**

- Tavily 搜索需求（未配置 `TAVILY_API_KEY`）
- Firecrawl URL 正文抽取（未配置 `FIRECRAWL_API_KEY`）

---

### 3. B 组输入（Direct AI）

在 **独立 AI 对话**（ChatGPT / Claude / DeepSeek 等，**不使用** Need2Code 产品 UI）中输入以下 prompt，分别保存 **PRD** 与 **Cursor 开发 Prompt** 全文：

```text
我正在做一个产品叫 Need2Code。它是给 Vibe Coding 玩家和早期产品团队使用的 AI 多信号需求验证工作台。用户输入一个产品想法后，系统可以生成问卷、发现市场信号、导入 GitHub Issues、提取替代方案，最后生成 PRD 和 Cursor Prompt。

请帮我写一份下一阶段产品 PRD 和 Cursor 开发 Prompt。
```

| 字段 | 内容 |
|------|------|
| 使用 AI / 模型 | **DeepSeek**（独立对话，非 Need2Code 内置 provider） |
| 对话日期 | **2026-05-25** |
| 生成的 PRD 全文或导出路径 | 见下方 **B 组 PRD 摘要**（用户提供全文，未单独导出文件） |
| 生成的 Cursor Prompt 全文或导出路径 | 见下方 **B 组 Cursor Prompt 摘要**（3 段 Prompt） |

#### B 组 PRD 摘要（DeepSeek 输出）

| 项 | 内容 |
|----|------|
| 版本标签 | **v0.5**（下一阶段迭代） |
| 背景假设 | 称当前为 **v0.1**：想法 → 问卷 + 市场信号 + GitHub + 替代方案 → 基础 PRD/Prompt |
| 核心 FR | FR1 信号交叉验证引擎 · FR2 协作与批注 · FR3 智能 PRD 增强 · FR4 Cursor 分步 Prompt · FR5 项目快照与 Fork |
| 用户故事 | US1 信号权重编辑 · US2 协作批注 · US3 三类冲突识别 · US4 分步原子任务 · US5 快照/Fork |
| 边界 | 不做实时协作文档、不代替 Cursor 执行、不自动部署 |
| **关键缺失** | **零证据引用**；无问卷样本量/偏差披露；无 adjacent 信号概念；未引用 Case 01 中 Plandex/替代方案等实际输入 |

#### B 组 Cursor Prompt 摘要（DeepSeek 输出）

| Prompt | 内容 | 主要问题 |
|--------|------|----------|
| **Prompt 1** | `/api/signal-cross-validate` + `SignalValidationPanel` + react-query + shadcn/ui | 假设 `SurveyResult`/`MarketReport`/`GithubIssues`/`Alternatives` 等模型；路径为 `app/api` 非 `src/app/api`；无 patch_existing |
| **Prompt 2** | `/api/generate-step-prompts` + ZIP 下载分步 Markdown | 引用 `generatePrd` 函数名与现有逻辑不符；greenfield 式新功能包 |
| **Prompt 3** | Prisma 新增 `Comment`/`ProjectMember` + 邀请/批注 API | 大范围 schema 变更；与 A 组 PRD 排除协作/大重构方向不一致 |

**B 组共同特征：** 结构可读、任务拆分清楚；但 **未读取真实代码库**，未出现 `development_mode: patch_existing`、`Do NOT rebuild the app`、authoritative file tree，且引入 shadcn/react-query 等可能不存在的依赖假设。

---

### 4. 对比评分表

每项 **1–5 分**（1=明显差，5=明显好）。评分基于 A 组实测（含 Prompt polish 后）与 B 组 DeepSeek 实际输出对照。

| 维度 | Need2Code 分数 | Direct AI 分数 | Need2Code 证据（A 组） | Direct AI 表现（B 组） | 判断 |
|------|----------------|----------------|-------------------------|-------------------------|------|
| **证据引用** | **4** | **1** | PRD 引用内部问卷 1 条、Plandex 52 comments、替代方案；证据板 main evidence 可回溯 | PRD 无任何信号来源引用；US/FR 均为通用构想，未提 GitHub/问卷/替代方案具体条目 | **Need2Code 明显优** |
| **风险披露** | **5** | **1** | 披露单样本、adjacent repo、免费替代、付费意愿无行为验证；无问卷模式强制 Lower confidence | 无样本偏差、信号冲突、证据不足等披露；NFR 写「满意率 ≥70%」等无依据指标 | **Need2Code 明显优** |
| **MVP 边界** | **3** | **2** | Must-Have 未含 Plandex 配置项；Explicit Exclusions 表；仍曾写 out-of-scope 与现状问卷能力冲突 | 一次提出 FR1–FR5（协作/Fork/快照/交叉验证/分步 Prompt），版本跳 v0.5，范围显著大于「下一小步迭代」 | **Need2Code 略优** |
| **相关性控制** | **4** | **1** | adjacent_signal 分类 + PRD prompt 禁止 adjacent 进 must-have | 无 adjacent/irrelevant 概念；FR1 假设多源可平等交叉验证，未处理 Plandex 类噪声 | **Need2Code 明显优** |
| **开发可执行性** | **4** | **2** | Prompt polish 后：patch_existing、file tree、5 段 sections、禁止 rebuild / 虚构路径 | 3 段 Prompt 可粘贴，但假设错误模型（`MarketReport` 等）、`app/api` 路径、shadcn/react-query；直接执行易 greenfield 重写 | **Need2Code 优** |
| **幻觉控制** | **4** | **2** | polish 后 deterministic header + path sanitize；指向真实 `src/components/project-workspace.tsx` 等 | 幻觉 v0.1 能力栈、数据模型与 UI 组件库；未约束禁止爬虫/重建 | **Need2Code 优** |
| **Cursor 友好度** | **4** | **3** | 固定 mandatory sections；Existing files to inspect / Regression checks 齐全 | 分 3 Prompt 步骤清晰、含验收示例；但因 codebase 假设错误，粘贴后需大量人工校正 | **Need2Code 略优** |

**七维均分：** Need2Code **4.0** / 5 · Direct AI **1.7** / 5

**评分说明：**

- A 组 **MVP 边界** 仅 3 分：PRD 仍将部分已实现能力写 out-of-scope，且 P0 自动采集未经外部证据验证。
- B 组 **Cursor 友好度** 相对最高（3 分）：分段 Prompt 可读性好，但不足以弥补幻觉与 greenfield 风险。
- 若仅比 **速度**：B 组单次对话 ~1–2 分钟 vs A 组全流程 ~25 分钟，B 组更快。

---

### 5. 结论

| 字段 | 内容 |
|------|------|
| **Need2Code 是否明显优于 Direct AI？** | **是（验证导向维度）** — 七维均分 4.0 vs 1.7；证据、风险、相关性、可执行性全面领先。Direct AI 仅在 **生成速度** 与 **Prompt 分段可读性** 上有优势。 |
| **主要优势是什么？** | ① 多信号 PRD 可回溯到问卷/GitHub/替代方案/证据板；② 强制风险披露（无问卷、adjacent repo、样本偏差）；③ adjacent 分类避免 Plandex 类噪声进 MVP；④ Prompt polish 后 patch_existing + 真实 file tree + 禁止 rebuild/爬虫/虚构路径，更适合在现有 Need2Code 代码库上增量开发。 |
| **主要不足是什么？** | ① A 组 PRD 仍将部分已实现能力写 out-of-scope，增量表述不足；② 外部市场信号（Tavily/Firecrawl）未纳入本轮 A 组；③ 全流程耗时远高于 Direct AI；④ 若用户只要「快速灵感 PRD」而非「证据驱动决策」，Need2Code 性价比需进一步证明。 |
| **是否支持 H4？** | **部分成立** — 在「需要证据追溯与风险披露的需求验证 PRD」场景下，Need2Code **明显更可靠**；但 Need2Code 自身 PRD 范围控制仍 imperfect，尚不能宣称全面碾压 Direct AI。 |
| **下一步建议** | ① 继续 polish PRD 模板的「现状能力 / 增量迭代」约束；② 配置 Tavily/Firecrawl 后重跑 A 组以加强搜索/URL 证据；③ 将 H4 结论写入 Demo Cases / User Guide 作为差异化说明；④ 可进入 Case 2，或做 v0.3 生产化评估。 |

---

## 21. 变更记录（续）

| 日期 | 操作 | 说明 |
|------|------|------|
| 2026-05-25 | P0 Fix Retest | 完成 Retest 1–4 最小复测并记录 §18 |
| 2026-05-25 | Prompt polish 复测 | §18 补充 Prompt polish 检查项；Retest 4 升级为通过 |
| 2026-05-25 | H4 对照实验框架 | 新增 §20 H4 对照实验；A 组输入就绪，B 组与评分待填 |
| 2026-05-25 | H4 对照实验完成 | DeepSeek B 组输出已录入 §20.3；七维评分与结论已填；§4 / §10.10 已更新 |
