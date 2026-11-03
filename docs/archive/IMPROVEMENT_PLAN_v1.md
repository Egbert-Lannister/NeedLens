# Need2Code 改造计划 v1

> 依据：系统缺陷评审（2026-08-11）  
> 目标：公网试用安全可用 + 发现体验诚实 + 证据可信  
> 原则：**先收敛承诺、再加固底座、后补能力**；不做「再堆十个爬虫站」

---

## 0. 成功标准（本轮结束时应满足）

| # | 标准 | 验收方式 |
|---|------|----------|
| S1 | 用户 BYOK 密钥不以明文落库 | 单元测试 + 手工：DB 中看不到 raw key |
| S2 | 注册受控（邀请码或限流） | 无码/超频注册失败 |
| S3 | 发现页默认只主推「试用可用」源 | UI 有能力矩阵；难站标注需配置/粘贴 |
| S4 | 抽取失败可解释 | 每条 URL 显示成功/失败原因 |
| S5 | 空 GitHub 导入不会静默成「高需求」 | Evidence / Agent 有明确 empty 警告 |
| S6 | 文档与 Spec 跟代码一致 | Spec 不再写死 Tavily/Firecrawl 为必经阶段 |

非目标（本轮不做）：全站爬虫覆盖、后台队列集群、支付计费、Postgres 迁移。

---

## 1. 阶段划分

```
Phase A  安全与试用底座     (约 3–5 人日)   ← 阻塞公网
Phase B  发现体验诚实化     (约 3–4 人日)   ← 阻塞信任
Phase C  证据与 Agent 可信  (约 2–3 人日)
Phase D  韧性与增量源       (约 2–4 人日)   ← 可并行、可砍
```

---

## Phase A — 安全与试用底座

### A1. BYOK 密钥加密存储
**问题：** `User.llmApiKey` / GitHub token 等明文在 SQLite。  
**做法：**
- 引入应用级加密（AES-GCM），密钥来自 env `CREDENTIALS_ENCRYPTION_KEY`（32-byte base64）
- 读写统一走 `src/lib/user-credentials.ts`：写入 encrypt，读出 decrypt
- 迁移：启动时若检测到疑似明文且存在加密钥，则一次性 re-encrypt（幂等）
- `.env.example` / `DEPLOY_PUBLIC_TRIAL.md` 写明：**无加密钥禁止公网部署**

**主要文件：** `prisma/schema.prisma`（字段可保持 String，语义改为 ciphertext）、`user-credentials.ts`、新 `src/lib/crypto/credentials.ts`、部署文档。

**验收：** 新写入的 key 在 `dev.db` 中不可读；旧明文用户登录后自动升级。

### A2. 注册管控
**做法（二选一，优先邀请码）：**
1. **邀请码（推荐试用）：** env `SIGNUP_INVITE_CODE`；未配置时仅允许本机或拒绝公网注册  
2. **简易限流：** IP + 邮箱域名滑动窗口（内存或 SQLite 表），如 1h 内 5 次 signup

**主要文件：** `src/app/api/auth/signup/route.ts`、signup 页、`.env.example`。

**验收：** 错码 403；超频 429。

### A3. 密码策略收紧
- 最少 10 位 + 基础复杂度（或 zxcvbn 轻量检查）
- Settings 改密同步

**验收：** 短密码注册失败。

### A4. 收紧危险出口（最小补丁）
- `llmBaseUrl`：仅允许 `https:`，禁止私网/localhost（可 env 白名单覆盖给自托管）
- 站点适配器 HTML fetch 复用 `url-safety`（与 builtin-scrape 对齐）

**主要文件：** `ai/provider.ts`、`url-safety.ts`、`scrape-fallback.ts`。

---

## Phase B — 发现体验诚实化

### B1. 试用「源能力矩阵」
在发现页 / 导入页展示三档：

| 档 | 源 | UI 文案 |
|----|-----|---------|
| **默认可用** | GitHub、Stack Overflow、App Store、Hacker News；（有 `PRODUCTHUNT_TOKEN` 时）PH；（有 `ZHIHU_ACCESS_SECRET` 时）知乎 OpenAPI | 「推荐」 |
| **需配置** | Google Play（代理）、知乎（Secret/Cookie）、Chrome Store（浏览器 sidecar） | 「需环境变量 / sidecar」 |
| **不推荐试用** | Reddit、LinkedIn、G2、Capterra、小红书、X 深度 | 「请粘贴/CSV；自动化易失败」 |

**主要文件：** `MarketSignalDiscoveryPanel.tsx`、`src/i18n/en.ts` + `zh.ts`、可选 `src/lib/discovery/source-capability.ts`（单一真相）。

**验收：** 矩阵与 README/WORKLOG 状态一致；难站不默认勾选。

### B2. 抽取结果明细
- `url-extractor` 已有 `failed[]`：在 UI 列出 `url → adapter/builtin → error`（可折叠）
- Toast 区分：「全部失败 / 部分成功 / 全部成功」

**主要文件：** discovery extract API 响应类型、`MarketSignalDiscoveryPanel.tsx`。

**验收：** 故意抽一条 LinkedIn，UI 显示 451/登录墙原因，而不是笼统「失败」。

### B3. Settings 文案纠偏
- 弱化 Tavily/Firecrawl 为「可选覆盖」
- 突出：内置搜索/抽页 + Zhihu Access Secret + GitHub Token

**主要文件：** `settings-client.tsx`、i18n。

### B4. Spec / README 对齐
- `Need2Code_Validation_Agent_Spec.md` 阶段描述改为 DuckDuckGo/SearXNG + builtin/Crawl4AI
- README 试用主推源与 B1 矩阵一致

---

## Phase C — 证据与 Agent 可信

### C1. 空导入护栏
- GitHub import 0 issues → API/Agent 返回 `empty: true` + 强提示  
- Evidence 汇总：若有效评论/Issue 低于阈值，禁止或降权 `demand_strength`「高」档  
- Agent advance：空源时停在 checkpoint，要求用户补源或确认「弱证据继续」

**主要文件：** GitHub import 路由、Evidence 分析、`ValidationAgentPanel` / agent advance API。

### C2. 单仓偏差提示强化
- Evidence Board 已有 bias hint：空/单仓时置顶、不可忽略的 Callout  
- 多仓导入 CTA（「再加一个竞品仓」）

### C3. 替代方案可见性
- Evidence Board 固定一节「Existing workarounds」；0 条时显示「未检出」而非隐藏

---

## Phase D — 韧性与增量（可砍）

| ID | 项 | 说明 | 优先级 |
|----|----|------|--------|
| D1 | SearXNG 试用默认文档 | 部署指南推荐可选 sidecar 搜索 | P2 |
| D2 | Hacker News 适配器 | 官方 Firebase API，低风险 | P2 |
| D3 | Reddit Data API | 等审核通过再接；此前 UI 保持「粘贴」 | P3 |
| D4 | Agent 服务端队列 | 最小：`AgentRun` 表 + cron/轮询 advance，关页可续 | P2 |
| D5 | G2/Capterra | 不投入住宅代理；文档写死「粘贴」 | P3（不做爬） |

---

## 2. 里程碑与发布门禁

| 里程碑 | 含阶段 | 可对外说 |
|--------|--------|----------|
| **M1 安全试用** | A 完成 | 「可邀请制试用；密钥加密」 |
| **M2 诚实发现** | A+B | 「推荐源清单清晰；失败可解释」 |
| **M3 可信证据** | A+B+C | 「空证据不会假装高需求」 |
| **M4 加分项** | +D 任选 | HN / 队列 / SearXNG |

**公网发布门禁（必须）：** A1 + A2 + B1 + B2 + C1。

---

## 3. 建议执行顺序（单人串行）

1. A1 加密 → A2 邀请码 → A4 URL/LLM 收紧 → A3 密码  
2. B1 能力矩阵 → B2 失败明细 → B3/B4 文案与 Spec  
3. C1 空导入护栏 → C2/C3 Evidence UI  
4. （可选）D2 HN → D4 Agent 队列  

---

## 4. 风险与决策

| 风险 | 缓解 |
|------|------|
| 加密钥丢失 → 全员需重填 key | 部署文档强调备份 `CREDENTIALS_ENCRYPTION_KEY`；提供「清除凭证」按钮 |
| 邀请码扩散 | 支持轮换 env；后续可改成一次性码表 |
| 用户抱怨「源变少了」 | 文案强调「更稳」+ 粘贴/CSV 入口前置 |
| Agent 队列工作量大 | M3 前可用「关页暂停」诚实文案顶住 |

---

## 5. 本轮明确不做

- MediaCrawler 打进主仓  
- 为 G2/Capterra 买住宅代理  
- 支付 / 多租户计费  
- 迁 PostgreSQL（除非 SQLite 已成为瓶颈）  
- 自动发 PR / 自动投放问卷  

---

## 6. 跟踪

- 缺陷画板：Cursor canvas `need2code-system-defects`  
- 本计划：`docs/IMPROVEMENT_PLAN_v1.md`  
- 完成后：在 `docs/WORKLOG_DATA_SOURCES.md` 增「§改造计划 v1 落地」小节戳  

**落地进度（2026-08-11）：**

| ID | 状态 | 说明 |
|----|------|------|
| A1 | ✅ | `src/lib/crypto/credentials.ts` + settings 读写加密 |
| A2 | ✅ | `SIGNUP_INVITE_CODE` + 小时限流 |
| A3 | ✅ | 密码 ≥10 且字母+数字 |
| A4 | ✅ | `normalizeLlmBaseUrl` + `fetchHtmlPage` SSRF |
| B1 | ✅ | 发现页能力矩阵 `source-capability.ts` |
| B2 | ✅ | 抽取失败列表面板 |
| B3 | ✅ | Settings：GitHub 前置；Tavily/Firecrawl 降为高级覆盖 |
| B4 | ✅ | Spec v0.5：默认 DuckDuckGo/SearXNG + builtin/Crawl4AI |
| C1 | ✅ | GitHub `empty_import` + demand_strength 钳制 + Agent 空证据决策 |
| C2 | ✅ | Evidence Board 置顶 bias callout + 再加仓 CTA |
| C3 | ✅ | 「现有替代方案」固定可见（0 条显示未检出） |
| D1 | ✅ | `DEPLOY_PUBLIC_TRIAL.md` SearXNG 试用侧车说明 |
| D2 | ✅ | Hacker News Firebase API 适配器（推荐档） |
| D4 | ✅ | `/api/cron/agent-advance` + lease；关页可续 |
| D3 / D5 | ⏳ | Reddit Data API / G2 不爬 |
| E1 | ✅ | 终局产物按 worth grade 分支：`action_plan` → 窄 PRD / Prompt；WAIT/NO_GO 不生成建设 PRD |

**公网门禁（A1+A2+B1+B2+C1）：** 已满足代码侧条件；部署前确认 `.env` 含 `CREDENTIALS_ENCRYPTION_KEY` 与 `SIGNUP_INVITE_CODE`。

**下一步：** 公网试用部署自测；可选配置 `CRON_SECRET` + 平台定时任务。
