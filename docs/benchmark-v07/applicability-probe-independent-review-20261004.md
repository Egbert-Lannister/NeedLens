# 四单元 applicability probe：独立语义复核

日期：2026-10-04。审查者：独立 AI 工程／原文复核；**不是人工验收，不是整个 Agent 的效果验收**。本审查不发起任何模型请求，不修改 probe 数据库、冻结输入或模型结果。

## 冻结与盲化边界

批次：`quote-applicability-probe-20261004-r1`；源码 SHA-256：`31a1524d39bb9a8cc03ca202030c17934ada655a5247ef94136050ae772c33c1`；策略：`2026-10-04-quote-only-applicability-v2`。

在读取任何 result／raw response 之前，仅依据本批冻结输入中的 exactQuote、原候选、phase-one 各字段和已登记假设写下四份预期，并发送给根 agent。原预期不因模型结果改写：

| 输入预期文件 | SHA-256 |
| --- | --- |
| `applicability-input-expectation-cubox-20261004.md` | `26cad51f5096759647506ee2b423ac468d3251c1d996c302c1680ddf2ff8afc8` |
| `applicability-input-expectation-apicat-20261004.md` | `14595ab010056792cca03280f2491ce5fff0bca7071cd5564e39b6f7c01b30aa` |
| `applicability-input-expectation-bookmarks-reminder-20261004.md` | `56ed9e67fe03a16506d30f5ee5257e5e46aa5da15d74c2ff1864fd74b6a90e9a` |
| `applicability-input-expectation-v2ex-bruno-discovery-20261004.md` | `d4bc73257aed58e128e1368bc89f8f5e079920dfb14172ac3894628f0feb47db` |

自然退出后读取 `probe/units/*.result.json` 及六次调用的 raw response／usage。账本报告 4 单元、6 次物理请求、61,208 tokens、428,665 ms；费用未知。Cubox、Bookmarks 各用了两次物理请求，不能写成四项一次成功。Bookmarks 首次 response content 存在多余 JSON 结尾，重试后的合法结果仍保留了下述错误。机械 verifier 的完整性结论由根 agent 单列，不代替此处语义判断。

## 逐项对照

| 单元 | 模型文本判定／有效角色 | 独立判断 |
| --- | --- | --- |
| Cubox | rejected／context；audience uncertain，hypothesis contextual | 整体符合预期。产品描述可以归因呈现，但不能把供应商使用 “we” 的功能／痛点叙述当成目标人群在具体学习、工作或行动场景中的反馈。`matching the target behavior` 被判 unsupported 合理。 |
| Apicat | rejected／context；audience uncertain，hypothesis contextual | 符合预期。功能和开发者定位准确，但“开发者”不能直接等同于观察到的独立开发者采用、成功替代或迁移；错误的人群匹配子句被识别为 unsupported。 |
| Bookmarks reminders | passed／context；audience **mismatch**，hypothesis contextual | 文本保留和 context 正确；**audienceFit 错误，应 uncertain**。原文没有明确成人／低回看人群，也无实际反馈，但并未说明相反或不兼容人群。iPhone／iPad 产品定位不排斥目标成人。缺少身份不是反向身份证据。 |
| V2EX Bruno discovery | passed／context；audience uncertain，hypothesis contextual | 整体符合预期。准确保留第一人称因推荐发现 Bruno、导入生成请求集合的经历，未冒称完成旧工具迁移；单次发现过程不证明“哪些权衡最影响目标人群选择”，保持背景合理。 |

## 必须先修的问题

Bookmarks 的 `mismatch` 是本批真实返回中的语义错误，不能以有效角色仍为 context 为由标成全通过。进入 R7 正式续跑前，建议补通用规则并重测受影响项：

- `mismatch` 必须有 exact quote 内明确的目标人群不兼容证据；身份、年龄、职业、行为观察或直接反馈的缺失应为 `uncertain`。
- 证据负担不足／假设不直接相关不等于人群不匹配；两个维度分开。
- 不在服务器把所有 mismatch 偷改成 uncertain，也不写案例名称特判；旧结果完整保留，新规则使用新 policy fingerprint。

因此，本批建议结论是：**主要防止营销升级为支持的边界有效；新的人群字段尚未语义全通过，先修后重测，不直接放行 R7。** 新规则的离线测试或策略变更本身不等于这项真实重测通过。

## 次级精度限制与未覆盖范围

1. Cubox 把 “repeated saving, delayed retrieval, and accumulation” 合并判 supported。原文只说计划稍后读、经常未回看；不能据此断言实际完成“延迟取回”。整体已因另一子句 rejected，不产生有效支持泄漏，但不应宣称每个子断言都精确正确。
2. V2EX 的 “AI recommendation … discovery” 子句引用了 405–489 的“首次听说／导入”范围，却没有包含 368–405 的推荐句。完整 exact quote 和其他字段包含推荐过程，整体叙述成立，但该子句局部锚点不足以单独证明因果；适用性说明中“导入”也未完整落入其两段锚点。精确字符串命中不是局部语义蕴含通过。
3. 本批四项最终都是 context，并未实测应该保留 factual support／oppose 的正例，也不覆盖真实反证排除／有理由否决、全报告市场分离或四案例完整效果。保守策略可能压低可用事实量；既有 `withheldOpposition` 对已降为无关噪声的原反证仍可能让结论保持 unknown，另见 `applicability-independent-review-20261004.md`，不能据本批证明该设计限制已经消失。
4. 两项 passed 只代表原文陈述保留合理，不表示需求、采用、迁移或支付已经验证。当前结果不得包装为人工验收或 v0.7 总体验收。

## 可核对的最终 response

- Cubox：call `000002`，SHA-256 `2094ba00e31df0333011d280fc5cce439992c8f559ecf44fe3190eecef97151f`。
- Apicat：call `000003`，SHA-256 `6e7b0290e3689254e6c69f126f9a59e2082004e39c97d4cdbb639310bb5bbbe8`。
- Bookmarks：call `000005`，SHA-256 `128056e69e31d6f97ba5f4f73a813a0731db1ec9c45c53576bc2402dae8fa94f`。
- V2EX：call `000006`，SHA-256 `ca6375a7d9cd315e5daae348e668df8abb7447d9c1de0f87aada787f965adf6c`。

所有路径相对于 `prisma/backups/verification/bench-v07/quote-applicability-probe-20261004-r1/probe/calls/`；模型结果和原审核不得因本复核而原地改写。
