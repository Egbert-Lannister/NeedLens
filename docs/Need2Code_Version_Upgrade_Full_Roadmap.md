# Need2Code（问需 Code）Version Upgrade 完整版规划文档

> 文件类型：Version Upgrade / 产品升级规划  
> 产品名称：Need2Code / 问需 Code  
> 当前版本：**v0.3-beta stable**（已完成 v0.1-alpha → v0.2-lite → v0.2-beta → v0.3-lite → v0.3-beta + P0 fixes + Prompt polish）  
> **当前阶段：Ready for limited maintainer alpha — P0 polish complete；目标 3–5 位 maintainer 试用**  
> **下一优先级：Maintainer alpha trials（非功能开发）→ 通过 Decision Gate 后再评估生产化**  
> v0.4 用户访谈分析：**暂缓**  
> v0.3-full 多 Provider：**暂不建议**  
> 目标版本：Full Version / v1.0+  
> 文档目的：基于当前已完成代码进度，将 Need2Code 从「问卷驱动的需求验证工具」升级为「多信号 AI 需求验证工作台」，并以真实案例验证 v0.3-beta 产品价值。

---

## 1. 当前版本状态概览

根据当前代码进度，Need2Code 已完成以下版本能力：

### v0.1-alpha：问卷验证主链路（已完成）

```text
产品想法
  ↓
AI 生成验证假设
  ↓
AI 生成调研问卷
  ↓
H5 问卷回收 / CSV·Excel 导入
  ↓
AI 分析报告
  ↓
MVP 功能优先级
  ↓
PRD
  ↓
Cursor / Claude Code Prompt
```

### v0.2-lite：公开评论 / 竞品评论 + 基础证据板（已完成）

```text
用户粘贴公开评论 / 竞品评论
  ↓
用户上传 CSV / Excel 评论数据
  ↓
AI 公开痛点分析
  ↓
基础需求证据板
```

### v0.2-beta：多信号综合判断 + PRD / Prompt 链路（已完成）

```text
导入列映射预览
  ↓
证据板 AI 综合判断
  ↓
公开痛点信号接入 PRD / Cursor Prompt 生成
```

### v0.3-lite：市场信号自动发现 + 搜索需求（已完成）

```text
AI 生成关键词 + Tavily 搜索
  ↓
候选来源列表 + 用户勾选确认
  ↓
搜索需求自动分析 → 写入证据板
```

### v0.3-beta：URL 抽取 + GitHub + 替代方案（已完成）

```text
Firecrawl URL 正文抽取 → 自动公开痛点分析
  ↓
GitHub Issues / Comments 导入 → 自动公开痛点分析
  ↓
替代方案自动识别 → 写入证据板
```

### v0.3-beta polish：体验与数据质量（已完成）

```text
抽取 / 导入后自动公开痛点分析
  ↓
URL / ExtractedContent / PublicComment / GitHub 轻量去重
  ↓
证据板信号质量提示（i18n）
  ↓
QA Checklist + 用户指南 + 案例测试模板
```

当前版本可定义为：

> **v0.3-beta stable：问卷 + 手动多信号 + 自动市场发现 + URL/GitHub/替代方案 + 证据板 + 多信号 PRD/Prompt 已跑通；Case 01 + Case 05 验证已完成（部分成立 / 部分通过）。**

### Case 01 结论（2026-05-25）

Need2Code 的核心差异化 **已经部分成立**。多信号链路确实能让 PRD / Cursor Prompt 比 Direct AI 更可靠，尤其在：

- 证据引用
- 风险披露
- 相关性控制（adjacent signal 隔离）
- patch_existing Cursor Prompt 可执行性
- 幻觉控制

**H4 七维均分：** Need2Code 4.0 / 5 · Direct AI 1.7 / 5 · **判定：部分成立**

完整记录：[cases/Case_01_Need2Code_Meta_Validation.md](./cases/Case_01_Need2Code_Meta_Validation.md)

**Case 01 限制：** Tavily / Firecrawl 当时未完整补测；全流程耗时高于 Direct AI；仅 1 条内部问卷。

### Case 05 结论（2026-05-25 + multi-repo 复测 2026-05-20）

**判定：部分通过** — GitHub-first path validated across two dev-tool repos with supplemental external corroboration; real maintainer validation remains open.

| 字段 | 结果 |
|------|------|
| Repos | lazygit 70 + Bruno 77 = **147 GitHub records across 2 repos** |
| Multi-repo aggregation | 已修复 — per-repo attribution + cross-repo patterns |
| Tavily / Firecrawl | 辅助 corroboration；SEO / 403 噪音仍 open |
| PRD / Prompt | 已收窄为 incremental scope；`patch_existing` |
| H4 | Need2Code 4.0 vs Direct AI 1.9 |

完整记录：[cases/Case_05_Developer_Maintainer_Tool.md](./cases/Case_05_Developer_Maintainer_Tool.md)

验证总结：[Need2Code_v0.3_beta_Validation_Summary.md](./Need2Code_v0.3_beta_Validation_Summary.md)

**最强 wedge：** GitHub Issues → AI triage → Evidence Board → Roadmap / PRD → patch_existing Cursor Prompt

> Case 01 + Case 05 show that Need2Code’s core value is partially validated. The strongest near-term wedge is GitHub-first validation for developer / maintainer workflows.

### 当前阶段方向（limited maintainer alpha）

> **Ready for limited maintainer alpha.** Alpha P0 polish 已完成；下一阶段 **不是功能开发**，而是邀请 **3–5 位真实 maintainer** 完成试用并记录反馈。

**当前优先级：**

1. **Limited maintainer alpha（3–5 trials）** — 见 [Need2Code_Maintainer_Alpha_Plan.md](./Need2Code_Maintainer_Alpha_Plan.md) · [Outreach](./alpha/Maintainer_Alpha_Outreach.md) · [Session Template](./alpha/Maintainer_Alpha_Session_Template.md)
2. **Productionization assessment** — 仅当 Validation Summary Decision Gate 全部满足后
3. 若 alpha 反馈 negative → 继续 polish evidence board / PRD / Prompt；收窄 repo 类型

**暂缓：**

- v0.3-full 多 Provider 抽象（Exa / Brave / SerpApi / DataForSEO）
- v0.4 访谈模块
- 落地页测试
- 付费系统
- 微信小程序
- 生产部署
- PostgreSQL migration（alpha 前非必须）

**原因：** 核心产品价值已部分验证，但 **真实 maintainer 付费意愿与多用户使用** 仍未验证。功能扩展不能替代 alpha 验证。

### 暂缓项

| 版本 | 状态 | 说明 |
|------|------|------|
| v0.3-full | **不建议马上做** | 多 Provider 抽象、Exa/Brave/SerpApi 等 — 案例测试未证明价值前不优先 |
| v0.4 用户访谈分析 | **暂缓** | 待 v0.3-beta 真实案例测试完成后再启动 |

---

## 2. 当前已完成能力

### 2.1 Web MVP 已完成能力

| 模块 | 当前状态 |
|---|---|
| 注册 / 登录 | 已完成，使用 NextAuth 邮箱密码 |
| 项目创建 | 已完成 |
| 产品想法填写 | 已完成 |
| AI 生成验证假设 | 已完成 |
| AI 生成问卷 | 已完成 |
| 假设编辑 | 已完成基础版 |
| 问卷编辑 | 已完成，支持增删改、题型、选项、必填 |
| Markdown 导出 / 文本复制 | 已完成 |
| CSV / Excel 导入 | 已完成，支持预览与确认导入 |
| AI 分析报告 | 已完成 |
| MVP 功能优先级 | 已完成 |
| PRD 生成 | 已完成，支持在线编辑与下载 |
| Cursor / Claude Prompt 生成 | 已完成 |
| 项目列表与详情工作台 | 已完成 |

### 2.2 H5 问卷已完成能力

| 模块 | 当前状态 |
|---|---|
| 一键发布 H5 问卷 | 已完成 |
| 公开链接 `/s/{publicId}` | 已完成 |
| 手机端填写 | 已完成，响应式适配 |
| 问卷提交入库 | 已完成 |
| 关闭问卷 | 已完成 |
| 防重复提交 | 已完成，localStorage + IP/UA 短时限流 |
| 自定义感谢语 | 已完成 |

### 2.3 已超出原 MVP 的增强能力

| 能力 | 状态 |
|---|---|
| DeepSeek / OpenAI Provider | 已支持，可通过 `.env` 配置 |
| UI 中英文切换 | 已完成 |
| 发问卷话术模板 | 已完成，包含朋友圈、私信、访谈等场景 |
| 回收数据 CSV 导出 | 已完成 |
| 分析报告 / PRD / Prompt 下载 Markdown | 已完成 |

### 2.4 v0.2-lite / v0.2-beta 已完成能力

| 模块 | 当前状态 |
|---|---|
| 公开评论 / 竞品评论粘贴导入 | 已完成 |
| 评论 CSV / Excel 导入 | 已完成 |
| AI 公开痛点分析 | 已完成 |
| 竞品评论 / 痛点聚类 | 已完成 |
| 基础需求证据板 | 已完成 |
| 导入列映射预览 | 已完成（v0.2-beta） |
| 证据板 AI 综合判断 | 已完成（v0.2-beta） |
| 公开痛点信号接入 PRD / Coding Prompt | 已完成（v0.2-beta） |

### 2.5 v0.3-lite 已完成能力

| 模块 | 当前状态 |
|---|---|
| AI 生成搜索关键词 | 已完成 |
| Tavily 市场信号搜索 | 已完成 |
| 候选来源列表 + 用户勾选 | 已完成 |
| 搜索需求自动分析 | 已完成 |
| 搜索批次管理与清空 | 已完成 |
| 搜索需求信号写入证据板 | 已完成 |

### 2.6 v0.3-beta 已完成能力

| 模块 | 当前状态 |
|---|---|
| Firecrawl URL 正文抽取 | 已完成 |
| 抽取后自动公开痛点分析 | 已完成（polish） |
| GitHub Issues / Comments 导入 | 已完成 |
| GitHub 导入后自动公开痛点分析 | 已完成 |
| 替代方案自动识别 | 已完成 |
| ExtractedContent / AlternativeSignal 模型 | 已完成 |
| extracted_content / github_issues / alternative_signals 接入证据板 | 已完成 |
| 新信号接入 PRD / Cursor Prompt | 已完成 |

### 2.7 v0.3-beta polish 已完成能力

| 模块 | 当前状态 |
|---|---|
| URL / ExtractedContent / PublicComment 轻量去重 | 已完成 |
| GitHub 导入轻量去重 | 已完成 |
| 证据板信号质量提示（中英文 i18n） | 已完成 |
| v0.3-beta QA Checklist | 已完成 |
| v0.3-beta 用户指南 / 案例模板 / Demo 案例 | 已完成 |

---

## 3. 当前版本主要不足

### 3.1 生产化不足

| 问题 | 当前状态 | 影响 |
|---|---|---|
| 数据库 | SQLite | 适合本地演示，不适合生产多人并发 |
| 部署 | 本地可 build | 尚未配置正式线上部署 |
| 安全 | 基础可用 | 仍需生产环境安全检查 |
| 日志 | 未系统化 | 出错后不易排查 |
| 数据备份 | 未完成 | 生产环境存在数据丢失风险 |
| 环境隔离 | 较弱 | 开发、测试、生产配置需分离 |

### 3.2 产品体验不足

| 问题 | 当前状态 | 建议 |
|---|---|---|
| 项目删除 | API 有，前端无入口 | 补齐 UI |
| 问卷重新开启 | 未支持 | 增加 reopen 功能 |
| 题目排序 | 未支持拖拽 | 增加拖拽排序 |
| 导入列映射 | 靠自动匹配 | 增加手动列映射 UI |
| 假设字段编辑 | 部分字段较弱 | 补齐验证方法、风险、证据字段 |
| 微信内 H5 体验 | 需真机测试 | 补齐微信分享、标题、缩略图、输入体验测试 |
| 失败重试机制 | 较弱 | AI 生成、导入、分析均应支持重试 |

### 3.4 多信号采集体验不足（v0.2 暴露的问题）

v0.2 已支持手动导入公开评论与竞品评论，但仍存在明显体验问题：

| 问题 | 影响 |
|---|---|
| 用户需自己搜索评论和竞品 | 操作成本高，难以进入验证流程 |
| 普通用户拿不到结构化 CSV / Excel | 导入门槛高 |
| 用户通常无权限从第三方平台导出评论 | 数据源受限 |
| 用户不知道应搜索哪些关键词 | 搜索需求信号难以系统性发现 |
| 搜索需求信号依赖手动输入 | 无法自动化发现和分析 |
| 采集过程太麻烦 | 用户可能无法顺利进入多信号验证 |

**结论：** 下一阶段必须从「用户手动导入信号」升级为「用户输入产品想法 → 系统自动发现市场信号 → 用户确认 → AI 分析」。

### 3.3 商业化不足

| 模块 | 当前状态 |
|---|---|
| 付费 / 额度 | 未实现 |
| 用户行为埋点 | 未实现 |
| 转化漏斗 | 未实现 |
| 用户反馈收集 | 未实现 |
| 套餐体系 | 未实现 |
| 预售 / 留资 | 未实现 |

---

## 4. 升级目标：从问卷工具升级为多信号需求验证工作台

当前 Need2Code 的核心是：

> 问卷验证 → 分析 → PRD / Prompt

最终完整版应该升级为：

> **结合问卷、访谈、公开评论、竞品、搜索需求、落地页转化、付费意愿和用户行为数据，判断一个产品想法是否值得做，并自动生成 MVP、PRD 和开发 Prompt。**

最终定位（v0.3 起更新）：

> **Need2Code 是给 Vibe Coding 玩家和早期产品团队使用的 AI 多信号需求验证工作台。用户只需要输入一个产品想法，系统会自动发现相关竞品、公开讨论、搜索需求和市场信号，并结合问卷、公开评论、替代方案和用户行为，判断这个想法是否值得做，最终生成 MVP、PRD 和 Cursor / Claude Code Prompt。**

过渡阶段定位（v0.2-beta 现状）：

> **Need2Code 是给 Vibe Coding 玩家、独立开发者和早期产品团队使用的 AI 需求验证工作台。它通过问卷、手动导入的公开评论 / 竞品评论与证据板，判断一个想法是否值得开发，并把验证结果转化为可执行的产品需求和 AI Coding Prompt。**

---

## 5. 最终完整版核心价值链路

完整版链路如下：

```text
产品想法输入
  ↓
AI 拆解验证假设
  ↓
选择验证信号类型
  ├─ 问卷反馈
  ├─ 公开评论 / 舆情
  ├─ 竞品评论
  ├─ 社区讨论
  ├─ 搜索需求
  ├─ 替代方案
  ├─ 用户访谈
  ├─ 落地页转化
  ├─ 付费 / 预售
  └─ 产品内行为数据
  ↓
AI 统一分析所有证据
  ↓
生成需求强度评分
  ↓
生成风险判断
  ↓
生成 MVP 功能优先级
  ↓
生成 PRD
  ↓
生成 Cursor / Claude Code Prompt
  ↓
生成下一步验证建议
```

---

## 6. 需求验证信号体系

完整版 Need2Code 应支持 10 类需求验证信号。

---

### 6.1 问卷反馈信号

当前版本已基本完成。

#### 目的

验证目标用户是否真实存在、是否有痛点、痛点频率如何、是否愿意尝试解决方案。

#### 输入

- 产品想法
- 目标用户
- 验证假设
- 问卷题目
- H5 回收数据
- CSV / Excel 导入数据

#### 输出

- 用户画像
- 高频痛点
- 需求强度
- 付费意愿初判
- MVP 功能建议
- 风险提醒

#### 后续增强

| 功能 | 优先级 |
|---|---|
| 问卷题目质量评分 | P1 |
| 问卷引导性检测 | P1 |
| 样本质量判断 | P1 |
| 目标用户匹配度判断 | P1 |
| 自动建议补充问题 | P2 |

---

### 6.2 公开评论 / 舆情信号

#### 目的

从公开评论、吐槽、差评、帖子中识别真实用户痛点，弥补问卷样本不足的问题。

#### 数据来源

- App Store 评论
- Google Play 评论
- 华为 / 小米 / OPPO / vivo / 应用宝评论
- 小红书评论
- 知乎回答
- B 站评论
- 微博讨论
- V2EX / 即刻 / Reddit / Product Hunt
- Chrome Web Store 评论
- VS Code Marketplace 评论

#### MVP 实现方式

第一版不做自动爬虫，采用更稳妥的方式：

```text
用户粘贴公开评论
或
用户上传评论 CSV / Excel
或
用户手动添加数据源链接与评论内容
```

#### AI 分析维度

| 维度 | 说明 |
|---|---|
| 高频抱怨 | 用户反复吐槽什么 |
| 明确功能诉求 | 用户明确要求哪些功能 |
| 使用场景 | 用户在什么情况下遇到问题 |
| 情绪强度 | 抱怨程度是否严重 |
| 迁移意愿 | 是否出现“想换一个工具”的表达 |
| 付费阻力 | 用户嫌贵，还是觉得不值 |
| 产品机会 | 哪些抱怨可以转成 MVP 功能 |
| 不建议做 | 哪些只是少数用户噪音 |

#### 输出示例

```text
公开痛点信号：中高

主要证据：
1. 多条评论集中抱怨“不会分析问卷结果”
2. 用户不是缺表单工具，而是缺结论解释
3. 竞品集中在问卷创建和统计图，较少覆盖 PRD / Prompt 生成

建议：
强化“调研结果 → MVP → PRD → Prompt”的链路，不要正面竞争传统问卷工具。
```

---

### 6.3 竞品评论信号

#### 目的

分析竞品评论区里的用户不满、流失原因和未满足需求。

#### 输入

- 竞品名称
- 竞品链接
- 评论文本
- 评分
- 评论时间
- 平台来源

#### 输出

- 竞品主要优点
- 竞品主要差评
- 用户流失原因
- 差异化机会
- Need2Code 可切入点
- 不应正面竞争的功能

#### 推荐页面

新增 Tab：

```text
项目工作台
  ├─ 概览
  ├─ 验证假设
  ├─ 调研问卷
  ├─ 问卷回收
  ├─ 公开痛点
  ├─ 竞品分析
  ├─ 综合验证
  └─ PRD / Prompt
```

---

### 6.4 社区讨论信号

#### 目的

识别用户在社区中主动表达的需求，例如：

```text
有没有什么工具可以……
求推荐一个……
有没有平替……
为什么现在的 XX 都这么难用……
我每次都要手动……
```

#### 数据来源

- 小红书
- 知乎
- V2EX
- 即刻
- 少数派
- Reddit
- Product Hunt
- GitHub Discussions
- 微信群聊天记录
- Discord / Slack 社群

#### MVP 实现方式

支持用户粘贴讨论文本或上传聊天记录导出的文本文件。

#### AI 分析维度

| 维度 | 说明 |
|---|---|
| 求推荐信号 | 是否有人主动寻找解决方案 |
| 替代方案信号 | 用户当前如何绕过问题 |
| 高频问题 | 社区里是否重复出现同类问题 |
| 内容获客关键词 | 用户原话中适合做标题/SEO 的词 |
| 产品机会 | 哪些讨论能转为功能 |

---

### 6.5 搜索需求信号

> **v0.3 起，搜索需求信号必须自动化发现和分析，不再依赖用户手动输入关键词。** 详见 [§14 Need2Code v0.3：市场信号自动发现](#14-need2code-v03市场信号自动发现) 与 [§15 搜索需求信号自动化](#15-搜索需求信号自动化)。

#### 目的

判断是否有人正在主动搜索相关问题，从而验证主动需求。

#### v0.2-beta 实现方式（已完成，手动）

```text
用户手动输入关键词
用户粘贴搜索建议
用户上传关键词表格
AI 根据关键词进行需求意图分析
```

#### v0.3 目标实现方式（待做，自动）

```text
用户输入产品想法
  ↓
AI 自动生成关键词并扩展
  ↓
调用搜索 API 发现搜索需求信号
  ↓
AI 判断搜索意图与需求强度
  ↓
写入 SearchDemandSignal / 证据板
  ↓
影响 PRD / Cursor Prompt
```

#### 数据来源

**v0.3-lite（P0）：**

- Tavily / Exa 搜索结果与搜索意图线索
- AI 自动生成的中英文关键词

**v0.5（P2，增强）：**

- SerpApi（Google SERP、Related Questions、搜索建议）
- DataForSEO（搜索量、关键词难度、SEO 趋势）
- 百度指数 / Google Trends 等

#### 输出

- 核心搜索词与长尾词
- 搜索意图分类（problem / tool / comparison / alternative / buying 等）
- 搜索需求强度（low → high）
- 内容获客与 SEO 机会
- MVP 机会判断

---

### 6.6 替代方案信号

#### 目的

判断用户是否已经在用笨办法解决问题。

这是非常强的需求信号。

#### 典型替代方案

```text
用 Excel 手动整理
用微信群人工通知
用 Notion 记录
用截图拼接
用淘宝找人代做
用飞书表格凑合
用 5 个工具组合完成
```

#### 判断逻辑

```text
有替代方案 + 替代方案麻烦 + 用户持续使用 = 强需求
无替代方案 + 用户只是觉得有趣 = 弱需求
```

#### 输入来源

- 问卷题目
- 访谈记录
- 社区讨论
- 公开评论
- 用户手动填写

#### 输出

- 当前替代方案
- 替代方案痛苦程度
- 切换动机
- 切换阻力
- 可替代功能
- MVP 切入建议

---

### 6.7 用户访谈信号

#### 目的

通过深度访谈挖掘问卷难以发现的真实场景、预算、流程阻力和隐藏需求。

#### 功能设计

| 功能 | 说明 |
|---|---|
| AI 生成访谈提纲 | 根据产品想法和目标用户生成 |
| 访谈记录导入 | 支持粘贴文本 |
| 录音转写导入 | 后续支持 |
| AI 提取痛点 | 自动提取关键场景与原话 |
| AI 生成用户故事 | 转成 PRD 可用需求 |
| AI 识别反对理由 | 找出用户为什么不买 |
| AI 生成追问建议 | 指导下一轮访谈 |

#### 输出

- 典型用户原话
- 核心场景
- 隐藏痛点
- 预算与付费意愿
- 决策链路
- 购买阻力
- 用户故事
- MVP 建议

---

### 6.8 落地页转化信号

#### 目的

通过真实访问、点击和留资判断市场兴趣，比“口头说喜欢”更强。

#### 功能设计

Need2Code 应支持为每个产品想法生成一个轻量落地页。

落地页包含：

```text
产品标题
一句话价值主张
痛点描述
解决方案
核心卖点
目标用户
价格锚点
CTA 按钮
FAQ
```

CTA 类型：

```text
加入内测
预约试用
留下微信
获取 Demo
预购
支付定金
```

#### 需要记录的数据

| 指标 | 说明 |
|---|---|
| PV | 页面访问量 |
| UV | 独立访问用户 |
| CTA 点击率 | 用户是否有兴趣 |
| 留资率 | 用户是否愿意留下联系方式 |
| 预约率 | 用户是否愿意进一步沟通 |
| 支付率 | 用户是否愿意付费 |

#### 输出

- 落地页转化表现
- 文案有效性判断
- CTA 强度判断
- 用户兴趣强度
- 下一轮文案建议

---

### 6.9 付费 / 预售信号

#### 目的

验证最强需求信号：用户是否愿意为这个问题付钱。

#### 功能设计

| 功能 | 说明 |
|---|---|
| 定价方案生成 | AI 生成 3 档价格 |
| 预售页生成 | 支持低价预售或定金 |
| 支付意愿测试 | 记录支付点击或真实支付 |
| 人工收款记录 | 早期可手动记录微信/支付宝收款 |
| 价格敏感度分析 | 判断用户更适合一次性还是订阅 |

#### 信号强度排序

```text
用户说愿意付费 < 用户点击支付按钮 < 用户留下联系方式 < 用户真实付款
```

#### 输出

- 价格接受度
- 付费意愿强度
- 推荐商业模式
- 是否适合订阅
- 是否适合一次性付费
- 是否适合服务型交付

---

### 6.10 产品内行为数据信号

#### 目的

当产品已经有 MVP 后，通过用户真实行为验证核心价值是否成立。

对 Need2Code 自己尤其重要。

#### Need2Code 自身关键行为指标

| 行为 | 说明 |
|---|---|
| 创建项目 | 用户是否开始验证想法 |
| 生成假设 | 用户是否进入验证流程 |
| 生成问卷 | 用户是否愿意使用 AI 辅助调研 |
| 发布 H5 | 用户是否真的发问卷 |
| 收到回答 | 用户是否能获得样本 |
| 导入数据 | 用户是否进入分析阶段 |
| 生成报告 | 用户是否看到核心价值 |
| 生成 PRD | 用户是否进入开发准备 |
| 复制 Prompt | 最强产品价值信号之一 |
| 创建第二个项目 | 复用价值信号 |
| 付费 | 商业价值信号 |

#### 输出

- 用户漏斗
- 核心价值链完成率
- 功能使用热度
- 留存趋势
- 付费转化路径
- 产品自身优化建议

---

## 7. 多信号强弱排序

Need2Code 应在产品中教育用户：

> 不同信号的可信度不同，不能只相信弱信号。

从弱到强排序：

```text
1. 用户说“听起来不错”
2. 用户填写问卷
3. 用户在网上抱怨类似问题
4. 用户正在搜索解决方案
5. 用户已经用替代方案手动解决
6. 用户留下联系方式
7. 用户愿意接受访谈
8. 用户点击“加入内测”
9. 用户预约试用
10. 用户愿意付定金 / 预购
11. 用户真实付费
12. 用户持续复购 / 留存
```

产品里应将这些信号分为：

| 等级 | 信号类型 |
|---|---|
| 弱信号 | 问卷态度、口头兴趣、点赞、收藏 |
| 中信号 | 搜索、评论、吐槽、替代方案、访谈 |
| 强信号 | 留资、预约、点击 CTA、预售、付费 |
| 超强信号 | 复购、续费、主动推荐、持续使用 |

---

## 8. 综合需求评分模型

### 8.1 评分维度

完整版可以使用以下评分模型：

| 维度 | 权重 | 说明 |
|---|---:|---|
| 问卷反馈 | 15% | 用户主动反馈与问卷数据 |
| 公开痛点 | 10% | 公开评论、吐槽、差评 |
| 竞品缺口 | 10% | 竞品评论和功能空白 |
| 社区讨论 | 10% | 社区里的求推荐和讨论热度 |
| 搜索需求 | 10% | 用户是否主动搜索 |
| 替代方案 | 15% | 用户是否已用笨办法解决 |
| 访谈证据 | 10% | 深度访谈中的真实痛点 |
| 落地页转化 | 10% | CTA、留资、预约表现 |
| 付费意愿 | 10% | 支付点击、预售、真实付款 |

合计：100%

### 8.2 评分等级

| 分数 | 需求强度 | 建议 |
|---:|---|---|
| 0–39 | 低 | 不建议开发，重新定义用户或问题 |
| 40–59 | 中低 | 需要更多验证，不建议直接开发完整产品 |
| 60–74 | 中高 | 可以做窄 MVP，但需验证付费 |
| 75–89 | 高 | 建议开发 MVP，并快速找真实用户试用 |
| 90–100 | 很高 | 可进入商业化验证与付费测试 |

### 8.3 报告中不要只展示分数

最终报告应使用更容易理解的语言：

```text
当前需求强度：中高

主要证据：
1. 问卷中多数用户遇到类似问题
2. 公开评论中多次出现同类抱怨
3. 用户已经使用飞书表格 + ChatGPT 手动解决
4. 有部分用户愿意留下联系方式参与内测

主要风险：
1. 付费意愿仍未充分验证
2. 高频使用场景不够明确
3. 订阅制可能较难成立

建议：
先做一次性付费的 MVP 验证包，不要急于做复杂 SaaS。
```

---

## 9. 新增核心页面规划

### 9.0 市场信号发现页（v0.3-lite 优先）

新增页面：

```text
/discovery
```

功能：

```text
输入产品想法
AI 自动生成关键词
Tavily 搜索竞品、公开讨论、需求线索
搜索需求信号自动发现
搜索意图分类与需求强度
候选来源列表
用户勾选确认
初步信号分析并写入证据板
```

详见 [§14 Need2Code v0.3：市场信号自动发现](#14-need2code-v03市场信号自动发现) 与 [§21 v0.3 UI 规划](#21-v03-ui-规划)。

---

### 9.1 需求证据板

新增页面：

```text
/evidence
```

用途：集中展示所有验证信号。

#### 页面内容

```text
需求强度总分
证据来源数量
强信号数量
弱信号数量
主要机会
主要风险
下一步建议
各信号模块卡片
```

---

### 9.2 公开痛点分析页

新增页面：

```text
/public-signals
```

功能：

```text
添加来源
粘贴评论
上传 CSV / Excel
AI 聚类痛点
查看高频抱怨
生成机会点
```

---

### 9.3 竞品分析页

新增页面：

```text
/competitors
```

功能：

```text
添加竞品
添加竞品链接
导入竞品评论
分析差评
分析功能缺口
生成差异化策略
```

---

### 9.4 访谈分析页

新增页面：

```text
/interviews
```

功能：

```text
AI 生成访谈提纲
粘贴访谈记录
提取用户原话
提取场景
转成用户故事
生成下一轮追问
```

---

### 9.5 搜索需求页

新增页面：

```text
/search-demand
```

**v0.2-beta（已完成）：** 用户手动添加关键词、粘贴搜索建议、导入关键词表格。

**v0.3-lite 起（待做）：** 由「市场信号发现」流程自动生成，不再依赖用户手动输入关键词。

功能：

```text
自动生成关键词（问题型 / 工具型 / 替代方案 / 比较型 / 购买型 / 中英文）
搜索需求信号列表
搜索意图分类
搜索需求强度
内容机会与 SEO 机会
写入 SearchDemandSignal / 证据板
```

详见 [§15 搜索需求信号自动化](#15-搜索需求信号自动化)。

---

### 9.6 落地页测试页

新增页面：

```text
/landing-page
```

功能：

```text
AI 生成落地页
生成公开链接
记录 PV / UV
记录 CTA 点击
记录留资
记录预约
```

---

### 9.7 付费意愿测试页

新增页面：

```text
/payment-test
```

功能：

```text
生成定价方案
记录支付点击
记录人工收款
分析价格敏感度
推荐商业模式
```

---

### 9.8 综合验证报告页

新增页面：

```text
/final-report
```

功能：

```text
整合问卷、评论、访谈、搜索、转化、付费等信号
生成最终需求判断
生成 MVP 方案
生成 PRD
生成 Cursor / Claude Code Prompt
生成下一步验证计划
```

---

## 10. 数据模型升级建议

当前已有项目、假设、问卷、回答、报告等基础模型。

完整版建议新增以下模型。

### 10.1 EvidenceSource

```ts
model EvidenceSource {
  id          String   @id @default(cuid())
  projectId   String
  type        String   // survey, public_comment, competitor_review, interview, search, landing, payment, behavior
  name        String
  url         String?
  description String?
  createdAt   DateTime @default(now())
  updatedAt   DateTime @updatedAt
}
```

### 10.2 PublicComment

```ts
model PublicComment {
  id          String   @id @default(cuid())
  projectId   String
  sourceId    String?
  platform    String?
  competitor  String?
  content     String
  rating      Float?
  author      String?
  publishedAt DateTime?
  url         String?
  sentiment   String?
  painTags    Json?
  createdAt   DateTime @default(now())
}
```

### 10.3 Competitor

```ts
model Competitor {
  id          String   @id @default(cuid())
  projectId   String
  name        String
  website     String?
  category    String?
  pricing     String?
  description String?
  strengths   Json?
  weaknesses  Json?
  createdAt   DateTime @default(now())
  updatedAt   DateTime @updatedAt
}
```

### 10.4 Interview

```ts
model Interview {
  id          String   @id @default(cuid())
  projectId   String
  participant String?
  persona     String?
  transcript  String
  summary     String?
  painPoints  Json?
  quotes      Json?
  userStories Json?
  objections  Json?
  createdAt   DateTime @default(now())
  updatedAt   DateTime @updatedAt
}
```

### 10.5 SearchDemand

> **v0.3 起推荐使用 [§18 SearchDemandSignal](#18-v03-数据模型建议) 作为搜索需求信号主模型。** 下表为早期规划，可与 SearchDemandSignal 合并或迁移。

```ts
model SearchDemand {
  id          String   @id @default(cuid())
  projectId   String
  keyword     String
  platform    String?
  volume      Int?
  trend       String?
  intent      String?
  contentIdeas Json?
  createdAt   DateTime @default(now())
}
```

### 10.6 AlternativeSolution

```ts
model AlternativeSolution {
  id          String   @id @default(cuid())
  projectId   String
  name        String
  description String
  painLevel   Int?
  frequency   String?
  cost        String?
  switchingDifficulty String?
  createdAt   DateTime @default(now())
}
```

### 10.7 LandingPageExperiment

```ts
model LandingPageExperiment {
  id          String   @id @default(cuid())
  projectId   String
  title       String
  slug        String   @unique
  headline    String
  subheadline String?
  content     Json
  ctaText     String
  status      String   // draft, published, closed
  createdAt   DateTime @default(now())
  updatedAt   DateTime @updatedAt
}
```

### 10.8 LandingPageEvent

```ts
model LandingPageEvent {
  id          String   @id @default(cuid())
  experimentId String
  eventType   String   // view, cta_click, lead_submit, payment_click
  visitorId   String?
  ipHash      String?
  userAgent   String?
  metadata    Json?
  createdAt   DateTime @default(now())
}
```

### 10.9 Lead

```ts
model Lead {
  id          String   @id @default(cuid())
  projectId   String
  experimentId String?
  name        String?
  email       String?
  wechat      String?
  phone       String?
  intent      String?
  source      String?
  createdAt   DateTime @default(now())
}
```

### 10.10 PaymentSignal

```ts
model PaymentSignal {
  id          String   @id @default(cuid())
  projectId   String
  amount      Float
  currency    String
  type        String   // click, manual_paid, preorder, deposit
  payer       String?
  note        String?
  createdAt   DateTime @default(now())
}
```

### 10.11 ValidationScore

```ts
model ValidationScore {
  id          String   @id @default(cuid())
  projectId   String
  surveyScore Float?
  publicPainScore Float?
  competitorScore Float?
  communityScore Float?
  searchScore Float?
  alternativeScore Float?
  interviewScore Float?
  landingScore Float?
  paymentScore Float?
  totalScore Float
  level       String
  summary     String?
  risks       Json?
  suggestions Json?
  createdAt   DateTime @default(now())
}
```

---

## 11. API 升级建议

### 11.1 公开痛点 API

```http
POST /api/projects/:id/public-signals
GET  /api/projects/:id/public-signals
POST /api/projects/:id/public-signals/analyze
```

### 11.2 竞品分析 API

```http
POST /api/projects/:id/competitors
GET  /api/projects/:id/competitors
POST /api/projects/:id/competitors/:competitorId/reviews
POST /api/projects/:id/competitors/analyze
```

### 11.3 访谈分析 API

```http
POST /api/projects/:id/interviews
GET  /api/projects/:id/interviews
POST /api/projects/:id/interviews/:interviewId/analyze
POST /api/projects/:id/interviews/generate-guide
```

### 11.4 搜索需求 API

```http
POST /api/projects/:id/search-demand
GET  /api/projects/:id/search-demand
POST /api/projects/:id/search-demand/analyze
```

### 11.5 替代方案 API

```http
POST /api/projects/:id/alternative-solutions
GET  /api/projects/:id/alternative-solutions
POST /api/projects/:id/alternative-solutions/analyze
```

### 11.6 落地页测试 API

```http
POST /api/projects/:id/landing-pages
GET  /api/projects/:id/landing-pages
PATCH /api/landing-pages/:id
POST /api/landing-pages/:id/publish
POST /api/l/:slug/events
POST /api/l/:slug/leads
GET  /api/projects/:id/landing-pages/:id/stats
```

### 11.7 付费信号 API

```http
POST /api/projects/:id/payment-signals
GET  /api/projects/:id/payment-signals
POST /api/projects/:id/payment-signals/analyze
```

### 11.8 综合评分 API

```http
POST /api/projects/:id/validation-score
GET  /api/projects/:id/validation-score
POST /api/projects/:id/final-report
```

---

## 12. AI Prompt 升级规划

### 12.1 公开评论痛点分析 Prompt

输入：

```text
产品想法
目标用户
评论来源
评论列表
竞品名称
```

输出：

```json
{
  "pain_points": [],
  "feature_requests": [],
  "switching_signals": [],
  "pricing_objections": [],
  "mvp_opportunities": [],
  "noise_or_low_priority": [],
  "summary": ""
}
```

### 12.2 访谈记录分析 Prompt

输入：

```text
产品想法
目标用户
访谈记录
```

输出：

```json
{
  "key_quotes": [],
  "pain_points": [],
  "scenarios": [],
  "existing_solutions": [],
  "buying_objections": [],
  "user_stories": [],
  "next_questions": []
}
```

### 12.3 多信号综合判断 Prompt

输入：

```text
产品想法
问卷分析结果
公开痛点分析
竞品分析
社区讨论
搜索需求
替代方案
访谈分析
落地页转化
付费信号
```

输出：

```json
{
  "demand_strength": "low | medium_low | medium_high | high | very_high",
  "total_score": 0,
  "main_evidence": [],
  "risks": [],
  "recommended_mvp": [],
  "features_to_avoid": [],
  "business_model_suggestion": "",
  "next_validation_steps": [],
  "prd_direction": "",
  "coding_prompt_direction": ""
}
```

---

## 13. 版本路线图

> **当前已完成：v0.1-alpha → v0.2-lite → v0.2-beta → v0.3-lite → v0.3-beta → v0.3-beta polish**  
> **当前阶段：v0.3-beta stable 真实案例测试**  
> **不建议马上做：v0.3-full 多 Provider 抽象**  
> **暂缓：v0.4 用户访谈分析（案例测试之后）**

```text
v0.1-alpha：
问卷验证闭环。

v0.2-lite：
公开评论 / 竞品评论导入 + AI 痛点分析 + 基础证据板。

v0.2-beta：
导入列映射预览 + 证据板 AI 综合判断 + 多信号接入 PRD / Coding Prompt。

v0.3-lite：
市场信号自动发现：AI 生成关键词 + Tavily 搜索 + 搜索需求自动发现 + 候选来源列表 + 用户确认 + 初步信号分析。
【状态：已完成】

v0.3-beta：
URL 内容抽取 + Firecrawl + GitHub Issues 信号读取 + 替代方案自动识别。
【状态：已完成】

v0.3-beta polish：
自动公开痛点分析 + 去重 + 证据板质量提示 + QA / 文档。
【状态：已完成】

v0.3-full：
多 Provider Discovery 抽象，支持 Tavily / Exa / Brave / SerpApi / Firecrawl / GitHub 等可配置 Provider。
【状态：不建议马上做 — 先完成真实案例测试】

v0.4：
用户访谈分析 + 替代方案深度分析。
【状态：暂缓 — 案例测试之后】

v0.5：
搜索需求增强 + SEO / 关键词数据 + DataForSEO / SerpApi。

v0.6：
落地页验证 + 留资统计 + CTA 点击。

v0.7：
付费意愿 / 预售测试。

v1.0：
多信号需求验证完整版。

v2.0：
团队协作、付费套餐、模板市场、导出集成、API、白标服务。
```

### v0.1-alpha：问卷验证闭环

**状态：** 已完成。

包含：产品想法 → 验证假设 → 问卷 → H5 / 导入 → 分析 → PRD → Cursor Prompt。

---

### v0.2-lite：公开痛点 + 基础证据板

**状态：** 已完成。

包含：公开评论 / 竞品评论粘贴与导入、AI 公开痛点分析、基础需求证据板。

---

### v0.2-beta：多信号综合判断

**状态：** 已完成。

包含：导入列映射预览、证据板 AI 综合判断、公开痛点信号接入 PRD / Coding Prompt。

---

### v0.3-lite：市场信号自动发现

**状态：** ✅ 已完成。

包含：AI 关键词、Tavily 搜索、候选来源、搜索需求分析、证据板接入。

---

### v0.3-beta：URL 抽取 + GitHub 信号 + 替代方案

**状态：** ✅ 已完成。

包含：Firecrawl URL 正文抽取、GitHub Issues/Comments 导入、替代方案识别、证据板与 PRD/Prompt 接入。

---

### v0.3-beta polish：体验与数据质量

**状态：** ✅ 已完成。

包含：抽取/导入后自动公开痛点分析、URL/GitHub 去重、证据板质量提示、QA Checklist、用户指南、案例测试模板。

---

### v0.3-full：多 Provider Discovery 抽象

**状态：** ⏸ 不建议马上做。

理由：v0.3-beta stable 尚未经过充分真实案例验证；多 Provider 抽象投入大、收益不确定。应先跑完 5 个 demo 案例，再决定是否值得接 Exa / Brave / SerpApi 等。

---

### v0.4–v2.0

| 版本 | 重点 | 状态 |
|---|---|---|
| **当前阶段** | **v0.3-beta 真实案例测试 + 文档整理** | **进行中** |
| v0.4 | 用户访谈分析 + 替代方案深度分析 | **暂缓**（案例测试之后） |
| v0.5 | 搜索需求增强 + SEO / 关键词数据 + DataForSEO / SerpApi |
| v0.6 | 落地页验证 + 留资统计 + CTA 点击 |
| v0.7 | 付费意愿 / 预售测试 |
| v1.0 | 多信号需求验证完整版 |
| v2.0 | 团队协作、付费套餐、模板市场、导出集成、API、白标服务 |

---

## 14. Need2Code v0.3：市场信号自动发现

### 14.1 背景问题

当前 v0.2-beta 已经支持：

- 用户手动粘贴公开评论 / 竞品评论
- 用户上传 CSV / Excel 评论数据
- AI 公开痛点分析
- 需求证据板
- 多信号接入 PRD / Coding Prompt

但这种方式仍然存在明显体验问题：

1. 用户需要自己到处搜索评论和竞品，操作成本高。
2. 普通用户通常拿不到结构化 CSV / Excel 评论数据。
3. 用户往往没有权限从第三方平台导出评论。
4. 用户通常不知道应该搜索哪些关键词。
5. 用户无法系统性发现搜索需求信号。
6. 如果采集过程太麻烦，用户可能无法顺利进入多信号验证流程。

因此，Need2Code 后续必须从「用户手动导入信号」升级为：

> 用户输入产品想法，系统自动发现竞品名、竞品 URL、公开讨论、搜索需求和公开痛点线索，用户确认后进入 AI 分析。

---

### 14.2 v0.3 核心定位

v0.3 的核心功能应命名为：

> **市场信号自动发现（Market Signal Discovery）**

它的目标不是做全网爬虫，而是做一个合规、可控、可确认的自动发现流程：

```text
用户输入产品想法
↓
AI 自动生成搜索关键词
↓
系统调用搜索 API 找竞品、公开讨论、相关网页
↓
系统自动发现搜索需求信号
↓
返回候选来源列表
↓
用户勾选确认
↓
系统抽取可访问内容
↓
AI 分析公开痛点、竞品缺口、替代方案、搜索需求
↓
写入需求证据板
↓
影响 PRD / Cursor Prompt
```

---

### 14.3 产品原则

#### 14.3.1 做自动发现，不做黑盒爬虫

正确方式：

```text
输入产品想法 / 关键词 / URL
↓
系统发现候选来源
↓
用户确认
↓
进入 AI 分析
```

错误方式：

```text
输入关键词
↓
系统偷偷全网抓大量评论
↓
直接入库分析
```

Need2Code 应强调：

> 用户确认后再分析，不自动大规模抓取不受控数据。

#### 14.3.2 不绕登录、不绕验证码、不抓非公开数据

禁止做：

- 自动登录平台
- 绕过验证码
- 绕过反爬机制
- 批量抓取小红书 / 知乎 / 抖音 / 美团等受限评论
- 抓取手机号、微信号、身份证、住址等敏感信息
- 抓取非公开或需要权限的数据

#### 14.3.3 搜索需求信号必须自动化

Need2Code 不应该要求用户自己研究关键词。

系统应该自动：

```text
根据产品想法生成关键词
↓
自动扩展问题型关键词
↓
自动扩展工具型关键词
↓
自动扩展替代方案关键词
↓
自动扩展竞品关键词
↓
自动扩展中英文关键词
↓
自动发现搜索需求信号
↓
AI 判断搜索意图和需求强度
```

搜索需求信号应该成为：

> Need2Code 多信号验证体系中的核心信号之一。

#### 14.3.4 先做搜索 + URL 抽取 + GitHub

v0.3 不要一开始接所有平台 API。

推荐优先级：

```text
P0：Tavily / Exa 搜索
P0：Firecrawl URL 内容抽取
P0：GitHub REST API
P1：Brave Search / Exa 作为备用搜索 Provider
P2：SerpApi / DataForSEO 做搜索需求和 SEO 数据
P3：App Store Connect / Google Play Developer，只用于用户授权的自有 App 评论
P3：Apify 作为可选第三方采集 Provider
```

---

## 15. 搜索需求信号自动化

### 15.1 搜索需求信号是什么

搜索需求信号用于回答：

- 有没有人在主动搜索这个问题？
- 用户是怎么描述这个问题的？
- 用户是否已经在寻找解决方案？

搜索需求信号包括：

- 搜索关键词
- 搜索建议词
- 问题型搜索
- 工具型搜索
- 替代方案搜索
- 比较型搜索
- 购买型搜索
- SEO 长尾词
- 社区搜索词
- 中英文搜索词

---

### 15.2 搜索需求信号自动化流程

Need2Code 应支持：

```text
用户输入产品想法
↓
AI 自动生成关键词
↓
系统自动扩展相关搜索词
↓
调用搜索 API
↓
获取搜索结果、搜索建议、相关问题
↓
AI 判断搜索意图
↓
AI 判断需求强度
↓
生成 SearchDemandSignal
↓
写入证据板
```

---

### 15.3 搜索需求信号分类

系统应自动识别：

| 类型 | 示例 |
|---|---|
| problem | 简历投了没回应怎么办 |
| tool | AI 简历优化工具 |
| comparison | Notion vs 飞书 |
| alternative | Excel 替代方案 |
| buying | 简历修改服务多少钱 |
| learning | 如何写 ATS 简历 |
| workflow | ChatGPT 自动整理问卷 |
| migration | 从 Airtable 迁移到 Notion |

---

### 15.4 搜索需求强度判断

系统应自动判断：

| 强度 | 特征 |
|---|---|
| low | 泛关键词、学习型内容 |
| medium | 明确问题描述 |
| medium_high | 工具寻找、替代方案 |
| high | 购买意图、价格、迁移、效率问题 |

---

### 15.5 搜索需求信号来源

推荐来源：

```text
Tavily
Exa
Brave Search
SerpApi
DataForSEO
Google SERP
Google Related Questions
搜索建议词
```

注意：

- v0.3-lite 不要求真实搜索量
- 第一阶段重点是「发现搜索意图」
- 搜索量和 SEO 数据放到 v0.5

---

## 16. API 接入建议

### 16.1 P0：Tavily

**用途：** 市场信号搜索。

典型流程：

```text
产品想法
↓
AI 生成关键词
↓
Tavily 搜索相关竞品、公开网页、社区讨论、需求线索
↓
自动发现搜索需求信号
↓
返回标题、摘要、链接、相关内容
↓
用户勾选
↓
进入 AI 分析
```

适合能力：竞品发现、公开讨论发现、社区帖子发现、搜索需求线索发现、市场信号候选来源发现、搜索意图发现。

建议环境变量：

```env
TAVILY_API_KEY=
```

建议新增模块：

```text
src/lib/discovery/
├── keyword-generator.ts
├── search-demand-generator.ts
├── tavily-provider.ts
├── source-ranker.ts
├── discovery-types.ts
```

---

### 16.2 P0：Firecrawl

**用途：** URL 内容抽取。

典型流程：

```text
用户确认某个 URL
↓
Firecrawl 抽取页面正文
↓
转成 Markdown / JSON
↓
Need2Code 分析痛点、替代方案、竞品缺口
```

适合处理：竞品官网、帮助中心、博客、Product Hunt、GitHub 以外的公开网页、论坛帖子、公开讨论页面。

建议环境变量：

```env
FIRECRAWL_API_KEY=
```

建议新增模块：

```text
src/lib/discovery/
├── firecrawl-provider.ts
├── url-extractor.ts
```

---

### 16.3 P0：GitHub REST API

**用途：** 开发者工具、开源项目、AI 编程工具的需求信号发现。

典型流程：

```text
用户输入产品想法
↓
AI 自动生成开发者工具相关关键词
↓
系统自动搜索相关 GitHub repo
↓
AI 判断哪些 repo 与产品方向相关
↓
返回候选 repo 列表
↓
用户确认候选 repo
↓
系统读取 Issues / Issue Comments
↓
AI 提取 bug、feature request、替代方案、迁移阻力、使用场景
↓
写入公开痛点 / 竞品评论 / 替代方案信号
```

建议环境变量：

```env
GITHUB_TOKEN=
```

第一版可以支持匿名低频请求，或用户手动配置 Personal Access Token；后续再考虑 OAuth。

---

### 16.4 P1：Exa

更适合 AI 语义搜索、相似产品发现和研究型搜索。可作为 Tavily 的备用或增强 Provider。

建议抽象：

```env
DISCOVERY_SEARCH_PROVIDER=tavily
# 可选：tavily | exa | brave | serpapi
```

---

### 16.5 P1：Brave Search API

适合通用网页搜索，可作为备用搜索 Provider（成本敏感、独立索引、只需标题/摘要/URL、自动发现搜索需求）。

---

### 16.6 P2：SerpApi

适合 Google SERP、Related Questions、搜索建议词、SEO 信号增强。**不建议 v0.3 第一版优先接。**

---

### 16.7 P2：DataForSEO

适合搜索量、关键词难度、SEO 趋势。**建议放到 v0.5 或之后，不作为 v0.3 主链路。**

---

## 17. 推荐 API 组合

如果只选 3 个 API，优先选择：

| 优先级 | API | 用途 |
|---|---|---|
| P0 | Tavily | 搜索竞品、公开讨论、搜索需求线索 |
| P0 | Firecrawl | 抽取 URL 正文为 Markdown / JSON |
| P0 | GitHub REST API | 读取开发者产品 Issues / Feedback |

一句话：

```text
Tavily 负责「找得到」
Firecrawl 负责「读得懂」
GitHub API 负责「拿到高质量开发者反馈」
```

其他 API（Exa、Brave、SerpApi、DataForSEO、Apify、App Store Connect、Google Play Developer）全部作为后续 Provider，**不进入第一批主链路**。

---

## 18. v0.3 数据模型建议

### SearchDemandSignal

```ts
model SearchDemandSignal {
  id          String   @id @default(cuid())
  projectId   String
  keyword     String
  intent      String?  // learning, buying, tool, comparison, problem, alternative
  strength    String?  // low, medium, medium_high, high
  source      String?
  evidence    Json?
  createdAt   DateTime @default(now())
}
```

建议扩展字段：

```ts
searchVolume      Int?
competitionLevel  String?
trendDirection    String?
language          String?
country           String?
```

---

## 19. v0.3 API 建议

新增 API：

```http
POST /api/projects/[projectId]/discovery/generate-keywords
POST /api/projects/[projectId]/discovery/search
POST /api/projects/[projectId]/discovery/search-demand
POST /api/projects/[projectId]/discovery/analyze-search-demand
```

### 自动发现搜索需求

```http
POST /api/projects/[projectId]/discovery/search-demand
```

输入：

```json
{
  "product_idea": "AI 简历优化工具",
  "provider": "tavily"
}
```

输出：

```json
{
  "keywords": [
    {
      "keyword": "简历投了没回应怎么办",
      "intent": "problem",
      "strength": "medium_high"
    },
    {
      "keyword": "AI resume builder",
      "intent": "tool",
      "strength": "medium"
    }
  ]
}
```

---

## 20. v0.3 AI Prompt 建议

新增 Prompt：

```text
DISCOVERY_SEARCH_DEMAND_SYSTEM
discoverySearchDemandUserPrompt
```

目标：根据产品想法自动生成问题型、工具型、替代方案型、比较型、购买型、中英文关键词与 SEO 长尾词，并判断搜索意图、需求强度、MVP 机会、内容获客机会。

输出 JSON：

```json
{
  "search_demand_signals": [],
  "content_opportunities": [],
  "seo_opportunities": [],
  "summary": ""
}
```

---

## 21. v0.3 UI 规划

在「市场信号发现」页面新增 **搜索需求信号** 模块：

```text
1. 自动生成关键词
2. 搜索需求信号
3. 搜索意图分类
4. 搜索需求强度
5. 内容机会
6. SEO 机会
```

---

## 22. v0.3 不要做的内容

明确保留以下限制：

- 不做全网爬虫
- 不绕登录
- 不绕验证码
- 不抓非公开数据
- 不抓敏感个人信息
- 不承诺需求验证结果一定正确
- 不输出「项目一定能成功」这种绝对判断
- 不把搜索摘要当成强需求信号
- 不把自动发现结果直接入库为最终结论，**必须经过用户确认**
- 不在 v0.3 阶段接所有平台 API

---

## 23. 当前实现优先级结论

**当前下一步最推荐做的是：**

> **v0.3-lite：市场信号自动发现 + 搜索需求自动发现**

**第一批 API 只接：**

```text
Tavily
```

**随后再接：**

```text
Firecrawl
GitHub REST API
```

Exa、Brave、SerpApi、DataForSEO、Apify、App Store Connect、Google Play Developer 等全部作为后续 Provider，不进入第一批主链路。

---
## 24. 当前代码基础上的开发优先级

> **v0.2-lite / v0.2-beta 已完成。** 当前 P1 应转向 **v0.3-lite 市场信号自动发现**，而非继续强化手动导入路径。

### P0：先补生产化

这些不做，不建议公开推广。

```text
1. 迁移 PostgreSQL / Supabase
2. 正式部署
3. 环境变量隔离
4. 错误日志
5. 数据库备份
6. 微信内 H5 真机测试
7. AI 失败重试
8. 项目删除 UI
9. 问卷重新开启
10. 基础埋点
```

---

### P1：先做 v0.3-lite 市场信号自动发现（当前最推荐）

优先加：

```text
1. AI 自动生成搜索关键词
2. Tavily 搜索竞品、公开讨论、需求线索
3. 搜索需求信号自动发现与分析
4. 候选来源列表 + 用户勾选确认
5. 初步信号分析并写入证据板
```

随后接 v0.3-beta：

```text
6. Firecrawl URL 正文抽取
7. GitHub Issues / Comments 信号读取
8. 替代方案自动识别
```

原因：

```text
解决 v0.2 手动找数据、手动输入关键词的核心痛点
合规可控：用户确认后再分析，不做黑盒爬虫
技术难度适中，第一批仅接 Tavily
能显著增强差异化定位
```

---

### P2：再做转化与付费验证

```text
1. 落地页生成
2. 留资统计
3. CTA 点击统计
4. 定价测试
5. 人工收款记录
6. 商业模式建议
```

---

### P3：后续 Provider 与增强数据源（v0.3-full / v0.5+）

```text
v0.3-full：Exa / Brave / SerpApi 等多 Provider Discovery 抽象
v0.5：DataForSEO / SerpApi 搜索量与 SEO 数据增强
P3：App Store Connect / Google Play Developer（仅用户授权自有 App）
P3：Apify 等可选第三方采集 Provider
```

注意：

> 不做全网爬虫、不绕登录、不绕验证码、不抓非公开数据。v0.3 第一批主链路仅 Tavily → Firecrawl → GitHub REST API。详见 [§22 v0.3 不要做的内容](#22-v03-不要做的内容)。

---

## 25. MVP 升级后的产品结构

最终产品工作台建议如下：

```text
项目工作台
├── 01 项目概览
├── 02 验证假设
├── 03 市场信号发现（v0.3-lite 新增，优先）
├── 04 调研问卷
├── 05 问卷回收
├── 06 公开痛点
├── 07 竞品分析
├── 08 搜索需求
├── 09 替代方案
├── 10 用户访谈
├── 11 落地页测试
├── 12 付费意愿
├── 13 需求证据板
├── 14 综合验证报告
└── 15 PRD / Prompt
```

---

## 26. 最终版报告结构

最终综合报告应包含：

```md
# 需求验证综合报告

## 1. 产品想法概述

## 2. 目标用户

## 3. 核心假设

## 4. 问卷反馈分析

## 5. 公开痛点分析

## 6. 竞品评论分析

## 7. 社区讨论分析

## 8. 搜索需求分析

## 9. 替代方案分析

## 10. 用户访谈分析

## 11. 落地页转化分析

## 12. 付费意愿分析

## 13. 综合需求评分

## 14. 主要证据

## 15. 主要风险

## 16. 是否建议开发

## 17. 推荐 MVP

## 18. 不建议做的功能

## 19. 推荐商业模式

## 20. 下一步验证计划

## 21. PRD

## 22. Cursor / Claude Code Prompt
```

---

## 27. 完整版用户故事

### 用户故事 1：独立开发者验证 SaaS 想法

作为独立开发者，  
我希望输入一个 SaaS 想法后，系统帮我生成问卷、分析竞品评论、分析社区讨论，  
以便我判断这个想法是否值得开发。

---

### 用户故事 2：Vibe Coding 玩家生成开发需求

作为 Vibe Coding 玩家，  
我希望系统不仅告诉我用户是否需要，还能自动生成 MVP 功能列表、PRD 和 Cursor Prompt，  
以便我可以直接进入开发。

---

### 用户故事 3：产品经理验证新功能

作为产品经理，  
我希望导入用户访谈、问卷结果和竞品评论，  
以便我判断某个功能是否值得排进 Roadmap。

---

### 用户故事 4：外包团队做售前需求澄清

作为外包团队，  
我希望快速帮客户把想法转成调研问卷和需求文档，  
以便提高售前沟通效率和成交率。

---

### 用户故事 5：创业比赛团队生成调研报告

作为创业比赛团队，  
我希望用问卷、公开评论和竞品分析生成一份完整需求验证报告，  
以便用于商业计划书和路演材料。

---

### 用户故事 6：独立开发者自动发现市场信号

作为独立开发者，  
我希望只输入一个产品想法，系统就能自动发现竞品、公开讨论和搜索需求信号，  
以便我不必自己到处找评论、上传 CSV 或研究关键词，也能快速进入多信号验证流程。

---

## 28. 商业化建议

### 28.1 免费版

```text
1 个项目
生成基础问卷
最多 20 条问卷回收
基础分析报告
```

### 28.2 Starter

```text
价格：19.9–39 元 / 次
完整问卷
基础 AI 分析
Markdown 导出
```

### 28.3 Pro

```text
价格：99–199 元 / 次
问卷分析
公开评论分析
访谈分析
综合需求报告
PRD
Cursor / Claude Prompt
```

### 28.4 Studio

```text
价格：299–999 元 / 月
多个项目
多信号验证
落地页测试
留资统计
付费意愿测试
团队协作
```

### 28.5 服务型交付

```text
价格：999–4999 元 / 项目
人工辅助调研设计
人工优化访谈提纲
人工优化 PRD
人工协助做验证报告
```

早期最推荐：

> **一次性付费 + 服务型交付**，不要急着做纯订阅 SaaS。

---

## 29. 风险与注意事项

### 29.1 不要变成“万能市场调研平台”

Need2Code 的核心用户仍然是：

```text
Vibe Coding 玩家
独立开发者
产品副业人群
早期创业团队
小型外包团队
```

不要泛化成所有企业市场调研。

---

### 29.2 做自动发现，不做黑盒爬虫

v0.3 应优先支持：

```text
用户输入产品想法 / 关键词 / URL
系统自动发现候选来源
用户勾选确认后再分析
合规搜索 API（Tavily / Exa / Brave 等）
URL 正文抽取（Firecrawl）
GitHub REST API（公开 Issues / Comments）
v0.2 已支持的手动粘贴 / CSV 导入（保留作为补充）
```

禁止做：

```text
全网自动抓取竞品数据
自动爬取小红书 / 知乎 / 抖音 / 美团等受限评论
绕过登录、验证码或反爬机制
抓取非公开或需要权限的数据
抓取手机号、微信号、身份证、住址等敏感信息
```

产品原则：

> **用户确认后再分析，不自动大规模抓取不受控数据；不把搜索摘要当成强需求信号；不把自动发现结果直接入库为最终结论。**

---

### 29.3 需求评分不能伪装成绝对结论

系统应该输出：

```text
建议判断
证据依据
置信度
风险
下一步验证建议
```

而不是输出：

```text
这个项目一定能赚钱
这个项目一定不能做
```

---

### 29.4 付费意愿必须用强信号验证

问卷中的“愿意付费”不能直接等同于真实付费。

Need2Code 应提醒用户：

```text
付费意愿最好通过留资、预约、支付点击、预售或真实付款验证。
```

---

## 30. 最终定位文案

### 30.1 一句话定位

> **Need2Code 是给 Vibe Coding 玩家和早期产品团队使用的 AI 多信号需求验证工作台。用户只需要输入一个产品想法，系统会自动发现相关竞品、公开讨论、搜索需求和市场信号，并结合问卷、公开评论、替代方案和用户行为，判断这个想法是否值得做，最终生成 MVP、PRD 和 Cursor / Claude Code Prompt。**

### 30.2 首页主标题

> **先验证需求，再开始 Vibe Coding。**

### 30.3 首页副标题

> 输入一个产品想法，Need2Code 会自动发现竞品、公开讨论和搜索需求信号，结合问卷与多信号证据板，帮你判断该不该做，并生成 MVP、PRD 与 Cursor / Claude Code 开发提示词。

### 30.4 核心卖点

```text
不是问卷工具，而是多信号需求验证工作台
不是手动找数据，而是自动发现市场信号
不是只看图表，而是判断该不该做
不是只生成报告，而是直接转成开发需求
不是凭感觉写代码，而是基于多信号证据 Vibe Coding
```

---

## 31. 下一步最推荐顺序（ready for limited maintainer alpha）

基于 **P0 polish 完成 + alpha 材料就绪**，当前最推荐的实际顺序是：

```text
第 1 步（当前最优先）：Limited maintainer alpha — 3–5 trials
- 见 docs/Need2Code_Maintainer_Alpha_Plan.md
- 招募：docs/alpha/Maintainer_Alpha_Outreach.md
- 记录：docs/alpha/Maintainer_Alpha_Session_Template.md
- 路径：GitHub import → evidence board → PRD → Prompt → 真实反馈

第 2 步：Productionization assessment（仅当 Decision Gate 满足）
- 见 docs/Need2Code_v0.3_beta_Validation_Summary.md §7
- 满足后 → 评估 PostgreSQL / Supabase、部署、内测、轻付费

第 3 步（alpha 期间并行，非阻塞）：P1 polish
- Tavily SEO 过滤、Firecrawl 提示、single-repo bias UI 等

第 4 步（暂缓）：v0.3-full / v0.4 / 落地页 / 付费 / 微信小程序 / 生产部署
```

**暂缓（alpha 前不做）：**

- v0.3-full 多 Provider 抽象
- v0.4 访谈模块
- 落地页测试
- 付费系统
- 微信小程序
- 生产部署
- PostgreSQL migration

---

## 32. 结论

Need2Code 当前已完成 **v0.1-alpha → v0.2-lite → v0.2-beta → v0.3-lite → v0.3-beta → v0.3-beta polish**：

> **问卷验证闭环 + 手动多信号导入 + 自动市场发现（Tavily）+ URL 抽取（Firecrawl）+ GitHub 信号 + 替代方案识别 + 证据板综合判断 + 多信号 PRD / Prompt 链路已经跑通。**

**当前版本：v0.3-beta stable — ready for limited maintainer alpha（目标 3–5 人）。**

Case 01 + Case 05 显示，Need2Code 在证据引用、风险披露、相关性控制和基于现有代码库的 Cursor Prompt 可执行性方面明显优于直接问 AI。H4 部分成立；最强 wedge 为 **GitHub-first maintainer 工作流**。

下一阶段 **不应做 v0.3-full / v0.4 / 落地页 / 付费 / 生产部署**，而应优先：

> **Limited maintainer alpha（3–5 trials）→ 通过 Decision Gate 后再评估生产化。**

相关文档：

- [Need2Code_Maintainer_Alpha_Plan.md](./Need2Code_Maintainer_Alpha_Plan.md)
- [alpha/Maintainer_Alpha_Session_Template.md](./alpha/Maintainer_Alpha_Session_Template.md)
- [alpha/Maintainer_Alpha_Outreach.md](./alpha/Maintainer_Alpha_Outreach.md)
- [Need2Code_v0.3_beta_Validation_Summary.md](./Need2Code_v0.3_beta_Validation_Summary.md)
- [Need2Code_v0.3_beta_Alpha_Readiness_Checklist.md](./Need2Code_v0.3_beta_Alpha_Readiness_Checklist.md)
- [Need2Code_v0.3_beta_User_Guide.md](./Need2Code_v0.3_beta_User_Guide.md)
- [Need2Code_v0.3_beta_Demo_Cases.md](./Need2Code_v0.3_beta_Demo_Cases.md)
- [Need2Code_v0.3_beta_Case_Test_Template.md](./Need2Code_v0.3_beta_Case_Test_Template.md)
- [Need2Code_v0.3_beta_QA_Checklist.md](./Need2Code_v0.3_beta_QA_Checklist.md)
- [cases/Case_01_Need2Code_Meta_Validation.md](./cases/Case_01_Need2Code_Meta_Validation.md)
- [cases/Case_05_Developer_Maintainer_Tool.md](./cases/Case_05_Developer_Maintainer_Tool.md)

最终完整版的 Need2Code 应该帮助用户回答三个最关键的问题：

```text
1. 这个需求真实吗？
2. 这个需求值得做吗？
3. 如果值得做，第一版到底应该做什么？
```

并进一步输出：

```text
MVP 功能优先级
PRD
Cursor / Claude Code Prompt
商业模式建议
下一步验证计划
```

这将使 Need2Code 从普通 AI 问卷生成工具，升级为真正面向 Vibe Coding 玩家和早期产品团队的：

> **AI Product Validation & Coding Requirement Workspace**
