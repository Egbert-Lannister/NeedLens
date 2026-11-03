# 当前纠错／实验闭环与统一 revision 验收方案

2026-10-15，只读工程核对及独立合成诊断。正式源码固定为 `74ddf375e854fd3e874b90ffa226658fcf890ee059e2c8983f900605d615b1b8`。本记录不表示真实模型纠错或实验闭环已通过；未修改 `src`、正在运行的 runtime closure、研究数据库或旧验收合同。

## 已有正式入口与实际证据

正式 HTTP 入口为 `POST /api/projects/{projectId}/agent/runs/{runId}/insights`，不是验收脚本私自更新 Run：

- 纠错：`draftCorrections` 保存意见草稿，`applyCorrections` 调用 `createRevision`。正文不变，排除／恢复只修改新 revision 的证据 metadata；解释意见单独保留，不变成事实。
- 实验：`saveExperiment` 创建或编辑版本、确认建议阈值；`submitExperimentResult` 写不可变结果并创建 `experiment_result` revision。旧卡片版本、旧快照和结果保留。
- 随后走原有 `POST .../advance` 与 `POST .../approve`。`GET .../insights` 提供结论、纠错、实验版本、结果、revision 和快照比较。正式入口依赖会话所有者；内部受审 worker 必须用相同 owner 进入正式锁与请求幂等层。

`insights` 所有写请求要求 `expectedRevision`、`idempotencyKey`；实验另要求卡片版本、已确认阈值和结果 attestation。`advance/approve` 的 v3 请求另外要求 `expectedUpdatedAt`，批准还绑定当前 `snapshot_id`。幂等键同正文可回放，改正文复用键被拒；旧 revision、跨用户、跨假设证据、撤销共享权限都不得绕过。

`revisions.ts` 保留原 `evaluationProtocol`、`boundReviewProtocol` 和 `audiencePolicy`，清除新 revision 的 `evaluationWork/contentBlock`，保持同批准计划但重新要求结论确认。旧无协议 Run 不会仅因换源码自动变为新 bound 协议。不能在克隆库手工加标记来制造新协议验收。

已保存的历史证据：

- `docs/research-validation-v07/ui.json`，2026-09-28，真实本地浏览器＋合成 SQLite：纠错 r1→r2、原文／旧快照不变、旧标签页写拒绝、实验 v1/v2 保留、自述回填形成 r2。该记录明确 `real model reassessment ... notAccepted`，不是当前 74dd 的真实模型结果。
- `src/lib/research/v3/revisions.test.ts`：真实临时 SQLite、合成模型。覆盖排除／恢复、解释纠正、幂等、身份／版本／权限、旧快照、实验自述／观察区别；最新新政策复制测试检查 locator-v2/audiencePolicy 保留。
- `scripts/correction-phase2-acceptance-v07.*`：已有正式 draft/apply→advance→approve 工程验收入口，增加原文引用 phase2 和历史保留审计；只接受明确登记的 `current-production-*` 已完成父代。
- `scripts/experiment-result-acceptance-v07.*`：已有正式 save/edit/submit→advance→approve 流程、精确单条合成自述外发合同；其版本化父 reader 限旧 fresh sparse 合同。深度及 timeout 扩展也不等于支持当前 runtime。
- 本次只读枚举 `bench-v07` 各顶层 `manifest.json`，未发现 `correctionProtocol` 或 correction/experiment `researchOrigin` 的真实执行批次；不能把这些入口的离线通过当成实际闭环已跑完。

## 确认的规格偏差：局部分析不等于局部结论重评

`revisions.ts:164–188` 确实只使 dirty 假设重新抽取 claim，未受影响的已分析单元／当前有效引文审核按完整输入一致性保留。来源级排除会扩展到共享该证据的其他假设；旧 claim 身份或无法映射引用也会重新打开对应假设。这是正确的保守失效行为。

但 `bound-evaluation-prepare.ts` 对全部 `plan.hypotheses × markets` 重新创建 scopes，并为全部范围创建 draft、assess_scope、review_gaps；`dirtyHypothesisIds` 只参与整体 input fingerprint，`previous` 没有被用于复用未变化的已审结论。当前 `controller.ts:506–535` 虽传入这两项，仍重新安排所有范围。`revisions.test.ts:177` 的局部评估回归走旧 `research_v3_evaluation` 合成路径；新政策复制测试不证明 bound 结论的局部重评。

新增独立诊断：`scripts/revision-bound-locality-diagnostic-v07.test.ts` 与独立 `.config.mts`。它先调用正式 bound prepare/next/compile/assert 形成 h1/h2 × 中英四范围的完整、结构有效的**合成**前版结论，再仅纠正 h1；h2 原文和已审核引用未变。当前代码仍为 h2 的两市场新建六个 pending 任务：draft、assess_scope、review_gaps 各两项。内部 scope ID `h1m0/h1m1` 是零基序号，实际 hypothesisId 为 **h2**，不是被纠正的 h1。

2026-10-15 13:41:58 UTC，真实安装的 Vitest 4.1.10 运行结果：**1 failed / 0 passed**，精确失败为预期 `[]`、实际上述六项。前版用了 9 次合成函数响应、0 个真实模型／网络调用、0 次数据库读写。普通沙箱首次 `EPERM`、运行 0 测试；获准本地子进程后才复现该红测。该红测保持失败，未修改业务实现、未把它记作工程通过。

可复核命令（必须使用清空继承凭证、禁止 dotenv/外网的本地测试环境；这不是研究执行授权）：

```text
node node_modules/vitest/vitest.mjs run --config scripts/revision-bound-locality-diagnostic-v07.config.mts
```

真实执行时使用已存在 `xhs-offline-no-env-v07.cjs` preload、显式非秘密系统环境、单 worker；测试 mock 仅提供合成模型输出，正式 prepare/next/compile/assert 均未替换。不要把直接命令在任意 ambient 环境下运行等同于上述隔离结果。

## 局部结论重评的修复契约（待实施，不热改 74dd）

不能只过滤 dirty 假设：全局目标／用户、某来源的权限／内容／相反证据、策略或 gap 变化也可能使原本未 dirty 的范围失效。

应给每个 hypothesis＋language＋region 范围登记版本化输入身份，包含目标及人群、假设的完整问题／要求、市场、相关 gap 问题／要求、当前 corrections、来源状态和权限、完整证据集合与内容／原始身份／独立性／provenance／完整度、当前 claim 与 phase1/phase2 授权、所有反证及 withheld/pending/technical blockers、review/audience/compiler policy。全局变化必须触发相关所有范围失效，不能靠旧 dirty 数组覆盖。

仅当来源身份映射一一成立且语义相关输入完全相同，复用旧范围已审 statement/review/assessment/gap-review；保存原 review bytes/hash、父 revision/snapshot、身份映射和复用理由。新 revision 使用新证据 ID，不能直接伪造旧 binding/statement hash 为新审核；需要正式版本化复用收据及 validator 验证旧签名与新映射。非当前策略、缺权限、已删除、旧技术失败、缺原文、无法证明等价一律重做。整体 aggregate／报告在新 revision 重新计算，并再次确认。

新增确定性测试必须含：仅 h1 变化而 h2 无新模型调用；相同文本但用户／市场／来源类型／权限变化必须使 h2 失效；新增反证不能继承旧正结论；策略变化／过期审核失效；证据 ID 映射不改原文和旧记录；scope 内 pending/失败不可假装复用；局部复用加总体汇总之后引用、完整覆盖及历史保持。现有红测转绿之前不得宣称默认局部结论重评已完成。

## 统一 revision 动作协议建议

新增一个明确的 `research_revision_action_v1`，作为下一版本统一 runtime 的**动作 adapter**，不再按案例／错误类型／恢复代数增加完整执行器。现在运行的 runtime v1、旧父合同、旧冻结记录保持字节不变。

统一生命周期：`inspect parent → prepare independent byte clone + backup → claim → apply registered formal action → native advance → explicit conclusion approval → closed terminal → independent review`。`mode` 是 correction 或 experiment_result，错误类型和 generation 是记录数据；不能调用旧固定 R2 的恢复 CLI 冒充新 runtime 支持。

可复用的现有组件及限制：

| 组件 | 可复用内容 | 不可冒用的边界 |
| --- | --- | --- |
| `createRecoveryDAG` | 每次只读检查 blob 一次、封存重 hash、防环、目录/路径/TOCTOU复验 | 不跳过完整 ancestry 或把变动文件重签 |
| `readSealedResult` + `inspectClosedRuntime` | 当前 runtime 已完成／已确认父代、原文、实际 DB／导出／请求闭合、public proof | same-material lane 是 usage-only DB，明确不具备 revision parent 资格 |
| `claimArm`、`claimRuntimeWorker/verifyRuntimeWorker`、`inspectClosedProcess`、requestClosure | 原子排他、owner→CLI→worker、自然关闭及 PID 重用、请求成对 | 现 fresh executor 要求空 arm，不能把已有 DB 偷塞进 fresh；缺 worker／未知在途不释放重跑 |
| `bindRuntimeTransport` | 原始 HTTP/错误／Retry-After、每物理调用前门禁、正式模型自身有限重试 | 不增加外层隐式重试；content-blocked 不当 transport retry |
| `sourceInventory/harnessInventory/dependencyIdentity` | source、真实入口闭包、生成 Prisma、root package/lock/node_modules 全量 pin | 只存在快照不够；实际导入必须对应 frozen pin。根安全整合不能在共享依赖仍在途时进行 |
| `assertHistoryPreserved/evidenceMapping` 与合成实验 contract | 旧行 hash、原文不变、精确自述和人工授权绑定 | 不把旧 parent validator 放宽到任何目录名，也不把 private 变成 public |

新 action manifest 至少绑定：runtime kind/version、action kind、parent kind/batch/execution/manifest/terminal/process/DB/source hashes、owner/project/run/baseRevision/baseSnapshot、计划及范围摘要、独立目标库位置和原始 byte-clone hash、动作 input/hash、目标源码/依赖/实际 harness closure、精确授权范围。generation/祖先以 DAG 数据表达。准备过程不读取凭证、不发送模型、不改任何 DB 行；父代不活跃、无租约／SQLite sidecar、quick_check、单一受审 owner/project/run、无密钥／未授权材料是必要前提。

执行 adapter 只通过正式 `mutateResearchInsights` 保存/应用注册动作，并记录每个请求的正文 hash、幂等键、操作返回值与 revision；重复请求必须证明不新增行。以正式 `researchMutation/advance/approve` 续跑，不能改 Run.status、补造 evaluation 或在新 revision 回填旧通过标记。动作后的旧快照/证据/claim/实验历史逐行摘要不变，新增 revision/理由/dirty scopes/缓存复用/真实模型请求范围分开登记。

纠错输入必须来自已复核的真实报告问题，定位父 snapshot、hypothesis 与 evidence；多项意见先草稿后一次 apply。意见来源明确为工程／模型复核，不冒充用户证言。计划目标、人群、市场、来源范围变化需要重新确认，不能以 correction 继承计划授权。

实验只使用已获人工授权的 sparse 单条精确合成自述，固定 `synthetic_engineering_not_real_participant`、输入 hash、父合同 hash、manifest hash、sytokens.cn/gpt-6-luna、有限重试。它在正式应用中仍是 private manual evidence；以精确 result ID/文本/卡片版本的单条许可作例外，禁止其他私有材料。默认模型-only、无额外来源外发；若正式 controller 请求补采，记受限交付，不伪造来源响应。独立结果 reader 也需显式注册该能力，不能绕过目前 public-only reader 或删 `private:true`。自述／合成永远不等于实测需求、参与者或支付。

运行中失败保留实际状态和所有回执；恢复必须重新 inspect、备份、显式 claim，并沿相同动作幂等键和正式控制接口继续。未知在途不可重发；配置修正与自然 transport 失败分别登记；schema/content-blocked 要修输入或创建正式新版本，不能无上限循环。

## 当前复验顺序

1. 保留正在执行的 74dd 四例不热改，等待自然终态及精确封存。其结果仅代表目前全范围结论重评实现。
2. 用统一结果 reader 对已完成原文／报告作独立语义复核；从实际问题登记 correction。不能只拿同材料评估层成功替代正式 Run。
3. 下一 runtime 版本加入上述 action adapter，并先做无网 SQLite＋真实 config collect／并发／unknown-inflight／完整性测试；不修改 v1/旧 reader 语义。
4. 从合格当前 runtime confirmed parent 克隆，在新隔离批次验证 correction→revision→native advance→新确认；旧源 DB 不写。bound 局部复用修复需独立新源码 pin 和上述红绿证据后，才能以此批次验收局部重评。
5. sparse 另一个独立克隆执行已授权单条合成实验回填，保留原授权范围、私有例外和 UNVALIDATED 交接。纠错与实验不共享可变测试库。
6. 新结论及完整审计／原文进入同一版本化结果复核链，报告旧/新差异、真实重新调用与缓存复用、费用未知项；工程 operator 确认不混称用户内容抽查或市场验证。

本轮仅新增这份说明及独立红测；未 prepare 真实 revision、未外发、未读取凭证、未写真实研究 DB，未部署、提交或 push。

## 后续候选实施状态（2026-10-15，未做真实 revision 执行）

上文保留最初只读诊断与红测，不改写当时事实。独立候选 `remediation-candidate-20261015-r1` 随后实现显式逐 scope 复用协议；最新 `verification/scope-reuse-bound-failure-tests.json` 为 15/15 离线工程通过，含正式临时 SQLite 纠错／实验回填路径、策略与输入变化失效，以及确定 Bound 技术失败永不跨 revision 复用为通过。正式根源码和 74dd 历史冻结不在此候选改动范围内。候选整体仍待根集成／独立冻结及真实复验。

统一动作层现只有三个**未可启动的草稿**：`research-revision-action-v07.mjs`、`research-revision-action-driver-v07.mjs` 和对应 `.test.mjs`。纯合同／逻辑账本测试 7/7；它们绑定原 parent、精确合成实验单条隐私例外，拒绝 same-material usage-only 父库、未知在途与输入漂移。尚未完成真正 worker/config 收集、目标代码加载闭包、进程归属／终态 reader、真实临时 SQLite host 集成和并发回归，因此不能把这 7 项通过称为动作 runtime ready。未为任何真实父代 prepare、clone 或执行，未读取凭证或外发。后续继续沿同一版本化动作 adapter 补齐，不按失败类型增加执行器。

## 动作运行层离线交付记录（2026-10-15，待独立审查及真实父代）

以上是当时状态，不追改。随后根源码已整合并冻结为 `c340e03c52cd597be0b75558aac77b3b0f70e656a2504152f8402e8b42d1d107`；本组仅新增／修改九个 `scripts/research-revision-*` 文件及本说明，未改产品源码、旧运行层／旧父合同或在途冻结闭包。

统一入口是 `research-revision-runtime-v07.mjs`，协议仍为 `research_revision_action_v1`，动作是数据字段 `correction | experiment_result`，不是两个执行器。准备只创建独立 byte clone、备份和 SHA 登记；执行仅使用正式 insights、researchMutation、advance、approve。每个逻辑动作保存 started/finished＋幂等键，并实际复投一次相同 insights 请求以核对幂等结果和操作计数。缺 finished 一律未知在途，不重发。

准备和执行共同登记、核验 31 个真实运行 helper 的完整 AST 依赖闭包，实际 `.mts` 配置只允许从目标冻结源码导入六个正式入口。唯一替换是 provider 的 HTTP transport 包装，不替换规划、证据、控制器、权限或模型判断。子进程清除 ambient `.env`、Cookie、浏览器、来源 Key、代理和数据库环境，只按明确授权阶段读取既有网关凭证；模型单次时限 300 秒写入 manifest 的版本化执行策略。应用已有单调用重试不变，外层执行重试为零；阶段需要来源采集时返回受限交付。

锁沿用原原子 acquire/child 登记，再用新协议的精确嵌套目录 release 适配器验证自身 owner 和允许的归档位置。持锁后重复核对 fresh/previous 状态，防止两个请求先后抢锁仍重复启动。可证明未启动的配置／spawn 错误保留原始错误收据并归档自身锁；已启动但缺 worker、未结束模型请求或未结束逻辑步骤均保留锁、拒绝重放。

当前只实现两种合法入口：未执行过的已准备动作；或同一动作在自然关闭的“等待明确结论确认”终态后，携精确 snapshot/revision/terminal SHA 继续。**未实现技术失败恢复、动作父代的递归多代复用或任意暂停恢复**，不会把这些情况静默转换为新 fresh run。当前父代必须是新版政策齐全的原生 fresh、已完成且已确认研究；same-material usage-only 库和旧无政策记录始终拒绝。

封存 reader `inspectRevisionTerminal` 返回 `native_revision_action_terminal_v1`。completed 需要真实 clone、无 SQLite sidecar、quick_check、真实 `$queryRawUnsafe` 导出的十表与只读 DB 一致、新快照原文／计划／评估／产物一致、报告逐字一致、原历史行 hash 不变、完整请求和步骤账本、源码／依赖末次复验与授权文件 hash 一致；不能只凭 status 字符串通过。请求计数必须和 worker 原始账本一致，未取得费用始终为 unknown。完成只命名为 `completed_pending_independent_review`，`qualityAcceptance` 和 `humanAcceptance` 均固定 false。

离线工程证据：

- `prisma/backups/verification/revision-action-contract-tests-r1.tap`：21/21，通过精确授权、单条合成隐私例外、旧／same-material 父代拒绝、环境隔离、闭包漂移、原样 HTTP 错误／Retry-After、抢锁与延迟竞争、未知在途和真实安装 Vitest 配置收集。最后一项是收集 canary，内层 worker 1 项明确 skip、执行 0 项，不是实际研究。
- 实际配置收集目录：`prisma/backups/verification/revision-action-config-canary-fcDpWH`，31 个 helper，真实 `.mts` ESM 加载成功，无研究库、凭证读取或网络。
- `prisma/backups/verification/revision-action-root-sqlite-tests-r1.json`：当前冻结根源码上两个正式临时 SQLite 分支 2/2。实际迁移建库；正式 correction／experiment→revision→advance→显式 approve；真实 Prisma raw 导出与只读 DB 校验；等待确认和完成的终态 reader 均回读验证。模型输出和进程关闭证明是显式合成测试，不能冒充真实模型效果／真实进程验收。
- 最后同源码复跑 `revision-action-root-sqlite-tests-r2.json` 仍为 2/2、0 skip，报告 SHA-256：`2e49ab6b9d26cbd9154cd2f009eb199491a73fffed4f3404e8bbcb07ea6f2cb4`。新 runtime/contract 文件在该次复跑前已停编。
- 早期两次失败结果未覆盖：历史数组长度断言误把合法追加视为改写；另一个 fixture 使用计划外 web 材料导致没有 claims 调用。前者改为逐旧 ID/hash 不变，后者改为计划内明确合成 GitHub 材料，未修改业务逻辑以迎合测试。

下游独立语义复核尚待薄 reader 接线及离线验证：不扩宽旧 public-only reader，实验记录仍 `private:true`，必须按 manifest/input/binding/授权逐字验证既有唯一合成例外。真实纠错意见尚需来自已复核的正式报告；实验父代尚需自然完成并确认。**本组未 inspect/prepare 任何真实 revision 父代、未创建真实克隆、未读取凭证、未外发，也没有宣布 v0.7 真实验收通过。**

复核用新代码 pins（不是批准启动的研究 manifest）：

| 文件 | SHA-256 |
| --- | --- |
| `research-revision-action-v07.mjs` | `125fc58b639ba32a1e00e2c5faaba2933d2a5345c1fee4a30a717c6af6eda105` |
| `research-revision-action-driver-v07.mjs` | `8007e2981ba10e7e2d1cd1c1d509f66f4be8db0c173f1243bda323131bbb4b68` |
| `research-revision-runtime-v07.mjs` | `1cacbd84e8da0a9163e555b7a465e44f66b2d039b48b8ee8e4d535d4ef1c4ce8` |
| `research-revision-runtime-v07.config.mts` | `59599c48af936e6501e998999a6050ee69c361788ebf4756ced4a1f2b97e29b7` |
| `research-revision-runtime-v07.worker.test.ts` | `668997883060c9367026187e3a92dca2dfa54cb637b26a02d77955b629cf33d7` |

整个 31 文件闭包 JSON 的 SHA-256 为 `7a443608f57cbdf39cb9fca94b5e0613e41b564aafad8c845671f52024035f29`。独立审查若发现需修正，将新增测试报告并重新登记 pins；此表不能用来重签历史真实验收记录。

离线复核入口（外层仍须白名单系统环境和 `xhs-offline-no-env-v07.cjs`；只在运行配置收集 canary 时设置 `N2C_REVISION_CONFIG_CANARY=1`）：

```text
node --require ./scripts/xhs-offline-no-env-v07.cjs --test --test-isolation=none scripts/research-revision-action-v07.test.mjs scripts/research-revision-runtime-v07.test.mjs
node node_modules/vitest/vitest.mjs run --config scripts/research-revision-action-sqlite-v07.config.mts
```

不带 canary 标记时第一条为 20 pass／1 skip；完整运行含 canary 为 21 pass，但 canary 内层研究 worker 明确未执行。第二条仅在 OS 临时目录建立独立合成库，并禁止 fetch。它不是对真实研究执行的授权。

## 作者自检及独立复审修正（2026-10-15）

作者自检发现并由另一代理独立确认两项遗漏；原报告和上表旧 pins 保留，不重签。仅修新 action/runtime 与其测试，生产 `src`、旧合同及活动批次不变。

- 完成门禁现在对实验调用既有 `auditSyntheticConclusion`，从精确绑定取得合成 evidence ID，核验不被提升为真实支持／反证，并同时要求完整 PRD 和 Prompt 保留未验证标记。不是只在批准前检查一次。
- 历史范围增为 17 表：15 张 revision 表仍限定旧 revision；无 revision 的 `AgentStep`、`AgentDecision` 按同 run 捕获所有父代旧 ID/hash，只允许追加。worker 原有统一导出也随登记覆盖这两表。
- 新红测 `revision-action-root-sqlite-tests-r3-red.json` 为 1 pass／5 fail，直接复现上述遗漏；修后 `revision-action-root-sqlite-tests-r4-green.json` 为 6/6：两个正式动作流程以及两类旧审计各自更新／删除拒绝。实验流程分别验证缺 PRD 标记、缺 Prompt 标记、伪真实支持三种负例。数据库均为新建合成临时库，模型仍是显式合成响应。
- `revision-action-contract-tests-r2.tap` 为 21/21；真实配置收集目录 `revision-action-config-canary-w4OTRO` 登记 32 个 helper。新增 reader 依赖引起闭包数量变化，不能把之前 31 文件 pin 当成当前闭包。内层仍只收集 1 项、执行 0 项。

两个实现新 pins：`research-revision-action-v07.mjs` 为 `41dd04b5a575e5e84d9a14ed7705009aa893037c88fdd9c1d0f770a8e3dad857`；`research-revision-runtime-v07.mjs` 为 `9d17dfb0456ffb6424c2e5f4d63bab994a5eec718b9ccc9dccbac599797fc9c6`。完整闭包待新增独立内容复核协议稳定后统一再登记；尚未 prepare／运行真实 revision。另在两个实际正式生产函数的合成流程中新增 producer→完整原文／产物语义分片兼容检查，待独立 reader 的派生分析元数据合同完成后复跑，不能提前记为通过。

## 最后离线连接验证与停编记录（2026-10-15）

后续连接验证现已完成：`prisma/backups/verification/revision-action-root-sqlite-tests-r5-producer.json` 为 **6/6、0 skip**，SHA-256 `e111a8bd49e9b14f3beb1ea0d359b4942a60d1bff578fd3b6768fe9b7c5596f5`。两个正式 SQLite 动作的完成 view（含完整原文、派生 `researchAnalysisV1`、评估和全部产物）直接交给新复核 builder；不删任何字段，也不把私有合成材料变为公开材料。实际 producer 产出的合成输入另保存在各自临时测试目录，明确为 `formal_producer_synthetic_offline_only`。这证明 producer→egress 分片兼容，**不冒称完整真实父代 reader／真实模型或真实进程完成**。

最终运行合同报告 `revision-action-contract-tests-r3-final.tap` 为 **21/21**，SHA-256 `fadb20414911e413b21048a843047a6a10c6c1c9fdb43f5ad146514352e067da`。配置 canary `revision-action-config-canary-sf8fim` 收集 1 项、执行 0 项。完整 AST helper 闭包为 32 文件，JSON SHA-256 `286fa1914752cbe5ab3f4c3f0cf4392c39e4f9d68248b7d39fba9a193bf07aab`。

本作者另对另一代理的独立复核薄适配器进行只读复核及复跑：`revision-result-independent-tests-r2-final.tap` **45/45**；正式 normalization／analysis registration 纯函数连接测试 `revision-result-analysis-independent-tests-r1.json` **18/18**。这两项是对另一实现的独立工程复核；本组自身 21＋6 仍标为作者回归，不能混称人工内容验收。

以下九文件已停编（全部位于 `scripts/`，不是部署或真实执行授权）：

| 文件 | SHA-256 |
| --- | --- |
| `research-revision-action-v07.mjs` | `41dd04b5a575e5e84d9a14ed7705009aa893037c88fdd9c1d0f770a8e3dad857` |
| `research-revision-action-driver-v07.mjs` | `8007e2981ba10e7e2d1cd1c1d509f66f4be8db0c173f1243bda323131bbb4b68` |
| `research-revision-runtime-v07.mjs` | `9d17dfb0456ffb6424c2e5f4d63bab994a5eec718b9ccc9dccbac599797fc9c6` |
| `research-revision-runtime-v07.config.mts` | `59599c48af936e6501e998999a6050ee69c361788ebf4756ced4a1f2b97e29b7` |
| `research-revision-runtime-v07.worker.test.ts` | `668997883060c9367026187e3a92dca2dfa54cb637b26a02d77955b629cf33d7` |
| `research-revision-action-v07.test.mjs` | `40cc0cb828288a297c513f67472eb8a35ff6511a9cc738266239d08b0db95256` |
| `research-revision-runtime-v07.test.mjs` | `dd63fad52d836109413db9527dce348ee525d5ae01cd7830750bf629e4128e73` |
| `research-revision-action-sqlite-v07.config.mts` | `930d45acfed5027c967362fe97abc05f3efd9f27ac3016d2ee5235ff86134d91` |
| `research-revision-action-sqlite-v07.test.ts` | `93969186c80baea99ecc85316ed1fc996c164102454ea2c65141c7ad2069fd1b` |

复跑仍用上面两条入口：第一条设置 `N2C_REVISION_CONFIG_CANARY=1` 为 21 项；第二条现在是 6 项。两条都须使用白名单系统环境及禁止 `.env` 的 preload；不得以这些测试命令替代真实动作 inspect→prepare→明确授权。新内容复核 reader 支持完成动作的精确单条合成例外，旧 public-only reader 不放宽；本组没有启动任何真实 revision，也没有宣称 v0.7 整体通过。
