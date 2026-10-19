# R5 specific 失败、正式暂停与单案例公开库存审计

记录：2026-10-04 17:54 UTC。范围仅 `current-production-20261004-r5/specific-engine3`，题目为 Postman／Bruno／Insomnia 的选择迁移原因及成本。未读取 consumer / developer 的运行目录或数据库，未停止其他案例。

## 已确认失败与不可变 pins

- Source：`5d1e942f667aad0a2821fe365dc4cdd66669adf7aaf737c25d3abbbe0ea0c903`。
- Manifest SHA-256：`e67d7d1808f56a1dbbf97f6bbbc8f106df4d5a34c94dd1f700e16ddc9ce65efe`。
- Identity SHA-256：`966dd51b1801b0db23f7c7591c928eb31ed8ac7650ee2de087748f0b76125873`。
- Run：`cmutnfwuj0003hvy0uo8ibigv`；Project：`cmutnfvgz0001hvy079hkh04q`；owner：`benchmark-v07-isolated-owner`。
- Latest execution：`2026-10-04T16-15-27-394Z-bd12b562`，自然退出 `1`、signal `null`，关闭时间 `2026-10-04T17:38:26.902Z`。
- Latest execution tree：`a13fb87823a6a1fc804ae3ff96080fbdf43d0b735c36efaefc734ee023c46f93`。
- Latest metrics：`40710efe463311df727e273b397bfa41c67ff281410241b71fa8a7ebd23346b5`。
- Latest run：`74e97b4019c089c7ad1d13f663f17da0670da077c43da2ba7ab2fd475f45372d`。
- Latest process result：`ba05ed226b82567573e0e2b6c44b732f53a45b63bdf03c0ba7344bc1f3d5591a`。
- 暂停前 DB：`c16cb71903eae6eb76123ee25ba3c4ea02ae57a92a0b4747f1a947154d87a715`。

Run 实际状态是 `failed / evaluating`，revision / planVersion 均为 `1`、无租约。108 evidence、560 claim、84 task、45 collection checkpoint，尚无 ResearchEvaluation / ResearchSnapshot。550 个 claim 保存 semanticReview，共 690 条语义审查引用记录，而原始引用记录有 705 条；不能将“690 已完成”表述为全部原始引用已通过。

本执行 110 个物理请求均有结束记录；最后一项 `000110` 是 evaluation 请求，HTTP 200、网关报告 `gpt-6-luna`，但返回 JSON 只有顶层 `findings`。正式校验报告 12 项结构问题，并因不满足登记字段修复条件而停止。原始响应和错误未改写：

| 对象 | SHA-256 |
|---|---|
| 最后 request | `aa55556788e8b4ff7194653b601f9c10b7b5336985b7d01b9fa620bca3e5a21f` |
| 最后 raw response | `e21e8e16416b2c8df0351653f18b9554228cea58ae2eb14eb3b7f57825b3e3b3` |
| response 中模型 content | `a81a3ec37485c08df66fb962ccd3d2f8e72d0218c4dee812ba546922cf002ed4` |
| 最后 finished 元数据 | `86ea420d2799e9f1d83531abd714a4946990cade505dbe8db8ab8f3b1f9e8643` |
| failed step 460 原完整行 | `d5c3ccd58e473e9ec0cef51bc796427f5fc549082d7b3cb3a9f0ff30cc0e6fea` |
| failed step 460 error | `2c4644464972f571948c3aeb6ea57b3a811d5b9fd90540238c6fc1b87ac0f3f9` |

历史进程在暂停前后只读核查时均已死亡；PID 复用会保守阻止审计或克隆。

| Execution | owner / child PID | 历史分类 |
|---|---|---|
| `2026-10-04T11-07-48-246Z-ce3baa0c` | 32048 / 45956 | unknown_interrupted；119 started，1 无 finished |
| `2026-10-04T13-49-08-908Z-dc6398f4` | 38480 / 29828 | unknown_interrupted；35 started，1 无 finished |
| `2026-10-04T14-51-52-271Z-e85b54a3` | 39952 / 8636 | unknown_interrupted；64 started，1 无 finished |
| `2026-10-04T16-15-27-394Z-bd12b562` | 33124 / 4864 | failed_not_accepted；110 started，0 无 finished |

前三次中断请求的结果、使用量和费用仍不能补造；旧目录保留。

## 正式暂停及独立复核

暂停前审计文件：`r5-specific-failure-prepause-20261004.json`，SHA-256 `669e5e7d83a433df6a177ca266d75abc90ae34bb97156b575633c3077b190b82`。记录 8 个 PID、4 个执行目录摘要、3 条遗留 running step 的元数据及原行摘要、失败步骤摘要、8 张研究表摘要、注册 GitHub 库存。不含 prompt 正文。

Root 已审阅并执行一次现有正式控制命令（仅留档，不要再次执行）：

```powershell
node scripts/pause-current-agent-r5.mjs --pause --execute-authorized --batch=current-production-20261004-r5 --cases=specific
```

- Control：`pause-2026-10-04T17-50-18-234Z-e7c4cc20`，暂停时间 `2026-10-04T17:50:21.570Z`，exit `0`、signal `null`。
- Audit：`operator-controls/pause-2026-10-04T17-50-18-234Z-e7c4cc20/specific/result.json`。
- Audit SHA-256：`d57adc3b3f7ee183f5499e5f80f9ca0791684199125fb2f8d197b742f608dfc2`。
- 暂停后 DB SHA-256：`8c61a2e9addb42cb917624533c6b6f93683334798ec76e5a9f3f0630d7a350bc`。
- 只读复核文件：`r5-specific-formal-pause-20261004.json`，SHA-256 `571904f71b34ab42ee5b6513b27ac777d1eaf8fbef74f489b5a5d2c412bd07bc`。

复核证明：8 张研究内容表、4 个执行历史树、failed step 460 原始行和 error 全部不变，Run 为 `paused / evaluating`，无租约，无 running step。遗留 step 252 / 286 / 349 依正式 API 从 `running` 变为 `interrupted`，错误为 `Paused by user`，仅 status / error / completedAt / updatedAt 四字段改变。在内存中复原这四字段后，完整行 SHA 精确匹配暂停前封存值，其余字段（包括 input / output）不变。数据库没有通过 raw SQL 修改，复核自身无 DB 写入或网络调用。

## 现有 helper 是否可复用

`pause-current-agent-r5.*` 和 `prepare-failed-current-agent-continuation-v07.mjs` 均能只选择 specific，不遍历或要求其他 arm 停止，因此保留原文件不改动。

限制必须说明：

- 旧暂停入口未内建 latest execution、预期 DB hash、进程死亡或 `failed` 状态 pins；此次由执行前独立审计及 root 重查补足。它允许 completed / cancelled 作为终态结果，因此不能只凭 exit 0 判断实际暂停。
- 旧配置没有 `envDir:false`。启动器传给 child 的是操作系统环境白名单，worker 另检查凭证环境变量并禁止 fetch；本次实际网络 `0`。不能将它描述成与新 R7 工具完全相同的隔离实现。
- 旧暂停器只断言失败步骤和 error 不变，不断言所有研究表不变；此次通过独立前后摘要补充验证。3 个 running orphan 的中断是预期控制变更，不能宣称所有 AgentStep 均逐字节不变。
- 旧 failed-prepare 已校验显式单案例／失败执行／源码／manifest／暂停前后 DB／audit 哈希、历史 executor 关闭及 byte clone，拒绝覆盖，但其 audit 校验不强制 failed step 数量、非空幂等键或完整表摘要；此次额外只读审计已核实这些项。
- 不使用 `prepare-current-agent-continuation-v07.mjs` 的通用 prepare 入口，该入口要求全部父 arm 停止；仅复用其只读检查函数。

## GitHub 前置缺口与最小新增审计工具

当前 specific GitHub 库存为 60 条材料、17 个仓库，库存 SHA-256 `20a0dae30ccaa202b15a1fe950941db4615eb597a3a7bd9e9b66643f791ebe4a`；与继承 R4 的 specific 库存完全一致。但旧 R4 audit 的 batch/source 不匹配 R5，不能直接用于 R5 failed-prepare，更不能重标为 R5。

因此仅新增：

- `scripts/audit-current-agent-r5-specific-github-public.mjs`
- `scripts/audit-current-agent-r5-specific-github-public.test.mjs`

工具固定 R5/source/run/project/manifest/identity/失败 execution tree/失败步骤及库存哈希。在线模式另要求实际正式暂停 audit 与 post-DB hash。仅对这 17 个既有仓库顺序执行匿名 `GET https://api.github.com/repos/{owner}/{repo}`：不读取 `.env`、Key 或 Token，headers 不含 Authorization / Cookie，credentials=omit，不访问 issue / comment / search / model endpoint；禁止重定向，单次 15 秒、body 最多 2 MiB，无自动重试。401 / 403 / 429 后不再发起剩余请求；失败或受限仍有明确记录，不切换认证方式。

仅确认精确仓库身份且 public 的响应才逐字节保存；不公开／错误／重定向正文不落盘。在线前后只读重新核查同一 DB 和完整历史，若被改变则拒绝生成可用 audit。新审计源为本轮真实 HTTP 响应，而非 R4 记录。

离线结果：`9 passed`，覆盖授权／pins／匿名请求／范围／重定向／私人资料／大小／限流／无重试，并用完全合成 HTTP 响应验证新 audit 可被未改动的 failed-continuation 校验器接受。合成通过不是 17 源真实通过。正式 paused-inspect 已通过；本子任务未执行在线审计，root 已单独执行下述真实审计。

只读复查命令：

```powershell
node scripts/audit-current-agent-r5-specific-github-public.mjs --inspect --pause-audit=operator-controls/pause-2026-10-04T17-50-18-234Z-e7c4cc20/specific/result.json --expected-pause-audit-sha256=d57adc3b3f7ee183f5499e5f80f9ca0791684199125fb2f8d197b742f608dfc2 --expected-database-sha256=8c61a2e9addb42cb917624533c6b6f93683334798ec76e5a9f3f0630d7a350bc
```

Root 已在去凭证／代理环境中执行以下匿名 metadata 审计，进程自然 exit 0。命令仅留档，不要重复执行或覆盖原 output：

```powershell
node scripts/audit-current-agent-r5-specific-github-public.mjs --audit-public-visibility --execute-authorized --batch=current-production-20261004-r5 --case=specific --execution=2026-10-04T16-15-27-394Z-bd12b562 --output=specific-public-visibility-20261004-r1 --pause-audit=operator-controls/pause-2026-10-04T17-50-18-234Z-e7c4cc20/specific/result.json --expected-pause-audit-sha256=d57adc3b3f7ee183f5499e5f80f9ca0791684199125fb2f8d197b742f608dfc2 --expected-database-sha256=8c61a2e9addb42cb917624533c6b6f93683334798ec76e5a9f3f0630d7a350bc
```

真实审计及独立只读复核：

- 时窗：`2026-10-04T17:53:16.081Z` 至 `2026-10-04T17:53:29.254Z`。
- Audit（相对 bench）：`current-production-20261004-r5/operator-audits/specific-public-visibility-20261004-r1/audit.json`。
- Audit SHA-256：`2bd290adcff6bd7a0c196fd589018197560a8e0dfcbc2455661ec6006fef9fa8`。
- 17 / 17 仓库身份与 public 状态确认；60 条已有证据全部覆盖，0 private、0 unverified。
- 17 份真实原始 metadata 响应均保存并逐一通过 SHA、字节数、仓库 ID / full_name / URL / visibility 校验。不是仅依据进程 exit 0 判断通过。
- 未改动的 `verifyGithubVisibilityAudit` 使用当前 specific 库存接受该审计，保留每个仓库真实 checkedAt；DB hash 仍是 `8c61a2e9...`，无 DB 写入。
- 审计 request 内 helper SHA-256 与当前文件一致：`9dd07e2f8160518aab1b07227d8abc557c431e24e4ab31b4887c08cad8f7a4fc`。
- 独立只读复核文件：`r5-specific-github-verification-20261004.json`；完整列出 17 个 raw 文件及实际 SHA。复核自身网络调用为 `0`。

这只证明审计时公开 metadata 可达，不证明 GitHub 评论深采能力、历史永久公开、材料语义准确或需求研究通过。

克隆参数模板：仅新修复源码和新 batch 尚待 root 确认，正式暂停及 GitHub audit pins 已填实际值。任何缺口不得用占位或旧审计绕过：

```powershell
node scripts/prepare-failed-current-agent-continuation-v07.mjs --prepare-failed-continuation --prepare-authorized --parent=current-production-20261004-r5 --batch=REVIEWED_NEW_BATCH --case=specific --execution=2026-10-04T16-15-27-394Z-bd12b562 --expected-parent-source-sha256=5d1e942f667aad0a2821fe365dc4cdd66669adf7aaf737c25d3abbbe0ea0c903 --expected-parent-manifest-sha256=e67d7d1808f56a1dbbf97f6bbbc8f106df4d5a34c94dd1f700e16ddc9ce65efe --expected-source-sha256=REVIEWED_REPAIRED_SOURCE_SHA256 --expected-failure-code=RESEARCH_STAGE_FAILED --pause-audit=operator-controls/pause-2026-10-04T17-50-18-234Z-e7c4cc20/specific/result.json --expected-pause-audit-sha256=d57adc3b3f7ee183f5499e5f80f9ca0791684199125fb2f8d197b742f608dfc2 --expected-before-pause-db-sha256=c16cb71903eae6eb76123ee25ba3c4ea02ae57a92a0b4747f1a947154d87a715 --github-visibility-audit=current-production-20261004-r5/operator-audits/specific-public-visibility-20261004-r1/audit.json --expected-github-visibility-audit-sha256=2bd290adcff6bd7a0c196fd589018197560a8e0dfcbc2455661ec6006fef9fa8
```

没有执行 clone、模型续跑或改写旧研究内容。所有阶段均不是质量验收通过或公平三引擎对照。
