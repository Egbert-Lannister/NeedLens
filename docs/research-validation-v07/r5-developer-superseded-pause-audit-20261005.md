# R5 developer：旧策略中间检查点正式暂停的独立只读复核

复核时间：2026-10-05 02:06–02:09 UTC。复核者：独立工程 AI（`resume_r9_r10`），不是人工内容验收。没有再次暂停、恢复、模型请求或数据库写入。

范围：`current-production-20261004-r5/developer-engine3`，run `cmutnftno0003hvp0ja6qgmdm`，原冻结源码 `5d1e942f667aad0a2821fe365dc4cdd66669adf7aaf737c25d3abbbe0ea0c903`。这是被当前 fresh 路径替代的混合历史检查点；不是固定 `1008d3a` 三方对照，也没有通过当前 quote-fidelity 门禁。

## 控制与晚到响应

正式控制：`operator-controls/pause-2026-10-05T02-04-46-346Z-ca643169`。`reasonCode=superseded_policy` 在 request、before、result 和 process-results 一致；均明确 `qualityAcceptance:false`、`humanReview:not_performed`。历史默认 `evaluation_failure` 原文不变；developer 现在要求显式选择原因。helper 只允许两个固定原因，并使用原 owner/身份/路径/源码验证及正式 `researchMutation → controlResearch("pause")`，没有直接改状态 SQL。worker 配置现显式 `envDir:false`；离线 6/6 通过，真实 worker 禁用授权加载为 1 skipped，不计真实暂停验收。

| UTC | 原始记录 |
| --- | --- |
| 02:03:58.526 | 新 execution 的最后请求 #28 已发出，purpose=`research_claims` |
| 02:04:47.614 | before 观察到 running/analyzing/revision 1、持有租约、error=null |
| 02:04:50.693 | DB `ValidationRun.updatedAt`，状态现为 paused，两个租约字段为空 |
| 02:04:51.090 | 正式 pause result 写入；控制子进程随后正常退出 0 |
| 02:05:05.703 | 先前请求 #28 才收到 HTTP 200；29824 reported tokens，费用未知 |
| 02:05:05.709 | 用量记录持久化，不是新论断或研究结论提交 |
| 02:05:10.409 | 原研究执行器自然关闭，exit 1 / signal null |

本次研究 execution 为 `2026-10-05T01-31-38-908Z-0ea0683c`。28 个 started 与 28 个 finished 成对存在，全部请求和响应文件的 SHA 与回执一致；**在 before 观察时间及实际暂停后均没有新的 started 记录**。最后请求的 body SHA 为 `bf4ee370a944ecb1609255acc4582f380df240a8bfa93c3c5a5a766b11acf419`，response SHA 为 `ab51cd7a7e76c10073e6d2eb92049416c9ce81ebebeb9fa31112f1ff7c59bb73`。

暂停后读取：139 evidence、2050 claims、787 processed keys、1 plan、0 evaluation、0 snapshot、74 tasks。claims 最后创建于 02:03:43.216，processed 最后创建于 02:03:43.309；上述各研究表和 AgentStep 在 before 之后新建行均为 0。最后 step 478 为 `interrupted / Paused by user`，不是新的内容质量失败。晚到响应提出的 8 个完整 statement 均未写入 `ResearchClaimV3`。冻结 controller 的租约事务仍在业务写入前后拒绝 paused/失效租约结果。

因此，实际观察支持“停止安排下一步、晚到调用只记真实用量而不提交该批论断”。`metrics.status=stopped_by_operator`；研究进程 exit 1 不能解释为自然研究完成、质量通过或新的模型质量失败。没有报告可供本批最终内容验收。

## 历史保留与限制

四个更早 R5 developer execution 仍存在，分别有 98/97、24/23、59/58、150/149 个 started/finished。全部 **327** 组已完成请求/响应原始文件重新对照回执 SHA 通过；各自最后 #98、#24、#59、#150 仍无结束回执，未补造自然终态或零费用。最近一次旧 execution `2026-10-04T16-15-27-784Z-f588cea6` 的整树 SHA 仍为 `d9ce317acfcbecd888c848bdeb8f5c16124af1c80e371fcbbd386b1edb3ae775`，与 01:31 的恢复前审计完全一致。

不能夸大为所有历史文件和所有数据库行均已做暂停瞬间前后逐字比对：没有保存该瞬间的完整独立行摘要；前三个旧 execution 也没有在本次复核中取得既有完整树基线。这里只证明现存目录/已完成请求原始文件的完整性、最近旧 execution 的已知整树不变，以及暂停后的时间/行/晚到 statement 检查。DB 整体 SHA 在暂停回执之后改变，是预期可能发生的用量/执行结算写入，不能把它单独当作研究结果越权写入的证据。

## 复核固定摘要

下列文件均相对 R5 批次目录；源码摘要另经实际重算未变。

| 文件／范围 | SHA-256 |
| --- | --- |
| 本次 control `request.json` | `e44f41686561d47418f8cf563002d7a3517218293b368c4ab8ec9556d39f3f5b` |
| 本次 control `developer/before.json` | `a1a91967d212fd93291a9311d46a6a0366ea1fe2e572a966448e2da69a1e75b5` |
| 本次 control `developer/result.json` | `cde4d08ca346e12d461100afa794f4a6c5e80f919725b82410259aac3af7c967` |
| 本次 control `process-results.json` | `b0ae6b4013b3624bcfb41991d211c26ac1585b80239bbe86893db51ba94ba665` |
| 新 execution `metrics.json` | `91dea9e7c1145137a3babccee96898c03d0ea65ebdc34f5a5d058b876b63066d` |
| 新 execution `process-result.json` | `6f3fd1c6df176bffeea3244e27e265d5bbb133b3fd233f159ef17daba1090d91` |
| 新 execution 整树（沿原 treeDigest） | `7aab7eae74f185836628f16d856f4b883ee28b24463c43d2602354b43e033637` |
| 关闭后的 `developer-engine3/research.db` | `dbd11fa2fe2713ecdcc632dead47ee2defd330d9862c978bebcb3b9c9fa580c7` |

整体 v0.7、当前策略 R9/R10/R11 和 fresh 三方对照仍继续。这里没有取消整个任务，也没有删除或重标旧检查点。
