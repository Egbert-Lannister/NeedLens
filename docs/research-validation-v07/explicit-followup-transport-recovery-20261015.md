# Fresh R2：显式后续 transport 续跑协议

日期：2026-10-15。此记录是恢复工具的工程验证，不是研究效果或 v0.7 总验收通过。

## 范围

新增 `scripts/fresh-matrix-failure-followup-v07.mjs`，协议为
`fresh_r2_v3_explicit_followup_transport_failure_continuation_v1`。
它只接受固定 Fresh R2 四例、engine 3、已审第二次或本协议后续执行的自然网络失败。
第一次和第二次恢复脚本保持原字节：

- 首次 helper SHA：`ad138cc8ab104493ff531a3b8bf9ed87eb6a282bbf3ca8aae2db7d64e9b51fd8`。
- 第二次 helper SHA：`a15050a48aec66cf8e0c5c8a84e258f0ff126d660570d98516924151764d6374`。

每次都必须重新完成：显式命名失败 execution 和 terminal SHA → 只读 inspect → 使用 checkpoint SHA prepare → 审核备份、review SHA 和 helper → 明确授权 resume 一次。没有定时器、整次运行重启循环、隐式父执行选择、源重置或自动接管锁。

## 约束与账本

- 保留固定 owner、产品问题、人群、中英市场、模型、公共来源访问边界及冻结源码/依赖；不修改原生研究实现。
- 失败必须是自然 exit 1 / signal null、`failed_not_accepted`、`analyzing`、`Connection error.`；不得有评估、确认快照或产物。
- 末三次模型调用必须都是无响应的 transport failure，且请求体 SHA 完全一致、目标为 sytokens.cn、请求模型为 gpt-6-luna。内容校验、schema、evaluating 阶段和不明中断不能借本协议恢复。
- 只读校验单用户/单项目/单 Run、已批准计划、版本 1、轮次 1、释放或过期租约、所有旧 PID 已结束、SQLite quick_check、无 WAL/SHM/journal、DB 与闭合 metrics SHA 一致。
- 新账本按“直接父执行 → 第一续跑 → 初始失败”记录 execution、协议、深度、terminal SHA、review SHA；深度逐级递减、根记录固定、名称无环，另保存 ancestry SHA。
- 逐层核对所有旧执行文件、原始收据、commands/steps、release lock、review、冻结 helper 和祖先清单；不擦除失败或伪造早期完成。
- 新 worker 只有 13 处可审计的机械替换；正式 `controlResearch(run.id, "resume", {})`、原生 while loop、每请求最多两次重试和原有超时均保留。
- 准备时独立备份 DB，resume 使用一次性 claim 和锁。失败后不自动删除残锁或重复 claim。
- 终态读器支持新协议，费用/调用账按 execution 分离。语义复核递归追溯原始公共收据，用 execution + request number 关联，HTTP 200 或进程完成不视作研究验收。

## 已执行验证

以下均离线工程测试，不把合成测试材料作为真实研究证据：

1. `fresh-matrix-terminal-summary-v07.test.mjs`：21/21，通过第三/第四层祖先链、循环拒绝、元数据/历史文件篡改、原始公共材料回溯和跨 execution 收据去重。
2. 首次/第二次/后续恢复、late-response、semantic review、现有 experiment parent 和 synthetic full semantic 兼容组合：66/66。其中新增 followup helper 为 7/7。
3. 新 helper 的机械 worker 与原冻结 worker 逐段比较，原生推进循环不变。

实际 sparse 第二次失败仅做了只读完整检查，未 prepare、未复制 DB、未 resume、未请求模型：

| 项目 | 值 |
|---|---|
| execution | `resume-failure-2026-10-15T07-18-59-673Z-c7cec2e0` |
| terminal SHA | `11752ef93f4b7e9f62ad9ca630966d5a0a6cc6879334c6d718929ea4a555cf09` |
| checkpoint SHA | `3e2ac88d33b08a7db6128d42d410bdc775b39d48770121d6f269f47eb51ff673` |
| DB SHA | `98ec1d241fbd95f085d43fb089498b5ee4c47b7a3929ff79baa916ca37cb6dfe` |
| ancestry SHA | `1b28263f8e94be918ea800a7a5f2092825c0954717783baef8113ca1f8210f14` |
| 保留的内容 | 61 tasks、93 evidence、287 claims |
| 副作用 | 0 DB writes、0 network calls |

## 后续执行边界

主代理独立审核后才能针对相应 closed checkpoint prepare/resume；任何祖先、数据库、进程或依赖变更都会使旧 pin 失效。
本补丁未扩展实验结果验收的 parent 合同：现有 schema 1/2/3 原样保留，第三层及后续研究不能冒用第二层实验 parent。该实验入口需要另行明确扩展并测试，不能靠终态进程成功绕过。

## 08:40 UTC：主代理复核后完成四例本地准备

主代理独立审阅新 helper、完整 lineage，并独立运行 followup/chain/terminal 33/33 通过后，授权本次依次 prepare。上面的“仅只读”描述保留为此前阶段；本节是后续状态。

准备操作于 08:28:49–08:40:49 UTC 完成，进程 exit 0。每例先单独只读 inspect，再以明确 checkpoint SHA prepare，并复核原 DB SHA 未变、备份 SHA 一致以及所有 harness 文件。只生成新备份/review/harness，没有修改研究 DB，没有读取网关凭证、调用网络或发起 resume。后续执行由主代理另行审核并启动。

公共路径前缀：
`WORKSPACE/Need2Code/prisma/backups/verification/bench-v07/fresh-comparison-20261004-r2/`

四例均为 continuationDepth 3，21 个 harness 文件、13 处机械替换；worker SHA 均为
`2adc51ea7ff1c78df82223f3db0342fbbd69d1bb3dec39a7b31730b84d54a334`，
followup helper SHA 均为
`233a751118ce4846254f7be3a883b983deff65326518c34d6eaaa9396c205047`。

### sparse

- 父执行：`resume-failure-2026-10-15T07-18-59-673Z-c7cec2e0`。
- Review：`sparse-engine3/failure-reviews/recovery-2026-10-15T08-32-26-701Z-bb84004e/review.json`。
- Review SHA：`c62be3d028ceb5d5baec56cce62cf8d48a0fb68bc63474c0681238de404bebbe`。
- Terminal SHA：`11752ef93f4b7e9f62ad9ca630966d5a0a6cc6879334c6d718929ea4a555cf09`。
- Checkpoint SHA：`3e2ac88d33b08a7db6128d42d410bdc775b39d48770121d6f269f47eb51ff673`。
- 原 DB = 备份 SHA：`98ec1d241fbd95f085d43fb089498b5ee4c47b7a3929ff79baa916ca37cb6dfe`。

### consumer

- 父执行：`resume-failure-2026-10-15T07-19-04-319Z-4a877e67`。
- Review：`consumer-engine3/failure-reviews/recovery-2026-10-15T08-33-52-220Z-9d6b7c6f/review.json`。
- Review SHA：`fdce1a1eb3bb1927653953fe0344d7de4bd85b0cf58bc702c087fbb6a9d3f3c9`。
- Terminal SHA：`f8145f21bfbdd25c655a10720e6b32adb8fa087cf7f56c8ec478d571dbea6ddb`。
- Checkpoint SHA：`324ea0e2a2702ce853cc52e0d131e963af688e39d519af3819481405f9644e9e`。
- 原 DB = 备份 SHA：`be574bcd4227ebc58f5e8d7d45d9892f0a67250237753fc1c21b0472bb438d26`。

### developer

- 父执行：`resume-failure-2026-10-15T07-18-54-044Z-fa72e246`。
- Review：`developer-engine3/failure-reviews/recovery-2026-10-15T08-37-45-963Z-e799a2c2/review.json`。
- Review SHA：`6e07f3226614c8bfbcb5765005cfe9cd7a56ed9026de722ccc4a1013dfbd284b`。
- Terminal SHA：`464405221620abbf995a2406a93e8e68fe6a88c418f8239278b0e2b4bce2510d`。
- Checkpoint SHA：`832e635dcec111ad1dca39769ed6a6d7e2b45e2e460f036ae05870d52174bd66`。
- 原 DB = 备份 SHA：`146a6a7ef8ee0f24db8a8b3ea1c89272c82c601d17f426a96f5fe8c625075694`。

### specific

- 父执行：`resume-failure-2026-10-15T07-19-22-698Z-91ff2df0`。
- Review：`specific-engine3/failure-reviews/recovery-2026-10-15T08-40-16-488Z-98443abb/review.json`。
- Review SHA：`35368fae0d88238384ff0e86cf4ba7a8c9a3191f9da7b5cea99b52cc6508f481`。
- Terminal SHA：`ffa5702fa75f324b60472ef4fadf694e2e8e3b618c2a200c513ec2927ab5cb9a`。
- Checkpoint SHA：`832e813340d904aafb3c5955072e174b031b95e756286caf689ebb4d31708271`。
- 原 DB = 备份 SHA：`d18e00a2e5e530075bfdec9019f8dfde06a509089b49048e42c1a8417cf64d01`。
