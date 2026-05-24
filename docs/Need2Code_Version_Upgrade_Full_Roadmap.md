# Need2Code（问需 Code）Version Upgrade 完整版规划文档

> 文件类型：Version Upgrade / 产品升级规划  
> 产品名称：Need2Code / 问需 Code  
> 当前版本：MVP v0.1-alpha  
> 目标版本：Full Version / v1.0+  
> 文档目的：基于当前已完成代码进度，将 Need2Code 从「问卷驱动的需求验证工具」升级为「多信号 AI 需求验证工作台」。

---

## 1. 当前版本状态概览

根据当前代码进度，Need2Code 已经完成了 MVP v0.1-alpha 的核心价值闭环：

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

当前版本可定义为：

> **MVP v0.1-alpha：核心链路已跑通，可本地演示和小范围内测，但尚未达到生产化上线与商业化运营标准。**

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

最终定位：

> **Need2Code 是给 Vibe Coding 玩家、独立开发者和早期产品团队使用的 AI 需求验证工作台。它通过多种市场信号判断一个想法是否值得开发，并把验证结果转化为可执行的产品需求和 AI Coding Prompt。**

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

#### 目的

判断是否有人正在主动搜索相关问题，从而验证主动需求。

#### 数据来源

- 百度指数
- 微信指数
- 小红书搜索建议
- 抖音搜索建议
- Google Trends
- 站长工具 / SEO 工具
- 用户手动输入关键词数据

#### MVP 实现方式

第一版不直接接复杂 API，先支持：

```text
用户手动输入关键词
用户粘贴搜索建议
用户上传关键词表格
AI 根据关键词进行需求意图分析
```

#### 输出

- 核心搜索词
- 长尾搜索词
- 用户问题意图
- 内容获客方向
- SEO 页面建议
- 小红书 / 抖音标题建议
- 需求强度判断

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

功能：

```text
添加关键词
导入搜索建议
分析用户意图
生成内容获客建议
```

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

### v0.1-alpha：当前版本

目标：跑通问卷验证闭环。

状态：已完成。

包含：

```text
产品想法
验证假设
问卷生成
H5 回收
CSV / Excel 导入
AI 分析
PRD
Cursor / Claude Prompt
```

---

### v0.1-beta：生产化补齐

目标：让当前 MVP 可以小范围线上内测。

必须完成：

```text
PostgreSQL / Supabase 迁移
正式部署
.env 环境隔离
错误日志
数据库备份
微信内 H5 真机测试
项目删除 UI
问卷重新开启
AI 失败重试
基础埋点
```

验收标准：

```text
真实用户可以线上注册
可以创建项目
可以发布 H5 问卷
可以在微信内填写
可以生成报告
可以下载 PRD / Prompt
系统出现错误时可定位
```

---

### v0.2：公开痛点 + 竞品评论分析

目标：增加问卷之外的第二类需求证据。

新增：

```text
公开痛点页面
竞品分析页面
评论粘贴 / CSV 导入
AI 痛点聚类
竞品缺口分析
公开痛点报告
```

验收标准：

```text
用户可以导入至少 50 条评论
系统可以提取高频痛点
系统可以生成竞品缺口建议
系统可以把公开痛点纳入综合报告
```

---

### v0.3：访谈 + 替代方案分析

目标：加入深度需求信号。

新增：

```text
AI 访谈提纲
访谈记录导入
访谈分析
用户原话提取
用户故事生成
替代方案识别
替代方案强度评分
```

验收标准：

```text
用户可以输入访谈记录
系统可以提取痛点、场景、原话和用户故事
系统可以判断用户当前替代方案是否说明需求真实
```

---

### v0.4：落地页验证 + 留资统计

目标：从“用户说想要”升级到“用户是否行动”。

新增：

```text
AI 生成落地页
公开落地页链接
CTA 点击统计
留资表单
预约试用记录
转化率分析
```

验收标准：

```text
用户可以为一个产品想法生成落地页
访客可以提交联系方式
系统可以统计访问、点击和留资
系统可以根据转化率判断市场兴趣
```

---

### v0.5：搜索需求 + 社区讨论信号

目标：判断市场是否存在主动需求和自然讨论。

新增：

```text
关键词输入
搜索建议导入
社区讨论粘贴
AI 识别求推荐信号
AI 生成内容获客关键词
SEO / 小红书 / 抖音标题建议
```

验收标准：

```text
系统可以分析关键词意图
系统可以从社区讨论中提取求推荐信号
系统可以输出内容获客建议
```

---

### v0.6：付费意愿 / 预售测试

目标：验证最强需求信号：用户是否愿意付钱。

新增：

```text
定价方案生成
支付点击记录
人工收款记录
预售 / 定金记录
价格敏感度分析
商业模式建议
```

验收标准：

```text
用户可以设置价格测试
系统可以记录支付意向或人工收款
系统可以判断适合一次性付费、订阅或服务型交付
```

---

### v0.7：需求证据板 + 综合评分

目标：将所有信号统一汇总成一个需求判断系统。

新增：

```text
需求证据板
信号强弱分级
综合需求评分
证据可信度
主要风险
下一步验证建议
```

验收标准：

```text
系统可以整合至少 5 类信号
系统可以输出需求强度等级
系统可以解释评分依据
系统可以指出下一步最该验证什么
```

---

### v1.0：多信号需求验证完整版

目标：形成完整的「市场信号 → 需求判断 → MVP → PRD → Prompt」闭环。

包含：

```text
问卷反馈
公开评论
竞品评论
社区讨论
搜索需求
替代方案
访谈记录
落地页转化
付费意愿
产品内行为数据
综合需求评分
最终验证报告
PRD
Cursor / Claude Code Prompt
商业模式建议
下一步验证计划
```

验收标准：

```text
用户可以从一个产品想法出发
至少收集 3 类以上需求信号
系统生成综合需求判断
系统明确建议做 / 暂缓 / 换切入点
系统生成可执行 MVP
系统生成 PRD
系统生成可直接用于 Cursor / Claude Code 的开发 Prompt
```

---

### v2.0：商业化与团队协作版

目标：从个人工具升级为可收费的团队工作台。

新增：

```text
团队协作
项目成员权限
付费套餐
额度系统
微信支付 / 支付宝
模板市场
案例库
Notion / 飞书 / GitHub Issues 导出
API
多语言
白标服务
```

---

## 14. 当前代码基础上的开发优先级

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

### P1：先加最有差异化的多信号能力

优先加：

```text
1. 公开评论 / 竞品评论导入
2. AI 公开痛点分析
3. 访谈记录分析
4. 替代方案识别
5. 需求证据板基础版
```

原因：

```text
技术难度适中
不依赖复杂 API
不需要全网爬虫
能显著增强定位
最适合当前 MVP 继续扩展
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

### P3：最后做自动化数据源

```text
1. App Store 评论 API
2. Google Play 评论 API
3. 小红书 / 知乎等数据接入
4. SEO 工具 API
5. 微信指数 / 百度指数数据
```

注意：

> 不建议早期做全自动爬虫。优先做用户导入、粘贴、上传和合规 API。

---

## 15. MVP 升级后的产品结构

最终产品工作台建议如下：

```text
项目工作台
├── 01 项目概览
├── 02 验证假设
├── 03 调研问卷
├── 04 问卷回收
├── 05 公开痛点
├── 06 竞品分析
├── 07 用户访谈
├── 08 搜索需求
├── 09 替代方案
├── 10 落地页测试
├── 11 付费意愿
├── 12 需求证据板
├── 13 综合验证报告
└── 14 PRD / Prompt
```

---

## 16. 最终版报告结构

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

## 17. 完整版用户故事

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

## 18. 商业化建议

### 18.1 免费版

```text
1 个项目
生成基础问卷
最多 20 条问卷回收
基础分析报告
```

### 18.2 Starter

```text
价格：19.9–39 元 / 次
完整问卷
基础 AI 分析
Markdown 导出
```

### 18.3 Pro

```text
价格：99–199 元 / 次
问卷分析
公开评论分析
访谈分析
综合需求报告
PRD
Cursor / Claude Prompt
```

### 18.4 Studio

```text
价格：299–999 元 / 月
多个项目
多信号验证
落地页测试
留资统计
付费意愿测试
团队协作
```

### 18.5 服务型交付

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

## 19. 风险与注意事项

### 19.1 不要变成“万能市场调研平台”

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

### 19.2 不要过早做自动爬虫

早期应优先支持：

```text
粘贴文本
上传 CSV / Excel
用户手动导入
合规 API
```

不要宣传为：

```text
全网自动抓取竞品数据
自动爬取小红书 / 知乎 / 应用市场
```

---

### 19.3 需求评分不能伪装成绝对结论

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

### 19.4 付费意愿必须用强信号验证

问卷中的“愿意付费”不能直接等同于真实付费。

Need2Code 应提醒用户：

```text
付费意愿最好通过留资、预约、支付点击、预售或真实付款验证。
```

---

## 20. 最终定位文案

### 20.1 一句话定位

> **Need2Code 是给 Vibe Coding 玩家的 AI 需求验证工作台，帮你结合问卷、访谈、公开评论、竞品和转化数据判断一个想法是否值得做，并自动生成 MVP、PRD 和开发 Prompt。**

### 20.2 首页主标题

> **先验证需求，再开始 Vibe Coding。**

### 20.3 首页副标题

> 输入一个产品想法，Need2Code 会帮你生成调研问卷、分析公开痛点和竞品反馈，并把验证结果转成 MVP 功能优先级、PRD 与 Cursor / Claude Code 开发提示词。

### 20.4 核心卖点

```text
不是问卷工具，而是需求验证工作台
不是只看图表，而是判断该不该做
不是只生成报告，而是直接转成开发需求
不是凭感觉写代码，而是基于多信号证据 Vibe Coding
```

---

## 21. 下一步最推荐开发顺序

基于当前 v0.1-alpha 进度，最推荐的实际开发顺序是：

```text
第 1 步：补生产化基础
- PostgreSQL / Supabase
- 部署
- 日志
- 备份
- 微信 H5 真机测试

第 2 步：补体验短板
- 项目删除 UI
- 问卷 reopen
- 导入列映射
- 题目排序
- AI 重试

第 3 步：做 v0.2 公开痛点 / 竞品评论分析
- 新建 Public Signal 模块
- 支持粘贴评论
- 支持 CSV 导入
- AI 痛点聚类
- 生成公开痛点报告

第 4 步：做 v0.3 访谈 / 替代方案分析
- 访谈提纲
- 访谈记录分析
- 用户故事生成
- 替代方案强度判断

第 5 步：做需求证据板
- 汇总问卷、评论、访谈、替代方案
- 输出需求强度
- 输出主要证据和风险

第 6 步：做落地页和付费测试
- AI 落地页
- 留资
- CTA 点击
- 支付点击
- 人工收款记录
```

---

## 22. 结论

Need2Code 当前的 v0.1-alpha 已经完成了最关键的第一步：

> **从产品想法到问卷，再到分析、PRD 和开发 Prompt 的核心闭环已经跑通。**

下一阶段不应只是继续增加问卷功能，而应升级为：

> **多信号需求验证系统。**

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
