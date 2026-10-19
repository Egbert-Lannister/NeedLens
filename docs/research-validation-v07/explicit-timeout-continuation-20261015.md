# Fresh R2：原生模型超时的显式续跑协议

日期：2026-10-15。状态：离线实现与合成回归；本记录不代表真实续跑、内容验收或 v0.7 完成。

## 为什么另建协议

Fresh R2 的 depth 3 续跑中，sparse 与 consumer 在 analyzing 阶段自然退出，原生错误为 `Request timed out.`，不是 `Connection error.`。现有连接错误续跑合同故意不接受这种失败，不能改写错误、重命名目录或放宽旧合同绕过它。

新协议是 `fresh_r2_v3_explicit_timeout_failure_continuation_v1`。首个允许的续跑深度为 4；父记录必须是已审的 depth 3+ followup 或该 timeout 协议。旧 first、second、followup、lineage、terminal 文件保持原字节，所有旧失败、回执与已封存 review 保留。

本次新文件：

- `scripts/fresh-matrix-timeout-policy-v07.mjs`：纯函数超时证明与原生 resume 状态校验。
- `scripts/fresh-matrix-timeout-resume-v07.mjs`：显式 inspect → prepare → resume 一次。
- `scripts/fresh-matrix-timeout-terminal-v07.mjs`：新协议只读 terminal；旧协议完整委托原 reader，保持原 inventory/hash。
- `scripts/fresh-matrix-timeout-lineage-v07.mjs`：新协议的递归祖先、回执、review、原始文件及 harness 校验。

## 允许与拒绝

允许条件必须同时成立：

1. 固定 `fresh-comparison-20261004-r2`、四个既定案例、engine 3、既定 owner、题目、人群、source SHA、arm SHA 与已审祖先根不变。
2. 原进程已自然退出 1、无 signal/spawn failure；数据库为 failed/analyzing/revision 1/round 1，无结论、快照或产物；原生错误精确为 `Request timed out.`。
3. 所有 started 回执均有且仅有一个终结回执。最后三个请求是顺序执行的 `sytokens.cn/v1/chat/completions` / `gpt-6-luna`，请求体字节及 SHA 完全相同。
4. 三次均为 `PUBLIC_TRANSPORT_FAILED`、未收到 response、实际经过至少原配置的 120000 ms；回执时间与 elapsedMs 一致。三个原生 `ResearchUsage` failed 行必须同 purpose、逐一对齐回执并记录相应超时。
5. 旧 PID 均结束、无活跃执行目录、原生租约已释放或过期；关闭的 SQLite 无 WAL/SHM/journal，quick_check 成功，字节 SHA 与失败 metrics 一致。
6. 正式 `controlResearch(run.id, "resume", {})` 只清除失败状态，保持原计划、市场、来源、任务、证据、revision、round 和累计进度，不使用 retry_failed 或重新启动研究。

schema/evaluating 失败、HTTP 返回后解析失败、晚到 response、进程中断、未结束请求、快速连接失败、改变请求体/模型/市场或活跃租约都不能套用此协议。未增加原生 120 秒调用超时，没有增加每请求最多两次自动重试，也没有无限整次重启。

## 证明、成本与冻结边界

每次显式 prepare 生成新的数据库备份、checkpoint SHA、review SHA、父 review SHA、完整无环祖先 ledger/SHA，以及 25 个 harness 文件的 SHA。worker 仍为原生 worker 的 13 个机械替换，仅改变恢复守卫和历史会计字段，不改变研究循环、原生源码或来源范围。

三个失败 usage 行的 token=0 是原生占位值，不能解释为免费或没有消耗。`timeoutProof` 明确保存 `failedTokenZerosAreNotUsageProof:true`、`knownUsage:false`、`costUsd:null`。旧执行的请求与 token 小计和新执行分开，不重复计数；未知费用始终未知。

terminal reader 不打开数据库或备份。它校验 prepare 时封存的 usage 证明、失败回执与 review/hash，不伪称对数据库进行了第二次审计。实际 resume 前会重新只读检查当前数据库，并要求与已审 checkpoint 完全一致。

## 操作边界

本次实现只运行合成测试，没有执行真实 timeout inspect/prepare/resume、没有读取凭证、没有发送模型请求，也没有修改研究数据库。真实使用须由主代理先独立审阅，再对具体 execution 逐次执行 inspect、prepare、resume；每次 resume 只消费一次 review。

旧语义复核入口和 schema-4 实验父合同不自动接受 timeout 历史。后续若需对 timeout 后完成的研究做语义复核或实验回填，必须使用明确的新入口/合同，不能把旧 contract 放宽或声称旧入口已经通过。

## 离线验证范围

新增测试覆盖：固定参数与单次授权、depth 4/5+ 无环历史、三次真实超时形状、原生 usage 对齐、未知费用、resume 状态不重置、只读合成 SQLite、owner/lease/PID/DB 漂移、递归 terminal/provenance、旧协议委托 hash 不变、错 proof/支持文件/历史修改拒绝。

合成 fixture 仅用于协议工程校验，不是真实来源内容，也不是内容质量或用户验收。

联合回归命令：

```powershell
node --test --experimental-test-isolation=none scripts/fresh-matrix-timeout-v07.test.mjs scripts/fresh-matrix-timeout-terminal-v07.test.mjs scripts/fresh-matrix-failure-followup-v07.test.mjs scripts/fresh-matrix-failure-chain-v07.test.mjs scripts/fresh-matrix-terminal-summary-v07.test.mjs
```

2026-10-15：46/46 通过。初次递归测试曾因错误码断言过窄而失败（旧 reader 正确拒绝新协议），修正测试后重跑，不将首次失败计为通过。
