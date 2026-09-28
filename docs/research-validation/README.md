# 自主研究 Agent 验收记录

版本：`0.6.0-alpha.0`；实测日期：2026-09-28（UTC）。

核心执行链已落地并通过本地验证；这不等于全部平台可访问，也不等于四类真实市场研究的新旧效果对照已经完成。当前规格见 [Validation Agent Spec](../Need2Code_Validation_Agent_Spec.md)，需求与迁移决策见 [Research Decisions](../Need2Code_Research_Decisions.md)。

## 验证层次

| 验证 | 结果与证据 | 不能据此宣称 |
|---|---|---|
| 默认自动化回归 | 最终 33 个文件、203 项通过；8 个文件、39 项按需测试跳过 | 被跳过的真实网络测试已经通过 |
| Sidecar 安全测试 | 11 项通过，覆盖 loopback、Token、Origin、隔离 profile、私网 URL 与目标身份 | 已登录受限平台、已验证 Cookie 恢复或 API 访问资格 |
| 隔离 SQLite | 8 项数据库契约检查通过；全部增量迁移、旧记录默认值、前台运行、双客户端租约、幂等、快照及队列隔离 | 全部旧界面操作均完成真实浏览器回归 |
| 生产构建 | `npm run build` 成功，21 个静态页面生成、全部 API 路由编译；保留既有动态 import 和 lint 警告 | 已部署或可以安全暴露公网 |
| 四类真实模型协议 | 消费产品、开发者产品、具体问题、稀缺证据 4/4 通过；[model-protocol.json](model-protocol.json) | 已对四类任务采集真实市场材料，或效果优于旧引擎 |
| 真实纵向研究 | 指定公开 GitHub issue、真实模型/连接器/控制器/LangGraph/SQLite，report-only 完成；[live-vertical.json](live-vertical.json) | 一个讨论代表整个市场；该案例发生了实际第二轮采集 |
| 来源矩阵 | 27 源均有逐项访问结果或缺配置状态；[逐源记录](../source-probes/README.md) | 27 源采集成功，或公开 HTML 等同真实评论 |
| 界面验收 | 隔离账户/数据库：计划编辑生成 v2 并重新待确认；低证据禁止正常 MVP；报告确认后完成；浏览器控制台无错误 | 所有登录平台、legacy 回退完整 UI、真实付费效果已经验收 |

默认回归包含四类离线政策对照，以及四类 mock 来源/模型的控制器纵向循环，验证采集 → 市场缺口 → 自动补采 → 结论确认 → 选定产物。真实模型协议测试使用**故意为空的证据夹具**，负责验证市场约束、空证据判断和试验材料标记，不产出市场研究结论。

最终交叉复核额外补齐 RSS/Discourse 计划 `urls` → 控制器 → 连接器 → 候选正文入库的回归、任务 URL 幂等/权限边界、公开 HTML 与可选浏览器登录的 readiness 区别，以及一手材料来源声明的默认关闭/显式保存/空材料拒绝。`npm run lint` 为 0 errors、7 个既有 warnings；类型检查通过。

## 真实纵向案例

输入限定为 [Raycast extensions issue #31594](https://github.com/raycast/extensions/issues/31594) 及该讨论回复，英文材料，不扩张到其他 URL，不研究市场总体规模或付费。验收中的计划/结论确认属于临时测试账户，不是替用户批准真实业务研究。

- 运行于 `prisma/backups/verification-live-EOVDGJ/test.db`，未写实际业务项目。
- 计划确认 → 提取 3 条 discussion → 评估 → 检查可补采任务 → 明确无范围内新任务 → 报告 → 测试账户确认 → 完成。
- 3 条材料归为 **1 个独立上游**；9 个评估引文逐字匹配已保存原文；24 个报告引用均指向存在的记录。
- 停止原因 `actionable_sources_exhausted`；结论 `partial / uncertain`。该案例验证了“证据不足也可完成”，没有把没有第二个来源伪装成充分研究。
- 总测试耗时 48.1 秒（包含临时库准备）；5 次模型调用、1 次连接器调用，38,679 tokens。
- 未配置可靠单价，费用 `null`，不是免费。四类模型协议另消耗 13 次模型调用、55,361 tokens、累计调用耗时 117.4 秒；来源探针另有服务配额消耗。以上不是供应商账单合计。

记录文件不包含原始正文、生成报告全文、API Key 或 Cookie。原文保留在被 Git 忽略的隔离测试数据库中，可人工复核；自动引用检查只证明逐字一致/ID 存在，不替代语义上的人工审查。

## 界面记录

用浏览器自动化验证实际构建的页面，临时服务仅监听 `127.0.0.1:3100`，结束后已停止；未改动用户业务数据。

- [结论确认与低证据限制](ui-conclusion.png)
- [计划编辑与版本确认](ui-plan.png)

登录受限平台需要用户自己完成；没有代替用户输入凭证、验证码或通过反自动化验证。新增的一手材料确认入口默认关闭，只保存用户对来源的声明，不独立证明真实性或付费。

## 可复现命令

```powershell
npm.cmd test
node --test sidecars/browser-scrape/security.test.mjs sidecars/xhs/security.test.mjs
node scripts/verify-research-db.mjs
npm.cmd run build
```

Windows 受限沙箱可能禁止 Node/Vite/Prisma 子进程（`spawn EPERM`）；本次在获准运行这些本地进程后通过，不把启动权限错误计为产品测试失败。

真实模型与网络测试需显式开启，会使用当前配置并可能产生费用：

```powershell
$env:RESEARCH_MODEL_PROBE = '1'
npx.cmd vitest run src/lib/research/live-model-probe.test.ts
Remove-Item Env:RESEARCH_MODEL_PROBE

$env:RESEARCH_VERTICAL_PROBE = '1'
npx.cmd vitest run src/lib/research/live-vertical.test.ts
Remove-Item Env:RESEARCH_VERTICAL_PROBE
```

纵向测试只在新的 `verification-live-*` SQLite 内创建测试用户和项目，设置测试级十分钟失败期限；这不是产品 Run 的总时限。逐源复测命令及 Tavily/免费搜索差异见 [来源实测](../source-probes/README.md)。没有修改当前 `.env` 的默认搜索配置。

## 尚未通过的验收和风险

1. **真实平台会话**：未完成用户手动登录及会话失效/恢复的真实验收。Sidecar 目前由用户按需运行终端命令，界面管理登录/检查/退出，不自动安装或启动系统服务。
2. **访问资格**：YouTube 缺 Key；Reddit Data API 资格未验证；若干平台只有公开 HTML 或受阻。正文、评论能力分开记录，详见逐源表。
3. **真实效果对照**：尚未完成同一组四类真实任务的旧工作流与新引擎有效证据、人工操作次数、语义引用准确率和市场覆盖对照。离线测试和单个真实案例不能代替这一项。
4. **旧流程 UI 与回退**：数据库/队列兼容测试通过，手动工作区页面可加载，回退开关已实现；尚未逐个操作全部 legacy/手动功能完成浏览器验收。
5. **依赖安全基线**：本次 `npm audit --omit=dev` 返回 11 项生产依赖告警（1 moderate、8 high、2 critical）。包括当前 Next 15.5.18、next-auth 及 xlsx 等既有依赖链；这是审计输出，不等于每项均可在本地配置中利用。未执行可能涉及破坏性升级的 `npm audit fix --force`。应在单独的安全升级回归中处理，不能把本轮构建成功视为公网发布许可。

本轮没有部署、Git 提交或 push。实际业务库升级前已备份；测试库和浏览器 profile 不进入版本控制。
