# 文档导航

当前应用使用 Python、Django 和 HTMX。安装、运行、迁移和验证命令统一见[项目说明](../README.md)。

| 内容 | 入口 |
| --- | --- |
| 当前实现范围与验收状态 | [Python 验收矩阵](Python_Rewrite_Acceptance.md) |
| Python 迁移过程 | [迁移记录](Python_Migration_Progress.md) |
| 验收机器记录 | [acceptance-results.json](acceptance-results.json) |
| Windows、Linux、Docker 验收证据 | [2026-10-29 平台报告和日志](artifacts/python-acceptance/2026-10-29/) |
| 文档提取对照语料与报告 | [extraction-corpus](artifacts/extraction-corpus/) |
| 容器浏览器沙箱配置 | [部署说明](../deployment/README.md) |
| 旧版设计、案例、研究与验收记录 | [历史文档](archive/README.md) |

迁移兼容性所需的契约、固定测试向量、原 SQL 结构及历史源码哈希记录保留在 [migration_baseline](../migration_baseline/)。契约、向量和 SQL 仍被构建、迁移或测试使用；哈希记录用于历史溯源。旧源码 ZIP、恢复命令和 Node 基线生成器已退役。

新文档放在本目录；已结束的版本计划和历史报告放入 `archive/`。运行时输出、临时验收结果和本地数据放入项目的 `data/`，正式保留的证据再按日期整理到 `artifacts/`。
