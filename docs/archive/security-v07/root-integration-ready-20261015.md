# 2026-10-15：根依赖整合准备记录（尚未执行，也不授权现在执行）

只读核对时间：`2026-10-15T07:17:14.812Z`。本文仅整理已封存 R2 的目标图、执行前门槛和后续复验步骤；没有安装、复制 node_modules、读取凭证、访问网络、操作研究或业务数据库。R9/R10/R11 正在恢复执行，根依赖仍需保留。**候选准备完成，不等于根整合窗口已开放。**

10 月 4 日的 [旧 checklist](root-security-integration-checklist.md) 和 10 月 5 日的 [执行审阅](root-security-integration-execution-review-20261005.md) 保留为历史。它们的“两处 manifest 改动／三个 lock 条目”只针对当时的 Undici 和 Prisma scoped override，已不覆盖新安全补丁，**不能直接照搬**。冻结安装器的 `assertV3ConfigurationDelta` 也仍是旧窄契约，不可删除保护或改签旧运行环境来接受这次差异。

## 1. 当前基线、目标身份及已验证范围

目标为 `prisma/backups/verification/security-candidate-20261015-r2/app`；其封存记录是 [R2 candidate-result.json](../../../prisma/backups/verification/security-candidate-20261015-r2/candidate-result.json)，SHA-256：`0d09be003c8ddec1ce568462dfcf4d43aa5463fae7a578a39fb53062bf1f1a1a`。父 R1 封存 SHA-256：`a917d9bda1be6fde0c86bacbc29c656fff922370cca475ca88fff8a9068e17ff`。本次没有修改两个候选。

| 对象 | 当前根 SHA-256 | R2 目标 SHA-256 |
| --- | --- | --- |
| `package.json` | `073573a7ad1763c2af188bdffcc84fc38e90235b1fef3f7865bba0fb6cca8fc4` | `32b5ed128eaaf414133ad868d81382563f6d8db80bf58a44d144cfafb133b2e7` |
| `package-lock.json` | `199c84ee215f407402faf78a44d825ffc935476de33ae5d970537ce48f8f58bf` | `16900c4b4ee4bef735892e0ce19ef681c721549b52c4887b2db9411878d484e7` |
| `node_modules/.package-lock.json` | `a80c7bab3ddb986922df850726e855658aff21c97d91274f6bd9bc7c6426b796` | `9a01d55b3fb0d78f50425eb6872959aadfae70a4c3fefee38627537bc671a6ea`（仅候选安装身份，不是强制复制目标） |
| `next.config.ts` | `6ab409d6e83bf72ea74afd8445fdbc284ef4b7350011646a7a5cb1f66d33ccba` | `1432a08d3974470b0bbe508f665465f78566b03647b175789580ccfad1126845`（包含候选专用 tracing root，禁止照搬） |
| `prisma/schema.prisma` | `fcb9449e1d1272dc2f2a89593a54fccb5c6ed0754b65ab54b35cb929aa44740c` | 相同 |
| `src` treeDigest | `306789f80beacad7d1dd065ccc4d7df58083e04c1449a8212aad1e7d0a5a2533` | 相同 |

R2 真实独立安装、Prisma 引擎与生成、Sharp 原生 smoke、TypeScript、全量回归和构建均通过；1475 个测试断言与 R1 逐项相同：1418 通过、57 跳过、0 失败。相比根的 1424 通过／51 跳过，6 条额外跳过均因候选未复制历史研究备份夹具，不能直接采用这个跳过数作为整合后根回归的目标。构建 73 个 NFT／6729 条引用，无越界、敏感文件、缺失或 braces/micromatch/fast-glob 引用。生产在线审计为 0；完整在线审计仍有下述开放项。这些是候选工程证据，不代替根安装后的复验，也不是 v0.7 内容质量或人工验收。

## 2. 完整 package.json 差异

除下表外，包版本 `0.7.0-alpha.0`、scripts、其他 dependencies/devDependencies、已有 `postcss:8.5.28` 和 `form-data:4.0.6` overrides 完全不变。

| 字段 | 当前根 | R2 目标 |
| --- | --- | --- |
| `dependencies.next` | `15.5.26` | `15.5.28` |
| `dependencies.undici` | `^7.29.0` | `7.29.1` |
| `devDependencies.eslint-config-next` | `15.5.26` | `15.5.28` |
| `devDependencies.vitest` | `^4.1.10` | `4.1.11` |
| `overrides.sharp` | `0.35.4` | `0.35.5` |
| `overrides.source-map-js` | 无 | `1.2.2` |
| `overrides.@prisma/config@6.19.3` | 无 | `{ "deepmerge-ts": "8.0.2" }` |
| `overrides.js-yaml` | 无 | `4.3.2` |
| `overrides.minimatch@3.1.5` | 无 | `{ "brace-expansion": "1.1.21" }` |
| `overrides.minimatch@10.2.5` | 无 | `{ "brace-expansion": "5.0.12" }` |
| `overrides.vite` | 无 | `{ ".": "8.1.5", "picomatch": "4.0.5" }` |
| `overrides.chai` | 无 | `6.2.2` |
| `overrides.tinyrainbow` | 无 | `3.1.0` |

Vite/Chai/tinyrainbow 的 override 用于保留根已经解析的版本、约束 npm 联动，不是新升到 Vite 8，也不是这些包的安全修复。R2 前两次扩大依赖变化的 lock proposal 被拒绝并保留；只有最终 lock 和明确审阅的 12 包 R1→R2 delta 被接受。

合法范围核对：Undici `^7.29.0`、Vitest `^4.1.10`、PostCSS 的 source-map-js `^1.2.1`、eslintrc 的 js-yaml `^4.1.1`、两个 minimatch 的 brace-expansion `^1.1.7`／`^5.0.5`、tinyglobby 的 picomatch **`^4.0.4`** 均涵盖目标。Next 与既有 Sharp override 是同系列补丁。嵌套 brace-expansion 5.0.12 的 Node 要求为 `20 || >=22`，实际验证环境 Node 为 `v24.15.0`，不能把验证结论外推到 Node 18。

**明确例外：** `deepmerge-ts 7.1.5 → 8.0.2` 是此前已单独审阅和实际验证的传递依赖跨 major scoped override；`@prisma/config@6.19.3` 本身仍声明精确 `7.1.5`。不能将这项说成原声明范围内，也不能宣称 root→R2 全部同 major。仅在这个已验证 config 版本下覆盖，Prisma/client/config/engines 均保持 `6.19.3`，不改第三方 manifest，不扩大为全局 deepmerge override；未来 Prisma 更新必须重审。没有其他新增跨 major 变更。

保留的关键项还包括 next-auth `4.24.15`、原 Vite `8.1.5`／Rolldown／OXC、以及 SheetJS `0.20.3` 的原始 URL `https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz` 和原完整性值 `sha512-oLDq3jw7AcLqKWH2AhCpVTZl8mf6X2YReP+Neh0SJUzV/BdZYjth94tG5toiMB1PPrYtxOCfaoUCkvtuH+3AJA==`。

## 3. 完整 lock 差异清单

根与 R2 各有 **633 个 `packages` 条目**，变动 **55 条 = 根条目 `""` + 54 个包**，新增 0、删除 0。以下列出全部 54 个包，不因当前 Windows 只安装部分 optional 包而忽略其他平台 lock 条目。顶层 name/version/lockfileVersion/requires 不变；根条目只改变第 2 节中的直接 dependencies/devDependencies。每个包的 URL 和 SHA-512 integrity 必须与上面锁定的完整 R2 lock 逐字段一致，不能仅比较版本号。

```text
node_modules/@img/sharp-darwin-arm64                          0.35.4 → 0.35.5
node_modules/@img/sharp-darwin-x64                            0.35.4 → 0.35.5
node_modules/@img/sharp-freebsd-wasm32                        0.35.4 → 0.35.5
node_modules/@img/sharp-linux-arm                             0.35.4 → 0.35.5
node_modules/@img/sharp-linux-arm64                           0.35.4 → 0.35.5
node_modules/@img/sharp-linux-ppc64                           0.35.4 → 0.35.5
node_modules/@img/sharp-linux-riscv64                         0.35.4 → 0.35.5
node_modules/@img/sharp-linux-s390x                           0.35.4 → 0.35.5
node_modules/@img/sharp-linux-x64                             0.35.4 → 0.35.5
node_modules/@img/sharp-linuxmusl-arm64                       0.35.4 → 0.35.5
node_modules/@img/sharp-linuxmusl-x64                         0.35.4 → 0.35.5
node_modules/@img/sharp-wasm32                                0.35.4 → 0.35.5
node_modules/@img/sharp-webcontainers-wasm32                   0.35.4 → 0.35.5
node_modules/@img/sharp-win32-arm64                           0.35.4 → 0.35.5
node_modules/@img/sharp-win32-ia32                             0.35.4 → 0.35.5
node_modules/@img/sharp-win32-x64                             0.35.4 → 0.35.5
node_modules/sharp                                           0.35.4 → 0.35.5
node_modules/@img/sharp-libvips-darwin-arm64                   1.3.3 → 1.3.4
node_modules/@img/sharp-libvips-darwin-x64                     1.3.3 → 1.3.4
node_modules/@img/sharp-libvips-linux-arm                      1.3.3 → 1.3.4
node_modules/@img/sharp-libvips-linux-arm64                    1.3.3 → 1.3.4
node_modules/@img/sharp-libvips-linux-ppc64                    1.3.3 → 1.3.4
node_modules/@img/sharp-libvips-linux-riscv64                  1.3.3 → 1.3.4
node_modules/@img/sharp-libvips-linux-s390x                    1.3.3 → 1.3.4
node_modules/@img/sharp-libvips-linux-x64                      1.3.3 → 1.3.4
node_modules/@img/sharp-libvips-linuxmusl-arm64                1.3.3 → 1.3.4
node_modules/@img/sharp-libvips-linuxmusl-x64                  1.3.3 → 1.3.4
node_modules/@next/env                                        15.5.26 → 15.5.28
node_modules/@next/eslint-plugin-next                         15.5.26 → 15.5.28
node_modules/@next/swc-darwin-arm64                           15.5.26 → 15.5.28
node_modules/@next/swc-darwin-x64                             15.5.26 → 15.5.28
node_modules/@next/swc-linux-arm64-gnu                        15.5.26 → 15.5.28
node_modules/@next/swc-linux-arm64-musl                       15.5.26 → 15.5.28
node_modules/@next/swc-linux-x64-gnu                          15.5.26 → 15.5.28
node_modules/@next/swc-linux-x64-musl                         15.5.26 → 15.5.28
node_modules/@next/swc-win32-arm64-msvc                       15.5.26 → 15.5.28
node_modules/@next/swc-win32-x64-msvc                         15.5.26 → 15.5.28
node_modules/eslint-config-next                              15.5.26 → 15.5.28
node_modules/next                                            15.5.26 → 15.5.28
node_modules/@vitest/expect                                   4.1.10 → 4.1.11
node_modules/@vitest/mocker                                   4.1.10 → 4.1.11
node_modules/@vitest/pretty-format                            4.1.10 → 4.1.11
node_modules/@vitest/runner                                   4.1.10 → 4.1.11
node_modules/@vitest/snapshot                                 4.1.10 → 4.1.11
node_modules/@vitest/spy                                      4.1.10 → 4.1.11
node_modules/@vitest/utils                                    4.1.10 → 4.1.11
node_modules/vitest                                          4.1.10 → 4.1.11
node_modules/brace-expansion                                  1.1.14 → 1.1.21
node_modules/@typescript-eslint/typescript-estree/node_modules/brace-expansion  5.0.6 → 5.0.12
node_modules/deepmerge-ts                                     7.1.5 → 8.0.2
node_modules/js-yaml                                          4.1.1 → 4.3.2
node_modules/source-map-js                                    1.2.1 → 1.2.2
node_modules/tinyglobby/node_modules/picomatch                 4.0.4 → 4.0.5
node_modules/undici                                           7.29.0 → 7.29.1
```

全部包改变 version/resolved/integrity；此外仅有目标发行包正常的 dependencies/optionalDependencies/peerDependencies 联动，以及 deepmerge-ts 的 engines/funding、嵌套 brace-expansion 的 engines、js-yaml 的 funding。未修改其他 lock 条目或人为篡改包元数据。tinyglobby 的 picomatch 是单独接受的 solver 补丁联动，不冒称直接安全修复。

## 4. 尚未关闭的开发依赖风险

R2 有效在线完整审计是 exit 1、`auditReportVersion:2`、无 registry error：**5 个 high 包节点，来自 1 个 braces advisory**，链为 `eslint-config-next → @next/eslint-plugin-next → fast-glob → micromatch → braces`；并非 5 个独立漏洞。生产审计为 0 不会消除此开发工具风险。

封存时官方 npm 最新 braces 为 `3.0.3`；[已核验 advisory](https://github.com/advisories/GHSA-vfj7-8cjw-p6xm) 没有已发布修复版本，[上游讨论](https://github.com/micromatch/braces/issues/70) 的争议也不是安全通过依据。详见 R2 [风险记录](../../../prisma/backups/verification/security-candidate-20261015-r2/DEVELOPMENT_SECURITY.md) 和 [有效审计处置](../../../prisma/backups/verification/security-candidate-20261015-r2/verification/development-audit-disposition.json)。本文复用已保存证据，未重新联网。

所有五个包均为 dev-only；业务源码没有对三个 glob 包的引用，候选 production trace 也没有它们。Next ESLint helper 在配置 `settings.next.rootDir` 时进入 fast-glob，本项目未设置该选项。这些事实界定已观察的使用面，不证明任意未来配置均安全。保持 glob/构建配置可信，不将研究正文、上传材料或第三方未审阅配置传入它；验证进程使用有限时长、无凭证的环境。缓解不等于修复，`overallSecurityAccepted` 仍为 **false**。

不执行 npm 建议的 eslint-config-next 14.2.35 降级，不迁移 Next 16、不替换 glob 库或手工补丁伪装为官方版本。未来真正整合时再次在线审计；若兼容修复已出现，先产生新的可审阅 delta 和验证记录，不能更改现有 R2 seal。

## 5. 独占窗口和最小执行／复验步骤

以下是将来窗口的执行条件，不是现在可以运行的批处理命令。不得在 R9/R10/R11 或任何其他根依赖使用者仍需该树时运行安装。

1. **确认所有权并建立独占窗口。** 按现有登记核对 runner/UI/dev server 的进程身份、出生时间、执行记录、lease 和是否仍需旧依赖恢复。单个 PID 消失、连接失败或 lease 到期不表示研究不再需要旧 runtime；有不明归属、活跃子进程、有效 lease 或未解决的续跑需求即停止。不能杀掉所有 Node、改变 run 终态或重签旧 manifest。若研究改走新的独立 runtime，必须先完成该迁移的单独审阅。进入窗口后禁止新根依赖进程启动，并在写 manifest 和安装前重新核对。
2. **记录新备份和精确 preflight。** 在新的不可覆盖 recovery 目录保存根 package、lock、hidden installed-lock、源/配置/schema digest、Node/npm 版本及可执行文件 hash，必要的原 Prisma binaries/client 身份；不复制 `.env`、浏览器 profile 或业务 DB。重新计算本文目标和两份候选 seal，逐项验证 R2 的记录哈希。根 manifest/lock/source 与本文不同则重新评审，不能用候选覆盖其他人的改动。所有保存/移动目标先核对绝对路径位于指定目录；不要递归清理工作区。
3. **只应用目标依赖图。** 以 `apply_patch` 实现第 2 节完整 manifest delta。基线完全匹配时，可物化已封存 R2 的精确 lock（它是生成产物），然后验证 package/lock 的目标 SHA 和完整 55 条对象差异；不使用自由求解的 `npm update`／`audit fix --force`。若必须重新生成 lock，须先生成到新候选并审查全部差异，不能在根安装后才接受新的未知图。保持根现有 `next.config.ts`，不要复制候选 tracing root、.next、生成客户端或 node_modules。
4. **在净化子进程内从锁独立安装。** 使用已审阅的环境与过程记录函数，而非修改冻结安装器的固定目录 guard；仅新增必要的根窗口适配和审批检查。独立 home/cache、空 user/global npmrc、拒绝未经审阅的项目 `.npmrc`，清除继承代理/Node 注入/npm auth/模型与来源凭证，应用根环境文件隔离和漂移检测。安装参数使用 `npm ci --ignore-scripts --no-audit --no-fund --registry=https://registry.npmjs.org --offline=false --proxy=null --https-proxy=null --fetch-retries=1 --fetch-timeout=120000 --maxsockets=2`。这会替换根安装树，因此必须处于独占窗口；不复制候选 node_modules 或局部拼接包目录。安装网络仅官方 registry 和原固定 SheetJS tarball；默认 root npm guard 不允许 SheetJS，必须明确使用并验证已经审过的精确路径 guard，不能临时放开任意 CDN。记录完整原始退出、错误和网络策略结果。
5. **安装身份、原生模块与 Prisma。** 用 `assertOfficialLockHosts`、`assertInstalledLock`、`confirmDependencyResolution` 核对真实安装和 scoped deepmerge8.0.2／Undici7.29.1，其他目标版本逐项匹配。不要以复制 hidden lock 冒充一致。仅官方 Prisma binary host 获取必要引擎，然后显式 Prisma schema validate/generate；指定新 sandbox 的不存在 SQLite sentinel，不连接业务 DB，发现意外 DB 创建立即失败。执行候选同等 Sharp 图像和 PrismaClient 构造/断开 smoke；不运行迁移、db push、业务查询或 sidecar 登录。
6. **根源码再验。** 使用自身新安装依赖执行 `tsc --noEmit`、完整 Vitest（保留原测试选择，使用 `scripts/root-offline-regression-v07.config.ts` 的 `envDir:false`）、Next build。不能为了得到 R2 分母而跳过根已有的 6 个历史 replay；相同源/夹具下预期重现根 1424 通过／51 跳过，实际差异逐条解释。build 只允许已审阅的 Google Fonts 两主机及本机 IPC，不能开启研究网络。保留现有根 tracing 排除规则，重新运行实际 Next matcher 回归和 `inspectBuildTraces`，确保 `.env`、SQLite、profiles、备份、越界引用均不存在。候选 6729 refs 与旧根 5652 refs 不同，不按引用总数固定判通过。
7. **重新有效在线审计并封存。** 对新根分别执行 production `npm audit --omit=dev --json` 和 full `npm audit --json`，共用显式官方 registry、`--offline=false`、空凭证与 npm-only 网络。保留原始 stdout/stderr、时间/版本/退出码，验证 `auditReportVersion:2`、metadata 和无 error。断网/JSON错误不算 0 告警；full exit1 可以是残留 findings，必须保留失败身份。记录当前所有告警，根 production 0 和残留 1 advisory/5 dev 节点也不等于整体全绿。只有根全套安装复验完成，才登记“根依赖补丁已整合”；研究/人工质量验收仍独立。

可复用但不得原地改签的函数为 `rootVerificationEnvironment`、`runVerificationProcess`、`assertOfficialLockHosts`、`assertInstalledLock`、`confirmDependencyResolution`、`inspectBuildTraces`。应用层 guard 不是操作系统安全沙箱，不可夸大保证。当前关键 helper 身份如下；未来窗口有变化须复审：

| 文件 | SHA-256 |
| --- | --- |
| `scripts/root-verification-environment-v07.mjs` | `b4d4f364bec5651b0df43dad045f04010682e68c72298ba89074d8ff13f47c21` |
| `scripts/root-verification-preload-v07.cjs` | `486503782a2c75a28dc970a3624d2ee3c4ed199b2292921dce4ea44c74d4e867` |
| `scripts/root-offline-regression-v07.config.ts` | `992a6fa2cef85c66de1037f163f51eff3a1c54c280913f512ff9e94c64dbb78c` |
| `scripts/build-tracing-safety-v07.test.mjs` | `3748be4b6847195bdba99834e01ae3387b8417120b77ac6bf2590cc164a802a0` |
| R2 `install-preload.cjs` | `f31a366c5a4cb98f3c0aa743008c0aa79e8320251787c445cac8cf3b0ecd09be` |
| R2 `install-preload.test.mjs` | `84387e798c23e281dff25c17139e00bef536b21a38be714f31404fbdffa7777d` |

## 6. 失败和回退约束

- 任一步异常保留新记录与失败安装现场，不覆盖封存 R1/R2、不伪造通过、不继续启动研究。任何超时后仍存活/不明的子进程先查归属，不能跨壳删除或杀不相关进程。
- 在独占窗口恢复对应 preflight 的 **完整 manifest+lock**（不是旧“两处”逆变换）；存在并发用户改动就停止并重新合并。不要 `git reset --hard`、不要复制旧候选 node_modules。
- 用恢复后的精确 lock 重新受控 `npm ci --ignore-scripts`，再生成客户端、原生 smoke、类型检查、根全回归/build/trace 和新在线审计。原漏洞会随旧依赖回来，明确披露。
- 重新安装的 hidden installed-lock 字节和生成文件可能不同，恢复 package/lock 不等于恢复所有 frozen 依赖 pin。旧 runner 拒绝时，不重签旧 manifest；须审阅新的独立恢复路径或证明完整原身份确已恢复。
- 本次整合没有数据库迁移，不应恢复业务/研究 DB 覆盖后续证据。若误写 sentinel 以外 DB，先保留现场调查，不以备份覆盖掩盖问题。
- 回退恢复只说明环境可用，不撤销已有公开材料/版本快照，不改变模型结论，也不表示允许部署。当前研究仍在运行，因此本文的任何安装及回退步骤都尚未执行。
