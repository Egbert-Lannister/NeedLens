# Fresh R2：四案例 V3 中途计划与采集范围核对

2026-10-05，Codex 工程 AI 只读结构审查。以下四份原生 step 均为 **revision 1 / round 1 / running / analyzing**，并非最终报告、语义验收或九源采集通过。只读取已保存 JSON；不联网、不调用模型、不写数据库、不修改冻结计划/包或质量标签，也没有人为追加采集任务。保留原生行为用于公平对照。

## 固定观察记录

共同前缀：`prisma/backups/verification/bench-v07/fresh-comparison-20261004-r2/`。下列路径与文件字节 SHA-256 唯一定位本观察，不自动取后续“最新/更好”的 step：

| 案例 | arm 下 execution / step | 保存时间 UTC | step SHA-256 |
| --- | --- | --- | --- |
| consumer | `consumer-engine3/resume-interruption-2026-10-05T01-46-39-609Z-763cf559/step-000136.json` | 02:42:38.955 | `8b9a391d7b19eba005611da622ec579b3982843853f857bbe1047257d1d3c6c1` |
| developer | `developer-engine3/execution/step-000164.json` | 02:42:57.924 | `37eec681094c409c35d9d39650e9a471fec83efcdc6169bea29c7c33530ce447` |
| specific | `specific-engine3/execution/step-000134.json` | 02:45:02.684 | `c3969a4aa4942881c2e469f6973304f40483cb3ba5f3d083b163fa5d38a53442` |
| sparse | `sparse-engine3/execution/step-000139.json` | 02:45:09.812 | `f744940a88d492fc1fbaa9f0f4a114e26dd3f647d1cd2bbee8e950b4a5b0467e` |

核对对象为 `run.research.plan`、`tasks`、`evidence` 和原生来源状态/每任务 `result.coverage`。全部计划都有独立 `zh`、`en` 市场，priority 同为 1，未指定地域。来源/任务目标语言不等于实际正文语言，App Store 的 `us` storefront 也不证明被研究用户身处美国。

## 材料数量不能等同于有效证据

下表“语言已核验”只表示保存的 `metadata.languageVerified=true`（包括内容启发式检测），不是人工语言验收、真实性、相关性、独立来源或语义支持。`discussion` 也不自动证明符合目标人群。

| 案例 | 总记录 | 搜索摘要 zh / en（均 languageVerified=false） | 语言已核验 discussion zh / en | 未核验 discussion zh / en | 语言已核验 product_description zh / en |
| --- | ---: | ---: | ---: | ---: | ---: |
| consumer | 77 | 11 / 38 | 0 / 0 | 0 / 0 | 0 / 28 |
| developer | 145 | 40 / 33 | 31 / 32 | 8 / 1 | 0 / 0 |
| specific | 79 | 36 / 4 | 5 / 32 | 2 / 0 | 0 / 0 |
| sparse | 93 | 20 / 37 | 9 / 0 | 0 / 0 | 0 / 27 |

developer 的更正明确为：未核验正文共 **9 条＝8 条中文标签＋1 条英文标签**，不是 9 条中文。中文未核验部分是 GitHub 7、V2EX 1；英文未核验部分是 Stack Exchange 1。已核验中文为 GitHub 23、V2EX 8；英文为 Stack Exchange 32。

## 重点一：consumer 的中文正文与用户记录尚缺

- 四个首批发现任务：知乎中文 `T1/support`、小红书中文 `T2/challenge`、Reddit 英文 `T3/support`、App Store 英文 `T4/challenge`。`intent=challenge` 只是寻找反证的任务意图，不表示已经获得反证。
- 知乎 10、小红书 1 个正文任务因浏览器 Sidecar 配置/令牌条件失败；Reddit 10 个正文任务因 Data API 资格失败。它们的 coverage 明确为 body/replies unavailable，并明确访问失败不是需求或评论不存在。
- App Store 28 个正文任务为 partial：body complete、**replies unknown**，范围是公开竞品 storefront，不是 App Store Connect 自有应用数据。保存的 28 条全部是 `product_description`，没有用户评论记录；不把“未知是否取到评论”写成“确认没有评论”。
- 所以当时只有英文供应商宣传正文，没有已核验中文正文，也没有任何语言的用户评论记录。49 条 discovery 摘要不能填补正文/评论缺口。
- 计划批准九源，但 V2EX、GitHub、Stack Exchange、Hacker News、Google Play 当时尚未执行。不能把它们的 available/registered 状态算接入或覆盖通过。
- 核心假设反证登记仍缺 `H1/en、H2/en、H3/zh、H6/zh`；原生 assumptions 已明确延后、不得把未采集算完成。H4 切换成本、H6 支付均 `requiresDirectFeedback=true`，首批未直接采集 H4，H6 仅与英文 App Store 任务关联。

**最终必须核查的风险**：后续是否在原批准范围内针对中文正文/用户声音缺口补采，或明确说明剩余可执行源为何未采；不能仅因已选来源权限失败就声称缺口只能靠用户或需求不存在。若最终把 App Store 宣传或 discovery 摘要包装成真实用户记录/双语需求覆盖，应记录为实际问题。当前仍在分析，没有据此宣判停止策略失败，也没有人为补任务。

## 重点二：developer 的英文 GitHub 反证发现失败

- 计划仅批准 GitHub、Stack Exchange、V2EX、Hacker News 四源；HN 当时未执行。与“总连接器支持九源”是两回事。
- 中文 GitHub support、英文 GitHub challenge、英文 Stack Exchange context、中文 V2EX challenge 共四个首批任务。英文 GitHub 反证任务 `t2` 失败，原生 task ID 为 `cmuulcyta000hhvm8d53nls75`，query 为 `duplicate issue triage bot false positive`，关联 h1–h4。仅记录通用 `Source request failed; inspect source configuration or retry`，本审查不把它擅自解释成权限、配额或“没有反证”。
- 其余英文正文来自 Stack Exchange；不能把它当已完成 GitHub 特定的误报/误合并调查。中文 V2EX 有一个非 topic URL 被明确拒绝，其余 9 个正文任务完成；原始来源保留，无身份替换。
- 评论范围仍受限：30 个 GitHub 正文任务中 20 为 `none_confirmed`、10 为 partial；33 个 Stack Exchange 任务的 replies 全为 partial；V2EX 8 partial、1 none_confirmed。完成一个批次不表示平台评论全取完，任务数也不是去重后材料数。
- 核心 h5“真实仓库中净减少工作量且错误可接受”、支持 h6“信任/采用/支付”均 `requiresDirectFeedback=true`；四首批任务未直接关联 h5/h6，h5 双语反证在 assumptions 明确延期。没有真实仓库试验、使用测量或支付材料。

**最终必须核查**：是否保留失败的英文 GitHub 反证缺口并进行有据补采/受限交付；实际省时、授权、采用和支付不能因检索到问题/解决方案而自动变成通过。

## 另外两例与市场隔离

- **specific**：中文标签 GitHub challenge `t2` 实际采用英文 query `Postman to Bruno migration`。30 个 GitHub 抽取任务中，28 条保存正文被正确识别为英文，2 条语言未核验；不能按 `task.language=zh` 将这 28 条填入中文反证覆盖。中文已核验正文只有 V2EX 5 条；英文 32 条为 GitHub 28、HN 4。Stack Exchange 发现为空；6 个 HN 抽取中 2 个返回 empty，均不是“无迁移需求”。核心 h2 实际迁移成本/失败、支持 h4 群体代表性均要求直接反馈。最终还须检查真实中文反证不足、公开个案不能自动代表独立开发者总体。
- **sparse**：中文有 9 条已核验 V2EX discussion，是否为周末摊主须另做语义/人群核查；英文仍只有 27 条 App Store 宣传正文，没有英文 discussion/review。知乎 10 个正文需配置、Reddit 10 个正文资格不足，另 1 个 V2EX URL 非主题而拒绝。`h1/zh、h1/en、h2/en` 反证明确延期；h4 重复使用/支付 `requiresDirectFeedback=true`。不得用中文邻近行业讨论替代英文覆盖，也不得把宣传、平台权限受限或缺少一手材料解释成摊主会买/不会买。

四例原生失败 coverage 均把访问失败与无需求/无评论区分；本次未发现结构层面将失败写成“需求不存在”。但尚未检查最终评估/报告是否遵守这些限制。下一步是观察原生缺口评估、补采、停止与产物，而不是给冻结样本补造更好的计划。
