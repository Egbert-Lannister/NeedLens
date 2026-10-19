# 根依赖安全整合：最小执行与回退审阅（未执行）

补充（2026-10-05 01:49 UTC）：下述环境隔离补件已实现为 `scripts/root-verification-environment-v07.mjs` / `root-verification-preload-v07.cjs`。作者与 root 分别实际通过 **11/11** 离线合成 canary（真实 Next 环境加载、Prisma validate、Vitest；不执行安装、generate、build、审计或数据库迁移），并审阅了根／schema 目录环境文件键名屏蔽、文件漂移拒绝、独立 PATH／shell 与分阶段网络限制。详见 `scripts/root-verification-environment-v07.md`。这只解除“包装尚未实现”的准备缺项，**不解除在途研究与依赖整合窗口门槛**；本文实际根整合仍未执行。下面按 01:34 检查时点保留判断依据。

只读核验时间：**2026-10-05T01:34:19.753Z**。本轮没有安装、联网、停止进程、修改根 manifest/lock/node_modules、读取密钥正文或迁移数据库。本记录补充 `root-security-integration-checklist.md`，不是根安装已修复的证明。

结论：候选依赖已在 **同一最终源码** 的 fresh R2 独立 runtime 中真实验证。无需再复制一套安装器；可复用既有配置差异、过程日志、网络限制和依赖检查函数。但现有独立安装器**不是根目录执行器**，不能通过篡改参数或移除 guard 强行用于 root。根目录实际整合尚需完成下述停用依赖与环境文件隔离门槛。

## 1. 已重新核验的真实证据

调用既有只读 `verifyV3Runtime`，逐项重算冻结源、配置、helper、依赖、原始验证日志、测试报告、trace 与 seal 身份，验证对象为：

`prisma/backups/verification/bench-v07/fresh-comparison-20261004-r2/v3-runtime`

| 身份 | SHA-256 |
|---|---|
| runtime-manifest.json | `00621886829ea4c2d7cc1e75c0838fc468f8b6fa9fbc8eacc8e9f1f64c72f6e1` |
| verification/seal.json | `df8a43c843e97cbcdc0b883fdd56b9978dd1396f0c768d2a3c30675db0ac339d` |
| R2 与当前 root 的 src treeDigest | `cd84a3daf4b4d6fe5b1529745c10cca7a8bbc3c2ddca2def3f6c4a989ec3bd18` |
| 候选 package.json | `4bce51d59123057c0c533fc9c1ba23e0968320542ff29b40d84ad3b0a667359e` |
| 候选 package-lock.json | `b03eac88e9a7e8968ff015e9684b2cacd5477f5ce0363e030a2c321e242fd8c3` |

R2 的自然完成记录：npm ci、官方 Prisma engine、显式 client generation、在线 production audit、native smoke、typecheck、regression、build 全部 exit 0，无被终止、超时或虚构通过标记。在线审计原始 JSON 于 2026-10-04T18:25:49.924Z 完成，`auditReportVersion:2`、无 error，全部类别合计 **0**。native smoke **3 passed / 0 pending**；完整 regression **1,397 passed / 57 pending**；build 于 18:29:50.113Z 完成，成功 summary 于 18:29:55.120Z 封存。

这不是先前 QA app 的 1,169 项，也不是根环境的 1,403 项；不混合分母，不把 skips 改称通过。独立候选的成功不能替代整合后的根目录全回归或新在线审计。之后源码或依赖变动时，这个对照必须重新评估。

当前根文件仍为未整合基线：

| 文件 | SHA-256 |
|---|---|
| package.json | `073573a7ad1763c2af188bdffcc84fc38e90235b1fef3f7865bba0fb6cca8fc4` |
| package-lock.json | `199c84ee215f407402faf78a44d825ffc935476de33ae5d970537ce48f8f58bf` |
| node_modules/.package-lock.json | `a80c7bab3ddb986922df850726e855658aff21c97d91274f6bd9bc7c6426b796` |
| next.config.ts | `e8c8eafefed0b3e1dfefcadc1dd337d5e1d20e91b3c24807a33fddf2dfe10604` |
| prisma/schema.prisma | `fcb9449e1d1272dc2f2a89593a54fccb5c6ed0754b65ab54b35cb929aa44740c` |

根目录 Prisma engine 备份所需 hash：

- `node_modules/@prisma/engines/schema-engine-windows.exe`：`f2b48e3ce8de8712c9dce6c71f952bec383fa472830b91bca8e64b4b51bf0dd7`。
- `node_modules/@prisma/engines/query_engine-windows.dll.node` 与 `node_modules/.prisma/client/query_engine-windows.dll.node`：均为 `263946105f428384d2318dc3241b85b1c3dd98fbb1bfac62d3e81f513ab35897`。

## 2. 两个必须解决的执行门槛

### 所有根依赖使用者必须停用，而不只是某个 PID 消失

现有 R5、R9、R10、R11 等 current-agent runner 通过根目录 Vitest 和 node_modules 运行，冻结 manifest 还绑定根 `dependencies()`。这些研究仍在恢复/执行中，**当前不允许换根依赖**。

执行窗口必须生成新登记清单：列出所有已登记根依赖 runner/诊断/复核/UI 服务的 registration 路径、manifest/source/dependency pin、原进程 PID 与出生时间、child 身份、execution、原始终态/中断证据、数据库的只读 run 状态与 lease 到期值。除登记进程外，还应只读检查本工作区相关命令行，避免漏掉未登记 dev server。不要使用“所有 node 都停了”代替精确归属，也不要停止 Codex/CUA 或不相关进程。

- 有效租约、归属未确定进程或尚在写入的 execution：拒绝开始整合。
- 仅租约过期但 owner/child 仍活：拒绝。
- PID 复用：必须比较进程创建时间与原始 durable event；不能 kill 新进程，也不能将其当成仍在运行的旧 executor。
- 中断但可恢复的研究：保留未知调用和原始 execution，先完成其必要续跑；不能补造自然完成。
- 已完成或用户明确不再续跑的旧研究：读历史不受影响；但旧 frozen harness 的 `verifyPrepared` 会在根 installed pin 改变后拒绝未来恢复。不得修改旧 manifest 去迎合新依赖。未来若需要研究续跑，需经审阅建立独立 runtime / 新版本恢复，或明确回退依赖。
- 在备份前、manifest 写入前、npm 启动前再次核对清单、进程身份与 lease；开始后维持独占变更窗口，禁止新 root-dependent runner 启动。当前清单不是未来窗口的通行证。

### 净化继承环境不等于隔离根目录 .env

独立 installer 的 `verifyV3FrozenSource` 明确禁止 runtime/source 内出现 `.env*`；root 则确有 `.env`、`.env.research-resume.local`（本次只列文件名，未读取内容）。本地已安装的 `@next/env` 在 `loadEnvConfig` 中读取 `.env.production.local`、`.env.local`、`.env.production`、`.env`；Prisma CLI 内含 dotenv 加载；根 Vitest 配置未设置 `envDir:false`。

因此**不能直接在 root 使用 `v3InstallEnvironment` 后运行原命令，并声称没有真实凭证**。现有网络 guard 只限制连接，不阻止环境文件读取。

最小执行前补件应是一个仅用于验证子进程的薄包装，而非新安装框架：

1. 复用 allowlisted OS 环境、独立 home/cache/empty npmrc。禁止继承任意 Node 注入、代理、模型/来源 token、npm auth 或业务 `DATABASE_URL`；项目 `.npmrc` 若出现则先审阅/拒绝，不能因为替换 userconfig 就忽略它。
2. 明确禁止子进程自动读取根目录所有 `.env*`（包含 schema 路径旁 `.env`），或采用等效且经真实本机 Node/Next/Prisma/Vitest 验证的隔离。不要移动、删改用户 `.env`；不要仅靠 `__NEXT_PROCESSED_ENV` 猜测行为，因为当前 Next 仍会先读取文件。若用 fs preload，须涵盖同步/异步/promise 入口和本地路径/URL表示，仅记录拒绝的相对路径，不记录内容，先用合成 canary 证明没有读入。
3. 回归测试显式 `envDir:false`，其余配置与测试清单不变；不能通过跳过测试达到通过。Prisma/client/build 使用指向新 recovery sandbox 的 `schema-only-do-not-create.db` sentinel，任何意外创建均失败。测试本身只能使用其原有独立合成库。
4. 网络按阶段限制：安装仅官方 npm 和 lock 中已经批准的 SheetJS 官方固定 tarball；Prisma engine 仅 `binaries.prisma.sh`；audit 仅 npm。若严格要求本轮只 npm/engine，build 使用无公网/本机 IPC 模式；缺字体缓存导致 build 失败时如实记录，不暗中启用 Google Fonts。既有 installer 的 `build` 网络模式允许 fonts 域名，不能无条件复用它冒称“仅 npm/engine”。

这个 root 环境文件隔离补件**尚未实现和验证**；本文件不提供假装已安全的 root install 入口。实际安装前必须完成并独审它，或明确选择经过等效验证的隔离方式。

## 3. 可复用函数与最小执行顺序

直接复用，不修改冻结版本：

- `assertV3ConfigurationDelta`：完整对象比较，恰好两处 manifest 改动、三个 lock packages 条目；当前 root → R2 候选实测通过。
- `assertOfficialLockHosts`、`confirmDependencyResolution`：官方 tarball/integrity 和实际模块解析。
- `v3InstallEnvironment`：仅作构造干净环境的基底，叠加上一节 root 隔离；不能当成完整安全方案。
- `runVerificationProcess`：原始 args/cwd/PID/时间/stdout/stderr/exit/network 日志记录。每步另存不可覆盖的 `*.raw.json`，解析失败不能丢弃原始输出。超时后后代状态未知时停止整合并调查，不强制杀掉其他进程。
- `inspectBuildTraces`：root build 中不得包含 `.env*`、任何 DB、备份目录或根目录外部文件；不复制 runtime 的 tracing 配置。
- `assertInstalledLock`：lock 与安装树一致性。在线 audit 必须重新执行并验证原始 JSON；既有 `audit-production.mjs` 自身不会完整净化 npm/Node 环境，不能裸跑代替受控子进程。

实际执行时的最小阶段（当前均未执行）：

1. **冻结与备份**：在新 recovery 目录独占创建记录，保存节点/包管理器版本与可执行文件 SHA；复制原 `package.json`、`package-lock.json`、installed-lock 作为证据，复制上述三个已核验 Prisma binaries 和生成客户端 schema/package 元数据。拒绝 link/path escape，逐文件记录 bytes/SHA。备份前后重算根 src、schema、manifest、installed pin，任何变化中止。不复制 `.env` 或业务数据库。
2. **精确变换**：用 `apply_patch` 只改 `dependencies.undici: ^7.29.0 → 7.29.1`、新增 `@prisma/config@6.19.3 → deepmerge-ts:8.0.2`；其余 manifest 字段不能改变。受控 `npm install --ignore-scripts --no-audit --no-fund --registry=https://registry.npmjs.org --offline=false --prefer-offline --fetch-retries=1 --fetch-timeout=30000 --maxsockets=4 --proxy=null --https-proxy=null` 后，立即复核完整 lock 只改 `""`、`node_modules/deepmerge-ts`、`node_modules/undici`。出现额外变化则保存失败，不静默接受。
3. **安装后验证**：重新验证实际解析为 undici7.29.1 / deepmerge8.0.2 / Prisma6.19.3，检查安装 lock。保留 engine 原 hash；若缺失，只能显式从官方 engine 源获取并记录。禁止从 QA runtime 复制 node_modules 或生成客户端冒充本机生成。
4. **逐步复验**：受控 validate → generate（明确 schema 和 sentinel URL）→ tsc →完整 regression JSON → Next build/trace →新官方 online production audit；记录所有 skips/warnings。测试中的独立 SQLite 迁移用例不等于允许迁移业务库；整合脚本本身禁止 `migrate deploy`、`db push`、`migrate reset`。
5. **封存**：保存前后精确 manifest/lock/installed、源/schema/engine hash 和全部原始验证记录；更新安全状态仅依据新的根结果。复查原业务/研究数据库未被当作子进程 datasource。只有全部成功且没有未知后代进程后才允许恢复普通开发服务。

## 4. 失败与回退

保留错误 lock、原始 stdout/stderr、进程退出或中断状态、网络日志和所有已完成记录；不要在同一标签重跑覆盖，也不要把不完整 npm 安装当成可用环境。

在仍没有根依赖使用者的窗口内：

1. 比对当前两个 manifest 文件与失败记录；若有他人新改动，先协调，禁止覆盖。仅将本次两处 manifest 改动与对应 lock 差异回退到备份，不 reset 工作区、不还原源码和数据库。
2. 使用恢复后的真实旧锁执行受控 `npm ci --ignore-scripts --no-audit --no-fund --registry=https://registry.npmjs.org --offline=false --proxy=null --https-proxy=null`。这会重建安装树，不能在活跃 runner 中运行；不能只替换两个包目录。
3. 重新显式生成 Prisma client、校验 engine、tsc/全回归/build、在线 audit，保存另一个回退验证标签。旧漏洞会随旧 graph 回来，必须披露。
4. npm version/optional resolution 可能令重新生成的 hidden installed-lock 字节与旧值不同。若旧 runner 仍要求旧 installed pin，**不能重签冻结 manifest 或谎称回退可继续**；先比较解析差异并审阅新的独立恢复路径。manifest/lock 精确恢复不自动证明安装树字节恢复。
5. 此过程不应写业务/研究数据库，故不应“恢复数据库”覆盖新的证据。任何疑似 DB 写入先保留现场并调查，不能用旧备份掩盖。

## 5. 当前决策

候选已验证、精确改动可复用；根整合尚未执行。当前不需要再建立复制型 QA 安装器，也不能把独立 installer 的 fresh-only/root-protection guard 移除。先完成根依赖任务和 root 环境文件隔离薄包装的验证，再开启短执行窗口；随后才产生“根依赖已修复”的新审计证据。
