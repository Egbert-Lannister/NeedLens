# 文档导航

当前应用使用 Python、Django 和 HTMX。安装、运行、迁移和验证命令统一见[项目说明](../README.md)。

执行层按 `harness`（通用内核）、`agent_runs`（Django 任务与 worker）和 `research`（研究能力）划分。前台与后台研究的选择、数据库升级和 worker 启动方式见[架构与模块](../README.md#架构与模块)及[后台研究](../README.md#后台研究)。

| 内容 | 入口 |
| --- | --- |
| 当前实现范围与验收状态 | [Python 验收矩阵](Python_Rewrite_Acceptance.md) |
| Python 迁移过程 | [迁移记录](Python_Migration_Progress.md) |
| 验收机器记录 | [acceptance-results.json](acceptance-results.json) |
| 历史 Windows、Linux、Docker 验收证据 | [2026-10-29 平台报告和日志](artifacts/python-acceptance/2026-10-29/) |
| 文档提取对照语料与报告 | [extraction-corpus](artifacts/extraction-corpus/) |
| 旧版设计、案例、研究与验收记录 | [历史文档](archive/README.md) |

迁移兼容性所需的契约、27 套固定测试数据和原 SQL 结构保存在 [migration_baseline](../migration_baseline/)。这些文件仍被构建、迁移或测试使用，具体用途见[基线说明](../migration_baseline/README.md)。

新文档放在本目录；已结束的版本计划和历史报告放入 `archive/`。运行时输出、临时验收结果和本地数据放入项目的 `data/`，正式保留的证据再按日期整理到 `artifacts/`。`data/legacy/original.db` 是迁移前的原始业务库备份，当前应用不会自动使用。
