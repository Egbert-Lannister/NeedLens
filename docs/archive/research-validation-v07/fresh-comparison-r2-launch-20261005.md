# Fresh R2：剩余对照启动记录（2026-10-05 UTC）

这是执行进度记录，不是效果验收。所有 arm 都从固定题目、固定访问配置和独立空库开始；消费 1/3 的中断恢复另见 `fresh-comparison-r2-recovery-20261005.md`。真实请求使用已授权的公开材料与 sytokens.cn / gpt-6-luna，没有改写历史失败、正式项目或冻结研究源码。

## Root 持有的六条新执行

batch：`fresh-comparison-20261004-r2`；execution 均为 `execution`。以下起始时间来自实际 `execution.json`，不是计划时间。

| 案例 | 引擎 | 开始 UTC | 终端 session | 01:51 UTC 只读数据库状态 |
|---|---|---|---|---|
| GitHub issue 分诊 | legacy / 1 | 01:47:36.760 | 75539 | running / search_market |
| GitHub issue 分诊 | 0.6 / 2 | 01:47:31.468 | 41068 | running / executing |
| GitHub issue 分诊 | 0.7 / 3 | 01:47:37.365 | 65565 | running / executing |
| 周末市集备货 | legacy / 1 | 01:49:47.159 | 45910 | running / planning |
| 周末市集备货 | 0.6 / 2 | 01:49:51.412 | 20099 | running / executing |
| 周末市集备货 | 0.7 / 3 | 01:49:51.964 | 17885 | running / planning |

这六条尚无自然终态文件，不能把启动／HTTP 成功算作语义通过。工具迁移三组由并行执行者单独登记，本文不在实际启动前宣称已执行。四个 current-production 恢复案例仍独立运行，不混入此空库公平对照。

## 计量边界

- 固定 legacy/0.6 基线仍为 `1008d3a`，v3 使用 R2 已验证独立 runtime；没有为旧版补造新版能力。
- 本轮并行调用共享同一组来源资格；模型／来源限流、网络故障和实时网页变化会保留并披露，不能一概归为引擎能力差异。
- 原生失败保持失败。需要计划范围核对时先审查实际计划，不绕开确认入口。
- 工程测试另计：恢复/终态合同 21/21、fresh 语义复核合同 20/20、根验证环境隔离 11/11 均由 root 独立复跑通过。合成测试不是公开来源实采或内容验收。
- 根依赖尚未安装安全候选；使用根依赖的在途研究不被热替换。

## 01:56 UTC：两个 legacy 自然失败

两个失败的执行器已自然退出 1，原始 stdout／请求／失败回执保留；只读终态检查与显式 terminal pin 二次核对通过。没有修改原 timeout／retry，没有删除后 fresh 重跑。

| 案例 | 自然关闭 UTC | 原生失败 | 物理请求 | 实收模型 token 小计 | Terminal inventory SHA |
|---|---|---|---|---|---|
| developer / 1 | 01:55:10.655 | failed / search_market；`PUBLIC_TRANSPORT_FAILED` | 80 starts，79 HTTP 回执；#80 Tavily 无响应的传输失败 | 2,943（1 个模型回执） | `3662829f9e12313abe75a8694a91962b8258d39fd55e0a8b16648a828707087a` |
| sparse / 1 | 01:53:01.024 | failed / search_market；`PUBLIC_TRANSPORT_FAILED` | 20 starts，19 HTTP 回执；#20 Tavily 无响应的传输失败 | 3,407（1 个模型回执） | `89c375418b596f5d8dacc30a9111d32d32bb2b46de9d75c4babcaa19a7ec30b9` |

各有一条明确 failed receipt，均无“started 后缺少任何终态回执”的调用；这与旧 metrics 将所有无 HTTP 回执计入 `unknownOutcomeRequests` 的统计口径不同，原字段未改。无 HTTP 响应不等于没发生远程处理／费用。总费用未知；不能从这两次外部传输失败直接推出市场需求不存在或新引擎判断更准确。执行器记录源与依赖未变、终态诊断为空，终态 summarizer 没有重新运行依赖安装审计。

随后一次只读观察中，developer / 2 与 sparse / 2 已进入 evaluating；developer / 3 仍 executing，sparse / 3 已进入 analyzing。没有将这些在途状态列为已通过。

## sparse / 2：原文引用校验拒绝

该 arm 在 01:57:37.298 UTC 自然 exit 1，原生 failed / evaluating。原生 evaluator 在一次修复后仍报告引用不在指定原文中，未写入合格 evaluation／report；这不是把 HTTP 成功算成内容通过，也不是根改变旧引擎规则导致的失败。236 条材料保留。

- Terminal inventory SHA：`3affa52c35f6ca5930bcc2dda62d98d08883ab5a1fe3db150bf790e898a57b66`，只读原始回执核对与显式 pin 复读通过。
- 69 物理 starts、3 个模型实收 usage，总计 108,829 reported tokens；#40 为另一次 public-web 传输失败。无缺少任意终态回执的 started 调用；费用未知。
- 执行器报告 DB SHA：`1b7b61758fc9349a331e09b5acaca58c9d42823478db86151ba3ca4d6a1a0fba`。源／依赖未变、terminalDiagnostics 为空；原 JSON 及原生失败保留。
- 这是旧版真实输出无法通过自身引文约束的结果，不自动证明新版的全部语义判断更好；新版必须独立完成自己的原文和判断核验。

## developer / 2：证据关联校验拒绝

该 arm 在 01:59:04.770 UTC 自然 exit 1，原生 failed / evaluating。模型修复一次后，仍将未关联 h4 的证据用于 h4，原生校验拒绝；329 条材料保留，没有合格 evaluation／report。3 个模型调用都有 HTTP 200 与真实 usage，合计 86,148 reported tokens，不能把这些响应叫作语义通过。

91 个物理 starts 中，#29、#31 public-web 与 #42、#53 GitHub 采集另有明确无 HTTP 响应的传输失败；无缺少任意终态回执的 started。费用未知。终态两次只读核验绑定 `996e037915b5f0754227061d32be152c1b4ee56081c7d3839695cd3d8fffb96c`；执行器记录 DB `1394c32eac4a16c57f375c249a07a23358c9209a4683c7918e1ecc671dfbbd21`、源／依赖未变、终态诊断为空。

至此，R2 的八个 legacy／0.6 arm 均已保留实际失败终态，**没有合格最终报告**。消费及工具迁移分别见恢复记录与 `../benchmark-v07/fresh-r2-specific-execution-20261005.md`。不能把旧版“无报告”写成引文准确率 0% 或 100%；该指标不适用，只能记录完成失败和已知错误。四个 0.7 arm 仍在原生分析，不提前宣称改善。

可提交文本扫描另计：本轮检查 900 个 src/scripts/docs/sidecars 与根配置文本，实际本机凭证及其常见编码匹配 **0**；宽泛 `sk-` 格式规则命中两个既有“拒绝泄漏”单元测试的合成样例，不删除这些测试，也不称规则零命中。源码摘要仍为 `cd84a3daf4b4d6fe5b1529745c10cca7a8bbc3c2ddca2def3f6c4a989ec3bd18`。
