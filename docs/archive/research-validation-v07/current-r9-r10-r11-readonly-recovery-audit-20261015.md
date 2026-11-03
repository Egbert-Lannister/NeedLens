# R9 / R10 / R11 续跑前只读核查 — 2026-10-15

这是工程恢复检查，不是研究内容验收。系统 UTC 采样窗口：`2026-10-15T06:08:31Z` 至 `2026-10-15T06:10Z`；用户时区 America/New_York。此检查未启动、恢复或终止验收进程，未修改研究数据库、冻结代码、旧执行记录或 helper，也未读取密钥正文或对外发送研究材料。

## 冻结完整性

三次原生 `--check` 均返回 `verified_no_network_calls`，冻结源为 `cd84a3daf4b4d6fe5b1529745c10cca7a8bbc3c2ddca2def3f6c4a989ec3bd18`。此检查包含冻结源码、迁移、配置、根依赖及既定 harness 指纹，不能据此宣称来源可达、模型权限或研究结果正确。

| 批次 / 案例 | Manifest SHA-256 | 当前 research.db SHA-256 |
|---|---|---|
| R9 / specific | `39856a8ed43333f509061fd76ef2934a42e373ecfaa2f60c095342e52fc11a79` | `2cf7d1ba396e328827e5538754ba8f8eb96c021cebcbf472ad8630959a5664eb` |
| R10 / consumer | `c8f7d92b0e6a818d6098b56a98c2f516a0909cec0538c1062669dc65a0c8559d` | `4631408f2727fa8a3cfcc3462ab60eda3db877b941dbde0c0eaf4349fc9ea789` |
| R11 / sparse | `1b09bd0522448d98737e511248ab84f101bbce93853307655f91708a017150be` | `07ff4dceef5bf49ee6de92594f743e70d35054424d842385a6cb1b2154c59b61` |

## 终态与进程登记

| 检查项 | R9 | R10 | R11 |
|---|---|---|---|
| 最新执行 | `2026-10-05T01-27-41-144Z-65f43b14` | `2026-10-05T01-28-01-893Z-05484ac3` | `2026-10-05T01-30-01-406Z-0aaf40e9` |
| owner / child PID | 18336 / 26868 | 31072 / 5520 | 6500 / 32640 |
| 登记 owner 时间 | 2026-10-05T01:27:41.155Z | 2026-10-05T01:28:01.900Z | 2026-10-05T01:30:01.413Z |
| 本轮 OS 进程检查 | 两者均不存在 | 两者均不存在 | 两者均不存在 |
| 自然退出记录 | exit 1，03:29:42.544Z | 无 process-result、无 metrics | exit 1，04:26:54.356Z |
| 执行器锁 | 已归档至 released-executor-lock | `.active-execution` 遗留 | 已归档至 released-executor-lock |
| DB 状态 / 阶段 | failed / analyzing | running / analyzing | failed / analyzing |
| DB 最后更新（10 月 5 日 UTC） | 03:29:38.517Z | 12:12:18.857Z | 04:26:50.116Z |
| 租约 | 已清空 | 截止 12:15:18.856Z，已过期 | 已清空 |
| revision / round | 1 / 1 | 1 / 1 | 1 / 1 |
| 证据 / 论断数 | 108 / 560 | 100 / 738 | 78 / 311 |
| ResearchEvaluation / ResearchSnapshot | 0 / 0 | 0 / 0 | 0 / 0 |
| report.md | 无 | 无 | 无 |

最初沙箱 CIM 被拒绝；随后 `2026-10-15T06:09:20.436Z` 的提权只读 `Win32_Process` 检查仅筛选上述六个 PID，返回零进程。没有读取命令行或环境。既然 PID 不存在，没有当前 OS 创建时间可以记录，也没有把新进程误认为旧执行器。旧登记文件仅有 owner `acquiredAt`，没有 child 创建时间，不补造。

R9 / R11 的最终 DB 错误均为 `Connection error.`。`metrics` 将其分类为 `RESEARCH_STAGE_FAILED / failed_not_accepted`。这是网络调用用尽既有重试后的真实失败，不是「需求不成立」，也不是最终语义审核已经通过或不通过。

R10 不具备自然退出证明。只能报告执行中断、遗留 running 状态及已过期租约，不能制造 process-result 或把第 497 项记成失败、零成本、未执行。

## 最后物理调用与消耗

| 最新执行内统计 | R9 | R10 | R11 |
|---|---|---|---|
| started / finished | 99 / 99 | 497 / 496 | 121 / 121 |
| HTTP 200 | 96 | 492 | 116 |
| transport_failed | 3 | 4 | 5 |
| 已知 total_tokens 合计 | 1,038,969 | 5,171,215 | 1,310,062 |
| 费用 | 未知 | 未知 | 未知 |

统计仅对应本表最新执行，不与此前父批次、累计 ResearchUsage 合并；HTTP 200 不等于语义通过。失败请求用量未知，R10 另有 1 项未完成请求也未知。

- R9：第 97–99 项均为 `research_v3_quote_fidelity`，同一 request SHA `9ef594d774cce5b4934dce33e725dfff63c44b2514506421512aaf1cddf4759f`，原生三次尝试最终于 `2026-10-05T03:29:38.447Z` 传输失败。
- R10：第 496 项于 `2026-10-05T12:10:16.778Z` 收到 HTTP 200。第 497 项于 `12:10:22.696Z` 开始，request SHA `cf14ef7d7dc3ec4f7e68e4e028e81119786d9ac94f26b4d014349cb915c3de48`，无 finished 或原始响应；不能断言网关未收到或未计费。
- R11：第 119–121 项均为 `research_v3_quote_fidelity`，同一 request SHA `9d3b003c2795f43f4c918f195d6875de5ebfb8ca0d13221d3adb72d5fb5d5896`，最终于 `2026-10-05T04:26:50.038Z` 传输失败。

## 可续跑性与建议命令（尚未执行）

原生 runner 的 `--resume` 会保留现有记录，使用既有身份和数据库，按当前 checkpoint 继续。R9 / R11 通过正式 `controlResearch(..., "resume", {})` 解除 failed 状态；R10 由 `claimArm` 再次检查旧 owner/child 均不存活，归档旧锁后接管，正式 advance 处理过期租约。不要手写 SQL 清状态、手删锁或覆盖旧指标。

执行前仍须再次检查 PID 和冻结指纹，避免采样后竞争；确认使用原已授权公开案例、相同网关/模型及来源配置，不扩大来源或注入新资料。

```powershell
node scripts/current-agent-acceptance-v07.mjs --resume --batch=current-production-20261004-r9 --cases=specific --execute-authorized
node scripts/current-agent-acceptance-v07.mjs --resume --batch=current-production-20261004-r10 --cases=consumer --execute-authorized
node scripts/current-agent-acceptance-v07.mjs --resume --batch=current-production-20261004-r11 --cases=sparse --execute-authorized
```

这三条是建议，不代表本轮已经执行。不得在冻结执行仍依赖根 node_modules 时升级根依赖或修改冻结 harness。新补的知乎 API / 小红书 Cookie 兼容不属于这三个已冻结批次，不能将后续原生恢复称为它们的接入验证；需要独立的新批次验证。研究自然完成后仍需正式全量引用/语义复核，不把进程结束代替验收。

## 后续执行补记：R9 / R11 已恢复

以上只读采样结束后，root 根据用户「继续」和已有公开案例外发授权下达原生恢复 R9 / R11 指令；R10 由 root 另行处理，本记录作者未启动 R10。root 报告同一网关 `/models` HTTP 200 且 `gpt-6-luna` 存在，这是配置可达性检查，不证明底层模型身份。

恢复前再执行两次原生 `--check` 均通过；`2026-10-15T06:12:09.748Z` 再次只读 CIM 确认 R9 / R11 四个旧 PID 不存在。只读核对隔离项目 owner 为 `benchmark-v07-isolated-owner`、runId/projectId 匹配原 identity、状态 failed 且租约为空。

使用 Node SQLite 官方 backup 对隔离 DB 建立一致副本，源数据库以只读模式打开，备份前后源 bytes SHA 一致，副本 `pragma integrity_check` 均为 `ok`。没有碰正式项目库。

| 项目 | R9 | R11 |
|---|---|---|
| 备份目录（相对各 arm） | `recovery-backups/2026-10-15T06-12-11-235Z/research.db` | `recovery-backups/2026-10-15T06-12-11-406Z/research.db` |
| 副本 SHA-256 | `c9aa21e228087baffdafca24948aeaeda9c5c15964bbac3ef65b14b894bc25a7` | `f9565d7ab7a72e67e88081353e77b672c6590e8dd8c26e7001b43441f6d4ca1e` |
| 新 execution | `2026-10-15T06-12-37-260Z-9f679ab0` | `2026-10-15T06-12-49-822Z-cebcd82c` |
| owner / child | 6712 / 27328 | 14952 / 4276 |
| 本子任务 terminal session | 51231 | 2739 |

执行上节各自的精确 `--resume --execute-authorized` 命令，采用有范围说明的 subprocess 提权；两者均输出 `resumed_existing_checkpoint_no_output_edits`，进入 running / analyzing / round 1，分别保留 108 / 78 条证据。初始观测各 1 条新物理模型请求在途，不是完成证明。后续消耗、失败和自然终态以新 execution 追加记录为准，旧失败与旧快照不被替换。

## 继续后的正式绑定队列采样

新增独立只读工具 `scripts/current-queue-readonly-v07.config.ts` 与 `scripts/current-queue-readonly-v07.test.ts`；不修改在途运行的源码/helper。每批调用原生 `verifyPrepared`，从各自冻结 snapshot 导入实际 `readEvidence`、当前 claim identity、analysis selector、semantic selector 和 quote-fidelity 绑定/技术失败判断函数。SQLite 用 `readOnly:true` 的一致读事务取样；模型调用 mock 为抛错、fetch 禁用、Vite `envDir:false`，不加载密钥。临时枚举的 analysis done 集合仅在进程内，不提交数据库。

执行 `node node_modules/vitest/vitest.mjs run --config scripts/current-queue-readonly-v07.config.ts --disableConsoleIntercept`，1/1 通过。下面不是完成百分比，也不是外部内容复核通过；技术失败与 rejected/uncertain 分列。

| UTC 2026-10-15 采样 | R9 06:17:08.010 | R10 06:17:09.667 | R11 06:17:11.828 |
|---|---|---|---|
| 正式 eligible citation units | 690 | 1,437 | 603 |
| 剩余正文分析 work units | 0 | 0 | 0 |
| 当前绑定 phase 1 / 待审 | 690 / 0 | 1,437 / 0 | 603 / 0 |
| 当前绑定 phase 2 | 144 | 515 | 229 |
| phase 2 passed / rejected / uncertain | 77 / 55 / 12 | 337 / 168 / 10 | 154 / 68 / 7 |
| 当前绑定技术失败隔离 | 15 | 78 | 28 |
| 当前 phase 1 对应待做 phase 2 | 531 | 844 | 346 |
| 下一个正式 phase 2 批大小 | 1 | 2 | 2 |
| Evaluation / Snapshot | 0 / 0 | 0 / 0 | 0 / 0 |

这是实时副本的一次读事务快照，后续进展会变化。只计满足正式权限、引用原文、语言及现行语义/二阶段哈希绑定的单元，不把存储的旧审核记录或 `ResearchProcessedEvidenceV3` 行数当作有效完成数。未来重规划、原文或授权变化可能产生新的待审工作，不能依据当前剩余数承诺总运行时长。

## 本轮真实模型自修复采样

`2026-10-15T06:30Z`，R9 / R11 仍 running / analyzing，本轮没有新增终态 `quoteFidelityFailures`，但这不代表所有模型首答都有效。读取实际新执行 request/response 后确认：

| 案例 | 首答物理请求 | 正式拒绝原因 | 既定修复请求 |
|---|---:|---|---:|
| R9 | 1 | statement、reason 含非原样 fragment（nonliteral_fragment） | 2 |
| R11 | 3 | checks 数量不足且部分结构/必填字段缺失 | 4 |
| R11 | 5 | reason 含非原样 fragment | 6 |

三次均由冻结正式模型层已有的一次修复路径处理，其后正式 advance 进入下一批；没有人工重写响应、拼接引文、放宽 schema 或无限修复。这里只确认格式/原样锚点校验路径和继续执行，不将其当作整份研究语义通过。

## 06:44:59Z 新技术失败：隔离后继续

R11 物理请求 13 首答虽有 4 个 checks，却把 field 对象错误放入 checks 数组并遗漏 applicability 等必填字段。物理请求 14 为既定一次修复，恢复了 checks 结构，但 `checks[3].fields[0].assertions[0].quoteSnippets` 仍实际返回 5 个，超过正式上限 4。

- 两次均 HTTP 200 / finish=stop，不能当作通过。
- 首答内容 SHA：`b915774db04848108b3da6d1b05d947e0e6fe471ef70fdaf572525d67b166d73`；raw bytes SHA：`2d73911feef9af194068b35376fd116524da917183d7d24f6fe7e78513b3864e`。
- 修复内容 SHA：`5073b8b1b3ad6bebda3b6f1c24f0979508583e49893fd607d47467d1ca248167`；raw bytes SHA：`4bfcc1a2f4f80c012297f9b61d4dadec9ca6cfae8444e4e977f08e841722ecb6`。
- 首答输入和修复的 originalInput 均匹配保存的 requestPayload SHA：`ba26151186bede3015d9b2ab55600243490f5ad5e074fd9347bea03b76f00dc8`。
- 四个 claim `cmuto56xr011ehv6wyu2eadtq` / `cmuto56xs011fhv6wqwvnjot8` / `cmuto56xu011ghv6wa305x4we` / `cmuto56xv011hhv6wht0u7wql`，均 citationIndex 0，对应 u0–u3；同批 fingerprint `87c7771df89acbd844a6060b7f3553917344e7f6e9dfbbb98ee37ea1eee84c43`。

读取 raw response 仅核对结构/数量和哈希，不打印原文。内容 SHA 与已保存诊断、raw SHA 与 receipt、输入 SHA 与 failure 均一致。06:47:03Z 再用冻结正式函数重绑定：R11 phase 2 技术失败从 28 增至 32，待做从 326 减至 322，current checks 仍为 249（169 passed / 73 rejected / 7 uncertain）。四项正确分类为 `check_failed / INVALID_MODEL_OUTPUT`，并未计成 passed、uncertain 或事实证据。正式运行继续后续单元，未人工剪裁返回、扩大上限或增加隐式修复。

## R9 本轮自然失败终态 — 06:47:48Z

新 execution `2026-10-15T06-12-37-260Z-9f679ab0` 于 `2026-10-15T06:47:48.652Z` 自然 exit 1，session 51231 结束，已存在 metrics / process-result / released-executor-lock。DB 回到 failed / analyzing，错误 `Connection error.`，leaseUntil / leaseToken 均为空。R11 此时继续运行，未一并停止。

R9 本轮前 17 项收到了 HTTP 200；第 18、19、20 项为同一 quote-fidelity request SHA `8d15a73aae4693c855b99b6f7127b36422b85a92a71807125f3e37aae39d9f9b` 的既定三次传输尝试，分别 19,036 / 5,018 / 5,014 ms 后 transport_failed。没有 HTTP 响应或 provider cause 细节，不能推断为余额不足、权限错误、格式错误或需求结论失败。三项用量和费用未知，既有结果保留。尚无研究 Evaluation / Snapshot / report；不具备全产物语义复核输入条件。

## R11 同类传输失败及再次备份（未再启动）

R11 execution `2026-10-15T06-12-49-822Z-cebcd82c` 于 `2026-10-15T06:49:14.030Z` 自然 exit 1，session 2739 结束。前 16 项 HTTP 200；第 17–19 项同一 request SHA `3210d139b5f2e2b6ce59abb2822b5396e21e61fd61e86cae7362e087a3f744fe` 分别 20,799 / 5,018 / 5,012 ms 后 transport_failed，三次均无 HTTP 响应、用量未知。DB failed / analyzing / Connection error.，租约清空；已有四项模型格式技术失败与这次网络失败分别保留。

按 root 指令，原生 --check 再次通过，并用只读 SQLite backup 保留本次自然终态。06:50:31Z / 06:51:18Z 的只读 CIM 分别确认 R9 / R11 最新登记 owner/child 均不存在。以下备份源 bytes 前后未变，副本 integrity_check 均为 ok；没有再次启动研究或修改原失败记录。

| 项目 | R9 | R11 |
|---|---|---|
| 各 arm 下备份路径 | `recovery-backups/2026-10-15T06-50-32-910Z/research.db` | `recovery-backups/2026-10-15T06-51-20-355Z/research.db` |
| 原 DB SHA-256 | `f7f7a4fac4c61e4f33c9184565368249282b95a73672e827cc8a0461ecb6cd98` | `ac3c8afafea70e3a2b9faa11926cc571472e0e1c26d97abd748c9f0b4c54ec93` |
| 备份 SHA-256 | `ee1f744a320911b3ac9e103bd0ae248438af7626f0bf64803822a71dc9e3dd9e` | `ca5bcdbf046351000ca6e1a16a2d5ec8e8ce35e5bbcb404b25e6966f0e67f628` |
| process-result SHA-256 | `ec3c99f97309405b30b98c43101ca091a29043271fdc3a3778454d4d362d532c` | `62c7fac6d464200fa765c5c8be2a874cca76f1e34fff0f3afeeb11edcb7f3ac7` |
| metrics SHA-256 | `91845d8941a7f713d6fe6b27619cd2a79e13a68bd4847902a6a4b20911d072ca` | `e6a399f62c4dbd8af008e65c9037df77da34cefc350665b5fbb952218382d907` |

新恢复必须先等待 root 的连接诊断结果，保留原生有界重试与精确执行登记；不得因传输中断伪造余额/权限结论，也不得把未产出报告当作内容验收通过。

## R10 终态与统一备份核验

root 管理的 R10 execution `2026-10-15T06-11-14-849Z-92bbf4d4` 于 `2026-10-15T06:47:47.999Z` 自然 exit 1。按 root 分配，本记录作者只读核验其 process-result / released lock / 原失败响应账目并建立备份，没有重复启动或恢复 R10。

- owner / child：36360 / 11124，06:53:09.567Z 只读 CIM 确认二者均不存在；原生 `--check` 通过。
- DB：failed / analyzing / Connection error.，leaseUntil / leaseToken 均为空，100 条既有证据保留。
- 本轮 19 项物理请求：15 项 HTTP 200，4 项 transport_failed。第 5 项曾运行 300,007 ms 后超时，后续原生重试成功继续；末第 17–19 项同一 request SHA `e9b93a72f9f9b883e82352d3c4593350245bc8469cc1e1ad873c59a6ff8a7fc6` 分别 19,036 / 5,021 / 5,012 ms 后失败。已知 token 合计 109,832，四次用量/费用未知。
- 备份：各 arm 下 `recovery-backups/2026-10-15T06-53-11-184Z/research.db`；使用 readOnly 源连接与 SQLite backup，副本 integrity_check=ok，源 bytes 前后不变。
- 原 DB SHA：`aa9a0ac7532a413f4d2ad31184de5640251521737c9a5bda00fa6a8b7ca21ea3`；备份 SHA：`bff12151073ad38c9db74337a1863927919c64fc5feb2e166ba0367683aecdd8`。
- process-result SHA：`5368c88b6ed8b19386c12ce5a82a35964e030f3c84f184de11e41acc41065362`；metrics SHA：`8cb805a9856567f77d7e73ff97a26fbce66d8499020654bea9f8a14c9e024b38`。

截至本次核验，三个 current-production 运行都已关闭，保留失败记录及可恢复检查点。三次接近时间的断连不足以独立确定根因；网关连接诊断由 root 另行记录，不在此把 HTTP 缺失解释成余额/平台资格或研究结论问题。

06:53:44–48Z 终态正式绑定核查再次 1/1 通过：R9 phase 2 current=167（82 passed / 69 rejected / 16 uncertain）、技术失败15、待508；R10 current=532（348 / 174 / 10）、技术失败78、待827；R11 current=253（171 / 73 / 9）、技术失败32、待318。三者正文分析及 phase 1 待办均为0、Evaluation/Snapshot均为0；这只是当前已批准轮次的剩余单元，不是整项研究百分比。

## 网关恢复后的再次原生续跑 — 07:12Z

root 报告 07:10:34Z TLS 检查成功、07:11:02Z `/v1/models` HTTP 200 且声明包含 `gpt-6-luna`，随后明确下达按原授权恢复 R9 / R11 指令。该检查没有研究请求体，也不构成底层模型身份认证。R10 仍由 root 单独持有，本子任务没有重复启动。

两个原生 `--check` 均通过。第一次普通沙箱 CIM 请求被拒绝访问，不当作“PID 不存在”；随后有范围的只读 CIM 于 `2026-10-15T07:12:23.052Z` 成功，确认旧 PID 6712 / 27328 / 14952 / 4276 均不存在。只读检查确认原 run/project/owner、failed/analyzing/Connection error.、空租约、自然 exit 1 终态、原数据库 SHA 与上次备份 SHA 均未改变，无 active lock 或 SQLite sidecar。

在保留既有备份的前提下，再次用只读源连接的 SQLite backup 建立新一致副本；副本 integrity_check=ok，源 bytes 前后未变：

| 项目 | R9 specific | R11 sparse |
|---|---|---|
| 各 arm 下新备份 | `recovery-backups/2026-10-15T07-12-25-376Z/research.db` | `recovery-backups/2026-10-15T07-12-25-578Z/research.db` |
| 副本 SHA-256 | `ee1f744a320911b3ac9e103bd0ae248438af7626f0bf64803822a71dc9e3dd9e` | `ca5bcdbf046351000ca6e1a16a2d5ec8e8ce35e5bbcb404b25e6966f0e67f628` |
| 新 execution | `2026-10-15T07-12-38-975Z-5e26be95` | `2026-10-15T07-12-51-936Z-436c1176` |
| owner / child PID | 35624 / 43528 | 34856 / 35268 |
| CIM 创建时间（UTC） | owner `07:12:38.3442690` / child `07:12:38.9849400` | owner `07:12:51.3780130` / child `07:12:51.9450250` |
| terminal session | 47343 | 90866 |

分别仅调用一次上文已记录的原生 `--resume --execute-authorized` 精确命令，没有 runner 级自动重启；两者输出 `resumed_existing_checkpoint_no_output_edits`，保留 108 / 78 条证据并继续 running/analyzing/round 1。冻结源码、harness、根依赖和原失败记录不变。本执行的新用量和自然终态单独保留，不能把“已启动”当作研究或内容验收完成。

### 07:17Z 队列及新增技术失败

独立正式选择/绑定只读测试再次 1/1 通过：

| 当前批次 | 正式 phase 2（passed / rejected / uncertain） | 技术失败隔离 | 待 phase 2 |
|---|---|---:|---:|
| R9，07:17:38Z | 195（104 / 74 / 17） | 18 | 477 |
| R10，07:17:39Z（仅只读） | 561（369 / 182 / 10） | 78 | 798 |
| R11，07:17:41Z | 277（186 / 82 / 9） | 41 | 285 |

三者仍 running/analyzing/revision 1/round 1；正文分析和 phase 1 待办为 0，Evaluation/Snapshot 为 0。这是当时已批准轮次队列，不是整项研究百分比。

R9 新执行第 2/3 项首答与一次修复均返回非原样 quote snippet，3 个 citation units 按 `INVALID_MODEL_OUTPUT/check_failed` 隔离。R11 第 3/4 项为非原样 fragment；第 5/6 项为 field coverage 后修复仍超过 quoteSnippets 数量上限；第 11/12 项为 quoteSnippets 超限后修复仍有无效 applicability 锚点，共 9 个 citation units 隔离。各对回执均 HTTP 200 / finish stop，实际 response content SHA 与持久化诊断一致、raw bytes SHA 与 receipt 一致；没有删改或把它们算成语义通过。

| 批次 / 请求对 | batchFingerprint | 首答 / 修复 content SHA-256 |
|---|---|---|
| R9 / 2–3 | `19a5abb54d224e404472d813f20adf3ed6dd22ccf0f38c99599b321d48e616a6` | `ec22511fb78035d247b62591946a414002b548ff18626a171320c996497568b3` / `51531b7021bfe0270b4f2e1e288d54e72f0623d23a2c621112078db0879e58f6` |
| R11 / 3–4 | `a074bc6df9d8a6803947350bda0d3f0e96beb8a81f6ab9f3ab6d91cc19cdad5e` | `73d4e62ecdac17470c38ce0e120e1ec987558b78dd38e6f25e41046fff24c8f3` / `1953c01fd43af0f1dba8da22f63cbaef4b0021a2a8d652fac80f21896d17171a` |
| R11 / 5–6 | `df56d2ee8b58483223b2aa582cbbb6b957a162f5631fa1d4e3c9c2243cad7d2a` | `055d37eb48b94c552e0c4ed7820b22dade74818fb75c7582cae20b2de7f676c1` / `9a243923b3c38668406b53061f41bcc1c156c0da1eb814d66df7525539f0fa43` |
| R11 / 11–12 | `4d7a25ecb75f66dd3e6c5ac92937689771924f9d74d84845790c4dbe7b3280c2` | `d57c1bfc3c8cdd54323cee56f23bca2bdb11cf2495998ef80cda9d8e3df1cf5f` / `f3a55ef74fca622772d1ed03fec9d916abe985b1585d1ac9e71a1e4fa8945043` |

正式引擎继续其余单元，未通过追加隐式重试、扩大 schema 上限或编辑冻结提示词处理这些失败。截至 07:15:52Z 的独立回执小计，R9 已完成 12 项（112,762 已知 tokens）、R11 已完成 10 项（100,129 已知 tokens），均 HTTP 200、无 transport_failed；各另有 1 项在途。耗费仅是本新执行当时已知小计，费用未定价，不解释为零。
