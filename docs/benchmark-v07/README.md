# v0.7 三引擎真实效果对照

2026-10-04 最新生产进展：[正式 Agent 修复与新案例实跑](production-agent-acceptance-20261004.md)。已修复跨产品论断合并、聚合源误作直接反馈、上游截断标记及长反证查询扩写；1050 项工程回归、生产构建通过。定位缺陷的 r2 四例通过正式暂停接口封存，新源码 r3 四例从新隔离库开始真实研究。此处仍未宣称终态或语义验收通过，下方旧记录按其日期保留。

2026-10-04 最新：[实际效果摘要／纠错展示稿](gateway-luna-effects-20261004.md)已可查看。自动重试真实恢复两次超时；固定消费案例六分片与汇总完成，旧报告仍为需要修订。展示稿明确披露引用错误、角色修复和最后的本地 AI 整理；没有把原模型失败改成通过。13 次调用、428,116 已知 tokens、3 次用量未知，费用未知；不是四案例三引擎验收通过。

2026-10-04：[sytokens.cn / gpt-6-luna 续验](gateway-luna-acceptance-20261004.md)已确认模型列表和最小调用可用。用户明确授权本次研究包外发后，正式请求在 5 分钟达到本地超时，无可验收响应，不自动重试；用量和费用未知。本地补修地域格式导致的假空结果，主回归 939 passed / 51 skipped、类型检查与构建通过；工程结果和网关内容复核分开记录。

## 当前状态（2026-10-03）：续跑与内容质量复测

用户提供新网关后，隔离副本已继续真实调用；当前不是余额阻断。旧余额错误、模型失败及审核结果保留，不倒填为成功。完整时间线见 [新接口续跑](provider-change-20260929.md)，最新工程检查点见 [实施记录](../Need2Code_v0.7_Implementation_Record.md)。

- 原冻结三例 [终态汇总](probe-full-continuation-20261003-r1-summary.md)：consumer／specific 失败，sparse 保存不足证据／机会不确定报告；[独立内容复核](reviews-20261003/report-538a6cbc31e74d19dbd4461c.md)仍为 `needs_revision`，不是全部效果通过。
- developer 旧冻结[续跑终态](developer-model-continuation-20261003-r1-single-summary.md)已核验：第 2 轮分析被网关 HTTP 403 阻断，保存 2,457 审核单元、238 材料，无最终报告。新增 222 模型／25 来源调用，3,203,745 reported tokens，费用未知；不是质量通过。
- 固定原文投影[阶段终态](source-projection-replay-20261003-r1-summary.md)也已核验并关闭：首响应的 paymentRefs 绑定不合法，注册字段修复请求 HTTP 403；两次请求共 63,360 reported tokens，无合格评价或报告。最小网关诊断成功不证明完整请求可用，完整诊断重放仍待用户一次性授权。当前没有活动真实研究进程。
- consumer 的 v4 重审和第 8 轮研究已[独立终态核验通过](policy-transition-continuation-20261003-r1-summary.md)，连续两轮无有效信息增量后停止补采并保存报告。[独立内容审阅](reviews-20261003/report-855955d503d312700b0feb7f.md)为 `needs_revision`：核心问题 H2/H4 的分析覆盖、条件语气、同作者关系、直接回应及历史日期仍需修订。244/244 引文精确匹配不等于语义通过；固定语料草稿重评不覆盖原结果，也不等于完整新版 Agent 对照。
- 固定原 23 单元／17 原文的 v3/v4 同公共运行时复测已关闭，终态与引文检查通过；[独立盲审解盲](semantic-fidelity-v4-retest-20261003-r1-review-summary.md)两版均 20 pass／2 needs_revision／1 uncertain，未证明净提升。它是已知回归集，不是留出集或完整市场研究。
- 工作区已补来源窗口、未核验线索披露、审核自由解释输入隔离，以及同批准计划内的逐假设正文分析和来源身份／日期展示。最新主回归 933 项通过（51 项默认跳过），TypeScript／相关 lint／生产构建通过，阶段核验及报告导出离线测试 91/91。三项既有真实关闭材料的只读回放分别验证调度、披露和原文投影；没有执行新覆盖修复的真实效果复测。这些工程结果不代替语义验收，也未热换原冻结。

## 历史阶段：修复 r4 终态与接口变更续跑

修复 r4 的完整四例已结束：consumer/specific 为评价引用协议失败，developer/sparse 为新的 HTTP 402。该批 329 次模型、275 次工具调用，4,145,532 tokens，金额未知。见 [最终矩阵](repair-final-20260929-summary.md)及 [r4 诊断](repair-v3-20260929-r4-diagnostics.md)。下文“余额恢复”仅描述原版续跑阶段，不代表后续所有批次均未受余额限制。

用户随后授权新兼容接口续跑。只复制原失败隔离库，复用既有冻结与已完成检查点；原始矩阵和失败不覆盖。该批须标记 `provider_changed_continuation`，分别保存历史模型来源和新增调用，不作为同模型公平对照。新网关 `/models` 可达不代表真实研究或效果验收通过。

接口切换、传输兼容修复与实际恢复记录见 [新接口续跑](provider-change-20260929.md)。`provider-continuation-20260929-r5` 四例现已结束但均未通过：两例引用绑定失败、一例超时、一例缺少必填字段；新增 30 次模型调用 / 647,334 tokens。已有成功核验和正文块保持，见 [r5 终态](provider-continuation-20260929-r5-summary.md)。先前 r1–r4 的脚本传输失败仍保留，不用后续修复覆盖。

## 2026-09-29 余额恢复后的续跑

用户确认余额已补充后，使用同一 `deepseek/deepseek-chat`、Tavily 和已有访问资格继续剩余 11 个 arm；保留前一日已完成的消费产品固定工作流结果。续跑进度和最终状态以 [本次汇总](resume-20260929-summary.md)及对应 JSON 为准。执行已不再被余额阻断；旧批次的 HTTP 402 仍保留为历史事实，不改成成功。

本次原版续跑的 0.7 使用下方 r3 冻结源码，0.6 和固定工作流使用 `1008d3a`；未修改原冻结代码、切换模型或放松引用校验。12 个结果已全部结束（含前日结果）：3 份报告、9 个失败，三份报告的模型复核均为 `needs_major_revision`。两日结果存在公开来源变化和模型随机性差异，不能视作严格同一时间的受控实验。已生成报告另做 [盲化模型复核](reviews-20260929/)，不是人工验收。失败定位见 [旧引擎续跑诊断](resume-baselines-20260929-diagnostics.md)和 [0.7 续跑诊断](resume-v3-20260929-diagnostics.md)。

用户另行确认“本轮修复并重测”后，当前产品代码修复了模型结构边界、短引用绑定与评估协议，并新增工程回归。新冻结为 `v3-repair-freeze-20260929-r1`，四例真实执行批次为 `repair-v3-20260929-r1`（最多两个隔离 arm 并发）。见 [修复与重测记录](repair-20260929.md)。旧矩阵和所有失败保持不变，新批次的成功不能倒填旧批次。

修复第一批四例仍全部失败，随后阶段重放依次暴露了语义解释和评价接口问题，均保留在上述修复记录。`replay-semantic-20260929-r3` 完成 163 个引用单元的 AI 核验后，最终评价失败；[诊断与恢复材料](replay-semantic-20260929-r3-diagnostics.md)记录 22 个成功批次，不重跑它们来挑选结果。独立的 `audit-<id>` 包仅供论断分类复核，不是完整研究报告或端到端验收。

本目录将保存真实执行指标，不把单元测试、探针或模拟审批记为真实产品验证。源码对照固定在 `1008d3af2a14a1338d3f3d3520b52d7cf21f951f`，通过 `git archive` 导出到 gitignored 的 `prisma/backups/verification/bench-v07/baseline-1008d3a`，使用该提交 lockfile 单独 `npm ci`。不创建分支、不改 Git 状态、不共享当前应用的 provider 源码。

## 执行

```powershell
node scripts/benchmark-v07.mjs --prepare
node scripts/benchmark-v07.mjs --smoke
$env:WEB_SEARCH_PROVIDER='tavily'
node scripts/benchmark-v07.mjs --run --batch=acceptance-20260928
```

默认真实执行四案例 × 三引擎，共 12 个独立运行：消费收藏转行动、GitHub issue 去重分诊、Postman/Bruno/Insomnia 迁移、周末市集备货（稀缺证据）。可用 `--cases=developer --engines=3` 定点复测。每次运行独立 SQLite 和独立项目，不触碰实际业务项目。

Smoke 只核对原版本依赖、迁移、数据库隔离、真实模型配置以及控制器可导入，不调用模型调查，不属于效果通过。完整研究执行不设置固定费用、时长或轮次上限；各引擎自身单次调用和原有旧流程限制保持原样。用户中断后的部分结果不能记为完成。

同一批次传入相同目标、人群、中英文范围、模型环境和 API 资格。Secret 不写报告，仅保存配置项和凭证是否存在。测试用户没有业务库的私有密钥；本地浏览器也不复制真实用户 Cookie。如需测试其他账号配置，应在运行前明确提供同一套进程环境并检查 manifest。

包含 v3 的完整批次会先冻结当前 `src`、Prisma schema/迁移和 package/lock/tsconfig，安装独立依赖并记录源码摘要。该批次的 v3 不从随后仍在编辑的工作目录导入代码；不复制 `.env`、`.git`、实际数据库或浏览器配置。修复后须新建 batch，不能覆盖旧 arm 的失败结果。`developer-triad-r1` 使用原默认 DuckDuckGo，搜索受阻，与后续统一 Tavily 的正式矩阵不合并比较。

初始计划、澄清和结论处，harness 记录 `isolated_test_operator` 的测试审批；只允许继续隔离测量，不意味着用户认可结论或决定投入产品。旧流程没有初始计划确认能力，且有固定采集／评分限制；这些差异如实记录，不修改基线以“帮助”它通过。

## 指标与盲评

自动记录：原始材料数量、原文去重数量、独立上游、语言覆盖、引用 ID 存在性、原文片段匹配、状态轨迹、模拟人工操作次数、耗时、引擎可提供的 tokens 和费用。旧引擎无法提供等价 usage 时记为未知，绝不填零。

这些量不等于“有效信息”或“研究正确”。各运行的完整报告、引用、上下文和原文保留在 gitignored 隔离目录的 `blind-<opaque-id>.json`，文件本身不带引擎映射。需要另行逐项复核：

- 结论是否由引用支持，是否漏掉关键反证、误判人群或跨市场推断。
- 真正新增事实／独立支持／冲突与重复转载的区别。
- 问题回答程度、必须保留的未知和无依据付费推断。
- 关键引用的人审结果与模型复核分别署名，不能把模型复核冒充人工。

因此 harness 把完整执行标记为 `completed_pending_semantic_review`，所有语义质量字段在复核前保持 pending。失败 arm 保存 `failed_not_accepted` 和已完成进度，其余 arm 继续；不能用进程成功作为三方效果验收。

`smoke.json` 是三个引擎的隔离运行准备结果，真实模型配置均为 `deepseek/deepseek-chat`。`developer-triad-r1`、`developer-v3-r2` 是修复前试跑，分别保留搜索受阻与精确引用校验失败，不能作为效果通过。

`acceptance-tavily-20260928-r1` 已记录实际结果：1 个 legacy 消费案例完成待语义复核，3 个 arm 返回模型 HTTP 402 余额不足，1 个 arm 网络失败，2 个 v3 arm 因修复前冻结跳过，余下 5 个 arm 在得知余额不足后停止。明细保存在同名 JSON；任何跳过 arm 的测试进程正常结束都不是研究完成或验收通过。

历史快照与失败批次全部保留，不原地更新代码或哈希：

| 批次 | `src` SHA-256 | 边界 |
|---|---|---|
| `acceptance-tavily-20260928-r1` | `93849e1ca751d2c3c03791953249679e6cc6ab2af8fb5ea8f681c8fcd93d1e35` | 引用修复前；对应真实失败／跳过记录 |
| `v3-postfix-freeze-20260928` | `05404d5fdcaf436d3b022eafea924edb87cebb1c05fe8d599286d5dcbee37c55` | 引用修复后，后续安全与 UI 修复前 |
| `v3-final-freeze-20260928-r2` | `6a7a169e3874b5ecf91e0d2810862454cccac99cd43a38c0ed013d3a4fbb7570` | 撤权提交与 UI 修复后；仍早于每次模型调用前的授权 guard，不作为最终版本 |
| `v3-final-freeze-20260928-r3` | `6d3b2d69e2690d0a1c8453b8740e058c897e6729b4ea3c31f0454f0513d41644` | 原最终冻结：包含每次模型调用的授权 guard、信息增量修复及编辑保护；冻结当日未执行，2026-09-29 续跑结果见上方汇总 |
| `v3-repair-freeze-20260929-r1` | `34a5924d6ffc6a0c0764907dda92974d54c026bbf138529353229f77c22ec433` | 经用户确认修复后的独立冻结；短引用、结构诊断及紧凑评估协议，另批真实重测 |

这些批次的 lock SHA-256 均为 `199c84ee215f407402faf78a44d825ffc935476de33ae5d970537ce48f8f58bf`（CRLF 规范化为 LF）。更早的 `developer-triad-r1`、`developer-v3-r2` 和 `all-engine-smoke` 未冻结 v3 源码，manifest 未保存源码哈希，不能事后用当前哈希补称其执行版本。独立安装／冻结成功不等于研究验收通过。

恢复基准是 [r3 manifest](v3-final-freeze-20260928-r3.json)。以下命令可复现此冻结 v3（须使用新 batch，不覆盖旧失败）：

```powershell
$env:WEB_SEARCH_PROVIDER='tavily'
node scripts/benchmark-v07.mjs --run --engines=3 --batch=v3-final-real-r1 --snapshot=v3-final-freeze-20260928-r3
```

如需整组重新对照，省略 `--engines=3` 并使用新的 batch。最终比较须逐项核对 manifest 的模型、API 资格及输入一致；不自动充值、不更换模型、不使用 mock。当前没有完整三引擎效果通过结论。
