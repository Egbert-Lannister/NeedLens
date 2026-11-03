# 历史文档

这里保留 Python 重写之前的 Node 版本说明、产品设计、研究案例和验收证据，按原来的子目录组织。当前安装、运行和部署请从[项目说明](../../README.md)及[当前文档导航](../README.md)开始。

历史文档中的 npm、Next.js、Prisma、侧车命令和端口对应当时的工程。记录中的时间、失败、未完成项和机器报告保持原始含义，不代表当前 Python 版的验收状态。Markdown 导航链接已随目录位置调整；原始报告中的命令、源码路径、数据路径和哈希保留为历史记录。

| 资料 | 位置 |
| --- | --- |
| 原 Node 项目说明 | [中文](Legacy_Node_README_zh.md)、[English](Legacy_Node_README.md) |
| 产品与研究设计 | [产品开发文档](Need2Code_Product_Development_Doc.md)、[研究规格](Need2Code_Validation_Agent_Spec.md)、[研究决策](Need2Code_Research_Decisions.md) |
| 版本演进 | [完整路线图](Need2Code_Version_Upgrade_Full_Roadmap.md)、[v0.7 实施记录](Need2Code_v0.7_Implementation_Record.md) |
| 早期用户与案例验证 | [alpha](alpha/)、[cases](cases/) |
| 研究与模型效果验证 | [v0.6](research-validation/README.md)、[v0.7](research-validation-v07/README.md)、[对照实验](benchmark-v07/README.md) |
| 来源接入与安全验证 | [来源探测](source-probes/README.md)、[v0.7 来源探测](source-probes-v07/README.md)、[安全记录](security-v07/README.md) |
| 旧运行与部署说明 | [侧车服务](SIDECARS.md)、[公网试用](DEPLOY_PUBLIC_TRIAL.md) |
| 旧截图、机器报告与样例数据 | [artifacts](artifacts/)、[test-data](test-data/) |

2026-11-03 清理时已移除 `migration_baseline/legacy-source.zip`、`migration_baseline/before-root-rewrite.zip` 和旧对照实验的 `baseline-1008d3a.zip`，依赖归档的 `restore-reference` 命令同时退役。旧源码内容清单及哈希仍保留在 [manifest](../../migration_baseline/legacy-source-manifest.json)，用于解释历史记录，不表示 ZIP 文件仍在本机。

以下历史文档中的原源码路径只作出处记录；对应 ZIP 归档已经移除。2026-10-29 的验收报告及原始哈希保持原样，代表当时的验收版本。
