# 问需 Code（Need2Code）产品开发文档

> 版本：MVP v0.1  
> 文档类型：产品开发文档 / PRD / 技术实现说明  
> 覆盖范围：第一阶段 Web MVP + 第二阶段轻量 H5 问卷页  
> 产品定位：给 Vibe Coding 玩家的 AI 需求验证工作台  
> 核心主张：先验证需求，再开始 Vibe Coding。

---

## 1. 产品概述

### 1.1 产品名称

中文名：问需 Code  
英文名：Need2Code

### 1.2 一句话定位

问需 Code 是一个面向 Vibe Coding 玩家、独立开发者和产品副业人群的 AI 需求验证工作台，帮助用户把一个产品想法快速转化为验证假设、调研问卷、用户反馈分析、MVP 功能优先级、PRD 和 Cursor / Claude Code 开发提示词。

### 1.3 产品不是做什么

问需 Code 不是传统问卷工具，也不是通用表单工具。

它不以「创建漂亮问卷」为核心，而是以「判断一个想法是否值得做，并把调研结果转成开发需求」为核心。

传统问卷工具的终点是：

```text
问卷结果
统计图表
Excel 数据
```

问需 Code 的终点是：

```text
是否值得做
目标用户画像
痛点强度判断
MVP 功能优先级
不建议开发的功能
PRD
用户故事
开发任务
Cursor / Claude Code Prompt
```

### 1.4 核心问题

Vibe Coding 降低了写代码的门槛，但没有降低判断需求是否成立的门槛。

很多用户会遇到以下问题：

1. 有很多产品想法，但不知道哪个值得做。
2. 会用 AI 写代码，但不会做市场调研。
3. 会发问卷，但不会设计不诱导的问题。
4. 回收了反馈，但不知道如何分析。
5. 分析完用户反馈，仍然不知道 MVP 第一版该做什么。
6. 不知道如何把调研结论转成 Cursor / Claude Code 能直接执行的开发提示词。

问需 Code 要解决的是「市场调研」和「AI 编程」之间的断层。

---

## 2. 目标用户

### 2.1 核心用户

#### 2.1.1 Vibe Coding 玩家

特征：

- 会使用 Cursor、Claude Code、Lovable、Bolt、Replit、v0 等 AI 开发工具。
- 经常有产品想法。
- 希望快速做出 MVP。
- 缺少需求验证和产品设计经验。

核心诉求：

- 少做没人要的功能。
- 在开发前判断需求是否成立。
- 快速获得可以丢给 AI 编程工具的开发提示词。

#### 2.1.2 独立开发者

特征：

- 有技术能力。
- 想做副业产品、小工具、SaaS、微信小程序或网站。
- 不一定擅长用户调研和商业验证。

核心诉求：

- 快速验证市场。
- 从反馈里提炼功能优先级。
- 形成清晰的 MVP 开发计划。

#### 2.1.3 产品经理 / 副业创业者

特征：

- 懂产品，但可能不会写代码。
- 正在借助 AI 开发工具完成产品原型。
- 需要把想法转成可执行需求文档。

核心诉求：

- 快速生成调研问卷。
- 自动分析用户反馈。
- 输出 PRD、用户故事和功能清单。

#### 2.1.4 小型外包团队

特征：

- 帮客户做网站、小程序、内部工具。
- 经常需要做需求澄清。
- 客户需求模糊，经常改需求。

核心诉求：

- 用标准化流程收集客户需求。
- 把客户反馈转成明确开发范围。
- 降低反复沟通成本。

### 2.2 非核心用户

以下用户暂时不是 MVP 重点：

- 大型企业市场研究团队。
- 专业调研公司。
- 需要复杂统计学建模的研究人员。
- 需要大规模样本平台投放的用户。
- 只想做考试、投票、报名表的用户。

---

## 3. 产品目标

### 3.1 MVP 阶段目标

MVP 要验证三件事：

1. 用户是否愿意用 AI 生成需求验证问卷。
2. 用户是否愿意导入问卷结果，让 AI 帮他分析是否值得做。
3. 用户是否认为「调研结果转 PRD / Cursor Prompt」有价值，并愿意为此付费。

### 3.2 第一阶段：Web MVP 目标

Web MVP 的目标是验证核心价值链路：

```text
产品想法
↓
AI 拆解验证假设
↓
AI 生成调研问卷
↓
用户复制到问卷平台或使用 H5 链接
↓
导入问卷结果 CSV / Excel
↓
AI 生成调研分析报告
↓
AI 生成 MVP 功能优先级
↓
AI 生成 PRD 和 Cursor Prompt
```

第一阶段不追求完整问卷系统，不做复杂编辑器，不做团队协作。

### 3.3 第二阶段：轻量 H5 问卷页目标

H5 问卷页的目标是降低用户发问卷和回收数据的成本。

核心链路：

```text
Web 后台生成问卷
↓
一键发布为 H5 问卷链接
↓
用户分享到微信群 / 朋友圈 / 私聊
↓
受访者在手机端填写
↓
数据自动进入 Web 后台
↓
用户生成分析报告和开发需求
```

H5 不是独立产品，而是 Web 工作台的移动端问卷收集入口。

---

## 4. MVP 范围

### 4.1 MVP 必做功能

#### Web MVP

1. 用户登录 / 注册。
2. 新建产品想法。
3. 输入产品想法信息。
4. AI 拆解验证假设。
5. AI 生成调研问卷。
6. 用户编辑问卷问题。
7. 导出问卷为 Markdown / 文本。
8. 导入问卷结果 CSV / Excel。
9. AI 分析问卷结果。
10. 输出调研报告。
11. 输出 MVP 功能优先级。
12. 输出 PRD。
13. 输出 Cursor / Claude Code Prompt。
14. 项目列表和项目详情页。

#### H5 问卷页

1. Web 后台一键发布问卷。
2. 生成公开 H5 问卷链接。
3. 手机端填写问卷。
4. 表单提交。
5. 回收数据进入对应项目。
6. 问卷关闭 / 开启。
7. 基础防重复提交机制。

### 4.2 MVP 暂不做功能

以下功能不进入 MVP：

1. 复杂问卷逻辑跳转。
2. 题库市场。
3. 团队协作。
4. 多人权限系统。
5. 样本投放平台。
6. 受访者激励系统。
7. 自动抓取社交平台用户。
8. 微信小程序原生版本。
9. 支付系统深度集成。
10. 企业级数据看板。
11. 多语言版本。
12. 自动发布到问卷星、腾讯问卷、飞书问卷。
13. GitHub Issues 自动创建。
14. Notion / 飞书文档深度同步。

---

## 5. 核心用户流程

### 5.1 Web MVP 用户流程

```text
用户注册 / 登录
↓
创建一个新项目
↓
输入产品想法
↓
AI 生成验证假设
↓
用户确认 / 修改假设
↓
AI 生成问卷问题
↓
用户编辑问卷
↓
用户选择：
  A. 复制到第三方问卷平台
  B. 发布为 H5 问卷链接
↓
用户回收数据
↓
用户导入 CSV / Excel，或使用 H5 自动回收数据
↓
AI 生成调研分析报告
↓
AI 生成 MVP 功能优先级
↓
AI 生成 PRD
↓
AI 生成 Cursor / Claude Code Prompt
↓
用户复制 Prompt 开始开发
```

### 5.2 H5 问卷填写流程

```text
受访者打开 H5 链接
↓
查看问卷标题和说明
↓
填写问题
↓
提交问卷
↓
看到感谢页
↓
可选：留下联系方式 / 加入访谈
```

### 5.3 AI 分析流程

```text
问卷问题
+
用户回答
+
原始产品想法
+
验证假设
↓
AI 分析
↓
输出：
  - 样本质量判断
  - 目标用户匹配度
  - 需求强度
  - 痛点排序
  - 现有替代方案
  - 付费意愿
  - 高频关键词
  - 值得做 / 暂缓 / 不建议做
  - MVP 功能建议
  - 不建议第一版开发的功能
```

---

## 6. 功能模块设计

## 6.1 账户模块

### 6.1.1 功能说明

支持用户注册、登录和退出。

### 6.1.2 MVP 要求

可选方案：

- Supabase Auth
- Clerk
- NextAuth

MVP 建议使用 Supabase Auth，降低技术复杂度。

### 6.1.3 用户字段

| 字段 | 类型 | 说明 |
|---|---|---|
| id | uuid | 用户 ID |
| email | string | 邮箱 |
| name | string | 用户昵称 |
| avatar_url | string | 头像 |
| created_at | datetime | 注册时间 |
| updated_at | datetime | 更新时间 |

---

## 6.2 项目模块

### 6.2.1 功能说明

项目是产品想法验证的基本单位。

每个项目包含：

- 产品想法
- 目标用户
- 验证假设
- 问卷
- 问卷回收数据
- AI 分析报告
- PRD
- Cursor Prompt

### 6.2.2 项目状态

| 状态 | 含义 |
|---|---|
| draft | 草稿 |
| hypotheses_generated | 已生成验证假设 |
| survey_generated | 已生成问卷 |
| survey_published | 问卷已发布 |
| responses_collected | 已收集反馈 |
| analysis_generated | 已生成分析报告 |
| prd_generated | 已生成 PRD |
| archived | 已归档 |

### 6.2.3 项目字段

| 字段 | 类型 | 说明 |
|---|---|---|
| id | uuid | 项目 ID |
| user_id | uuid | 所属用户 |
| title | string | 项目名称 |
| idea_description | text | 产品想法描述 |
| target_users | text | 目标用户 |
| problem_statement | text | 想解决的问题 |
| expected_solution | text | 预想解决方案 |
| expected_pricing | text | 预期收费方式 |
| assumptions | jsonb | 用户原始假设 |
| status | string | 项目状态 |
| created_at | datetime | 创建时间 |
| updated_at | datetime | 更新时间 |

---

## 6.3 AI 验证假设生成模块

### 6.3.1 功能说明

根据用户输入的产品想法，AI 自动拆解需要验证的关键假设。

### 6.3.2 输入

用户需要填写：

1. 产品名称 / 暂定名称。
2. 产品想法描述。
3. 目标用户。
4. 想解决的问题。
5. 当前用户如何解决这个问题。
6. 预期收费方式。
7. 想优先验证的问题。

### 6.3.3 输出

AI 输出 5 到 8 条验证假设。

每条假设包含：

| 字段 | 说明 |
|---|---|
| hypothesis | 假设内容 |
| why_it_matters | 为什么重要 |
| validation_method | 如何验证 |
| risk_level | 风险等级：high / medium / low |
| related_questions | 建议问卷方向 |

### 6.3.4 示例输出

```json
[
  {
    "hypothesis": "目标用户确实存在高频需求，而不是偶尔好奇。",
    "why_it_matters": "如果需求频率太低，用户可能不会持续使用或付费。",
    "validation_method": "询问过去 30 天内遇到该问题的次数。",
    "risk_level": "high",
    "related_questions": ["过去一个月你遇到这个问题几次？"]
  }
]
```

---

## 6.4 AI 问卷生成模块

### 6.4.1 功能说明

根据产品想法和验证假设，生成一份 10 到 15 题的需求验证问卷。

### 6.4.2 问题类型

MVP 支持以下题型：

| 题型 | 说明 |
|---|---|
| single_choice | 单选题 |
| multiple_choice | 多选题 |
| text | 开放文本题 |
| rating | 评分题 |
| number | 数字题 |

MVP 暂不支持：

- 矩阵题
- 文件上传题
- 多级联动题
- 复杂逻辑跳转

### 6.4.3 问题结构

每个问题包含：

| 字段 | 说明 |
|---|---|
| id | 问题 ID |
| type | 问题类型 |
| title | 问题标题 |
| description | 问题补充说明 |
| required | 是否必填 |
| options | 选项 |
| validation_goal | 该问题验证的假设 |
| analysis_hint | 后续分析提示 |
| order_index | 排序 |

### 6.4.4 问卷设计原则

AI 生成问卷时必须遵守以下原则：

1. 避免诱导性问题。
2. 优先询问过去行为，而不是未来想象。
3. 区分「感兴趣」和「愿意付费」。
4. 询问现有替代方案。
5. 询问问题频率和强度。
6. 询问用户当前是否已经为此付出成本。
7. 尽量控制在 3 分钟内完成。
8. 必须包含至少 1 个开放问题。
9. 必须包含至少 1 个付费意愿问题。
10. 必须包含至少 1 个功能优先级问题。

---

## 6.5 问卷编辑模块

### 6.5.1 功能说明

用户可以对 AI 生成的问卷进行轻量编辑。

### 6.5.2 MVP 编辑能力

支持：

1. 修改问题标题。
2. 修改问题说明。
3. 修改选项。
4. 调整问题顺序。
5. 删除问题。
6. 新增问题。
7. 设置是否必填。

不支持：

1. 复杂逻辑跳转。
2. 样式主题编辑。
3. 多页面问卷。
4. 随机题序。
5. 条件显示。

---

## 6.6 问卷发布模块

### 6.6.1 Web MVP 发布方式

第一阶段支持：

1. 复制问卷文本。
2. 导出 Markdown。
3. 手动复制到问卷星、腾讯问卷、飞书问卷、金数据、Google Forms。

### 6.6.2 第二阶段 H5 发布方式

第二阶段支持：

1. 一键发布 H5 问卷。
2. 生成公开链接。
3. 分享到微信、微信群、朋友圈、私聊。
4. 开启或关闭问卷。
5. 设置提交后感谢语。

### 6.6.3 H5 链接格式

建议格式：

```text
https://need2code.com/s/{survey_public_id}
```

或：

```text
https://need2code.com/form/{survey_public_id}
```

---

## 6.7 问卷回收模块

### 6.7.1 第一阶段 CSV / Excel 导入

用户可以从第三方问卷平台导出结果，再导入问需 Code。

支持格式：

- CSV
- XLSX

导入后系统需要：

1. 识别表头。
2. 匹配问题。
3. 展示导入预览。
4. 允许用户确认导入。
5. 保存原始回答数据。

### 6.7.2 第二阶段 H5 自动回收

H5 问卷提交后，回答自动写入数据库。

每份回答记录：

| 字段 | 说明 |
|---|---|
| response_id | 回答 ID |
| survey_id | 问卷 ID |
| respondent_id | 受访者匿名 ID |
| answers | 回答内容 |
| submitted_at | 提交时间 |
| ip_hash | IP 哈希 |
| user_agent | 浏览器信息 |
| source | 来源 |
| referrer | 来源页面 |

### 6.7.3 防重复提交

MVP 防重复策略：

1. 同一浏览器 localStorage 标记。
2. 同一 IP + User Agent + 问卷 ID 的短时间限制。
3. 不强制登录，避免降低填写率。

注意：MVP 的防重复只做轻量判断，不做强身份认证。

---

## 6.8 AI 分析报告模块

### 6.8.1 功能说明

系统根据问卷问题、回收回答、产品想法和验证假设，生成结构化分析报告。

### 6.8.2 报告结构

报告包含以下部分：

1. 执行摘要。
2. 样本质量判断。
3. 目标用户匹配度。
4. 需求强度判断。
5. 高频痛点。
6. 现有替代方案。
7. 付费意愿分析。
8. 功能需求排序。
9. 风险点。
10. 结论：值得做 / 暂缓 / 不建议做。
11. 下一步建议。

### 6.8.3 判断标准

AI 分析时需要参考以下维度：

| 维度 | 说明 |
|---|---|
| 频率 | 用户是否经常遇到该问题 |
| 强度 | 用户是否觉得该问题痛苦 |
| 现有替代方案 | 用户现在如何解决 |
| 成本 | 用户是否已经花钱或花时间解决 |
| 付费意愿 | 用户是否愿意为更好方案付费 |
| 目标用户匹配 | 回答者是否是目标用户 |
| 功能集中度 | 用户需求是否集中 |
| 样本质量 | 样本量和样本来源是否可靠 |

### 6.8.4 分析结论等级

| 结论 | 含义 |
|---|---|
| strong_go | 值得做，建议进入 MVP 开发 |
| weak_go | 可以做，但需要缩小范围 |
| pivot | 需求方向需要调整 |
| wait | 样本不足，暂缓判断 |
| no_go | 不建议开发 |

---

## 6.9 MVP 功能优先级模块

### 6.9.1 功能说明

根据调研结果，AI 输出第一版 MVP 应该做什么、不该做什么。

### 6.9.2 输出结构

```json
{
  "must_have": [],
  "should_have": [],
  "could_have": [],
  "not_now": []
}
```

### 6.9.3 优先级原则

AI 必须遵守以下原则：

1. 优先解决最高频、最高痛的问题。
2. 优先选择可以快速验证商业价值的功能。
3. 不为少数用户开发复杂功能。
4. 不因为用户说「想要」就直接加入 MVP。
5. 明确指出哪些功能应该延后。
6. 输出每个功能背后的用户反馈依据。

---

## 6.10 PRD 生成模块

### 6.10.1 功能说明

系统根据调研结果和 MVP 功能优先级，生成一份适合开发的 PRD。

### 6.10.2 PRD 结构

生成的 PRD 至少包含：

1. 产品背景。
2. 目标用户。
3. 核心问题。
4. MVP 目标。
5. 用户故事。
6. 功能范围。
7. 页面结构。
8. 核心流程。
9. 数据结构建议。
10. 非功能要求。
11. 不做什么。
12. 验收标准。
13. 后续迭代方向。

---

## 6.11 Cursor / Claude Code Prompt 生成模块

### 6.11.1 功能说明

系统将 PRD 转化为适合 AI 编程工具执行的开发提示词。

### 6.11.2 Prompt 类型

MVP 支持生成：

1. 总体项目开发 Prompt。
2. 数据库建模 Prompt。
3. 页面开发 Prompt。
4. API 开发 Prompt。
5. Bug 修复 / 迭代 Prompt。
6. 测试用例 Prompt。

### 6.11.3 Prompt 输出要求

Prompt 必须包含：

1. 技术栈。
2. 项目目标。
3. 页面列表。
4. 数据表结构。
5. 核心业务流程。
6. 功能范围。
7. 不要实现的功能。
8. 验收标准。
9. UI 风格要求。

---

## 7. 页面设计

## 7.1 Web 页面列表

### 7.1.1 Landing Page

路径：

```text
/
```

目标：

- 说明产品价值。
- 引导用户创建第一个需求验证项目。

主要内容：

1. Hero 标题。
2. 产品定位。
3. 三步流程。
4. 示例输出。
5. CTA：免费开始验证。
6. FAQ。

建议文案：

```text
先验证需求，再开始 Vibe Coding。

输入一个产品想法，AI 帮你生成调研问卷；
导入回收结果后，自动输出 MVP 功能优先级、PRD 和 Cursor 开发提示词。
```

---

### 7.1.2 登录 / 注册页

路径：

```text
/login
/signup
```

MVP 支持邮箱登录即可。

---

### 7.1.3 项目列表页

路径：

```text
/dashboard
```

显示：

1. 项目名称。
2. 当前状态。
3. 创建时间。
4. 回收数量。
5. 最近更新时间。
6. 新建项目按钮。

---

### 7.1.4 新建项目页

路径：

```text
/projects/new
```

表单字段：

1. 项目名称。
2. 产品想法描述。
3. 目标用户。
4. 想解决的问题。
5. 当前替代方案。
6. 预期收费方式。
7. 最想验证的问题。

提交后进入项目详情页。

---

### 7.1.5 项目详情页

路径：

```text
/projects/{project_id}
```

项目详情页是核心工作台。

建议分为以下 Tab：

1. 概览。
2. 验证假设。
3. 问卷。
4. 回收数据。
5. 分析报告。
6. PRD。
7. Coding Prompt。

---

### 7.1.6 验证假设页 / Tab

功能：

1. 点击「生成验证假设」。
2. 展示 AI 输出的假设。
3. 支持编辑、删除、增加假设。
4. 确认后生成问卷。

---

### 7.1.7 问卷编辑页 / Tab

功能：

1. 点击「生成问卷」。
2. 展示问题列表。
3. 支持编辑问题和选项。
4. 支持导出 Markdown。
5. 支持复制纯文本。
6. 第二阶段支持发布为 H5。

---

### 7.1.8 回收数据页 / Tab

第一阶段功能：

1. 上传 CSV / Excel。
2. 数据预览。
3. 确认导入。
4. 显示回答数量。

第二阶段功能：

1. 查看 H5 自动回收数据。
2. 查看提交时间。
3. 导出回答数据。

---

### 7.1.9 分析报告页 / Tab

功能：

1. 点击「生成分析报告」。
2. 显示报告内容。
3. 支持重新生成。
4. 支持导出 Markdown。
5. 支持复制。

---

### 7.1.10 PRD 页 / Tab

功能：

1. 点击「生成 PRD」。
2. 显示结构化 PRD。
3. 支持编辑。
4. 支持导出 Markdown。
5. 支持复制。

---

### 7.1.11 Coding Prompt 页 / Tab

功能：

1. 生成 Cursor Prompt。
2. 生成 Claude Code Prompt。
3. 支持复制。
4. 支持按模块拆分 Prompt。

---

## 7.2 H5 页面列表

### 7.2.1 H5 问卷填写页

路径：

```text
/s/{survey_public_id}
```

功能：

1. 展示问卷标题。
2. 展示问卷说明。
3. 展示问题。
4. 支持单选、多选、文本、评分、数字题。
5. 提交回答。
6. 基础必填校验。
7. 移动端适配。

---

### 7.2.2 H5 提交成功页

路径：

```text
/s/{survey_public_id}/thanks
```

显示：

1. 感谢语。
2. 可选：留下联系方式。
3. 可选：邀请参与访谈。
4. 可选：返回上一页。

---

### 7.2.3 H5 问卷关闭页

当问卷状态为 closed 时展示：

```text
这份问卷已经结束，感谢关注。
```

---

## 8. 数据库设计

以下以 PostgreSQL / Supabase 为建议方案。

## 8.1 users

如果使用 Supabase Auth，可直接使用 auth.users，并扩展 profiles 表。

### profiles

```sql
create table profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text,
  name text,
  avatar_url text,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);
```

---

## 8.2 projects

```sql
create table projects (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  idea_description text not null,
  target_users text,
  problem_statement text,
  current_alternatives text,
  expected_solution text,
  expected_pricing text,
  key_questions text,
  status text not null default 'draft',
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);
```

---

## 8.3 hypotheses

```sql
create table hypotheses (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  hypothesis text not null,
  why_it_matters text,
  validation_method text,
  risk_level text,
  related_questions jsonb default '[]'::jsonb,
  order_index int default 0,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);
```

---

## 8.4 surveys

```sql
create table surveys (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  title text not null,
  description text,
  status text not null default 'draft',
  public_id text unique,
  thank_you_message text,
  allow_anonymous boolean default true,
  published_at timestamptz,
  closed_at timestamptz,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);
```

---

## 8.5 survey_questions

```sql
create table survey_questions (
  id uuid primary key default gen_random_uuid(),
  survey_id uuid not null references surveys(id) on delete cascade,
  type text not null,
  title text not null,
  description text,
  required boolean default false,
  options jsonb default '[]'::jsonb,
  validation_goal text,
  analysis_hint text,
  order_index int default 0,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);
```

---

## 8.6 survey_responses

```sql
create table survey_responses (
  id uuid primary key default gen_random_uuid(),
  survey_id uuid not null references surveys(id) on delete cascade,
  respondent_id text,
  answers jsonb not null,
  source text,
  referrer text,
  ip_hash text,
  user_agent text,
  submitted_at timestamptz default now()
);
```

---

## 8.7 imported_response_files

```sql
create table imported_response_files (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  survey_id uuid references surveys(id) on delete set null,
  file_name text,
  file_url text,
  file_type text,
  row_count int default 0,
  status text default 'uploaded',
  created_at timestamptz default now()
);
```

---

## 8.8 ai_outputs

统一存储 AI 生成结果。

```sql
create table ai_outputs (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  type text not null,
  content jsonb not null,
  model_name text,
  prompt_version text,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);
```

type 可选值：

| type | 说明 |
|---|---|
| hypotheses | 验证假设 |
| survey | 问卷 |
| analysis_report | 分析报告 |
| mvp_features | MVP 功能优先级 |
| prd | PRD |
| coding_prompt | Coding Prompt |

---

## 9. API 设计

以下以 Next.js App Router API Routes 为例。

## 9.1 项目 API

### 创建项目

```http
POST /api/projects
```

请求体：

```json
{
  "title": "AI 简历优化工具",
  "idea_description": "帮助应届生快速优化简历",
  "target_users": "应届毕业生",
  "problem_statement": "不知道简历哪里写得不好",
  "current_alternatives": "找朋友看、买模板、找简历老师",
  "expected_pricing": "19.9 元一次"
}
```

响应：

```json
{
  "id": "project_id",
  "status": "draft"
}
```

### 获取项目列表

```http
GET /api/projects
```

### 获取项目详情

```http
GET /api/projects/{project_id}
```

### 更新项目

```http
PATCH /api/projects/{project_id}
```

---

## 9.2 AI API

### 生成验证假设

```http
POST /api/ai/generate-hypotheses
```

请求体：

```json
{
  "project_id": "project_id"
}
```

响应：

```json
{
  "hypotheses": []
}
```

### 生成问卷

```http
POST /api/ai/generate-survey
```

请求体：

```json
{
  "project_id": "project_id",
  "hypothesis_ids": []
}
```

### 生成分析报告

```http
POST /api/ai/analyze-responses
```

请求体：

```json
{
  "project_id": "project_id",
  "survey_id": "survey_id"
}
```

### 生成 PRD

```http
POST /api/ai/generate-prd
```

### 生成 Coding Prompt

```http
POST /api/ai/generate-coding-prompt
```

---

## 9.3 问卷 API

### 创建 / 更新问卷

```http
POST /api/surveys
PATCH /api/surveys/{survey_id}
```

### 发布问卷

```http
POST /api/surveys/{survey_id}/publish
```

响应：

```json
{
  "public_url": "https://need2code.com/s/abc123"
}
```

### 关闭问卷

```http
POST /api/surveys/{survey_id}/close
```

### 获取公开问卷

```http
GET /api/public/surveys/{public_id}
```

### 提交公开问卷回答

```http
POST /api/public/surveys/{public_id}/responses
```

请求体：

```json
{
  "answers": {
    "question_id_1": "回答内容",
    "question_id_2": ["选项 A", "选项 B"]
  }
}
```

---

## 9.4 文件导入 API

### 上传 CSV / Excel

```http
POST /api/imports/responses
```

请求类型：

```text
multipart/form-data
```

字段：

| 字段 | 说明 |
|---|---|
| project_id | 项目 ID |
| survey_id | 问卷 ID，可选 |
| file | CSV / Excel 文件 |

### 导入预览

```http
GET /api/imports/{import_id}/preview
```

### 确认导入

```http
POST /api/imports/{import_id}/confirm
```

---

## 10. AI Prompt 设计

## 10.1 生成验证假设 Prompt

### System Prompt

```text
你是一名擅长早期产品验证、用户调研和 MVP 设计的产品顾问。
你的任务不是鼓励用户盲目开发，而是帮助用户识别一个产品想法中最需要验证的风险假设。
请优先关注真实痛点、目标用户匹配度、现有替代方案、使用频率、付费意愿和 MVP 范围。
输出必须结构化，不要输出泛泛建议。
```

### User Prompt 模板

```text
请根据以下产品想法，拆解 5 到 8 个最关键的验证假设。

产品名称：
{{title}}

产品想法：
{{idea_description}}

目标用户：
{{target_users}}

想解决的问题：
{{problem_statement}}

用户当前替代方案：
{{current_alternatives}}

预期收费方式：
{{expected_pricing}}

我最想验证的问题：
{{key_questions}}

请按 JSON 输出，每个假设包含：
- hypothesis
- why_it_matters
- validation_method
- risk_level
- related_questions
```

---

## 10.2 生成问卷 Prompt

### System Prompt

```text
你是一名专业的用户研究员和产品经理。
你要为一个早期产品想法设计需求验证问卷。
问卷目标不是让用户说好听话，而是验证需求是否真实存在、是否高频、是否痛、是否已有替代方案、是否有付费意愿。
请避免诱导性问题，优先询问过去行为和真实经历。
```

### User Prompt 模板

```text
请根据以下产品想法和验证假设，生成一份 10 到 15 题的需求验证问卷。

产品想法：
{{idea_description}}

目标用户：
{{target_users}}

验证假设：
{{hypotheses}}

要求：
1. 问卷预计 3 分钟内完成。
2. 必须包含用户背景题、痛点频率题、现有替代方案题、付费意愿题、功能优先级题和开放题。
3. 每个问题都要说明它验证哪个假设。
4. 避免“你会不会使用某产品”这种过于想象的问题。
5. 输出 JSON。

每个问题包含：
- type
- title
- description
- required
- options
- validation_goal
- analysis_hint
```

---

## 10.3 分析问卷结果 Prompt

### System Prompt

```text
你是一名严格、理性的早期产品验证顾问。
你不会因为用户想做某个产品就默认它值得做。
你需要基于问卷结果判断需求强度、样本质量、付费意愿和 MVP 方向。
请指出不确定性和风险，不要过度乐观。
```

### User Prompt 模板

```text
请分析以下产品想法的问卷结果，并输出一份结构化调研分析报告。

产品想法：
{{idea_description}}

目标用户：
{{target_users}}

验证假设：
{{hypotheses}}

问卷问题：
{{questions}}

问卷回答：
{{responses}}

请输出：
1. 执行摘要
2. 样本质量判断
3. 目标用户匹配度
4. 需求强度
5. 高频痛点
6. 现有替代方案
7. 付费意愿
8. 功能优先级
9. 风险点
10. 结论：strong_go / weak_go / pivot / wait / no_go
11. 下一步建议

请不要只总结数据，要给出明确开发建议。
```

---

## 10.4 生成 PRD Prompt

```text
你是一名资深产品经理。
请根据以下调研分析报告和 MVP 功能优先级，生成一份适合 AI 编程工具和开发者执行的 PRD。

产品想法：
{{idea_description}}

调研分析报告：
{{analysis_report}}

MVP 功能优先级：
{{mvp_features}}

请输出 Markdown 格式，包含：
1. 产品背景
2. 目标用户
3. 核心问题
4. MVP 目标
5. 用户故事
6. 功能范围
7. 页面结构
8. 核心流程
9. 数据结构建议
10. 非功能要求
11. 明确不做什么
12. 验收标准
13. 后续迭代方向
```

---

## 10.5 生成 Coding Prompt Prompt

```text
你是一名擅长使用 Cursor / Claude Code / AI Coding Agent 的技术产品经理。
请将以下 PRD 转成一份可以直接交给 AI 编程工具执行的开发提示词。

PRD：
{{prd}}

技术栈偏好：
{{tech_stack}}

请输出：
1. 项目目标
2. 技术栈
3. 页面列表
4. 数据表设计
5. API 设计
6. 核心业务流程
7. UI 风格
8. 开发顺序
9. 不要实现的功能
10. 验收标准
11. 分阶段开发 Prompt
```

---

## 11. 技术架构

## 11.1 推荐技术栈

### Web

| 模块 | 技术 |
|---|---|
| 前端框架 | Next.js |
| UI | Tailwind CSS + shadcn/ui |
| 数据库 | Supabase PostgreSQL |
| 认证 | Supabase Auth |
| 文件上传 | Supabase Storage |
| AI 接入 | OpenAI / Claude / DeepSeek / 通义千问 |
| 表格解析 | SheetJS / PapaParse |
| Markdown 渲染 | react-markdown |
| 部署 | Vercel / Railway / 自有服务器 |

### H5

| 模块 | 技术 |
|---|---|
| 页面 | Next.js responsive page |
| 表单 | React Hook Form |
| 校验 | Zod |
| 移动端适配 | Tailwind CSS |
| 分享 | 普通 URL 分享，后续接微信 JS-SDK |

---

## 11.2 系统架构

```text
Browser Web App
  ↓
Next.js App Router
  ↓
API Routes / Server Actions
  ↓
Supabase Auth + PostgreSQL + Storage
  ↓
AI Provider API
```

H5 链路：

```text
Mobile Browser / WeChat WebView
  ↓
Public Survey Page
  ↓
Public Survey API
  ↓
Supabase PostgreSQL
  ↓
Web Dashboard Analysis
```

---

## 12. 权限与安全

### 12.1 数据权限

1. 用户只能访问自己创建的项目。
2. 公开 H5 问卷只暴露问卷内容，不暴露项目分析报告。
3. 回答者提交数据后不能访问后台数据。
4. 所有项目 API 需要鉴权。
5. public survey API 只允许读取已发布问卷。

### 12.2 隐私保护

1. H5 问卷默认匿名。
2. 如果收集联系方式，必须明确提示用途。
3. IP 只存哈希，不直接存明文。
4. 用户可以删除项目和问卷数据。
5. 导入的 CSV / Excel 文件应支持删除。

### 12.3 内容安全

AI 输出需要提示：

1. 分析结果只作为产品决策参考。
2. 样本量过小时不能过度下结论。
3. 不保证商业成功。
4. 不建议用于医疗、金融、法律等高风险决策。

---

## 13. 埋点与指标

### 13.1 核心漏斗

```text
访问 Landing Page
↓
注册
↓
创建项目
↓
生成验证假设
↓
生成问卷
↓
发布 / 导出问卷
↓
导入或回收回答
↓
生成分析报告
↓
生成 PRD
↓
复制 Coding Prompt
↓
付费
```

### 13.2 MVP 核心指标

| 指标 | 说明 |
|---|---|
| 项目创建率 | 访问者中有多少创建项目 |
| 问卷生成率 | 项目中有多少生成问卷 |
| 问卷发布率 | 生成问卷后有多少发布 / 导出 |
| 回答回收率 | 发布问卷后有多少回收回答 |
| 分析报告生成率 | 有回答后有多少生成报告 |
| PRD 生成率 | 报告后有多少生成 PRD |
| Prompt 复制率 | 生成 Prompt 后有多少复制 |
| 付费转化率 | 免费用户中有多少付费 |
| 次日留存 | 第二天是否回来 |
| 项目完成率 | 完整跑完流程的比例 |

### 13.3 用户反馈字段

在关键节点收集简单反馈：

1. 生成的问卷是否有用？
2. 分析报告是否准确？
3. PRD 是否能直接用于开发？
4. Cursor Prompt 是否能直接复制使用？
5. 哪一步最有价值？
6. 哪一步最鸡肋？

---

## 14. 付费设计

### 14.1 MVP 阶段建议

先做轻付费，不做复杂订阅。

| 套餐 | 权限 | 价格建议 |
|---|---|---|
| 免费 | 生成 1 个基础问卷 | 0 元 |
| 验证包 | 完整问卷 + 发布文案 | 19.9 元 |
| 分析包 | 导入结果 + AI 分析报告 | 49 元 |
| 开发包 | PRD + MVP 优先级 + Coding Prompt | 99 元 |
| 人工增强包 | 人工协助优化问卷和 PRD | 299-999 元 |

### 14.2 MVP 可先手动收款

第一版可以先不接支付系统。

方式：

1. 微信收款码。
2. 支付宝收款码。
3. 用户付款后人工开通额度。
4. 后续接微信支付 / 支付宝。

---

## 15. 开发里程碑

## 15.1 Milestone 1：Web 基础框架

目标：

- 搭建项目。
- 完成登录。
- 完成项目创建和列表。

任务：

1. 初始化 Next.js 项目。
2. 配置 Tailwind CSS 和 shadcn/ui。
3. 配置 Supabase。
4. 建立数据库表。
5. 实现登录 / 注册。
6. 实现项目 CRUD。
7. 实现 dashboard。

验收标准：

- 用户可以注册登录。
- 用户可以创建项目。
- 用户只能看到自己的项目。

---

## 15.2 Milestone 2：AI 假设和问卷生成

目标：

- 打通 AI 生成链路。

任务：

1. 实现 AI Provider 封装。
2. 实现生成验证假设 API。
3. 实现假设展示和编辑。
4. 实现生成问卷 API。
5. 实现问卷展示和编辑。
6. 实现问卷导出 Markdown / 复制文本。

验收标准：

- 输入产品想法后，可以生成 5 到 8 条假设。
- 用户可以编辑假设。
- 可以生成 10 到 15 道问卷题。
- 每个问题包含验证目标。
- 可以复制问卷。

---

## 15.3 Milestone 3：数据导入和 AI 分析

目标：

- 用户可以导入问卷结果并生成分析报告。

任务：

1. 实现 CSV / Excel 上传。
2. 实现数据预览。
3. 实现导入确认。
4. 保存回答数据。
5. 实现分析报告生成 API。
6. 实现报告展示和导出。

验收标准：

- 可以上传 CSV。
- 可以预览前 10 行。
- 可以确认导入。
- 可以生成结构化分析报告。
- 报告包含明确结论和风险提示。

---

## 15.4 Milestone 4：PRD 和 Coding Prompt 生成

目标：

- 完成从调研到开发需求的闭环。

任务：

1. 实现 MVP 功能优先级生成。
2. 实现 PRD 生成。
3. 实现 Coding Prompt 生成。
4. 支持复制和导出 Markdown。
5. 优化项目详情页流程。

验收标准：

- 分析报告后可以生成 MVP 功能清单。
- 可以生成 Markdown PRD。
- 可以生成 Cursor / Claude Code Prompt。
- Prompt 具备可执行性。

---

## 15.5 Milestone 5：H5 问卷页

目标：

- 支持用户直接发布问卷链接。

任务：

1. 实现问卷发布。
2. 生成 public_id。
3. 实现公开问卷读取 API。
4. 实现 H5 问卷填写页。
5. 实现表单提交 API。
6. 实现提交成功页。
7. 后台展示 H5 回收数据。
8. 实现问卷关闭。

验收标准：

- 用户可以发布问卷。
- 受访者可以在手机端填写。
- 提交后数据进入后台。
- 用户可以基于 H5 回答生成报告。
- 关闭问卷后无法继续填写。

---

## 16. 验收标准

### 16.1 Web MVP 总体验收

满足以下条件可以认为 Web MVP 完成：

1. 用户能创建一个产品验证项目。
2. 系统能生成验证假设。
3. 系统能生成问卷。
4. 用户能编辑和导出问卷。
5. 用户能导入问卷结果。
6. 系统能生成分析报告。
7. 系统能生成 PRD。
8. 系统能生成 Cursor / Claude Code Prompt。
9. 全流程可以在 10 分钟内跑通一次。
10. 用户可以复制最终 Prompt 去 AI 编程工具使用。

### 16.2 H5 阶段验收

满足以下条件可以认为 H5 阶段完成：

1. 用户能把问卷发布成公开链接。
2. 公开链接可以在微信内打开。
3. 手机端填写体验正常。
4. 回答能正确保存。
5. 后台可以查看回答数量。
6. 可以基于 H5 回收数据生成分析报告。
7. 用户可以关闭问卷。

---

## 17. 风险与应对

### 17.1 用户不愿意发问卷

风险：

很多 Vibe Coding 用户最大的问题不是不会生成问卷，而是不愿意找真实用户。

应对：

1. 提供朋友圈发布文案。
2. 提供微信群求反馈话术。
3. 提供小红书招募文案。
4. 提供私信目标用户模板。
5. 提供访谈提纲。
6. 降低发问卷的心理负担。

---

### 17.2 问卷数据质量差

风险：

用户可能只发给朋友，导致样本偏差。

应对：

1. AI 报告必须包含样本质量判断。
2. 提醒样本量不足。
3. 提醒受访者不匹配。
4. 标记明显无效回答。
5. 不在样本不足时给出过度肯定结论。

---

### 17.3 AI 输出太泛

风险：

如果输出只是泛泛而谈，用户不会觉得有价值。

应对：

1. 输出必须引用具体回答依据。
2. 输出必须有明确取舍。
3. 必须告诉用户不该做什么。
4. PRD 必须结构化。
5. Cursor Prompt 必须可复制使用。

---

### 17.4 被普通问卷工具替代

风险：

问卷星、腾讯问卷、飞书问卷、Typeform 等成熟工具可以加入 AI 生成问卷。

应对：

问需 Code 不和它们比问卷编辑能力，而是强化：

1. 需求验证假设。
2. 样本质量判断。
3. MVP 功能优先级。
4. PRD 生成。
5. Coding Prompt 生成。
6. Vibe Coding 工作流闭环。

---

## 18. 后续迭代方向

### 18.1 第三阶段：微信小程序

条件成熟后开发微信小程序。

适合功能：

1. 手机端创建轻量想法。
2. 查看问卷回收数量。
3. 查看简版报告。
4. 分享问卷。
5. 接收报告完成通知。

不建议在小程序里做复杂 PRD 编辑。

---

### 18.2 第四阶段：协作和导出

可增加：

1. 团队协作。
2. 评论功能。
3. Notion 导出。
4. 飞书文档导出。
5. GitHub Issues 生成。
6. Linear / Jira 导出。

---

### 18.3 第五阶段：样本分发和访谈

可增加：

1. 用户访谈招募。
2. 问卷分发模板库。
3. 样本来源标记。
4. 访谈纪要转需求。
5. 录音转用户洞察。

---

## 19. 推荐开发顺序

建议按以下顺序开发：

```text
1. 数据库和登录
2. 项目创建
3. AI 生成验证假设
4. AI 生成问卷
5. 问卷编辑和导出
6. CSV / Excel 导入
7. AI 分析报告
8. PRD 生成
9. Coding Prompt 生成
10. H5 问卷发布
11. H5 回答收集
12. 报告体验优化
13. 付费和额度
```

---

## 20. MVP 成功标准

MVP 不以功能数量判断成功，而以用户是否跑通完整链路判断成功。

建议成功标准：

1. 10 个真实用户创建项目。
2. 至少 5 个用户生成问卷。
3. 至少 3 个用户实际发出问卷并回收结果。
4. 至少 3 个用户生成 PRD。
5. 至少 2 个用户复制 Coding Prompt 去开发。
6. 至少 1 个用户愿意付费。
7. 用户愿意说出：「这个东西帮我少做了没必要的功能。」

---

## 21. 总结

问需 Code 的 MVP 核心不是问卷生成，而是建立一条完整链路：

```text
想法
↓
验证假设
↓
问卷
↓
真实反馈
↓
产品判断
↓
MVP 功能
↓
PRD
↓
Coding Prompt
↓
Vibe Coding 开发
```

第一阶段用 Web MVP 验证核心价值，第二阶段用 H5 问卷页降低回收数据的门槛。

只要「把用户反馈转成开发决策」这件事足够好，问需 Code 就不是问卷星的弱化版，而是 Vibe Coding 玩家开工前的需求验证工作台。
