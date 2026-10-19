# 实验地域归属与材料导出回归

日期：2026-10-04。工程离线回归，真实临时 SQLite 与合成内容；模型调用使用 mock，并在 claim 路由测试中禁止 fetch。不是参与者实验结果、真实模型效果或人工验收。

## 修复

- `revisions.ts`：用户提交实验结果并显式填写已批准的 language／region 时，保存 `marketVerified: true` 供既有分析调度／`claimMarket` 按地域路由。该旧字段在此仅表示**有明确的归属声明**，不是独立真实性验证：同时保存 `marketAttribution: user_attested`、`marketIndependentlyVerified: false`、提交人／时间／具体地域及限定说明。语言或计划本身不能推导地域。
- 没填地域则 `marketVerified: false`、归属 unknown，没有地域 attestation；计划只有某一地域时，这些材料不能悄悄补入该地域。越界语言／地域仍拒绝，须重新确认研究范围。
- 自述与亲自观察仍分别处理。用户的地域声明不验证人群身份、需求、支付或材料真实性；`private: true`、`paymentVerified: false`、`independentlyVerified: false` 保留。历史证据／快照不回填或改写。
- `experiments.ts`：Markdown 导出现在包含卡片的 `materials`，保留未验证实验、待确认阈值及功能／假设映射。空材料列表不会补造材料。

## 验证

命令：`node node_modules/vitest/vitest.mjs run src/lib/research/v3/revisions.test.ts src/lib/research/v3/experiment-export.test.ts src/lib/research/v3/experiments-context.test.ts`。

普通沙箱启动 Vitest 时遇到 subprocess EPERM，随后以获准的本地测试子进程方式重跑；没有网络模型请求、没有修改真实研究数据库。

结果：**3 文件、27 测试通过**。包括真实临时 SQLite 迁移、正式 `mutateResearchInsights` 提交、新 revision、分析任务选择、`extractClaims` 合成模型路由、私有记忆保存、旧快照不变和重复提交幂等。新增地域测试覆盖 self_report／observed、未填地域、错误地域、错误语言及空白地域。

`node node_modules/typescript/bin/tsc --noEmit` 通过。

边界：这证明合法用户材料不再因缺少地域路由标记静默消失，不证明用户的地域声明独立真实，也不证明模型能准确解释实验观察；后者仍需按正式语义复核与结论确认路径执行。
