# Case 05 H4 B 组：Direct AI 输出（DeepSeek）

> **实验：** Case 05 H4 对照 — Need2Code vs Direct AI  
> **AI / 模型：** DeepSeek（独立对话，非 Need2Code 内置 provider）  
> **对话日期：** 2026-05-25  
> **B 组 Prompt：**

```text
我正在做一个产品：一个面向开源项目 maintainer 和开发者工具团队的 AI Issues-to-Roadmap 工作台。用户输入 GitHub repo 后，系统分析 Issues / Comments，识别 bug、feature request、用户痛点、替代方案和路线图机会，最终生成 MVP Roadmap、PRD 和 Cursor / Claude Code Prompt。

请帮我写一份下一阶段产品 PRD 和 Cursor 开发 Prompt。
```

---

好的，这是一个非常有价值的AI产品方向——将开源社区的非结构化反馈转化为结构化的产品规划。以下是为您撰写的**下一阶段产品PRD**以及对应的**Cursor开发Prompt**。

---

## 第一部分：产品PRD (Product Requirements Document)

### 1. 产品概述
**产品名称**：IssueForge (暂定)  
**核心价值**：将GitHub Issues中的混沌噪音转化为可执行的MVP路线图、PRD及开发Prompt，帮助Maintainer从“被动响应”转向“主动规划”。

### 2. 目标用户
- **开源项目Maintainer**：需要从大量Issue中提炼优先级，规划下一个Release。
- **开发者工具团队**：需要快速验证用户痛点，生成内部对齐文档。
- **独立开发者**：希望基于社区反馈快速启动MVP。

### 3. 核心功能需求 (下一阶段)

#### 3.1 输入层
- **支持输入**：GitHub Repo URL (公开仓库)。
- **自动拉取**：最近30天/自定义时间范围的Open Issues + Comments。
- **过滤机制**：支持按Label (bug, enhancement, question) 过滤，或按评论数/点赞数排序。

#### 3.2 分析引擎 (AI核心)
- **实体识别**：
  - 识别Bug (附带复现步骤、环境信息)。
  - 识别Feature Request (附带期望行为、用例)。
  - 识别用户痛点 (情绪分析：抱怨、困惑、工作流中断)。
  - 识别替代方案 (用户提到的竞品或临时解决方案)。
- **聚类与关联**：
  - 将相似Issue自动聚类为“主题”(Theme)。
  - 识别“高频痛点”与“高价值机会” (基于评论数、参与人数、Maintainer回复频率)。
- **路线图机会评分**：
  - 公式：`(用户影响力 * 0.4) + (技术可行性 * 0.3) + (战略对齐 * 0.3)`
  - 用户影响力 = (评论数 + 点赞数) / 时间衰减因子。
  - 技术可行性 = 基于Issue描述复杂度估算 (初步规则，后续可引入代码库分析)。

#### 3.3 输出层
- **MVP Roadmap**：
  - 按“Now / Next / Later”三列展示。
  - 每个Item包含：标题、来源Issue链接、机会评分、预估工作量 (S/M/L)。
- **PRD (产品需求文档)**：
  - 自动生成Markdown格式PRD，包含：
    - 背景与问题陈述 (基于Top痛点)。
    - 目标用户画像 (从Issue参与者推断)。
    - 功能列表 (按优先级排序，附带验收标准)。
    - 非功能性需求 (性能、兼容性等，从Issue中提取)。
- **Cursor / Claude Code Prompt**：
  - 生成可直接粘贴到Cursor或Claude Code的Prompt，用于生成代码骨架或测试用例。
  - 示例Prompt结构：`“请基于以下PRD生成一个[功能名]的React组件，包含状态管理和错误处理：[PRD片段]”`

#### 3.4 交互与体验
- **可视化仪表盘**：展示Issue聚类图、情绪趋势曲线、主题热度热力图。
- **手动调整**：允许用户拖拽Roadmap项，修改评分，添加自定义备注。
- **导出**：支持导出为PDF / Markdown / Notion格式。

### 4. 非功能性需求
- **性能**：分析一个中型仓库 (1000+ Issues) 应在30秒内完成。
- **准确性**：Bug/Feature识别准确率 > 85% (基于人工标注测试集)。
- **可扩展性**：支持后续接入GitLab、Gitee等平台。

### 5. 下一阶段里程碑
| 阶段 | 时间 | 交付物 |
|------|------|--------|
| P0 | 2周 | 核心分析引擎 (输入+聚类+评分) + MVP Roadmap输出 |
| P1 | 1周 | PRD自动生成 + Cursor Prompt模板 |
| P2 | 1周 | 可视化仪表盘 + 手动调整功能 |
| P3 | 1周 | 导出功能 + 用户反馈收集 |

---

## 第二部分：Cursor 开发 Prompt

> 以下Prompt可直接粘贴到Cursor (或Claude Code) 中，用于生成核心代码模块。

### Prompt 1：核心分析引擎 (Python/Node.js)

```
你是一位资深全栈工程师，专注于AI驱动的产品分析工具开发。请帮我实现一个核心分析引擎模块，用于处理GitHub Issues数据。

**输入**：一个包含多个Issue对象的JSON数组，每个对象包含：
- id: string
- title: string
- body: string
- comments: array of {body: string, author: string, createdAt: date}
- labels: array of string
- reactions: {thumbsUp: number, thumbsDown: number, laugh: number, confused: number}

**输出**：一个JSON对象，包含：
1. `themes`: 聚类后的主题列表，每个主题包含：
   - name: string (自动生成的主题名)
   - issues: array of issue ids
   - painLevel: number (0-100，基于情绪分析)
   - opportunityScore: number (0-100)
2. `roadmapItems`: 按优先级排序的路线图项，每个包含：
   - title: string
   - description: string
   - type: "bug" | "feature" | "improvement"
   - priority: "now" | "next" | "later"
   - sourceIssues: array of issue ids
   - estimatedEffort: "S" | "M" | "L"
   - opportunityScore: number

**算法要求**：
1. 使用TF-IDF + 余弦相似度进行Issue聚类 (可调用scikit-learn或自己实现简化版)。
2. 情绪分析：基于评论中的关键词 (如"frustrating", "broken", "love", "great") 和表情符号反应计算painLevel。
3. 机会评分：`0.4 * (reactions.thumbsUp / maxThumbsUp) + 0.3 * (comments.length / maxComments) + 0.3 * (1 / daysSinceLastUpdate)`
4. 优先级分配：机会评分 > 70 为 "now"，40-70 为 "next"，<40 为 "later"。

**输出格式**：请返回一个可直接JSON.parse的字符串。

**约束**：
- 不要使用外部API (所有计算本地完成)。
- 使用TypeScript编写，包含类型定义。
- 添加JSDoc注释。
- 包含一个简单的单元测试示例 (使用Jest)。
```

### Prompt 2：PRD自动生成器 (Markdown)

```
你是一位产品文档专家。请基于以下分析结果，生成一份完整的PRD (产品需求文档)，格式为Markdown。

**输入**：
- themes: [ {name, painLevel, opportunityScore, issues: [{title, body, comments}]} ]
- roadmapItems: [ {title, description, type, priority, sourceIssues, estimatedEffort} ]

**输出要求**：
1. 文档结构必须包含：
   - # 产品名称 (自动生成，基于最高优先级主题)
   - ## 1. 背景与问题陈述 (引用Top 3痛点，附带用户原话引用)
   - ## 2. 目标用户画像 (基于Issue参与者角色推断，如“前端开发者”、“DevOps工程师”)
   - ## 3. 功能列表 (按优先级排序，每个功能包含：功能名称、描述、验收标准、来源Issue链接)
   - ## 4. 非功能性需求 (从Issue中提取的性能、兼容性、安全性要求)
   - ## 5. 路线图 (Now/Next/Later 表格)
2. 语言风格：专业、简洁、可执行。避免模糊词汇。
3. 每个功能必须附带至少一个验收标准 (Given/When/Then格式)。
4. 在文档末尾添加一个“附录：原始数据摘要”部分，列出所有被引用的Issue ID。

**约束**：
- 不要添加任何占位符或“待补充”内容。所有内容必须基于输入数据生成。
- 使用中文输出。
```

### Prompt 3：Cursor/Claude Code Prompt 生成器

```
你是一位开发者体验工程师。请基于以下PRD片段，生成一个可直接用于Cursor或Claude Code的Prompt，用于生成代码。

**输入**：
- featureName: string (功能名称，如“用户登录模块”)
- prdSnippet: string (PRD中该功能的描述和验收标准)
- techStack: string (如“React + TypeScript + Tailwind CSS”)
- additionalContext: string (可选，如“使用Zustand管理状态”)

**输出**：
一个结构化的Prompt，包含：
1. **角色设定**：如“你是一位资深React开发者”
2. **任务描述**：清晰说明要生成的代码内容 (组件、API、测试等)
3. **输入数据**：如果有模拟数据，在此提供
4. **输出格式**：代码文件结构、命名规范、注释要求
5. **约束条件**：性能要求、错误处理、可访问性等
6. **验收标准**：基于PRD中的Given/When/Then

**示例输出**：
```
你是一位资深React+TypeScript开发者。请实现一个“用户登录表单”组件。

## 任务
基于以下PRD片段，生成一个完整的登录组件，包含表单验证、错误状态管理和API调用。

## PRD片段
[prdSnippet]

## 技术栈
- React 18 + TypeScript
- Tailwind CSS
- React Hook Form + Zod 验证
- Zustand 状态管理

## 输出要求
1. 文件结构：
   - /components/LoginForm.tsx
   - /hooks/useLogin.ts
   - /api/auth.ts
2. 所有组件必须包含加载状态、空状态、错误状态和边缘情况处理。
3. 使用Zod定义表单验证规则 (邮箱格式、密码长度>8)。
4. API调用需模拟延迟1秒，并返回成功/失败响应。
5. 添加JSDoc注释。

## 验收标准 (Given/When/Then)
- Given 用户输入无效邮箱，When 点击提交，Then 显示“请输入有效邮箱”错误。
- Given 用户输入正确信息，When 点击提交，Then 显示加载动画，1秒后跳转到仪表盘。
```

**约束**：
- 生成的Prompt必须可直接复制粘贴到Cursor或Claude Code，无需修改。
- 确保包含所有必要的上下文，使AI能够独立完成代码生成。
```

---

## 使用建议

1. **开发顺序**：先实现Prompt 1 (核心引擎)，这是整个产品的基础。然后实现Prompt 2 (PRD生成器)，最后实现Prompt 3 (Prompt生成器，用于闭环)。
2. **测试数据**：可以使用一些知名的开源仓库 (如Vue、React、VS Code) 的Issues作为测试数据，但注意API速率限制。
3. **迭代优化**：初期可以硬编码一些规则 (如情绪关键词列表)，后续再引入更复杂的NLP模型。

如果需要我进一步细化某个模块的架构设计或提供更具体的代码示例，请告诉我。
