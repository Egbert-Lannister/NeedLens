# R8 稀缺案例：真实失败与技术终态回放

本记录属于工程与 AI 核对，不是用户验收，不代表研究结论已交付。

## 原执行结果

批次 `current-production-20261004-r8`，执行 `2026-10-04T17-38-21-321Z-dec20e33`，冻结源码 `d93fd2470d9133b9473763e2136576e46d7ebbfcaf8e6ebcb45900ddf5a498c9`。进程在 `2026-10-04T17:54:52.905Z` 自然退出，exit 1；原 Run 为 failed/analyzing，租约已释放，注册 owner/child 已退出。未保存评价或快照。

- 78 条原材料，311 条候选论断。
- 冻结生产纯函数重算：603 个当前 phase1 单元全部完成；phase2 完成 19、待检 584。
- phase2 的 14 passed 全为 context，另有 4 rejected、1 uncertain；当前事实支持／反对为 0。文本 passed 不是需求成立。
- 本段 15 次物理响应均 HTTP 200、finish_reason=stop；11 条成功用量、4 条失败用量。输入 80,617、输出 39,200，共 119,817 reported tokens；费用未知。

最后一批是注册的 u0/u1 两个单元。第 14 次响应将 `applicability` 放入 u0 的 fields，并给出空 assertions；第 15 次已纠正字段集合，但遗漏 u0.statement 的连接词 `and`，不能满足全部字母／数字覆盖。两次失败均不表示引文反驳假设，也不是模型的语义 uncertain。整批没有部分保存 u1。

## 原始记录绑定

路径均相对 `prisma/backups/verification/bench-v07/current-production-20261004-r8/`。

| 记录 | SHA-256 |
| --- | --- |
| manifest.json | `020dca7603001c18fccc1c96afd8c52b02e8d88b4d7f9688d53dedc87d0056dd` |
| sparse-engine3/research.db（正式暂停前） | `b26ae6f131c5de81e17d9267c6a26b974b258384c7aaf536f6c945bcb701035b` |
| 第 14 次原响应文件 | `e346f73bb894d29cf3f7aff875b08753a056a23ff9f6049ef993f469b0970823` |
| 第 15 次原响应文件 | `685f869f7f3c6311baa855c3632fa7002a393803713d2e103c21b918f4e188c0` |

最新失败 step 为 sequence 276 / `cmuu4d10i001qhvuwij67ayi5`。旧失败、用量、原文和响应不得改写为通过。

## 当前修复的离线回放

`scripts/quote-fidelity-r8-failure-v07.test.ts` 将这两份实际响应传回当前正式模型解析／片段校验入口，网络由测试显式禁止。当前待执行 payload 与第 14 次原请求 payload 完全一致；未打开或修改研究数据库，数据库和原文件摘要前后不变。

作者与 root 均执行 2/2 通过，root 执行始于 18:13 UTC。新增行为是：在明确 Run/revision 范围内保留两次真实无效响应的摘要，将两个单元一起登记为 `check_failed`；原 QuoteFidelityChecks 完整数组不变，不创建语义判定、不产生事实信用。下一批不再选择这两个单元；待检数 584 → 582，技术失败单列为 2。无 reviewScope 的诊断模式仍抛错，不伪造终态。

这只是从真实失败材料验证生产错误处理，不是新模型调用或新研究结果。正式恢复、带限制的报告、显式新 revision 重试及最终内容复核仍须另行记录。root 首次沙箱调用在子进程启动处 EPERM，未进入测试；允许本机测试进程后才获得上述通过结果。
