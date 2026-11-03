# R3：当前源码与已审核安全锁的独立兼容验证

状态：**当前源码的独立 R3 兼容验收已完成并封存；生产审计 0 告警，完整审计仍有 1 个 braces 漏洞影响 5 个开发依赖节点。根依赖未升级，不宣称整体安全通过。**

最初预期的源码 `c9de550268cedff262335ea2af938ebe6f2414579ac455c1d285f346d89461bb` 在预检时已变化。主任务确认有一项统一审核政策回归正在修复，要求等待新版本审定；不改用旧源码，也不静默接受当前工作树。

## 固定边界

- 新目录：`prisma/backups/verification/security-candidate-20261015-r3`。脚手架阶段不存在；本轮已独立创建并封存。
- 父候选：R2，原 seal `0d09be003c8ddec1ce568462dfcf4d43aa5463fae7a578a39fb53062bf1f1a1a`；校验 65 个记录和 7 个辅助文件，不修改它们。
- 唯一接受的 package SHA：`32b5ed128eaaf414133ad868d81382563f6d8db80bf58a44d144cfafb133b2e7`。
- 唯一接受的 lock SHA：`16900c4b4ee4bef735892e0ce19ef681c721549b52c4887b2db9411878d484e7`。
- 不进行版本查询、依赖求解、`npm update` 或 `npm audit fix`；不接受新依赖差异或跨主版本升级。
- 只复制源码、公开静态资源、schema、迁移及必要配置。禁止 `.env`、`.npmrc`、数据库、历史研究材料、浏览器 profile 和已安装依赖树。
- 下载缓存先校验原成功安装的终态与 PID，再逐文件独立复制、校验前后 SHA；不共享可写缓存。新候选必须执行自己的 `npm ci --ignore-scripts`。
- 新候选运行环境从空白配置建立，不继承模型、源站、代理、用户 npm 配置或凭证。仅安装阶段允许官方 npm 与精确 SheetJS tarball，Prisma 阶段仅允许官方引擎，构建阶段仅允许 Google Fonts；其它检查无外网。
- Vitest `maxWorkers=2`、候选 Next `experimental.cpus=2`，同时限制底层线程数。根配置和运行中的研究不变化。

## 入口与阶段

新增 `scripts/security-current-candidate-v07.mjs`。主任务给出稳定、已审核的源码 SHA 后才运行：

```powershell
node scripts/security-current-candidate-v07.mjs prepare --source-sha256=<reviewed-source-sha256>
```

随后逐阶段显式运行（需要网络或原生子进程时单独审批），不一次性隐式执行所有阶段：

```powershell
node scripts/security-current-candidate-v07.mjs <stage> --execute-authorized=true
```

顺序：`policy-test`、`install`、`engines`、`validate`、`generate`、`smoke`、`typecheck`、`bound`、`regression`、`build`、`audit-installed`、`audit-all`、`seal`。阶段失败保留原始记录；必要重试使用显式 `--attempt=r2`，不能覆盖旧结果。被终止的子进程状态未知时保留锁，不自动重开。

构建隔离修改只加入候选追踪根和两 CPU 限制，源码保持完全一致。全量测试将重新记录本版分母，不能沿用 R2 的 1,418 通过数；未复制历史材料造成的跳过必须单列。

## 已完成的离线检查

2026-10-15，新入口合成测试 8/8 通过：显式源码 pin、拒绝求解命令、参数边界、私有文件/路径拒绝、候选配置机械变换、固定 ci/网络用途、两 worker、追加重试命名及相同包内新增 advisory 拒绝。

只读重跑 R2 原网络 guard 测试 3/3 通过：允许官方 registry 与精确 HTTPS SheetJS tarball、拒绝其它路径/协议和研究主机、非安装阶段不能借用 SheetJS 权限。没有实际网络调用。

这些是脚手架测试，**不是当前源码的候选兼容通过，更不是根依赖已修复或 v0.7 安全验收通过**。R2 已知开发依赖 `braces` 告警仍保留；本入口不会把“在线审计完成”写成“零告警”。

## 当前源码执行记录（追加，2026-10-15）

- 明确接受的源码为 `74ddf375e854fd3e874b90ffa226658fcf890ee059e2c8983f900605d615b1b8`，替代最初尚未准备的 `c9de...`；没有重签或修改 R2。
- 首次 `prepare` 在创建目录之前失败：`ENOENT: scripts/vitest.config`。原正则误把生成配置字符串内的 `import` 当作依赖。工具退出 1 保留；未复制凭证、写 DB 或开始安装。
- 改为 TypeScript AST 解析实际 import/export/字面量动态导入，忽略字符串和注释。未知包、计算导入、未登记 namespace/re-export 均拒绝，11/11 离线回归通过。
- 唯一明确的 inactive 登记是旧 `comparison-v3-install-v07.mjs` 内未被 R3 引用的 `launchV3Install` 导出：文件 SHA `0675c54a933fdbf31431aa1ffd05c8044924c638738c785206b5896ca21a5498`、函数 SHA `79bc64346c8722b0061bcabb27bd2ae73f139973803f857ca1a466f72ecc341d`、计算 import 表达式 SHA `07759edcd48e1bbc529fbf76bbfa06cc39f828a8a7831bf4f92841ce1c2c8a61`。AST 验证它位于该精确函数内，闭包拒绝从其它模块引用该函数或动态／namespace 引入该模块；这不是允许执行该入口，也不是通用计算导入豁免。旧 helper 未修改。
- 随后 prepare 成功，候选目录现已存在，复制 408 个白名单文件，`source-copy.json` SHA `499deddf2cdfa78f60a00fac2e586ef8b64731cef1b290d68b3a18e7f7f753db`。
- `policy-test-r1` 子进程被 sandbox 拒绝启动，`pid:null`、无输出、未发网络；原始 `.raw.json` 和 `.failure.json` 保留。经明确子进程审批的 `policy-test-r2` 通过，原失败没有覆盖。
- 其后各阶段的真实记录写入 R3 `verification/`；各阶段有独立净化环境、原始退出和网络用途记录。未提前宣称通过，最终结果如下。

## R3 最终结果

封存于 `2026-10-15T13:07:02.040Z`。结果：[candidate-result.json](../../../prisma/backups/verification/security-candidate-20261015-r3/candidate-result.json)，SHA-256 `2883e580daf3e2bde9d907ff52d98d2fae96686b141cf74fb88d25f69d24de60`。执行器 SHA `b61ce650228447ee9b67c48a48f709581eb118fca6742b8e1d4bbb8b87476bd3`。源码仍是上述 `74ddf375...`，package/lock 仍逐字等于 R2 固定值；没有重新求解依赖。

| 阶段 | 本次实际结果 |
| --- | --- |
| 独立 `npm ci --ignore-scripts` | exit 0；使用逐文件校验并独立复制的下载缓存，未复制已安装依赖树；新 hidden lock SHA `9a01d55b3fb0d78f50425eb6872959aadfae70a4c3fefee38627537bc671a6ea` |
| Prisma 官方引擎、validate、generate | 均 exit 0；候选独立客户端，未创建 sentinel 或连接业务库 |
| Sharp／Prisma 原生 smoke | exit 0；7×9 合成图像正确，客户端仅构造／断开 |
| TypeScript | exit 0 |
| bound 定向回归 | 173 通过、7 跳过、0 失败（180 项） |
| 全量离线回归 | 1657 通过、75 跳过、0 失败（1732 项），双 worker |
| Next 生产构建 | exit 0；73 个 NFT、6729 条引用，越界／敏感文件／缺失均 0 |
| 生产在线 audit | `2026-10-15T13:06:20.527Z` 至 `13:06:24.383Z`，真实 exit 0，全部严重度计数均 0 |
| 全量在线 audit | `2026-10-15T13:06:39.827Z` 至 `13:06:49.641Z`，真实 exit 1，5 high；有效 version 2 响应，没有 registry error |

完整审计仍是 R2 已登记的 [braces advisory GHSA-vfj7-8cjw-p6xm](https://github.com/advisories/GHSA-vfj7-8cjw-p6xm)，范围 `<=3.0.3`，影响 `eslint-config-next → @next/eslint-plugin-next → fast-glob → micromatch → braces` 五个 dev 节点，不是五个独立漏洞。原始审计响应和 exit 1 完整保留；`audit-all` 的阶段标记仅表示在线检查完成且未出现未审阅的新 finding，**不是安全通过**。R3 seal 的 `overallSecurityAccepted:false`、`qualityAcceptance:false`、`rootDependenciesUpgraded:false` 保持明确。

### 与同源码根回归的逐项差异

对照根 `system-remediation-v07/locator-v2-full-1792064453604/tests.json` 的 1681 通过／51 跳过，全部 1732 个测试身份相同；唯一变化为以下 24 项 `passed → skipped`。各文件原有 `describe.skipIf(!available)` 因候选不含历史研究备份触发，没有删测试、改条件或以合成材料代替原回执。

| 缺少历史材料的测试文件 | 额外跳过 |
| --- | ---: |
| `bound-evaluation-history.test.ts` | 4 |
| `bound-evaluation-locators-history.test.ts` | 3 |
| `evaluation-length-repair-replay.test.ts` | 3 |
| `evaluation-market-dependency-replay.test.ts` | 8 |
| `evaluation-market-repair-replay.test.ts` | 2 |
| `evaluation-repair-scope-replay.test.ts` | 4 |

这 24 项已在同源码根回归通过，但本 R3 没有重新运行其真实历史回放，不能把根结果冒充候选结果。候选内其余状态逐项一致。

所有阶段原始网络／环境日志中被拒请求和环境漂移均为 0，未读取或复制真实凭证、登录 profile、历史研究材料或业务库；模型／研究调用为 0。官方引擎、构建字体和两次官方 npm 审计按各自受限阶段执行。R2、根受保护文件和正在运行的研究保持未改动。该结果仅关闭“本版源码与已审核安全锁的独立工程兼容性”项；根整合、残余 dev 风险和真实内容质量验收仍分别管理。
