# R6 稀缺案例：市场引用局部修复独立核对

日期：2026-10-04；复核运行时间约 16:16 UTC。复核者：Codex `scope_memory_review`（工程 AI 独立审查，不是用户人工验收，也不是第二次外部模型判定）。本次只读取已封存的公开材料与失败记录；未请求网页、未调用模型、未改研究数据库或冻结目录。

## 真实失败与边界

封存执行为 `current-production-20261004-r6/sparse-engine3/2026-10-04T15-27-36-725Z-7da77901`。真实请求和返回位于该目录的 `calls/000001.request.json` 与 `000001.response.raw.json`。

- 请求文件 SHA-256：`35a4ab5261b7a7a9a828baddb7d5f920a862af4cb91acf36aec310dac0343dc9`。
- 响应文件 SHA-256：`f28c0f6e9332393c84ccf2785063d7b6c439ce5519a99bbc7dd432585f9f772c`。
- 模型正文 SHA-256：`d535add6ee772a06ed34bf4588b353b4fa95744cf7c63d51e73233298f010d13`。

真实初稿 `markets[1]` 是 `m1` 英文市场，引用数组为 `q6,q7,q10,q16,q20,q21,q33,q35,q39,q52`。其中 q7、q33 没有被当前假设判断选中，生产校验以 `MARKET_SELECTED` 拒绝。这不是“没有需求”，也不能因为 HTTP 200 就当作有效研究结论。原失败、原请求和模型返回没有被测试补丁覆盖。

## 补丁独审

审查范围为 `model-field-repair.ts` 的市场数组叶子注册、`model.ts` 的可信诊断及局部修复载荷、`v3/evaluation.ts` 的调用配置和完整候选复核。没有将其他同步开发内容作为本次审查通过范围。

- 只有服务器登记的 marketRef、已存在的市场对象、精确 `markets[i].refs[j]` 路径及可信 `MARKET_SELECTED` 诊断能够申请修复。市场数组重排不改变身份绑定；重复身份、跨市场、截断或伪造诊断拒绝。
- 局部替换限于 refs 数组，允许范围取可信权限的交集，不是并集。所有未出错引用必须保留原相对次序，不能重复或增加数组长度。
- 市场身份、市场文字、其他假设、整体结论都不能由这一权限改写；其他不具备已登记修复权限的错误仍拒绝。合并后重新运行完整候选校验；若剩余论述不成立应拒绝或 decline，不能以删引用代替语义核验。
- 保留一次有界局部修复，不增加整篇重新生成或静默自动删除。代码没有因为 q7/q33 的本次内容而硬编码删除它们。

独立重跑 7 个定向测试文件，**125/125 通过**（4 个 `model-field-repair*.test.ts`，以及 `evaluation-market-repair-replay.test.ts`、`evaluation-field-repair.test.ts`、`evaluation-candidate.test.ts`）。首次沙箱启动出现 `spawn EPERM`，没有运行测试；经允许子进程后重跑通过。测试均为离线边界/测试替身；真实 R6 重放只演示叶子替换与其他字段不变，不是模型真实修复成功，也不是语义终态验收。

审查时文件 SHA-256：

| 文件 | SHA-256 |
| --- | --- |
| `src/lib/research/model-field-repair.ts` | `9bf6c315112d0f0acc0824aff65ccaae05e5ff9210d799fd5d687280ead76c0c` |
| `src/lib/research/model.ts` | `ef53ff1dbbc1827fbd7f76cdc6d12d33c3346da879b55d526f911c0260457abb` |
| `src/lib/research/v3/evaluation.ts` | `7a218a6dd5af79d2b67c95c1ad6d2bad0f5167a0659a389f0d74b90016c15189` |

## 原文层面观察

以下判断只对封存请求中的精确 `quote` 成立，不借 `before`、`after` 或同产品其他片段补充功能。引用来自美国 App Store 英文店面的 `itunes_public_lookup` 产品介绍；这些来源的 `directFeedbackVerified` 与 `paymentVerified` 都为 false。美国店面不证明作者、采用者或目标用户都来自美国。

| 引用 | 已保存原文内容与解释限度 |
| --- | --- |
| q7 / Inventory Tracker (`6756991086`) | 宣传小商户、商店和仓库的库存管理、避免过量/短缺与进出库存能力。不是周末市集摊主的观察，也不是该人群无需新产品的决定性反证。 |
| q33 / Boxflow (`1209159428`) | 宣传补货/日期提醒、自定义字段和可选周/年订阅。不能证明实际购买、采用或目标摊主需求。 |
| q6 / StockM8、q16 / Tookstock | 精确片段分别写有实时提醒，以及库存上下限。保留它们能够支持“市面工具宣传 alerts/thresholds”的背景描述，不证明实际效果。 |
| q35 / Stock List、q39 / Inventory Now | 片段分别写有 spreadsheet/CSV，以及 CSV 导入导出。不能据此认定摊主正在使用表格、迁移成本低或功能适用。 |
| q10 / Sortly、q39 / Inventory Now、q52 / Nest Egg In Cloud | 写有订阅安排或标价，可支持商业模式背景，不是付费意愿、成交或留存证据。 |
| q20 / Partender | 厂商产品介绍中嵌入带客户名字的宣传引语。仍是厂商挑选的 testimonial，不是独立抓取的评论、访谈或验证过的效果数据；与 q21 是同一原文来源，不能计两份独立支持。 |

工程 AI 判断：仅就这份初稿的市场背景摘要而言，保留引用已有上述功能/商业模式的来源，去除未登记 q7/q33 不会抹去已观察到的目标摊主决定性反证。但是，不能把这种局部观察泛化成“删掉任意未选引用都安全”。中英文覆盖、目标人群痛点、普遍程度、实际行为与付费仍应保留未知；没有新增一手材料。

后续必须另记：新冻结源码的真实续跑、真实修复返回、最终报告以及独立语义复核。本文不表示这些步骤已完成。
