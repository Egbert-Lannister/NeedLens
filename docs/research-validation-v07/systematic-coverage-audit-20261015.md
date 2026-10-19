# v0.7 系统性回归覆盖核对（2026-10-15）

审查者：独立工程子代理 `r11_evaluation_fix`。范围为当前源码、测试和已保存的实施记录；没有调用模型、读取凭证、修改研究数据库或旧冻结记录。本表不把测试存在等同于已执行通过，也不把确定性校验等同于语义正确。

## 结论

新架构堵住了“自由正文与单独引用表各写一份”的主要结构漏洞，但不能据此宣称所有历史问题已被真实模型验证修好。两项尚需区别处理的风险已经暴露：

1. **工程审查发现的保守性回归**：已有引文阶段允许非行为问题保留有边界的供应商声明，新结论审核却统一扣留 `not_required`；更上游第一阶段也只接受 `match`，三层策略不一致。两项新离线正例在修改前真实失败（64 旧测试通过、2 新测试失败），不是模型新输出失误。正在以显式新 Run 标记和版本化审核策略统一，不能重解释旧审核为通过。
2. **真实同材料审核的机械协议故障**：同材料 R1 审核把原句的 `the` 改成 `The`，随后格式修复只返回 1/6 项，最终为 `content_blocked`。这是让模型复述身份、原文片段、覆盖关系造成的协议脆弱性；不是“没有证据”，也不是语义通过。新的服务器片段登记协议正在另行实现和测试，详见[真实失败记录](system-remediation-r1-actual-20261015.md)。

因此，剩余重点不只是增加负例拦截，还要验证**有明确边界的正确解释能留下来**，以及修改协议后真实完整链路能产出可复核结果。少报事实和无休止扣留也不是质量提升。

## 历史类别与实际覆盖

| 问题类别 | 固定真实原输出回放 | 当前确定性工程覆盖 | 真实内容证据及尚未完成部分 |
| --- | --- | --- | --- |
| R5 重复 JSON 键，后值覆盖前值 | `scripts/semantic-duplicate-r5-v07.test.ts` 对实际第 99/100 回执校验 SHA，保留两个原响应并拒绝重复键，不合并答案 | `model-json-keys.test.ts` 覆盖转义同名、嵌套、重复字段、深度和各 v3 用途；修复正例为合成响应 | 已存 7 个重复键真实响应均关联失败用量，不是通过审核。新版批次的完整结构/语义效果仍需实跑 |
| R5 错层 envelope | `scripts/evaluation-envelope-r5-v07.test.ts` 读取固定第 110 响应；原样移动后仍因市场权限错误拒绝 | `model-envelope-repair.test.ts` 验证仅结构移动、不得改文/引用、一次修复；新 bound 草稿拒绝非约定结构 | 结构恢复不代表其内容正确；不存在把该旧错答“修成语义通过”的真实证据 |
| R11 行动文字超长 | `bound-evaluation-history.test.ts` 固定真实 585 字符初答、522 字符修复，输入/输出 SHA 校验 | 新行动由服务器按范围生成；模型不再提交独立自由行动字段。旧 `evaluation-length-repair-replay` 的可接受补丁为合成 | 历史失败可重现；服务器模板不等于新的真实研究报告已验收 |
| R12 市场孤立引用 q41 | 同一历史测试读取原请求权限、原回复及 `decline`，证明 q41 登记但未被假设选中 | bound 引用由同一已审 statement 派生；孤立/跨范围 refs、伪引用、重复选择被拒绝 | R13 自然完成没有触发该市场配对修复，不能把 R13 当作旧修复分支的真实成功 |
| R13 无引用背景事实、unknown 洗白 | 同一历史测试从真实回复提取库存/提醒/CSV/条码那一句，确认旧检查可通过、背景引文为空 | 新草稿 fact/inference 必须非空登记依据；服务器 unknown 封闭模板、seal 防止后写自由结论 | 证明门禁对真实旧坏字段有效，不证明新模型一定能找到、正确解释或完整保留合法依据 |
| 跨假设、语言/地域的引用或付费填补 | 历史 R5/R12 边界回放保留原坏引用；旧 replay 中“正确改法”有合成部分，不能混称真实 | bound core/review、analysis-scope、claims-reliability：单假设/市场授权、引用闭合；支付必须绑定相同假设/语言/地域及被选 statement | 不用英文证据填中文缺口的结构检查已有；新四例的真实市场覆盖/解释准确性未完成终验 |
| 人群不匹配与缺信息混淆 | 原始政策案例和真实小批复核有保存记录；不是所有人群错误都有 SHA 固定的当前 full-path 回放 | semantic-review/quote-fidelity/bound-review：`uncertain` 不变 `mismatch`，actor/market/modality/role 违规扣留；新增 audience-policy 测试覆盖正反两方向 | Books 单次真实回归将供应商介绍保留背景、人群未知；这只是一个正例，不是事实支持/反对正例全覆盖。新增非人口问题保守性回归属于工程发现 |
| 宣传变需求/支付、缺证据变反证 | 6 条已知风险引文的真实复核记录保留，不能从“全部拦截”推无误报 | 明确 source actor、语气、生命周期、仅原句可作功能事实；公开材料不能由元数据随意升级为真实支付；完整反证影响总体判断 | 6 条风险复核里有偏保守局部解释。缺少新架构足量、双向（应拒绝/应保留）的真实内容对照与用户抽查 |
| 技术故障当作模型不确定/证据没有 | R8/R9 的失败响应及独立记录保留；部分正式错误判别回放使用真实两次失败 | quote-fidelity-failure、evaluation-technical-failures、bound core/review：技术失败独立终态；传输/权限/lease 不吞掉；语义 `uncertain` 不当格式失败；原失败不能变背景证据 | 同材料 R1 的 technical/content block 保留，不生成报告。后续新版本的恢复和受限交付仍须真实检查 |
| 暂停/取消/接管后旧执行者阻写 | 旧 UI 记录有真实双标签、在途取消、进程终止与自然租约接管；这些不属于新 bound 实跑 | `bound-controller.test.ts` 用独立真实 SQLite、合成模型覆盖并发、幂等、事务回滚、暂停取消、过期接管、重启检查点、purge | 新 bound 的相同机制有工程验证；旧 UI 测试不能替代新版本浏览器完整复验 |
| 纠错/实验后策略缓存及历史保护 | 既有真实旧版本闭环记录分开保留，未改写为新策略通过 | revisions/analysis-scope/controller：真实隔离 SQLite 测局部重评、原文/市场/权限变化失效、旧快照留存；新策略新增跨版本缓存隔离 | 新策略真实纠错与实验回填后的结论，仍须另按授权流程验收 |

## 不能混算的测试入口

- 默认 `vitest.config.ts` 包含 `src/**/*.test.ts`，不自动包含 `scripts/semantic-duplicate-r5-v07.test.ts` 和 `scripts/evaluation-envelope-r5-v07.test.ts`。全量单测总数不能替这两个独立入口宣称执行。
- `bound-evaluation-history.test.ts` 在所需封存文件不存在时跳过；只有具体运行中未跳过的回放才计入该次工程结果。
- 历史测试中的 SHA 绑定、原响应重放、合成修复补丁、合成 provider 和真实网络模型，是不同证据等级。表内逐项区分；不合并成“人工验收”。
- `c9de5502…` 的 1,584 通过 / 51 跳过 / 0 失败及构建通过，只属于当时冻结源码；后续 audience/locator 改动必须重新验证，不能沿用数字。

## 本次 audience 系统修复的边界

新 Run 使用显式 `audiencePolicy=proposition-audience-v2`，配合新的 phase1 审核政策；旧 Run 无标记仍读取原规则。新规则仅统一**命题是否需要目标人群身份**：

- 直接支持/反对需要 `match`，或经计划明确 `requiresDirectFeedback=false` 且该完整命题不声称用户行为时使用 `not_required`。这是权限上界，不是正确性证明。
- “供应商声称 X”可以回答“供应商声称什么”，但不是证明 X 实际有效、被用户采用、有人付费。
- 纯背景 statement 在用户行为研究中仍可 `context/not_required`；不能据此支持或反对行为假设。
- 缺少目标人群而命题又声称该人群行为，仍是 `uncertain`；存在明确不兼容才是 `mismatch`。
- 原引文阶段的角色不可由新版审核升格或反转；计划字段由服务器读取并进入审核身份。模型额外提交权限字段会被拒绝。
- 旧缓存/已确认快照按旧策略保存，新策略输入指纹不同；新 revision 不自动把旧意见改成事实。

已执行的定向工程结果：版本化 helper 15 项、新 phase1/phase2 策略链 15 项、原 semantic-review 53 项、原 quote-fidelity 31 项，共 **114 项通过**；另有真实隔离 SQLite 的 controller 策略路由/迟到阻写 **6/6**、revision 历史保护及新策略纠错缓存迁移 **27/27**，合计 **147 项通过**。TypeScript `--noEmit --incremental false` 与所改文件 ESLint 均 exit 0。最初新增 bound 正例的 **2 项修前失败**也保留在工作记录中。新 controller 测试最初错把 `STALE_EXECUTION` 期待为 API 抛错，修正为正式接口的停止语义并断言零完成写入；新 revision 测试曾错误读取 `draftId` 的返回层级，按既有接口修正后通过。它们是测试自身修正，不隐藏为产品错误或语义提升。新 locator 集成、全量工程检查和真实模型验收另计；上述结果不是整个版本通过。

相关记录：[实施历史索引](../Need2Code_v0.7_Implementation_Record.md)、[当前整改账本](system-remediation-20261015.md)、[R5 原始失败审计](../benchmark-v07/r5-consumer-specific-duplicate-prepause-audit-20261004.md)、[真实 6 条风险复核](quote-fidelity-r2-independent-review-20261004.md)、[Books 正例复核](../benchmark-v07/quote-audience-probe-independent-review-20261004.md)、[旧 UI 控制验收](ui-controls-20261004.md)。
