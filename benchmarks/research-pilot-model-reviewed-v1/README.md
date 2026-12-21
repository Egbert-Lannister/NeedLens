# 六例模型复核试点评测集

2026-11-27 已完成六个案例的模型复核：稍后读积压、个人财务 CSV、习惯追踪留存、会议行动项、自由职业者开票催款、自托管网站分析。

本版本从原试点复制并应用可追溯修改，包括同作者与已知相关方的来源分组、摘要和实际正文身份、直接反馈标签、关键事实范围与允许结论。逐项修改和前后哈希见 `model-review-audit.json`；模型审阅说明保存在原试点的 `model-review-20261127/`。原始试点资料没有被覆盖。

这里的直接反馈只表示公开第一人称、与目标任务相关的使用、需求或约束自述。作者利益关系继续保留；该标记不表示独立买方、实际付款、代表性或已通过研究验证门槛。

**这是模型复核参考集，不是人工金标。** 模型审阅身份与原来的草稿/正式评分边界应分别保留，不得把模型复核描述成人工审阅通过。

Need2Code 与 Codex 的自由联网比较使用同题的新资料和完整报告。旧冻结事实可以帮助分析已知失误，但不能作为实时结果唯一真值，也不能因新发现未出现在旧标签中就判错。应结合双方明确引用的公开原文快照，检查主张支持、反证、结论范围与报告可用性；抓取失败、403、空内容或截断均保留未知状态。

公开来源快照脚本：

```powershell
.\.venv\Scripts\python.exe scripts/snapshot_comparison_sources.py --codex-results data/EXPERIMENT/codex-results.json --need2code-root data/EXPERIMENT/need2code --output data/EXPERIMENT/public-snapshots.json --allow-network
```

脚本只读取指定结果中的显式来源、报告引用和 `materials.json`，不访问业务数据库或来源账号。最多 80 个 URL，默认 2 个并发以匹配默认解析器容量，可用 `--workers 4` 提高到 4 个。每个 URL 使用 25 秒采集预算，正文最多 18,000 字符。每完成 5 个 URL 保存 `public-snapshots.partial.json`；既有输出或检查点不会被覆盖，失败链接不自动重试。
