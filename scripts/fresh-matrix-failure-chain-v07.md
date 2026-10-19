# Fresh R2 v3：显式第二次自然失败续跑

2026-10-15。独立入口 `fresh-matrix-failure-chain-v07.mjs` 不修改第一版失败续跑 helper 或已封存 harness。协议为 `fresh_r2_v3_second_natural_transport_failure_continuation_v1`，不同于第一层协议；仅接受固定 R2 四案例的第一层 `resume-failure-*` 自然失败。不接受中断、计划审批、第二层作为父执行、任意多层递归或自动整轮循环。

## 阶段与边界

1. `--inspect-failure`：显式选择 source execution、arm SHA 与只读 terminal SHA；核验完整父链、自然失败、无未决调用、原生分析阶段、revision 1、已批准计划、无 evaluation/snapshot/产物、项目所有者、释放或过期租约、单项目隔离库、当前数据库与终态 hash 一致。
2. `--prepare-failure`：再次核对 checkpoint SHA，创建新的独占备份和 review；不读取凭证、不调模型、不写研究库。第一层 review/claim/终态保留。新 harness 完整包含 lineage、精确迟到响应合同及第二层入口，不沿用旧 17 文件假设；实际为 12 个冻结基础文件加 8 个恢复文件。
3. `--resume-failure --execute-authorized`：root 审阅新 review/hash 后才能执行一次。读原配置和凭证，调用正式 `controlResearch(runId,"resume",{})`；恢复瞬间校验任务、证据、计划、范围和研究版本不变。原生之后的缺口规划仍可能新增已授权来源任务。

每次执行独占 recovery/active 锁、新 execution 和一次性 claim；中断后不自行接管或隐藏重试。仅单次原生模型调用继续使用既有有界重试。第二次研究再次失败也保存自然终态，不能把它重新标成第一层后循环。

```text
node scripts/fresh-matrix-failure-chain-v07.mjs --inspect-failure --batch=fresh-comparison-20261004-r2 --case=specific --engine=3 --execution=<reviewed-first-failure-execution> --expected-arm-sha256=<original-arm-sha> --expected-terminal-sha256=<reviewed-first-failure-terminal-sha>
node scripts/fresh-matrix-failure-chain-v07.mjs --prepare-failure --batch=fresh-comparison-20261004-r2 --case=specific --engine=3 --execution=<same> --expected-arm-sha256=<same> --expected-terminal-sha256=<same> --expected-checkpoint-sha256=<inspected-checkpoint-sha>
node scripts/fresh-matrix-failure-chain-v07.mjs --resume-failure --batch=fresh-comparison-20261004-r2 --case=specific --engine=3 --execution=<same> --expected-arm-sha256=<same> --expected-terminal-sha256=<same> --review=<new-relative-review> --expected-review-sha256=<reviewed-new-review-sha> --execute-authorized
```

派生 worker 基于原冻结 worker，仅在第一层 11 项护栏/计量替换上增加第二层 guard import 与显式协议/depth 计量，共 13 项；原生 while loop 除完整性校验逐字保留。模型、提示词、来源资格、原计划和控制器不改。

## 终态与追溯

terminal reader 分别承认两个明确协议。第二层必须直接指向第一层，第一层再指向已审原失败；验证不会容许环或第三层。新 inventory 绑定所有祖先文件及其完整文件树、新 review/claim/派生模块。新旧用量分别列出，已收到 usage 的迟到响应仍计已知 token；失败或缺回执的费用不置零。

semantic inspector 按 execution 与请求号合并真实来源回执，不把同号请求串接，不新增采集来补证明。新 terminal 的自然关闭不等于已完成研究；只有原生 completed/exit 0、完整引用与 public-only 门禁仍通过才可进入语义复核。实验 parent 不自动承认第二层，必须独立增加明确合同。

当前仅离线实现、合成测试和已封存回执的离线重放，未 prepare 或启动真实第二次研究。四例第一层又遇连接失败，外部健康恢复和 root 再审查前不追加研究调用。

开发者例的明确特例已由两个审阅者分别核对：固定 execution/terminal 的第 18 次模型调用在 163184ms 后收到 HTTP 200，超过冻结代码的 120000ms deadline；冻结 guard 在 schema 判断之前拒绝迟到响应，但保留收到的 7045 token。之后第 19/20 次为相同请求体的无响应传输失败。独立纯合同 `fresh-matrix-late-response-v07.mjs` 固定这一例的原调用、字节/hash、真实响应、模型、finish reason、usage、原生 failed usage 行及时间。inspect 从已闭合且 hash 匹配的数据库只读核查三行，将证明写入新 checkpoint/review。后续 terminal reader 只核对被固定的证明及原回执，不打开被继续更新的数据库，也不假称重新核验了备份。

此特例不改变旧 `assertNaturalFailure`，不接受一般 HTTP 200、deadline 内返回、已接受 usage、不同请求／repair、schema 错误、额外终态或缺失回执。迟到响应及已知费用依据不删改，两个后续无响应请求费用仍未知。
