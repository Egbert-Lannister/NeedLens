# XHS 正式链路隔离验收

这是工程验收入口，不是产品研究。固定测试计划由操作人员编写并在独立数据库中标记可执行；这不等于用户在产品中完成了计划确认，也不验收计划确认界面。

真实执行路径为 `researchMutation → advanceResearchRun → collectDeepPage → 本机 /collect → 受租约保护的证据、内容版本与检查点事务`。只替换数据库实例，并将模型入口设为禁止调用；不替换连接器、租约、事务或请求幂等实现。

## 边界

- 新目录仅在 `prisma/backups/verification/xhs-formal-chain-v07/<batch>`，受现有 Git ignore 保护。使用空 SQLite 经原增量迁移建库，不复制或打开正式数据库。
- `--prepare` 不读取配置或请求网络。`--run` 才从根 `.env.local` 选择 owner/token 两项，不加载 `.env`，不继承其他来源 Key、模型配置、Cookie 或代理。
- 精确分享链接通过标准输入 JSON 的 `url` 字段提供，不放命令行。该真实任务 URL 会按正式应用行为存于**私有隔离数据库**，因此不能声称分享 query 完全不落盘。manifest/报告只保留去 query 地址与完整 URL 的 SHA-256；不保存原始响应或工作进程日志。
- 网络工作进程仅允许 POST `http://127.0.0.1:8765/collect`；Sidecar 使用既有绑定会话访问平台。脚本不导入 Cookie、不登录、不启动或重启 Sidecar，不打开真实浏览器。
- 每次最多明确指定的 1–6 批；后续批只使用正式事务保存的检查点。没有检查点或来源受阻就停止，不自动换笔记，不补造游标，不进入模型阶段。
- 每批核对原始响应、正式任务结果、证据和内容版本；文档必须默认私有且没有共享授权。重放同一幂等键不得增加采集调用、步骤、用量、证据或检查点。采集中再尝试推进，必须被真实租约拒绝；这不是实际双标签页 UI 验收。
- 存储材料只用于本机工程验收，不得外发模型或进入跨项目记忆共享。真实正文不进入 Git。

## 操作

1. 先独审代码及离线合同测试：`node --test --test-isolation=none scripts/xhs-formal-chain-v07.test.mjs`。
2. 用新的批次名执行 `node scripts/xhs-formal-chain-v07.mjs --prepare --batch=<new-batch>`。准备完成不表示来源通过。
3. 离线可执行 `--synthetic --batch=<same-batch>`，使用合成响应与正式控制器/SQLite，不访问真实会话。合成通过绝不算真实来源通过。一个批次不能随后用于真实执行。
4. 经主代理审查并确认真实操作后，另建新批次，通过 stdin 提供精确链接，运行 `--run --batch=<new-live-batch> --batches=2 --execute-authorized`。不要把签名链接粘进 shell 命令或聊天日志。

每批只运行一次，保留 execution marker 和 lock，不自动重跑。源码变化会拒绝旧批次，要求新建隔离批次；不修改旧验收记录。报告 `accepted` 仅指此工程链路的有限真实验证，不代表九源完整采集、评论采完、语义复核或整个 v0.7 通过。
