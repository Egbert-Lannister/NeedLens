# 2026-09-29 基线真实对照续跑诊断

本记录只记录实际运行事实，不将测试进程结束、材料条数或模型报告生成视为研究质量验收通过。

## 条件与边界

- 固定基线：`1008d3af2a14a1338d3f3d3520b52d7cf21f951f`；Git archive 源码与该提交 lockfile 的独立依赖。没有修改基线代码。
- 模型：`deepseek/deepseek-chat`；搜索：进程级 `WEB_SEARCH_PROVIDER=tavily`。没有修改 `.env`、替换模型或使用 mock。
- 每个案例／引擎独立 SQLite 数据库；夹具审批只允许继续测量，不代表真实产品或投入决策。
- 本次补跑七个未完成 arm。上一轮 consumer / legacy 已完成，保留原记录，不重复计数。
- 未设置研究总耗时、轮数或费用上限；保留旧引擎自己的限额、重试和停止行为。失败不无限重试。
- 所有模型与工具费用未获可靠定价者仍标未知。零条最终引用不表示引用准确率 100%。

## 已结束结果

| 案例 | 引擎 | 实际结果／阶段 | 耗时 | 材料 | 语言记录 zh / en | 独立上游 |
| --- | --- | --- | ---: | ---: | ---: | ---: |
| 收藏内容转复习／行动 | 0.6 / v2 | `failed_not_accepted` / `evaluating` | 431.917 秒 | 461 | 91 / 370 | 53 |
| GitHub issue 去重与分诊 | legacy / v1 | `completed_pending_semantic_review` / `complete` | 219.259 秒 | 82 | 2 / 80 | 76 |
| GitHub issue 去重与分诊 | 0.6 / v2 | `failed_not_accepted` / `evaluating` | 216.500 秒 | 205 | 139 / 66 | 19 |
| Postman / Bruno / Insomnia 选择迁移 | legacy / v1 | `completed_pending_semantic_review` / `complete` | 512.694 秒 | 12 | 2 / 10 | 6 |
| Postman / Bruno / Insomnia 选择迁移 | 0.6 / v2 | `failed_not_accepted` / `evaluating` | 276.317 秒 | 278 | 139 / 139 | 42 |
| 周末市集摊主备货建议 | legacy / v1 | `failed_not_accepted` / `search_market` | 102.549 秒 | 0 | 0 / 0 | 0 |
| 周末市集摊主备货建议 | 0.6 / v2 | `failed_not_accepted` / `evaluating` | 333.591 秒 | 697 | 234 / 463 | 59 |

材料语言计数不证明相应市场的问题已回答；上游计数也不等于有效独立证据数量。

### Consumer / v2

- 原始错误：`RESEARCH_STAGE_FAILED: Research evaluation failed semantic validation after one repair: Citation does not occur in original evidence: cmumiku7h001fhv8cmzag7fi4`。
- 模型生成的引用未通过原文匹配，原引擎修复一次仍失败，拒绝提交评估与报告。没有将引用校验放宽后重跑。
- 留存 461 条材料，其中 407 条非搜索摘要、457 条规范化文本唯一；最终评估引用 0 条。
- 已记录 91 次调用（模型 5、工具 86）、143,876 tokens；91 次未定价调用，实际费用未知。
- 批次：`docs/benchmark-v07/resume-consumer-v2-20260929-r1.json`。

### Developer / legacy

- 真实流程完成，尚待语义审阅；不能据此判定结论可信或效果改善。
- 82 条材料中中文仅 2 条、英文 80 条。原引擎不提供与 v2/v3 等价的结构化引用、调用量或 tokens 指标，这些数据标未知，不补造。
- 盲审包：`prisma/backups/verification/bench-v07/resume-baselines-20260929-r1/developer-engine1/blind-8c3b31df52d4.json`。

### Developer / v2

- 原始错误：`RESEARCH_STAGE_FAILED: Research evaluation failed semantic validation after one repair: Market evidence cmumip162002rhv7glq1wj5du needs an original-text citation in the hypothesis evaluation`。
- 原引擎修复一次后，市场证据仍缺少假设评估内的原文引用，拒绝提交评估与报告。
- 留存 205 条材料，其中 182 条非搜索摘要、201 条规范化文本唯一；最终评估引用 0 条。
- 已记录 38 次调用（模型 6、工具 32）、117,032 tokens；38 次未定价调用，实际费用未知。

### Specific / legacy

- 真实流程完成，耗时 512.694 秒；仍待语义审阅，不算质量通过。
- 6 组初始关键词共有 104 项（去重前），旧阶段串行搜索，再调用模型排序；阶段内没有逐条进度。保留原行为，没有人为缩短或补造采集。
- 最终留存 12 条材料、6 个上游，中文 2 条、英文 10 条；结构化引用和等价调用费用仍不可得。
- 盲审包：`prisma/backups/verification/bench-v07/resume-baselines-20260929-r1/specific-engine1/blind-58016b2f7dab.json`。

### Specific / v2

- 原始错误：`RESEARCH_STAGE_FAILED: Research evaluation failed semantic validation after one repair: Evidence cmumj4rx7004lhva8nzr4cgcr is not linked to hypothesis h2`。
- 原引擎修复一次后，评估仍将未登记关联到 h2 的材料用于该假设，拒绝提交结论。没有放松假设与材料关联校验。
- 留存 278 条材料，其中 234 条非搜索摘要、276 条规范化文本唯一；最终评估引用 0 条。
- 已记录 61 次调用（模型 6、工具 55）、134,051 tokens；61 次未定价调用，实际费用未知。

### Sparse / legacy

- 原始错误：`LEGACY_STAGE_FAILED: fetch failed`；发生于 `search_market`，耗时 102.549 秒。
- 该阶段未提交采集材料，最终留存材料为 0。原错误没有可靠区分网络失败的具体远端原因，不能推断为没有需求或没有公开证据。
- 无报告、无引用，不算“正确地判断证据不足”；没有用 mock、空证据产物或无限重试补齐。

### Sparse / v2

- 原始错误：`RESEARCH_STAGE_FAILED: Research evaluation failed semantic validation after one repair: Citation must refer to evidence used by this hypothesis`。
- 原引擎修复一次后仍有引用与假设使用材料不一致，拒绝提交评估和报告。
- 留存 697 条规范化文本唯一材料，其中 637 条非搜索摘要；这些数值不证明它们适用于周末市集摊主，更不证明付费行为。
- 已记录 95 次调用（模型 5、工具 90）、108,512 tokens；95 次未定价调用，实际费用未知。

## 续跑总结

七个指定未完成 arm 均已真实执行至终止态，没有再次遇到余额不足。其中两个 legacy arm 完成但待语义审阅，四个 v2 arm 在最终评估引用校验中被拒绝，另一个 legacy arm 因搜索请求失败停止。这是实际效果与失败记录，不是七项验收通过。

## 盲审包索引

以下包位于对应 `<batch>/<case>-engine<n>/blind-<id>.json`，包内不直接给出引擎映射；本诊断索引仅供工程核对，不应交给需要盲化引擎标签的审阅者。

| 批次 | 案例 / 引擎 | blind ID |
| --- | --- | --- |
| `resume-consumer-v2-20260929-r1` | consumer / 2 | `c19c179b7872` |
| `resume-baselines-20260929-r1` | developer / 1 | `8c3b31df52d4` |
| `resume-baselines-20260929-r1` | developer / 2 | `9f8dec69f231` |
| `resume-baselines-20260929-r1` | specific / 1 | `58016b2f7dab` |
| `resume-baselines-20260929-r1` | specific / 2 | `6c97b6be28d8` |
| `resume-baselines-20260929-r1` | sparse / 1 | `8b5926c186db` |
| `resume-baselines-20260929-r1` | sparse / 2 | `dff79e5d2866` |

## 进程与记录

- `resume-consumer-v2-20260929-r1` 的 harness 已退出（进程退出码 0）。内部 arm 测试失败码 1，最终状态仍为 `failed_not_accepted`；harness 的 0 只表示失败被成功记录。
- `resume-baselines-20260929-r1` harness 已退出（进程退出码 0）。六个内部 arm 中两个测试退出 0，四个退出 1；失败状态均已记录，并非 harness 把失败当成功。
- 本次启动的两个 harness（执行会话 `97526`、`94663`）均已结束，没有遗留本轮基线测试进程；没有启动后台服务。
- 批次汇总：`docs/benchmark-v07/resume-consumer-v2-20260929-r1.json`、`docs/benchmark-v07/resume-baselines-20260929-r1.json`。
- 原始证据、SQLite、进度与盲审包保存在忽略目录 `prisma/backups/verification/bench-v07/<batch>/<case>-engine<n>/`。公开摘要不包含凭证或私有用户数据。
- 没有部署、Git 提交或 push。

## 网络失败后的一次独立复测

- 新批次 `retry-sparse-legacy-20260929-r1` 仅复测 sparse / legacy。此前 `resume-baselines-20260929-r1` 的 `fetch failed` 保留，不覆盖，不对语义校验失败的 v2 案例刷重跑。
- 这是完整重新开始的一次独立真实运行，并非从失败请求无损续传。固定相同 `1008d3a` 源码、独立依赖、DeepSeek/Tavily、输入与访问资格；模型输出仍有随机性，实际关键词与所获材料可能不同。
- 运行期间可能与新 v3 研究最多两项并行，共享主机与外部服务负载，耗时比较存在这一限制。
- 本次复测已结束：`failed_not_accepted`，阶段 `search_market`，34.392 秒，原始错误仍为 `LEGACY_STAGE_FAILED: fetch failed`，材料／报告／最终引用均为 0。仍不能把访问失败解释为需求不存在或证据不足正常完成。
- 本次唯一复测到此停止，不再次重跑。批次汇总为 `docs/benchmark-v07/retry-sparse-legacy-20260929-r1.json`；隔离证据包虽保存，但无研究报告，不构成可评估的结论。
- harness 会话 `2143` 已退出，退出码 0 表示结果成功记录；内部 arm 测试退出 1。没有遗留该复测进程，没有修改旧引擎、来源或关键词逻辑。
