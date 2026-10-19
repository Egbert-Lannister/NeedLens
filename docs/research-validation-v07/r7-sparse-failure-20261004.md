# R7 稀缺证据案例失败封存与 R8 续跑准备

初始记录：2026-10-04 17:32 UTC，只完成只读核查、独立控制工具和离线测试。追加记录：17:37 UTC，root 已通过正式控制接口暂停 R7，随后独立只读复核通过；本次复核未再次暂停、创建 R8 或发起外部模型调用。

## 原始事实

- 批次：`current-production-20261004-r7`，仅 `sparse-engine3`。
- 固定题目：无访谈／支付记录时，周末市集摊主备货建议工具有哪些证据、哪些必须保持未知。
- 源码 SHA-256：`2b89f8c1c9df6a1eaae09ed7f5b09a4fc85ab3bd2ed5933cd22b1942e91cc6d7`。
- 执行：`2026-10-04T17-14-35-267Z-e01a9f8a`。
- owner PID `20136`、child PID `36756` 的登记保留在 `released-executor-lock`；检查时两者均已退出，无 `.active-execution`。
- 进程于 `2026-10-04T17:17:05.998Z` 自然退出，exit code `1`、signal `null`。不是人工终止，也不是成功。
- 暂停前正式 Run 为 `failed / analyzing`，revision `1`，无租约，`serverAdvance=false`。证据 `78` 条、评估 `0` 条、确认快照 `0` 条；失败步骤序号 `261 / 262 / 264` 均保留。
- 本次两次 `research_v3_quote_fidelity` 请求均返回 HTTP `200`，网关报告模型 `gpt-6-luna`。第一次及一次修复输出均被原引擎 schema 校验拒绝；已记录诊断只有 `checks[0] / custom`。不能仅凭 HTTP 成功认定引用复核通过，也不补写原日志未记录的具体失败诊断。
- 两次报告 token：输入 `7721 + 7993 = 15714`；输出 `1679 + 2209 = 3888`；合计 `19602`。费用未知，模型身份未独立核实。原始研究数据不编辑。

## 不可变记录

相对根目录：`prisma/backups/verification/bench-v07/current-production-20261004-r7`。

| 文件 | SHA-256 |
|---|---|
| `manifest.json` | `b81e011a87956119b5d8289a8bcdf421571d120c1c4e345a933e8ce3f394cb7c` |
| `sparse-engine3/identity.json` | `229611d0116ebf9905a74fff9abfe74c91fa894d19b1eb7db9f58becdc3b4622` |
| 暂停前 `sparse-engine3/research.db` | `b0ccfdf16688167c4b21f78d7e876c00b5eec598806a7f92a253eb808ef2d87a` |
| 本次 `metrics.json` | `759ada6a54f9d337fc36bfb396b9a4da0977bef3e38eea9d2d44dfc9bd128910` |
| 本次 `run.json` | `f36918ced424a6ea6817c5e85518c3f57bc34e8976107984bf47e8a56304e924` |
| 本次 `process-result.json` | `fad5696e83e1cfdb9f5cbb231ee5703a9cf023534ff495e05c68b92b384a60d6` |
| 第一次 request | `3d8757f1e0b8f02a316fb9679bef4384ea25b5d3f5a68d7c837e2045074dd595` |
| 第一次原始 response | `e6d507053322389c8eaa23af49ef87a3830aeb98dc8b7c6831b7d37b6f3b816f` |
| 修复 request | `ce446cc208b4a6a455dead7eee0f38d4eea4739889a022b26565d4ca43db51fb` |
| 修复原始 response | `4268b764cf5d2a8edd29cec57e6852c73ecc28518ef37fb40a082d3177bc27ef` |

完整 started / finished / execution / owner / child 哈希固定于 `scripts/inspect-failed-r7-sparse-v07.mjs`。只读工具检查真实路径、硬链接、SQLite sidecar、完整请求集合、退出事实、DB 完整性、状态、失败错误一致性及前后哈希；不读取凭证。

## 独立新增工具及审阅顺序

1. `scripts/inspect-failed-r7-sparse-v07.mjs`：只读失败检查及不可变 pins。
2. `scripts/pause-current-agent-r7-sparse.mjs`、`.config.ts`、`.worker.test.ts`、`.test.mjs`：明确授权后，加载 R7 冻结源的 `researchMutation` 与 `controlResearch` 正式接口，只暂停 sparse；不运行 raw SQL UPDATE，不加载 `.env`，不接收 Key / Token / 代理 / Node 注入，禁止 fetch。
3. `scripts/prepare-failed-r7-sparse-continuation-v07.mjs`、`.test.mjs`：显式传入新修复源码、父 manifest、正式暂停 audit 及暂停前 DB 的哈希，只准备 `current-production-20261004-r8/sparse-engine3`。

暂停结果保留原 error、全部失败步骤、阶段和 revision；额外比较 18 张研究内容／步骤表的前后行数及内容摘要。正式控制操作自己的 journal 和 Run 状态变化允许保留，不伪装成只读。worker 未授权时必须跳过。

R8 准备沿用已冻结的 harness、真实安装依赖指纹、schema 与迁移契约；不安装依赖、不迁移库、不扩大计划。独立复制新源码与配置，暂停后数据库逐字节复制，不改行、不重新命名内部 Run / Project。保留 R7 历史和来源链，标明 `repaired_failure_continuation`、`freshResearch=false`、`automaticResume=false`，不能当作 fresh 公平对照或质量通过。父目录与子目标不能覆盖；不读取或触碰其他 arm。

## 正式暂停实际结果（17:37 UTC 追加）

- 控制 ID：`pause-2026-10-04T17-35-45-205Z-e3e2b3c3`。
- 正式暂停时间：`2026-10-04T17:35:49.419Z`；控制进程 `exitCode=0`、`signal=null`。
- Audit：`operator-controls/pause-2026-10-04T17-35-45-205Z-e3e2b3c3/sparse/result.json`。
- Audit SHA-256：`9326958ce0563a4b3b94783c0d658b033e91d5f637ce289a6ebfab8516ec20a5`。
- 暂停后 DB SHA-256：`8e479175f7794678ab5457b279318c42ca12ea620500e62d838b36467574be88`。
- 正式 Run：`failed → paused`，阶段仍为 `analyzing`，revision `1`、已确认 planVersion `1`，租约为空。原失败 error 与 3 个失败步骤全部保留；18 张保护表前后内容与行数完全一致，网络调用 `0`。
- 独立复核：原 manifest / identity / execution / metrics / run / raw calls / owner / child pins 和暂停 request 中的 helper pins 全匹配，原进程仍不存在且无 active lock。`inspectCheckpoint` 校验完整 schema、迁移历史、所有者、已确认计划、公有材料边界通过；GitHub 库存为空，不需要额外 GitHub 可见性审计。
- 使用 `DatabaseSync(..., {readOnly:true})` 直接读取暂停后 DB，按固定 `ORDER BY id` 独立重算 18 表摘要。DATETIME 按 Prisma ISO 日期、BOOLEAN 按 boolean 规范化，INTEGER 保持 number；全部匹配 audit 的 before 和 after 摘要。读取前后 DB / audit hash 不变。没有用 Prisma 对实库做复核写入。

当前 checkpoint 保留 `78` evidence、`53` task、`311` claim、`29` collection checkpoint、`264` usage、`264` step；评估和确认快照仍为 `0`。正式暂停只提供安全续跑前置条件，不改变原失败判定，也不证明研究质量通过。

## 操作命令与 R8 准备

以下只读暂停前检查已执行并封存；正式暂停后不能再次按暂停前 DB hash 运行：

```powershell
node scripts/inspect-failed-r7-sparse-v07.mjs
```

以下正式暂停命令已由 root 审阅并成功执行，仅留档，不要重复执行：

```powershell
node scripts/pause-current-agent-r7-sparse.mjs --pause --execute-authorized --batch=current-production-20261004-r7 --cases=sparse
```

R8 待执行准备命令已填入实际 audit 及修复源码 SHA。只读实测 root 当前源码为 `d93fd2470d9133b9473763e2136576e46d7ebbfcaf8e6ebcb45900ddf5a498c9`；root 报告该源码通过 `1286 / 51` 全量测试及 TypeScript / build，本次只读复核未重复运行全量工程测试。启动时机仍由 root 审阅真实探针结果后决定，不能自动选取 latest 绕过 pins：

```powershell
node scripts/prepare-failed-r7-sparse-continuation-v07.mjs --prepare-failed-continuation --prepare-authorized --parent=current-production-20261004-r7 --batch=current-production-20261004-r8 --case=sparse --execution=2026-10-04T17-14-35-267Z-e01a9f8a --expected-parent-source-sha256=2b89f8c1c9df6a1eaae09ed7f5b09a4fc85ab3bd2ed5933cd22b1942e91cc6d7 --expected-parent-manifest-sha256=b81e011a87956119b5d8289a8bcdf421571d120c1c4e345a933e8ce3f394cb7c --expected-source-sha256=d93fd2470d9133b9473763e2136576e46d7ebbfcaf8e6ebcb45900ddf5a498c9 --expected-failure-code=RESEARCH_STAGE_FAILED --pause-audit=operator-controls/pause-2026-10-04T17-35-45-205Z-e3e2b3c3/sparse/result.json --expected-pause-audit-sha256=9326958ce0563a4b3b94783c0d658b033e91d5f637ce289a6ebfab8516ec20a5 --expected-before-pause-db-sha256=b0ccfdf16688167c4b21f78d7e876c00b5eec598806a7f92a253eb808ef2d87a
```

此命令仅准备，不能发出模型调用。后续启动 R8 使用已有固定 runner 的独立显式授权，不在准备器内串联。

## 离线验证结果

```powershell
node --test --test-isolation=none scripts/pause-current-agent-r7-sparse.test.mjs scripts/prepare-failed-r7-sparse-continuation-v07.test.mjs
node node_modules/vitest/vitest.mjs run --config scripts/pause-current-agent-r7-sparse.config.ts
```

- Node 测试 `14 passed`：拒绝其他批次／案例、无授权、重复参数、凭证参数、活动或 PID 复用、伪造退出、错误来源、缺失终态、错误暂停时间／DB／错误绑定、研究表修改与不完整配置。
- 合成临时库测试使用真实迁移结构，验证暂停后的 byte clone、父目录不变、其他活动 arm 不受影响及拒绝覆盖；不使用真实研究库进行写测试。
- Vitest worker 在未提供授权时 `1 skipped`；这是授权防护检查，不是实际暂停验收。首次沙箱启动因本地子进程 `EPERM` 失败，权限允许后本地启动通过；未启用 worker 授权标记。
- 最后真实只读复查 `2026-10-04T17:32:33.556Z`：原 DB / manifest / source / transcript hash 未变、78 / 0 / 0、3 个失败步骤、0 写入 / 0 网络。

本子任务未修改原 R6 inspector / pause / prepare、root 源码与依赖、R5 三案或历史执行；本次追加复核也没有修改已审阅 helper。R7 已正式暂停且独立复核通过，R8 未由本子任务创建；后续实际操作应追加审计，而非覆盖这份失败事实。
