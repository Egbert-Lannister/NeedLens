# Fresh 三引擎终态访问与用量摘要（只读）

2026-10-15 增量：新增独立只读 `fresh-matrix-failure-lineage-v07.mjs`，只接受 R2 四个 v3 arm 的 `fresh_r2_v3_natural_transport_failure_continuation_v1`。必须同时满足新 execution 自然终态、原 `Connection error.` 分析阶段自然失败、原末三次模型传输失败、完整旧 terminal pin、准备 review/claim/释放锁、派生 harness 字节及原/新 run 身份一致。consumer 的初次中断祖先和未知调用继续保留。原失败与新执行用量分别展示，不称为一个新的独立 fresh arm。

新 terminal inventory 覆盖原终态和祖先文件、原执行完整文件树、review/claim 和派生 harness；原文件新增、改字节、跨项目或跨 revision、活跃进程、信号中断均拒绝。数据库和备份仍不打开，备份 hash 只引用已绑定 review。16 项 terminal 合成测试、与语义/恢复回归合计 54 项通过；这是离线合同验证，不是新四例真实终态或内容验收。原冻结 worker 和失败续跑 helper 未改动。

2026-10-05 增量：支持明确的 `resume-interruption-...` 终态，限 R2 consumer engine 1/3 的 `fresh_consumer_interruption_recovery_v1` 协议。新执行必须自然闭合；原中断仍无终态。读取并核对恢复 review、旧请求文件与原字节归档的 abandoned lock，不伪造原 metrics/run/process-result。原未知请求和费用单独呈现，不并入新执行计量。此终态读取器仍不打开或 hash 数据库（备份 hash 只引用已绑定的 review）。新增两项合成回归，本工具共 12/12 通过；不代表真实恢复已运行。

后续严格性补充：原 execution 多出未登记文件也拒绝；新增第十三项回归，13/13 通过。消费 legacy 真实恢复已自然失败，其 terminal inspect/summary 与同 pin 重读通过，具体结果见 recovery 实施记录；消费 V3 仍执行中，不能把前者终态核验当成后者完成。

2026-10-04。`fresh-matrix-terminal-summary-v07.mjs` 是独立后处理工具，不属于冻结 runtime/runner，不修改已冻结 helper。它不运行任何研究、不调用模型/网络、不读取 `.env`、凭证或数据库，也不保存文件；结果只输出到 stdout。

## 输入依据与边界

已逐项对照 `baseline-public-fetch-v07.mjs` 的真实事件写入语句和 `baseline-arm-runner-v07.worker.test.ts` 的终态文件格式，以及 v2/v3 原生 TaskView/SourceStatus。编写时 fresh arms 尚未产生终态 calls，故离线测试使用这些真实字段的明确合成材料，**不是实测采集通过**；不套用 R5/R6 的另一种日志格式。

只接受 `fresh-comparison-YYYYMMDD-rN` 下固定四案例和 engine 1/2/3。必须有自然进程关闭（exit 0 或 1，无 signal/spawn failure）、已释放执行锁、登记的父子 PID 均不再运行、完整终态及 unchanged 记录。运行中、进程中断、终态捕获不完整或出现身份/hash 漂移时拒绝。PID 被复用可能导致保守拒绝，不绕过。

独立核验 arm/plan/execution 身份、目录与文件非别名、时间关系、每请求原始响应字节 hash、usage 与原始响应一致性、事件配对和 metrics 计数。数据库 hash 只引用 metrics 的已记录值，**不重新打开或核对数据库**。runtime/dependencies 未再次审计；其 unchanged 是执行者的原记录，不升级为独立证明。

## 两阶段操作

```text
node scripts/fresh-matrix-terminal-summary-v07.mjs --inspect-terminal --batch=fresh-comparison-YYYYMMDD-rN --case=specific --engine=3 --execution=execution --expected-arm-sha=<reviewed-arm-file-sha256>
node scripts/fresh-matrix-terminal-summary-v07.mjs --summarize-terminal --batch=fresh-comparison-YYYYMMDD-rN --case=specific --engine=3 --execution=execution --expected-arm-sha=<reviewed-arm-file-sha256> --expected-terminal-sha=<reviewed-inspect-inventory-sha256>
```

`execution` 可显式指定 `resume-plan-...`，以及以上严格协议限定的 `resume-interruption-...` / `resume-failure-...`。inspect 产生排序后的输入清单 hash，root 审阅后用该 pin 重新读取。summary 保留每个原始文件 hash、请求号、引擎和时间；不改写源文件。一次只汇总一个 execution，不自动挑选“最新／成功”批次；续跑的请求量仅限本 execution，原生 task/status 可能包含前序累计结果，不能重复相加。

## 状态含义

- `attempted`：有真实 started 记录，或原生已尝试任务明确报告 available/partial；**不是成功采集**。
- `blocked`：明确登记的安全边界拒绝码，或原生 task 的 blocked 报告。
- `denied`：HTTP 401/403 或原生 access_denied，不推断缺少哪个具体资格。
- `rate_limit`：HTTP 429 或原生 rate_limited。
- `empty`：已知响应格式的显式空列表（Tavily results、GitHub/StackExchange items、GitHub issue 数组），或原生 task 的 empty。不是“平台没有需求”，也不是回复完整性证明。
- `unattempted_or_unknown`：没有相应请求／任务结果或无法判断。配置 readiness、key 存在、native verified flag 不足以升级状态。

HTTP 错误、传输失败和请求终态另外保留。没有 finished 回执的失败与无终态请求分别展示；未知费用永远是 null，token 只有真实回执小计，缺回执不计作 0。模型型号仅记录 requested/reported，不能独立验证网关实际模型。

来源只按真实请求 URL 域名归属。Tavily 搜索命中某平台，不算访问该平台；Firecrawl 只标“委托目标”，不声称本机直连目标成功。source/task 与 HTTP 请求不按时间猜测关联；不输出模型提示词、原文正文、查询或认证头，准确原始 URL 可由 hash 绑定的记录定位。

## 公平比较限制

三引擎阶段及原生能力不同，legacy 不补造 v2/v3 source 状态。保留实际 locale、时间、状态和权限限制：包括旧版语言/地区 fallback、实时网页变化及 v3 安全依赖配置 delta。相同环境注入或 key 存在不等于相同资格；资格变化显著影响结果时，应重新配对或限定比较范围，不能无条件宣称新引擎更优。

policy/DNS 在 `started` 之前拒绝时不存在 HTTP 回执；若原生任务也未保存原因，只能保留未知。工具不会通过新增请求补造终态资格检测。结论语义、引用解释、来源完整性和真实九源验收仍需独立复核。

## 离线测试

```text
node --test --experimental-test-isolation=none scripts/fresh-matrix-terminal-summary-v07.test.mjs
```

只写临时合成 JSON；测试故意把 `research.db` 建成目录，证明读取流程不依赖数据库。不联网、不使用真实密钥，也不运行冻结 worker。

本轮实际离线结果：10/10 通过；两个新脚本 `node --check` 通过。首次测试有一个临时空目录清理方法不适用 Windows 的失败，改为 `rmdir` 后重测通过；未触及真实材料。尚未对任何真实 fresh 终态运行，不把离线合成结果计入矩阵验收。
