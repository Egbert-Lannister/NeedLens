# Need2Code v0.3-beta 用户使用指南

> **版本：** Need2Code v0.3-beta stable  
> **适用对象：** 独立开发者、Vibe Coding 玩家、产品副业验证者  
> **文档目的：** 在不做新功能开发的前提下，指导完整使用流程与常见问题排查

---

## 1. 当前版本定位

Need2Code v0.3-beta stable 是一个 **多信号 AI 需求验证工作台**，帮助你回答：

1. 这个需求真实吗？
2. 这个需求值得做吗？
3. 如果值得做，第一版应该做什么？

与「直接让 AI 写 PRD」不同，Need2Code 强调 **先收集多类证据，再综合判断，最后生成可执行的 MVP / PRD / 开发 Prompt**。

### 已支持（v0.3-beta stable）

| 模块 | 能力 |
|------|------|
| 问卷验证 | 假设 → 问卷 → H5 回收 / CSV·Excel 导入 → 分析报告 |
| 公开痛点 | 粘贴 / 导入公开评论、竞品评论 → AI 痛点分析 |
| 市场信号发现 | AI 关键词 + Tavily 搜索 + 搜索需求分析 |
| URL 正文抽取 | Firecrawl 抽取候选 URL → 自动公开痛点分析 |
| GitHub 信号 | 导入公开 repo 的 Issues / Comments |
| 替代方案识别 | 从已有文本中提取用户现有 workaround |
| 需求证据板 | 多信号汇总 + AI 综合判断 + 信号质量提示 |
| 输出 | 多信号 PRD、Cursor / Claude Code Prompt |

### 尚未支持（请勿期待）

- 多 Provider 抽象（Exa / Brave / SerpApi 等）— v0.3-full
- App Store / Google Play 授权抓取
- 小红书 / 知乎 / 抖音专用抓取
- 用户访谈模块 — v0.4（案例测试之后再做）
- 落地页、付费系统、团队协作

---

## 2. 环境变量配置

复制 `.env.example` 为 `.env`，按需填写：

| 变量 | 必需 | 用途 |
|------|------|------|
| `DATABASE_URL` | 是 | 默认 SQLite `file:./dev.db` |
| `NEXTAUTH_URL` | 是 | 如 `http://localhost:3000` |
| `NEXTAUTH_SECRET` | 是 | 32 位以上随机字符串 |
| `AI_PROVIDER` | 否 | `auto` / `deepseek` / `openai` / `mock` |
| `DEEPSEEK_API_KEY` 或 `OPENAI_API_KEY` | 分析/PRD 必需 | AI 生成与分析 |
| `NEXT_PUBLIC_APP_URL` | H5 必需 | 问卷公开链接前缀 |
| `TAVILY_API_KEY` | 市场发现必需 | Tavily 搜索 |
| `FIRECRAWL_API_KEY` | URL 抽取必需 | Firecrawl 正文抽取 |
| `GITHUB_TOKEN` | 推荐 | GitHub 导入，避免频率限制 |

启动步骤：

```bash
npm install
npx prisma migrate deploy   # 或 npx prisma db push
npm run dev
```

验证构建：

```bash
npx.cmd prisma generate
npx.cmd next build
```

---

## 3. 完整使用流程

推荐按以下顺序操作一个项目：

```text
① 概览 — 填写产品想法、目标用户、问题描述、现有替代方案
② 验证假设 — AI 生成并编辑验证假设
③ 调研问卷 — 生成问卷 → 发布 H5 / 导入回收数据
④ 市场信号发现 — 搜索 → 分析 → 抽取 → GitHub → 替代方案
⑤ 公开痛点 — （可选）手动粘贴 / 导入评论
⑥ 需求证据板 — 查看多信号 → 生成 AI 综合判断
⑦ 分析报告 — 查看问卷分析（可与证据板对照）
⑧ PRD — 基于多信号生成并编辑
⑨ Prompt — 生成 Cursor / Claude Code 开发提示词
```

**原则：** 证据越多、类型越多样，PRD 和 Prompt 越可靠。至少尝试 **2 类以上信号**（如：搜索需求 + URL 抽取，或问卷 + GitHub Issues）。

---

## 4. 市场信号发现流程

**Tab：** 市场信号发现

### 4.1 生成关键词并搜索

1. 确认项目概览已填写产品想法。
2. 点击 **生成关键词**（或手动添加关键词）。
3. 点击 **搜索**，等待 Tavily 返回候选 URL 列表。
4. 勾选与你想法相关的来源（论坛帖、博客、产品页等）。

### 4.2 搜索需求分析

1. 确保至少勾选一个候选来源。
2. 点击 **生成搜索需求分析**。
3. 查看搜索意图、需求强度、内容/SEO 机会。
4. 结果写入 **需求证据板** 的「搜索需求信号」卡片。

**注意：** 搜索需求是初步市场线索，**不等于付费意愿**。证据板会显示质量提示。

### 4.3 批次管理

- 每次搜索形成一个批次，可查看来源数量、选中数量。
- 可 **清空本批次** 重新搜索（不影响已写入证据板的历史分析）。

---

## 5. URL 正文抽取流程

**前提：** 已配置 `FIRECRAWL_API_KEY`，且市场信号发现中已有候选 URL。

1. 勾选要深度阅读的 URL。
2. 点击 **抽取已选 URL**。
3. 等待 Firecrawl 抽取页面正文。

**v0.3-beta polish 行为：**

- 抽取成功后 **自动触发公开痛点分析**，无需切换到「公开痛点」Tab。
- 成功提示包含：抽取数、跳过数（去重）、失败数、分析成功/失败状态。
- 若自动分析失败，抽取仍成功；可到「公开痛点」Tab 手动分析。

4. 打开 **需求证据板**，查看「URL 正文抽取」信号及分析摘要。

**注意：** 网页可能是营销页或文章，需区分用户反馈与宣传内容。

**去重：** 同一 URL 重复抽取会跳过 unchanged 内容，不会无限追加重复评论。

---

## 6. GitHub Issues 导入流程

**前提：** 公开 GitHub 仓库，建议配置 `GITHUB_TOKEN`。

1. 在 **市场信号发现 → GitHub Issues** 区域输入仓库 URL。  
   格式：`https://github.com/owner/repo`
2. 点击 **导入 GitHub Issues**。
3. 系统导入 Issue 正文与部分 Comment，并 **自动运行公开痛点分析**。

**去重：** 同一 repo 二次导入会复用 EvidenceSource，跳过已存在的 issue/comment。

4. 在证据板查看 **GitHub Issues** 信号。

**注意：** GitHub Issues 反映 **开发者反馈**，单个 issue 不代表普遍市场需求。

**常见错误：**

| 错误 | 处理 |
|------|------|
| `INVALID_GITHUB_URL` | 检查 URL 格式 |
| `GITHUB_RATE_LIMIT` | 配置 `GITHUB_TOKEN` 后重试 |
| 无 issues | 换一个有 open issues 的 repo |

---

## 7. 替代方案识别流程

**前提：** 已有抽取正文、GitHub 评论或公开评论中的 workaround 描述。

1. 在 **市场信号发现 → 替代方案信号** 点击 **提取替代方案**。
2. AI 从已有文本中识别：Excel 手工表、现有工具、手动流程、竞品等。
3. 结果写入证据板 **替代方案信号** 卡片。

**注意：** 替代方案是较强需求证据（说明用户已在解决问题），但仍需验证 **付费意愿**。

---

## 8. 需求证据板怎么看

**Tab：** 需求证据板

### 8.1 信号卡片

每种信号一张卡片，包含：

| 字段 | 含义 |
|------|------|
| 信号强度 | low / medium / medium_high / high（启发式，非精确统计） |
| 摘要 | 该信号类型的 AI 或规则摘要 |
| 质量提示 |  amber 提示框 — 提醒信号局限性（中英文随 UI 切换） |
| 证据数量 | 评论条数、关键词数等 |
| 主要证据 | 关键 bullet 列表 |

### 8.2 信号类型说明

| 类型 | 来源 |
|------|------|
| 搜索需求信号 | Tavily 搜索需求分析 |
| 问卷反馈 | H5 / 导入的问卷回收 |
| URL 正文抽取 | Firecrawl + 公开痛点分析 |
| GitHub Issues | GitHub 导入 + 公开痛点分析 |
| 替代方案信号 | 替代方案提取 API |
| 公开痛点 | 手动导入的评论分析 |

### 8.3 AI 综合判断

点击 **生成 AI 综合判断**，获得：

- 整体需求强度
- 主要证据、风险、信号冲突
- MVP 启示、下一步建议

建议在收集 **至少 2 类信号** 后再生成综合判断。

---

## 9. 如何生成 PRD / Prompt

### PRD（Tab：PRD）

1. 完成假设、问卷分析或证据板信号收集。
2. 点击 **生成 PRD**。
3. 在线编辑、下载 Markdown。

PRD 会参考：项目概览、假设、问卷分析、证据板中的多信号上下文。

### Cursor / Claude Code Prompt（Tab：Prompt）

1. 建议先生成 PRD 或完成分析报告。
2. 点击 **生成 Coding Prompt**。
3. 复制到 Cursor / Claude Code 开始 Vibe Coding。

**评价标准：** 好的 Prompt 应包含 MVP 范围边界、已验证假设、已知风险，而不是泛泛的功能列表。

---

## 10. 常见错误和排查

| 现象 | 可能原因 | 处理 |
|------|----------|------|
| AI 返回 Mock 数据 | 未配置 AI Key | 设置 `DEEPSEEK_API_KEY` 或 `OPENAI_API_KEY` |
| Tavily 不可用 | 未配置 `TAVILY_API_KEY` | 添加到 `.env` 并重启 |
| Firecrawl 不可用 | 未配置 `FIRECRAWL_API_KEY` | 同上 |
| 抽取成功但证据板无 URL 信号 | 自动分析失败 | 查看 toast 警告；到公开痛点手动分析 |
| GitHub 频率限制 | 无 Token | 配置 `GITHUB_TOKEN` |
| 重复导入评论变多 | 旧数据无 github_id | v0.3-beta polish 后新导入会去重；旧数据可忽略或清理 |
| 证据板只有问卷 | 未跑市场发现 | 完成搜索/抽取/GitHub 至少一项 |
| PRD 过于泛化 | 信号不足 | 补充 2+ 类信号后再生成 |
| 构建失败 | 依赖或类型错误 | `npm install` → `npx prisma generate` → `npx next build` |

### 相关文档

- QA 自检：[Need2Code_v0.3_beta_QA_Checklist.md](./Need2Code_v0.3_beta_QA_Checklist.md)
- 案例测试模板：[Need2Code_v0.3_beta_Case_Test_Template.md](./Need2Code_v0.3_beta_Case_Test_Template.md)
- 预置 demo 案例：[Need2Code_v0.3_beta_Demo_Cases.md](./Need2Code_v0.3_beta_Demo_Cases.md)

---

## 11. 版本说明

v0.3-beta stable 进入 **真实案例测试与文档整理阶段**，不建议在此阶段继续堆叠 v0.3-full 新 Provider。优先用 5 个 demo 案例跑通全流程，记录问题后再决定 v0.4 / 生产化优先级。
