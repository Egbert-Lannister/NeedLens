# 文档导航

当前应用使用 Python、Django 和 HTMX。请从[中文首页](../README_zh.md)或[英文首页](../README.md)开始。安装、运行、迁移和验证命令见[使用与维护指南](Guide_zh.md)。

执行层按 `harness`（通用内核）、`agent_runs`（Django 任务、调度与状态读取）和 `research`（研究能力与 Agent 决策）划分。研究策略 `workflow`／`agent` 与执行方式 `foreground`／`worker` 是两个独立选项。Agent 还可选择逐次行动或多轮工具会话，并设置批准范围内的并行上限。研究画布展示已保存的任务、证据与执行关系。职责划分、配置和画布说明见[架构与模块](Guide_zh.md#架构与模块)，数据库升级与 worker 启动见[后台研究](Guide_zh.md#后台研究)。

| 内容 | 入口 |
| --- | --- |
| Agent 分层、证据缺口调度、多轮工具、持久化子会话、按需上下文与 Skills、审批边界 | [Agent 架构](Agent_Architecture.md) |
| 调度策略案例、规范化输出评分、模型结果导入与效果评测边界 | [研究质量评测](Research_Quality_Evaluation.md) |
| Agent 证据检索、反证、结论和实际用量的本机对照 | [证据能力离线基线](Agent_Evidence_Baseline.md) |
| 当前实现范围与验收状态 | [Python 验收矩阵](Python_Rewrite_Acceptance.md) |
| Python 迁移过程 | [迁移记录](Python_Migration_Progress.md) |
| 验收机器记录 | [acceptance-results.json](acceptance-results.json) |
| 历史 Windows、Linux、Docker 验收证据 | [2026-10-29 平台报告和日志](artifacts/python-acceptance/2026-10-29/) |
| 文档提取对照语料与报告 | [extraction-corpus](artifacts/extraction-corpus/) |
| 旧版设计、案例、研究与验收记录 | [历史文档](archive/README.md) |

迁移兼容性所需的契约、27 套固定测试数据和原 SQL 结构保存在 [migration_baseline](../migration_baseline/)。这些文件仍被构建、迁移或测试使用，具体用途见[基线说明](../migration_baseline/README.md)。

新文档放在本目录；已结束的版本计划和历史报告放入 `archive/`。运行时输出、临时验收结果和本地数据放入项目的 `data/`，正式保留的证据再按日期整理到 `artifacts/`。`data/legacy/original.db` 是迁移前的原始业务库备份，当前应用不会自动使用。

`python -m need2code.cli evaluate-research --output-dir data/research-quality-check` 可离线检查当前调度规则；目录必须不存在。它不访问应用数据库或执行模型请求。合成案例结果与真实模型效果分开报告，未导入模型输出时显示 `not_measured`。
