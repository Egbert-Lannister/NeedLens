# Fresh v3 独立 runtime：配置合同、安装验证与运行入口

2026-10-04。本轮只编写脚本、只读审计和离线测试；没有 freeze、prepare、安装依赖、创建研究库或发送真实网络请求。独立 installer / seal 写入器 / v3 prepare-execute CLI 已实现，尚须 root 审阅后实际运行；代码存在不等于安装、采集或公平矩阵通过。

## 不必等待 R5，仍须独立验证

可以把当前最终源码与修复依赖放到新的独立 runtime 后比较，无需热改仍被 R5 使用的根依赖。旧 1008d3a 的 package、lock、源码和 node_modules 完全不改。不能把旧 QA app 的 1169 测试结果继承为新源码通过。

每个身份分别保存：

- 最终 `src` tree SHA；它不包含 package/config。
- 原 root `package.json`、`package-lock.json` 的原始字节 SHA 和只读输入副本。
- 独立候选 package/lock 的输出字节 SHA。
- Prisma schema、migration tree、tsconfig、Next/Vitest 等配置逐文件 SHA。
- 原 comparison-plan SHA、独立安装/生成客户端/审计/回归记录、独立依赖身份，以及冻结 runner/helper。

目前允许的依赖配置模式只有 `unchanged` 与 `isolated_undici7291_prisma6193_deepmerge802_v1`。后一模式只能从已验证 QA candidate 读取两个 package 文件，不复制其源码、环境、数据库、安装树或 Next tracing 配置。独立安装器只接受后一安全候选模式。

root 另已确认显式 `--isolated-build-tracing=runtime-root`：从当前根 Next 配置确定性地插入且只插入 `outputFileTracingRoot: process.cwd(),` 一行，单独提供原/后 hash。该构建隔离不改 root、不改研究算法，不计为依赖 lock 变化。`unchanged` tracing 模式可 freeze，但严格 installer 不接受可能向父目录追踪的候选。

## 精确安全变换

原 package 必须是 Undici `^7.29.0` 且没有这条 scoped override。候选只能把 Undici 固定为 `7.29.1`，增加 `@prisma/config@6.19.3 → deepmerge-ts 8.0.2` override；其余完整对象深度相等。

完整 lock 只能改变三个 packages 条目：空根条目、`node_modules/undici`、`node_modules/deepmerge-ts`。两个 tarball URL、完整性、版本和 Node 下限固定；Prisma/config/client、Next 和其余解析不变。任何其他包、脚本、override、版本或完整性变化都会拒绝。

只读核对的实际候选（不是新安装结果）：

| 文件 | SHA-256 |
| --- | --- |
| 原 root package | `073573a7ad1763c2af188bdffcc84fc38e90235b1fef3f7865bba0fb6cca8fc4` |
| 原 root lock | `199c84ee215f407402faf78a44d825ffc935476de33ae5d970537ce48f8f58bf` |
| 候选 package | `4bce51d59123057c0c533fc9c1ba23e0968320542ff29b40d84ad3b0a667359e` |
| 候选 lock | `b03eac88e9a7e8968ff015e9684b2cacd5477f5ce0363e030a2c321e242fd8c3` |
| 原 root Next 配置 | `e8c8eafefed0b3e1dfefcadc1dd337d5e1d20e91b3c24807a33fddf2dfe10604` |
| 独立 tracing Next 配置 | `c6f809207a92578c7a33cab7eb0c825c6f3505ac77829757c106a419eff68d4b` |

根 installed-lock 仍为 `a80c7bab3ddb986922df850726e855658aff21c97d91274f6bd9bc7c6426b796`。源码仍由其他修复工作更新，此文故意不把中间源码 SHA 当 final freeze 授权。

## 待 root 审阅的离线 freeze 命令

先完成新的 comparison-plan，并审阅最终 source SHA、原 root 输入和候选输出（含独立 Next 配置）。以下仅为模板，本轮未执行：

```text
node scripts/comparison-v3-runtime-v07.mjs --freeze-v3-runtime --batch=fresh-comparison-YYYYMMDD-rN --configuration=isolated_undici7291_prisma6193_deepmerge802_v1 --isolated-build-tracing=runtime-root --expected-plan-sha256=<plan-sha> --expected-source-sha256=<final-src-sha> --expected-root-package-sha256=<root-package-sha> --expected-root-lock-sha256=<root-lock-sha> --expected-candidate-package-sha256=<candidate-package-sha> --expected-candidate-lock-sha256=<candidate-lock-sha> --expected-root-next-config-sha256=<root-next-sha> --expected-candidate-next-config-sha256=<isolated-next-sha>
```

此操作独占创建 `v3-runtime/source`，拒绝已有目录、符号链接、漂移 hash；只复制允许的源码、public 静态资源、迁移与配置，没有 node_modules、环境、历史证据或数据库。执行器及所有 helper 另存 `verification-harness` 并逐文件 hash。状态明确为 `frozen_not_installed_or_verified`。

## 独立安装后的严格门槛

已实现 `comparison-v3-install-v07.mjs`，launcher 校验 runtime hash 后加载其冻结副本。它只在此 runtime 安装，使用独立 home/cache/npm 配置、官方 registry、无研究凭证/继承 DATABASE_URL/代理/Node 注入的环境，保存每一步原始日志。没有通用恢复、覆盖安装或清理旧结果选项；有已有安装/verification 就拒绝。不得通过手写成功 JSON 绕过验收。

```text
node scripts/comparison-v3-install-v07.mjs --install-verify-v3 --execute-install-authorized --batch=fresh-comparison-YYYYMMDD-rN --expected-runtime-sha256=<runtime-manifest-sha> --expected-npm-cli-sha256=<reviewed-installed-npm-cli-sha>
```

### 可选：只复用前序受控 npm 下载缓存

新批次可以额外传入三项，必须全部存在，且不能指定自身批次：

```text
--cache-from-batch=fresh-comparison-YYYYMMDD-rPREVIOUS --expected-cache-runtime-sha256=<previous-runtime-manifest-sha> --expected-cache-seal-sha256=<previous-successful-seal-sha>
```

前序只能是同一 workspace 的固定 `bench-v07/<batch>/v3-runtime`，必须通过既有完整 `verifyV3Runtime`、成功 summary/释放锁，登记的旧验证父子 PID 均已退出；未完成或异常记录直接拒绝，不等待、不写旧目录。只将前序 `verification-sandbox/npm-cache/_cacache` 复制到新 sandbox 的独立空 `_cacache`，不复制 `_logs`、npmrc、用户全局 cache、node_modules、Prisma client、环境或数据库，也不共享可写缓存。

复制前逐文件核验类型、相对路径、realpath、单链接文件和内容 SHA；拒绝 junction/symlink、硬链接、越界、敏感文件名、已有目标及复制期间源漂移。每文件限 1 GiB、全缓存限 5 GiB／100000 文件是本地复制保护，不是研究预算。记录 `verification/cache-copy.json`（路径、大小、hash，无正文），其 hash 绑定到新 seal/summary。前序缓存只读；新缓存随后可由新 npm 独立修改，复制记录表示复制瞬间，不是假称 npm 执行后目录仍相同。失败保留部分复制及原失败记录，不清理或重用。

**所有八步仍重新执行**：自己的 `npm ci` 按新 lock/integrity 校验缓存与缺失下载，自己的 Prisma、在线 audit、native smoke、tsc、全回归与 build。缓存不是安装树，旧 seal 仅授权缓存来源，不继承任何验收通过。没有缓存参数时原流程不变。

2026-10-04 新选项离线测试：installer 16/16 通过（含真实合成 hardlink/junction 拒绝）；首次 sandbox 阻止原有 Node preload 子进程 EPERM，经授权运行本地离线子进程后完整通过。未安装或复制真实缓存。

经 root 提供固定 manifest/seal pin，对真实 r1 前序只读核验通过：源码 `d93fd2470d9133b9473763e2136576e46d7ebbfcaf8e6ebcb45900ddf5a498c9`；`_cacache` 1070 文件、199522589 bytes，清单 SHA `5f00ccb97819689244266733a7beebcf96d1dd650aefb4e5479b59ef69fbf21e`。这是缓存可读及类型/hash 检查，不是 r2 安装通过；未执行真实复制、联网或数据库操作。

只读核对的 npm CLI 是 `C:/Program Files/nodejs/node_modules/npm/bin/npm-cli.js`，SHA `3ce7cba6f5128dd5f54c98b6a5036b0f850496878cc2e21044b675fe3c594e3e`；实际执行前必须再核对。此命令没有模型/来源 key 参数，不创建 arm 或执行研究。

读取端已定义 `verification/seal.json` 合同，必须逐项绑定实际过程记录 hash：

1. 独立 `npm ci --ignore-scripts`，不更新 lock。
2. 明确执行自有 `@prisma/engines/scripts/postinstall.js`，只允许官方 `binaries.prisma.sh` 取回 engine，然后离线生成自有 Prisma client 并核对 schema/engine hash；npm 其余 lifecycle 始终禁用。
3. 显式官方 registry、offline=false、原始 stdout 可解析且零发现的在线 production audit。
4. 自有 SDK、deep Google Play、safeFetch 的共同 guard 离线 smoke。
5. 此最终源码与候选依赖的 typecheck、完整 regression 和 build。

记录包含正确 cwd、实际 args、PID、stdout/stderr、自然 exit 0、无超时/异常、净化环境和分阶段网络事件；审计另核对原始 JSON。Net/fetch 双层 guard 限定 npm/SheetJS 下载、Prisma 官方引擎、构建字体；不允许模型/来源域名。普通测试只允许其本机合成服务器；native guard smoke 必须零真实网络。schema/build 只传独立的“不得创建”合成 DB URL，确认未生成该库；回归测试可以运行原有隔离合成 DB 用例，不导入历史/业务库。

build 检查每个 nft 引用的实际 realpath，拒绝根 node_modules、任意 runtime 外部路径、`.env*`、DB 文件和备份路径；记录每条失败，而非只数进程 exit。正常结束释放验证锁；超时/被终止的子进程后代状态记未知并保留锁，不声称全部工作已停。任何失败都保留原始日志，不自动重试整个安装、篡改源文件或写通过 seal。

`verifyV3Runtime` 校验所有记录/原始记录/测试报告/trace 的 hash、独立已安装依赖与引擎文件，且必须有成功 summary 和释放锁，不接受根 node_modules 或未完成 seal。`prepareV3Arm` 要求真实 seal、固定 fresh 案例和独立空库；不会借用 R5/R6 材料。

## 完成独立验证后才准备并启动 v3 arm

```text
node scripts/comparison-v3-arm-v07.mjs --prepare-arm --batch=fresh-comparison-YYYYMMDD-rN --case=specific --expected-plan-sha256=<plan-sha> --expected-runtime-sha256=<runtime-sha> --expected-seal-sha256=<successful-seal-sha>
node scripts/comparison-v3-arm-v07.mjs --execute-arm --execute-authorized --batch=fresh-comparison-YYYYMMDD-rN --case=specific --expected-arm-sha256=<arm-manifest-sha>
```

一例一库一原生执行子进程；其他三例分别指定 consumer/developer/sparse。不设调度或并行 runner 服务；不自动联系用户、修改研究产物或执行生成代码。真实执行需要现有四例公开材料外发授权及相同访问合同；安装授权本身不能替代研究执行授权。

## 同一 guard 与原生 v3 控制器接入

共享 worker 已支持 engine3 选择冻结 runtime 的 `research/dispatch.ts`，使用原生 owner/revision/updatedAt/idempotency 的 `researchMutation` 包装，不直接篡改模型或 DB 结果。依赖、源文件、model/provider、官方 SDK shim 和每步传输边界与旧1/0.6一致。

共同限制包括公开 IPv4/DNS pin、重定向/认证边界、匿名 GitHub public 资格检查、8 MiB 单请求响应保护及 Firecrawl 委托解析限制。各引擎自己的 prompt、parser、retry、深采、地区行为和停止条件保留。模型、费用及来源资格仍需真实请求记录，不从 key 存在推断通过。

engine2/3 的语义同范围计划均可显式审阅后恢复。v3 使用同一个只读 `baseline-plan-review-v07.mjs`，inspect/record 时显式加 `--engine=3`；四个 checkpoint hash 和审批理由同旧2，engine 也绑定，不能跨引擎复用审阅。v3 恢复命令：

```text
node scripts/comparison-v3-arm-v07.mjs --resume-reviewed-plan --execute-authorized --batch=fresh-comparison-YYYYMMDD-rN --case=specific --expected-arm-sha256=<arm-sha> --review=operator-reviews/review-<id>.json --expected-review-sha256=<review-sha>
```

原 Planner 产物不改写。改变问题、人群、语言/地域/优先级、来源则不能以该“同范围”入口批准；一般失败/任意中断仍需另行基于真实检查点审阅，不重跑 fresh 覆盖。

## 本轮离线结果

- Node runner/transport/范围审阅/terminal/配置/installer/v3 CLI 完整回归 52 项通过。
- 旧实际 SDK/Google Play/v0.6 transport：4 项通过。
- 当前未冻结 v3 实际 SDK、deep Google Play、safeFetch：3 项通过；只 mock OS DNS 与 HTTP transport 返回，不 mock 应用/来源实现，没有 DB 或公网。此结果还须在最终独立 runtime 重跑。
- 未授权共享 worker 加载 1 项安全跳过；不是研究成功。
- installer 使用 forward-slash + JSON quoting 构造受控 NODE_OPTIONS；真实本机 Node preload smoke 已证明 guard 进入 require.cache，零网络/数据库，而非仅断言字符串格式。
- terminal 收尾分别捕获 getRun、disconnect、verify、DB hash 等异常，保留原失败；run.json 保存失败仍尝试保存包含失败状态的 metrics。

公平 12-arm 实跑、语义盲审、独立 v3 安装/生成/验证封存仍未实际完成。旧 QA app 的 73 个 trace、5652 条记录只用于只读测试 trace 检查器，不能顶替新的 runtime 验证。

## root 审阅文件清单

- 配置/freezing/验证读取：`comparison-v3-runtime-v07.mjs`、对应 Node tests。
- 独立安装/记录/封存：`comparison-v3-install-v07.mjs`、`comparison-v3-network-guard-v07.cjs`、installer Node tests。
- 新 v3 CLI：`comparison-v3-arm-v07.mjs`、对应 Node tests。
- 原生离线 guard：`comparison-v3-native-paths-v07.config.mjs`、`.test.ts`。
- 共享执行与失败捕获：`baseline-arm-runner-v07.mjs`、`.worker.test.ts`、`comparison-terminal-v07.mjs`。
- 同范围审阅：`baseline-plan-review-v07.mjs`、对应 Node tests。
- 之前已实现的 transport/旧 baseline 身份 helper 保持原边界，没有升级旧依赖。
