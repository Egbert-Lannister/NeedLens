# R12 → R13：同案例真实结果与新发现

记录时间：2026-10-15，America/New_York。案例：周末市集摊主备货建议工具。这里区分正式执行、诊断回放、工程核对和内容验收，不将任何一类替代另一类。

## 可复核的前后结果

| 项目 | 修复前 R12 | 修复后 R13 |
| --- | --- | --- |
| 首次真实请求 | SHA256 `25109bea21ab25cf45a9fbcf447bbdd9e926f4bf3dbbdc891c2842af169ca92a` | 相同 |
| 原始材料 | 78 条，311 条 claim rows | 原文逐值相同，claim rows 文件 SHA 相同 |
| 首次模型输出 | 英文市场 refs 为 q5、q9、q30、q41；q41 未被任一 finding 选择 | 模型自己输出全部空 selectionRefs 和空 market refs，没有选择 q41 |
| 实际修复调用 | 只能修引用字段，模型返回 `decline` | `registered_envelope_repair`，模型返回 `relocate`，重定位 12 个错误嵌套字段 |
| 实际终态 | failed，未生成已完成报告 | completed，生成报告；独立内容质量验收仍未通过 |
| 研究判断 | 中断 | insufficient / uncertain；四个假设均 insufficient |

新增 `registered-market-dependency-v4` 已在正式源码实现并通过离线边界回归，但 **R13 没有实际触发该分支**。R13 证明同一请求及原材料在新源码下能够完成受限报告，不能证明新增配对修复已在真实模型调用中成功。需单独执行并标注“原 R12 失败候选的真实模型修复回放”，不靠反复重跑等待相同错误。

R13 第二次输出仅移动字段，不改变语义叶值。独立工程重建候选 SHA256 与正式审计一致：`90584b315d0877331c93bb777866b504bb6736571c308d8d4e22d81b4158e08e`。

## 新发现：有背景事实，无可追溯引用

R13 报告第 35 行附近的实际文字：

> Public product descriptions indicate that inventory apps, alerts, CSV tools, barcode scanning, and related workflows exist

对应 finding 的 `citations=[]`、`contextCitations=[]`。这不直接证明该事实错误，却明确暴露了引用完整性缺口：读者不能从这段结论定位到支持其具体内容的原文。报告同时声明最终采用 0 条事实引用、0 条背景引用。

原因：`evaluation-narrative.ts` 的现有门禁核验显式 q/h/g/m 别名及 `[evidence:]` 的合法性；没有引用标记的自然语言事实不会触发这类检查。候选论断的 quote 检查也不能替代最终自由文案的事实—引用绑定检查。

处理状态：列为待修和内容验收问题；不自动补上 q41、不删除原始事实句、不改旧报告，也不把“没有错误引用 ID”报告为“引用质量通过”。新的门禁应允许真实的未知/范围限制不带事实引用，同时拒绝无依据的具体事实，不做案例关键词特判。

## 原始记录

- R12：`prisma/backups/verification/bench-v07/current-production-20261015-r12/sparse-engine3/2026-10-15T08-52-09-880Z-6ec7f0ef`
- R13：`prisma/backups/verification/bench-v07/current-production-20261015-r13/sparse-engine3/2026-10-15T09-19-13-554Z-79b9c208`
- R13 报告 SHA256：`160602ee2371c37d9c5ab5d4d5f833d65e6e000d3c91fb6c0c3ffb0fd0b6b8cd`
- R13 第二次模型回复 SHA256：`d5aad8e571e36168d57b19c5d0091d18269e2f9b840b401cb4d337832250a98b`
- R13 run SHA256：`40c251d009dddaa04f685eda181db4ca648419fab40aa3141d8876a18138fb57`
- R13 源码 SHA256：`92994945184a7f93dc7ab8163e375ebcb0ecd1794b0b22e1da1477a7c29c6af7`

原有 76 项技术审核失败、未覆盖中文市场、未验证付费等限制仍保留。测试操作员保存报告不是用户认可结论；`qualityAcceptance=false`、`humanReview=not_performed` 均保持。

完整语义复核只读准备检查覆盖全部 78 条材料、5 个完整原生产物、1759 个单元；8449 项引用/span 机械检查无非法项。但尚未外发本轮完整复核，机械检查不是语义验收；已知无引用背景事实应先修复，再对新版本重新验收。
