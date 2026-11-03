# 独立 applicability / effectiveRole 工程审查

日期：2026-10-04。审查者：独立 AI 代码/协议核对；不是人工内容验收。未修改 `src`，未操作真实研究库，未外发。真实小批 probe 的语义结果另行核对，不由本文件宣称通过。

审查固定源码：`31a1524d39bb9a8cc03ca202030c17934ada655a5247ef94136050ae772c33c1`。

## 结论

没有发现仍需阻断本轮已授权 4-unit 真实诊断 probe 的新增工程问题。已确认并修复一个确定的计划/模型输出矛盾；8 个独立离线测试通过。这只允许开展小批真实验证，不代表四个案例、全 v0.7 或语义质量已验收。

实现方确认本次改动范围：`v3/types.ts`、`quote-fidelity-policy.ts`、`quote-fidelity.ts`、`semantic-review.ts`、`evaluation.ts`、测试 fixture、报告渲染和 `ResearchWorkbenchV3.tsx`；本审查另外读取 controller、revisions 和信息增量路径。

## 已关闭的阻断：不得豁免显式要求的直接反馈

初始 applicability-v2 的角色计算允许模型以 `audienceFit:not_required` 保留事实角色，不检查注册假设的 `requiresDirectFeedback`。这与明确要求直接用户反馈的计划矛盾；讨论类材料中的供应商宣传又可能因 `kind:discussion` 通过较宽泛的直接材料分类，因此不能只依赖最后一级 evidence.kind guard。

修复后的源码：

- `semantic-review.ts:79` 从已注册 plan 的假设派生 `hypothesisRequiresDirectFeedback`。
- `quote-fidelity-policy.ts:17` 对明确要求直接反馈但模型声称 `not_required` 的输出强制 context；`currentQuoteFidelity` 重新计算有效角色，不接受篡改的已存 effectiveRole。
- `quote-fidelity.ts:19` 把该 flag 纳入服务器登记单位核对，调用方不能用伪造 false 绕过。

独立离线测试包括讨论类合成材料、明确 direct-feedback 假设和伪造的豁免角色，验证不能进入 factual gain / 支持选项。

这不是用规则推断所有人群语义。对于 `requiresDirectFeedback:false`、但问题文字实际上仍要求成功采用或具体人群行为的情形，是否误用 `not_required` 仍需模型判断与真实原文抽查；Cubox/Apicat 是本轮诊断样本，不应把已知回归样本称为全盲泛化效果对照。

## 有效角色一致性

- `semantic-review.ts:160` 的 `reviewedFactualClaims` 只收取有效 support/oppose；`controller.ts:427` 的本轮事实增量通过这一路径计算。
- `evaluation.ts:125` 用 `effectiveQuoteReview` 建立可选引用。context / irrelevant 不会沿旧 support 角色得到事实引用权限。
- `evaluation.ts:149–153` 的旧 finding 冻结检查要求当前 phase2 通过，且原 finding 每条引用仍能匹配当前有效角色。旧 support 被降级会重新开放该假设，即使它不在此次纠错 dirty 列表中。
- 旧信息增量账本是追加的历史记账，不是当前有效事实总量；本轮不会为被降级的事实新增信用。不得将历史累计键数包装为当前得到验证的独立事实数。

独立测试覆盖 mismatch / uncertain、支持与反证降级、原候选 context 后 phase-one 标为 oppose 的情况、非 dirty 旧 finding 重开以及旧缓存不被原地变更。

## 非阻断但需要披露：噪音反证的保守滞留

`evaluation.ts:127` 将原 `claim.stance=oppose` 或 phase-one role=oppose、但当前有效 role 不再是 oppose 的单位都视为 withheld opposition。`evaluation.ts:456–460` 对相应假设强制 insufficient、总体机会 uncertain，并重新打开 answered gap。

这防止通过删掉真实反证使结论更乐观，但也包含已被当前 AI 判断为 irrelevant 的错误候选。独立测试证实：即使 phase2 给出 irrelevant，原始 oppose 仍阻止自动得到支持结论。其影响是“同一候选仍留在该 revision 时可能一直未知”，不是任务无限运行：现有停止机制仍可交付未知报告。

已有的 `oppositionDismissals:{claimRef,reason}` 只适用于 `evaluation.ts:194` 中仍为**有效 oppose**的候选。被降为 context/irrelevant 的单位已不在该登记表，不能通过既有有理由否决入口解除 withheld gate。因此两个机制并不等价：

1. 有效反证进入 evaluator，可采用或给出理由不采用，理由与原文留档。
2. 被扣留/降级的原反证在 evaluator 外由服务器保守锁定，不能靠该字段解除。

本轮不建议为效率放松安全。应在真实案例中明确报告“待解决的反证解释/适用性争议”，而不是称为真实负面事实或已经确认的反证。在后续正式纠错新 revision 中，用户可提供定位原文的解释纠正或明确排除，保留旧判断；验证闭环应证明这一受控修正能重新评估，而不是允许模型悄悄删除阻碍乐观结论的材料。

## 旧记录与策略版本

- 新 policy 为 `2026-10-04-quote-only-applicability-v2`；binding 包含策略、semantic fingerprint、phase-one 输出和 exact quote。
- `quote-fidelity.ts:59` 添加新 binding 的审核，不覆盖不同 fingerprint 的旧策略记录；原 phase-one 审核保持原值。
- revision 创建复制内容与旧审核，并只对当前验证通过、内容不变的 cache 重绑引用 ID；旧行与旧确认 snapshot 不更新。
- `revisions.ts:313` 之后的读取仅在进行中的分析/评估展示实时审核进度；不会因新版策略出现就改写完成报告。
- 实现方确认初始 `48d4...` applicability-v2 从未准备真实批次、外发或写入真实研究；只有离线合成测试。仅最终 `31a152...` 被 root 离线准备。已发生的上一版真实 probe 使用 v1、冻结源码保留。因此本次发布前 guard 微调没有真实同-policy 记录被替换。今后语义规则改变仍须新 policy，不能依赖当前 filter 保护同 fingerprint 的旧值。

## 验证记录

新增独立文件：

- `scripts/applicability-independent-review-v07.test.ts`
- `scripts/applicability-independent-review-v07.config.ts`

运行：`node node_modules/vitest/vitest.mjs run --config scripts/applicability-independent-review-v07.config.ts`。

结果：2026-10-04 16:49 UTC 左右，8/8 通过。测试全部为合成原文与模拟模型响应，网络禁止、数据库接口模拟；测试子进程使用本地权限运行。不能把 mock 返回通过当作真实模型理解正确。

后续真实 probe 复核应分别记录原文语义判断、生产输出是否符合判断、协议匹配、审查者类型。先看注册假设/市场和原文作独立判断，再看新输出，不以 HTTP 200、process exit 0 或 exact span 命中替代语义验收。
