# R12 市场引用依赖修复与后续验收入口

日期：2026-10-15。记录类别：工程诊断、正式代码修复及离线回放；**不是实际续跑成功或 v0.7 内容验收通过**。

## 原始失败与原因边界

父代为 `current-production-20261015-r12/sparse-engine3/2026-10-15T08-52-09-880Z-6ec7f0ef`。08:55:09 自然失败，2 个真实请求；没有改写父代文件或数据库。

- 第一次输出的 5 条 nextActions 长度为 345、345、338、276、336 个 UTF-16 单元，未复发 R11 的 480 长度失败。
- 失败项是 `markets[1].refs` 中的 `q41`。它属于英文市场的 App Store 产品说明 `Stock Control Inventory`，不是真实摊主陈述，也不是反证。引用内容涉及库存、储存位置、短缺提醒及 CSV。
- `q41` 在 `allowedContextRefsByMarket.m1` 中；有 `h0_ctx_22`、`h1_ctx_21` 两个已登记背景句柄，但原模型没有选用它们。故失败为 **MARKET_SELECTED**，不是跨市场/角色权限错误。
- 原市场摘要没有显式出现 q41 文本，因此旧代码只注册引用数组的修复，不注册依赖该数组的自然语言摘要。真实第二次回复是 `{"action":"decline"}`，不是成功补丁。
- 回执未解释拒绝原因，不能断言模型内部原因。能由代码确认的是：修复协议不允许模型重新判断并重述整段依赖摘要，只能改引用数组。若模型认为这样的改动会导致保留的摘要无法充分支持，它只能拒绝。改成“自动删除 q41”或“自动替换为其他合法引用”都不是合格修复。

R12 首次请求 SHA256 为 `25109bea21ab25cf45a9fbcf447bbdd9e926f4bf3dbbdc891c2842af169ca92a`；与 R11 最后一次评估请求完全一致。

| 原始文件 | SHA256 |
| --- | --- |
| calls/000001.response.raw.json | `31d886711187d611fd67db848a980ff4e32d2cd146eeee171aa71be432c3fb52` |
| calls/000002.response.raw.json | `c6f8113f6e51a2d6ba16ba67c3d5f57703e1480fc4f18b696835f2d4be5db5ec` |
| run.json | `562806d2327b0b27357a0facf33b5559a2e6a27c4a84cb041b3a83144fcf5359` |
| database-ResearchClaimV3.json | `6593cacd9e3d3d855b44d9ee921ded2d83569fadc71558884406e7fb382ed39f` |

## 正式 Agent 修改

`evaluation.ts` 对市场引用修复显式启用依赖摘要注册；`model-field-repair.ts` 仅在已有服务端可信 `MARKET_SELECTED` 诊断、完整候选扫描和唯一市场身份同时成立时，注册该市场现有 `summary` 字符串与 `refs` 数组。没有从模型提供的路径创建字段。

审计策略为 `registered-market-dependency-v4`，保存 `marketDependencies`，明确摘要可因引用依赖重评，而不是伪造摘要本身存在字符串/长度错误。

修复仍遵守：

- 仅一次局部修复；没有额外自动重试或全文重新生成。
- 不改变任何 finding、原始证据、角色、假设/市场身份、其他市场、总体判断或未登记正文。
- 每个原本有效的市场引用必须按原顺序保留；只允许处理失败引用。不能删掉已选反证来过检。
- 可用引用仍取“该市场许可 ∩ 已被 finding 选择”的完整交集。许可不是必须采用的事实。
- 模型必须重读原片段与选中角色，重新写出最终引用真正支持的市场摘要；不支持的实质论断应明确降为限制/未知，不能悄悄删除论点或机械替换别名。
- 最终摘要只可引用补丁最终 refs；背景不能证明需求、行为或支付。全文合并后重新执行原有形状、范围、角色、选择、叙述及技术失败门禁。
- 缺少上述条件、需要更改其他 finding 或会丢失决定性反证时仍应 decline。

未改调用超时、模型、费用上限、依赖、数据库结构或历史审核缓存；未给 q41 自动补选句柄。原有 76 个技术审核失败仍保留，不成为语义通过。

## 离线验证

新 `evaluation-market-dependency-replay.test.ts` 使用封存的真实请求、回复、计划、311 条 claim row、审核记录、原文及 gap 顺序，通过当前完整 `evaluateResearch` 回放；所有输入均逐文件校验 SHA256。未制造 phase-one/phase-two 通过记录，未调用模型、写库或修改冻结结果。

- 原 decline 仍失败，仍只有两个调用。
- 仅测试中显式给出配对摘要和 refs，可通过完整合并校验；除这两个字段外整个原 draft hash-by-value 保持不变。
- q41 未选择引用、摘要再次引用未选 q41、漏掉配对字段、超长、额外修改 finding、删除有效引用都被拒绝。
- 同时回归 R11 原超长补丁拒绝、R6 旧窄范围修复，以及纯合同的重新排序市场、重复市场、伪造诊断、缺失扫描/字符串等边界。

首批 5 文件 61/61 通过；`tsc --noEmit --incremental false` 通过。整套 research 初跑 1317 通过、44 跳过，唯一失败为原冻结 R6 回放受并发负载影响超过原有 5000ms 测试超时（6.084s）；没有断言失败，未放宽超时。以 `--maxWorkers=2` 完整复跑：75 个文件通过、7 个跳过，**1318 通过 / 44 跳过 / 0 失败**。

root 独立完整回归报告为 **1461 通过 / 51 跳过 / 0 失败**，记录 `root-regression-r13-1792055483631`，并独立通过 tsc。冻结候选 src 摘要为 `92994945184a7f93dc7ab8163e375ebcb0ecd1794b0b22e1da1477a7c29c6af7`。

测试中的手写补丁只是工程边界测试，不会写入报告，不能当作真实模型修复效果或人工验收。

## 安全新批次与独立语义复核

现有 `prepare-failed-r11-sparse-continuation-v07.mjs` 的父代、失败终态和目标 R12 均固定，不能再用它覆盖 R12。后续必须建立明确 R12→新批次合同，先核对父代自然失败、两次真实调用、已释放且死亡的执行器、无数据库 sidecar/租约、独立备份及全部历史 hash。以 `COPYFILE_EXCL` 建立新子库，并冻结经审查的新源码；只对子库调用正式 `resume/advance`。不得把 R12 改成暂停/成功，不得把历史 orphan running AgentStep 补造成成功。

只有子运行真实自然完成之后，才进入独立内容验收：

1. 核对 `completed`、exit 0、signal null、释放锁和死亡进程；固定 manifest、packet、源码、原调用回执与结果。若再失败，保存真实失败；不能用回放测试补丁替代。
2. `current-production-full-semantic-v07.mjs` 可接 `current-production-YYYYMMDD-rN` 的显式批次及 packet/manifest hash。它不枚举 `continuationProtocol`，故 R12 或后续同型续跑不需仅因协议名而放宽入口；失败/运行中父代不能通过。
3. 使用该脚本的 `--inspect`、`--prepare`、`--check`，完整选择所有 review units，再在已授权的固定公开案例范围内调用 `--run --execute-authorized`；续跑用同 manifest 的 `--resume`，不自动重发未知在途请求。不得用部分 unit 结果冒称完整验收。
4. 完整入口验证本次执行的全部原始请求/完成回执、固定报告、全部材料及含 AI 附录的分片。它调用 `current-agent-semantic-review-v07.mjs` 的来源边界，但**不独立遍历 R11→R12→子批次的全部祖先调用**；祖先证明仍由明确 continuation 合同及冻结记录单独保留。未知历史请求不能假定成功。
5. 独立模型复核是模型自评覆盖，不是人工认可；仍记录 `qualityAcceptance:false`、`humanReview:not_performed`、`crossUnitSynthesis:not_performed`。工程复核需逐项回到原片段核实问题是否成立、检查跨分片的决定性反证及中英市场差异；用户抽查另记，不混称人工验收。

若发现可复现的原文解释问题，使用 `correction-phase2-acceptance-v07.mjs`，而不是固定旧 R5 的 `correction-revision-acceptance-v07.mjs`。先登记自然完成父代的 batch/execution/source/manifest/database/executionTree/baseRevision/baseSnapshot，再保存已核对原文的纠错清单，来源标 `engineering_ai_review_not_user_testimony`。在新独立副本执行正式 draft/apply、幂等再 apply、advance；新 revision 及新确认不覆盖原 snapshot。其 phase2 审计必须通过且技术失败只计受限状态，新 revision 完成后再次做独立完整语义复核。

这条纠错路径仍要求 schema、migrations、package/lock、安装依赖与父代一致。若随后需要依赖/迁移升级，应建立新迁移合同，不能删掉原 hash 检查。

## R13 准备工具结果

新增 `scripts/prepare-failed-r12-sparse-continuation-v07.mjs` 与独立测试/说明。Node 合同测试 7/7 通过；实际 `--inspect` 已成功核验固定 R12、独立字节备份、两个完整原调用、自然失败、死亡执行器、旧 R11 保护行与完整祖先链。输出 `networkCalls:0`、`databaseWrites:0`。此工具作者没有执行真实 prepare 或 resume；由 root 独审后运行，真实模型结果另记。
