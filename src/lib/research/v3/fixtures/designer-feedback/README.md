# 设计师处理客户修改意见：固定材料对照

`materials.json` 保存 7 个公开来源的 9 段原文短摘录。它们是**公开原文摘录，非全文**，不是研究结论或审核通过样本。论坛和博客保留作者自述的性质；Figma、Filestage 文档只证明发布方公开描述了相关能力，不能证明实际采用或解决效果。材料没有访谈、行为观察、付费记录，也不是代表性抽样。

来源 URL、来源类型、作者、语言、发表时间、采集日期、摘录位置和排版处理均保存于 JSON。只显示相对日期的 Reddit 页面不推算精确日期。执行 prepare 时对每段摘录及整体输入计算 SHA-256，并生成带链接和块引用的 `materials.md`。

## 复现

在仓库根目录执行：

```powershell
node scripts/designer-brief-comparison.mjs --prepare <新的运行名>
node scripts/designer-brief-comparison.mjs --run <运行名> --max-calls 100 --max-minutes 30
node scripts/designer-brief-comparison.mjs --resume <运行名> --max-calls 100 --max-minutes 30
```

默认只读 `case05.test.20260525@need2code.local` 的已配置模型；可用 `--account` 指定授权账号。密钥只在主进程内读取、解密，通过子进程环境传递，不写到文件、模型上下文或报告。运行前发一次无凭据可达性探测。网络沙箱不允许访问时，应按执行环境权限流程申请，而不是换代理绕过。

所有运行资料位于忽略目录 `prisma/backups/verification/designer-brief-comparison/<运行名>/`。生产数据库连接设置 `PRAGMA query_only=ON`，研究数据只写隔离 SQLite。每个运行冻结 `src/`、Prisma schema/migrations 和输入，不复制 `.env`、生产数据库或账户凭据。续跑验证原材料、源码及模型配置一致。

## 比较边界

人为固定的输入包括原文摘录、一个核心研究问题、中英两个语言范围以及决策对象。发现和规划阶段刻意跳过，以保持前后材料一致；不把这次执行宣传为完整全网自动研究。证据导入复制当前 v3 的身份和文档持久化规则，不插入任何模型结论或通过状态。

之后实际执行现有控制器的主张抽取、独立语义核验、原文引用核验、绑定式评估和恢复逻辑。真实 SDK 只替换传输观察入口，保持真实网关请求、响应、业务逻辑和审核结果。旧 `renderResearchReport` 与新判断简报使用同一封存评估，不以 mock 结果论证质量。

调用上限为**本次运行累计物理 HTTP 请求数**；时长上限为本次执行时长。到达上限保存 checkpoint 和已完成结果，续跑仍受现有逻辑任务物理重试额度约束。遇到审核拒绝不修改为 pass，不清零恢复账本；错误、未知用量和预算耗尽均保留。提高外部上限也不能重置产品内部额度。

成功产物包括 `before-report.md`、`after-decision-brief.md`、`comparison.json`、原始请求/响应、checkpoint 和指标。成功只表示现有机器核验流程通过，人工质量验收仍须查看原文、对照结果、遗漏、备选解释和下一步是否可执行。不会自动替用户确认结论或生成开发承诺。
