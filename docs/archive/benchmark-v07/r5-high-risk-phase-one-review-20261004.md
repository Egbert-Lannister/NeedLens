# R5 高风险引用独立工程观察

记录日期：2026-10-04。审查人：独立代码/原文核对子代理（AI）。**不是人工验收，不是整个语料的语义验收，也不判定当前运行已经完成。**

范围：读取 R5 已保存原始模型请求/响应及 SQLite readonly 快照，关注营销材料、错误目标人群和反证遗漏；没有修改活库、冻结源码或报告，没有中断 runner，没有外发。

R5 冻结源码 hash：`5d1e942f667aad0a2821fe365dc4cdd66669adf7aaf737c25d3abbbe0ea0c903`。观察窗口约为 2026-10-04 16:15–16:30 UTC，三例仍在 claims / phase-one review，没有最终 evaluation；以下不能表述为“最终报告已被污染”。

## 已确认的分类风险：准确复述不等于支持指定假设

| 案例 | 原文与 claim | 正式 phase-one 输出 | 独立观察 |
|---|---|---|---|
| consumer | Cubox App Store 产品描述；evidence `cmutnh7vz00k4hvycmeaxco0c`；claim `cmuto91u5019shvycmbg8iqbf`；h2 | `match / explicit / support`；理由同时承认只是产品问题定位，不是独立痛点验证 | h2 要回答学习、工作研究、个人提升、任务跟进等具体反复用途。厂商泛称保存后未读、未组织、被遗忘，不能直接建立这些目标用户的真实反复用途。背景可保留，事实支持权限需复核。 |
| specific | Show HN: Apicat – A Lightweight Offline Postman Alternative；evidence `cmutnjske010khvy0h8e5q7ic`；claim `cmutr07j600achv647y2unljx`；h4 | `match / explicit / support`；limitations 明确没有实际采用、成功迁移、效果或独立开发者身份 | h4 要寻找“成功替代、变通方案或不迁移案例”。产品作者宣称本地文件、Git-friendly、开源等能力，只证明作者如此介绍，不是目标用户成功采用的反例。把 developers 当作已确认 independent developers 也缺依据。 |

原文身份：

- Cubox：`https://apps.apple.com/us/app/cubox-ai-read-it-later-app/id1113361350?uo=4`，类型 `product_description`。
- Apicat：`https://news.ycombinator.com/item?id=45655459`，保存类型为 `discussion`，但该段实际是作者产品宣传；平台类别不能代替内容用途判断。

两处正式审核文本都有适当保留/归因，风险不是简单的“引文不存在”，而是**保留了与理由、限制和假设适用性不一致的 support 权限**。原 R5 的 factual projection 可以接受合法 `support` 分类；仅检查 quote entailment 不足以独立检查该 role。

原始审计定位（相对于 `prisma/backups/verification/bench-v07/current-production-20261004-r5`）：

| 案例 | 保存调用 | request SHA256 | response SHA256 |
|---|---|---|---|
| consumer | `consumer-engine3/2026-10-04T14-50-42-255Z-d4b53469/calls/000018`，u0 | `28bf4dc75a488a4c219aff6ec5159fd58736857a0be9d28a45b25f7ae290b44b` | `e4cb93f7f11a713eeff070511d78de9d77ca03c7641d35ad717ec90012b22fbb` |
| specific | `specific-engine3/2026-10-04T16-15-27-394Z-bd12b562/calls/000007`，u0 | `0d87c913c6cff9ba8b96314b62637cad5578263aaf6316214265627e29789914` | `f47dd2769ff2555b3fe2a7e13aaaed224ab307d08e7ff12029e53ffeb29c92e4` |

这两项已经交给 root / fidelity 实现方作为真实 probe 候选。后续源码新增的 applicability / effectiveRole 门禁需要实际重测；本记录不以离线结构测试或存在新字段宣称已纠正真实案例。

## 正向边界与待看反证

- specific 的 V2EX 独立开发周记 `https://www.v2ex.com/t/1228653`，evidence `cmutnh7qc00l9hvy0ldnwsy8s`，保存的两个支持候选只证明作者自述 curl 不便、向 AI 询问客户端、因而发现 Bruno。phase-one 保留了“不是已经完成从 Postman/Rapid 迁移”的边界；应保留。两个 claim 来自同一原文，不得算两个独立用户。地域未确认不能自动变成中国地域结论。
- specific 的 api-caller #47、MockForge #850 材料多数被保持为 context，包含提议、验收标准或间接引用，不能当作已发布功能或被独立用户验证的迁移成功。Bruno 自身格式迁移（例如 YAML 相关 issue）不自动等于在 Postman / Bruno / Insomnia 之间迁移。
- consumer 的 Again 产品描述虽然被某提取候选标为 oppose，但观察时尚未审核；它仍是营销定位，不能借此主张已发现真实决定性反证或已遗漏反证。

## developer 需要持续核对的高风险位置

观察时 developer 尚未保存 phase-one reviews，因此以下是审查清单，不是已确认 review 失败。

1. `https://github.com/JohanBendz/com.tuya.zigbee/issues/1469`，evidence `cmutnkaks0135hvp0au2cud2q`，259,048 字符的同一大讨论当时已产生约 610 个候选 claim。不能变成 610 个独立来源，也不能靠单源候选数冲淡反证。
2. 同一来源已有“exact-fingerprint 重复组已基本处理完”和“重复清理已不再是主任务，转向复现/质量”等候选；应在后续评价显式保留，而不是只选大量支持维护负担的片段。
3. 对某设备问题，早期拟关闭/待实测与后期物理确认不同；必须按当前引用自己的时间状态解释，不能借另一条后续更新补足旧引文。
4. h1 特指中文维护者；英语来源不能自动填补这个人群/语言范围。h2 英语维护者应独立判断。
5. `https://github.com/kshitizshankar/devin-bug-smasher/issues/77` 保存了“小仓库影响低、暂缓”的反向线索；不能只将重复工作的存在泛化成小团队强需求。
6. `https://github.com/AndyBoWu/typed-decision-lab/issues/5`（Lab06 / Capstone）是教学/设计任务，包含计划阶段和未勾选完成标准，不是实际生产团队用户痛点；其中 webhook duplicate delivery 幂等也不等于 issue 内容语义去重。可作工程背景，不应混为需求验证。

## 纠错续跑工具衔接

旧 `correction-revision-acceptance-v07.mjs` 的固定 R5 父代不足以描述 sparse 等后续自然完成链。新增独立工具与离线验证见 correction-phase2-acceptance-v07.md（历史源码路径 `scripts/correction-phase2-acceptance-v07.md`；ZIP 归档已于 2026-11-03 移除）。它不改旧 harness，不替失败/pending 父代补造完成记录，按实际 sealed parent 和新策略的逐引用检查进入正式新 revision。

本记录本身不应用任何纠错；所有真实重评都必须另有可定位的 correction input、原文依据、独立批次和保留的旧快照。
