# Consumer versioned-r1 信息增量与停止依据审计

核验日期：2026-09-29。终态复核时间：2026-09-29 17:43:13 UTC。

本报告是独立只读审计，不是语义质量验收，也不是要求强行停止研究。核验没有修改代码、数据库、活跃 harness、冻结快照或停止参数，没有调用外部 API。唯一新增文件为本报告。

## 范围与固定来源

- 批次：`provider-versioned-repair-20260929-r1`；case：`consumer`。
- 冻结 source SHA-256：`9a3dbe66622d2f7649990a4d8fa81858719318f8afec2e6b53eede68a528e4e6`。
- semantic module SHA-256：`4d7f02c84635b73c5aa596b6df39af0824901d39a640f13a55865456634f3325`。
- 隔离库：[consumer research.db](WORKSPACE/Need2Code/prisma/backups/verification/bench-v07/provider-versioned-repair-20260929-r1/consumer-engine3/research.db)。父库来自 `provider-repair-20260929-r1/consumer-engine3/research.db`。
- 代码依据：[controller.ts](WORKSPACE/Need2Code/prisma/backups/verification/bench-v07/provider-versioned-repair-20260929-r1/snapshot/src/lib/research/v3/controller.ts:351)、[claims.ts](WORKSPACE/Need2Code/prisma/backups/verification/bench-v07/provider-versioned-repair-20260929-r1/snapshot/src/lib/research/v3/claims.ts:123)、[information-gain.ts](WORKSPACE/Need2Code/prisma/backups/verification/bench-v07/provider-versioned-repair-20260929-r1/snapshot/src/lib/research/v3/information-gain.ts:36)。

## 已核实事实

### 1. 四轮增量与现存信息键完全吻合

使用 SQLite `readOnly: true` 连接和显式只读事务，读取逐轮 evaluation、其保存的语义审计、原文、claim 标识及研究状态。在内存中转译并调用上述冻结版本的信息键纯函数；没有调用模型或引擎推进函数。每条事实审计均能按 hypothesis、原 statement、evidence ID 和 quote 唯一对应 claim；用于重建的材料按其入库时间限制到相应 evaluation 之前。

| 评估轮次 | 评估保存时间（UTC） | 数据库 newEvidenceCount | 重建增量 | 增量组成 |
|---|---|---:|---:|---|
| 1 | 16:39:43.110 | 8 | 8 | 初始事实型引用键 |
| 2 | 16:46:57.071 | 0 | 0 | 没有新信息键 |
| 3 | 17:23:04.923 | 4 | 4 | 三个事实型引用键，加一个 H3/zh 冲突状态键 |
| 4 | 17:33:16.498 | 1 | 1 | 仅 H6/zh 支持状态键 |

四轮并集恰好为当前 `informationKeys` 的 13 个键，既无缺项，也无额外重建键。现有键中没有 `evaluation-gap-v1` 的已解决缺口里程碑。

### 2. 第三轮有引用覆盖和来源核实提升，但不是三个独立来源

三个新增事实型键均来自同一 V2EX 主题 `990662`，其 `independentKey` 均为 `v2ex:cn.v2ex.com/topic:990662`：

| 假设／角色 | Evidence ID | 原文所能提供的信号 | 信息键前缀 |
|---|---|---|---|
| H1 / support | `cmumwsmf2008ohv6gd7e1d31o` | 关于收藏后不再看的讽刺评论 | `33b242de` |
| H1 / support | `cmumwsmds007bhv6gb7pjudti` | Pocket 内容积压，直到停用也没有读完的自述 | `b12a426b` |
| H3 / oppose | `cmumwsmex008hhv6gu6zj7733` | Instapaper 使用者认为免费版足够的自述 | `9782aeda` |

对应回复定位分别为 `#reply13914035`、`#reply13912605`、`#reply13914025`。这是数据库保存的来源定位，本次未联网重新访问。

三条回复于 16:46:59 UTC 入库，均为 `discussion / full / public_native_api`，具有作者、发布时间及单条回复定位。这些文字此前已出现于原始搜索摘要 `cmump521w00azhvfsr3slhj3b`：前两条可以精确匹配，第三条去除空白差异后可以匹配。原摘要为 `search_snippet / snippet / site_search:tavily`。因此改进主要是把已有摘要线索落实为完整原文和可审计引用，而不是三个全新的独立发现。

第四个新增键为 `["evaluation-state-v1","H3","zh","","conflicted"]`。它对应新纳入的满意反例与既有不满信号发生冲突。三个引用键按不同 claim／角色计数，并不代表三个独立 upstream；不得将这两个计数概念混同。

### 3. 第四轮唯一增量没有新增事实型引用

第三、四轮保存的全部 11 条事实型语义审计 JSON 完全相同，均为 10 条 support、1 条 oppose。

第四轮唯一新键是 `["evaluation-state-v1","H6","zh","","supported"]`。H6 从 `insufficient` 变为 `supported`，但其事实支持仍只有旧原文 `cmump66h100kthvfsejyw27pd`，即 V2EX 主题 `909825` 的 Pocket 保存失败、加载慢及求替代自述。这条原文于 13:13:34 UTC 入库，其 H6 support 审计时间仍为 13:15:43 UTC。

第四轮理由明确表示支持状态建立在这一名用户的报告上，同时仍保留英文覆盖、严重程度、切换成本、支付行为、普遍性等缺口，并提示少于两个独立上游来源。该轮新增背景评论不能被直接升级为新增事实支持或未知问题已解决。

已读取的三个旧 citation-unit 重审链中，角色分别为 `support → support`、`context → context`、`context → context`。观察到的增量不是这些旧单元的重审角色翻转造成的。

### 4. 语言和地域没有在键层面互填

新增键全部属于 `zh`，地域为空。计划将 `zh` 与 `en` 设为同等优先级，且语言不等于地理市场。英文材料仍是同一开发者的自述和宣传背景，没有事实型市场覆盖；上述中文增量不得计作英文市场进展，也不能推定中国地域覆盖。

## 推断与风险判断

1. **停止行为符合当前代码，但信息增量不等于新增原始证据。** `delta > 0` 会将 `noProgressRounds` 清零，只有连续两轮没有新键才触发 `no_new_evidence`。四轮据此为 `0 → 1 → 0 → 0`，与最终状态一致。评估持续表示 `needsPublicEvidence=true`、`needsUserEvidence=true`，且证据不足，其他停止条件也未满足。
2. **第四轮存在解释状态延后无进展停止的具体实例。** 新增的仅是 evaluation 状态键，未增加事实型 citation。它是代码明确允许的一次解释里程碑，不能称为新独立支持。已计入的同一个状态键不会因再次重复而继续加分；本次没有证据证明无限循环。
3. **第三轮的语义质量尚未通过验收。** 讽刺评论不证明实际痛苦；没有读完积压不等于完全没有回看。Instapaper 反证审计的 reason 承认没有说明“保存却很少回看”的目标行为，却给出 `audienceFit=match`；这与严格目标人群匹配要求存在张力。相关审计自己的 limitations 也承认单人自述、缺少频率／严重度和需求验证。H3 冲突里程碑依赖这一待复核的受众判定。
4. **不能仅据此判定继续补采是 bug。** 第三轮有可解释的来源核实及反向信号；第四轮新增上下文可能促使模型重新解释 H6 的“存在产品信号”阈值。现有工件不足以判定该变化是合理重解释还是随机标签漂移。本报告不注入停止条件、最大轮数或其他运行控制。

## 当前终态核对

终态复核与本报告的四轮分析一致：

- 数据库：`status=failed`，`stage=analyzing`，`round=5`。
- 只有第 1 至第 4 轮 evaluation；没有第 5 轮已保存评估，不能为第 5 轮归因信息增量。
- `noProgressRounds=0`，`lastEvidenceCount=13`，`informationKeys.length=13`，`stopReason=null`。
- [metrics.json](WORKSPACE/Need2Code/prisma/backups/verification/bench-v07/provider-versioned-repair-20260929-r1/consumer-engine3/metrics.json)：`failed_not_accepted`，`RESEARCH_STAGE_FAILED`，118 条 evidence；`humanReview=not_performed`，语义引用准确性仍待审。
- [child-results.json](WORKSPACE/Need2Code/prisma/backups/verification/bench-v07/provider-versioned-repair-20260929-r1/child-results.json)：consumer 子进程退出码为 1。

因此终态是第五轮分析失败，不是通过无进展停止策略正常结束，也不是质量验收成功。本核验不将失败原因归结为上述信息增量风险；仅凭这些终态字段无法证明二者有因果关系。

## 证据限制

- `ResearchGapV3` 没有保存每轮完整历史版本，不能重建所有 gap 状态的逐轮变化；已保存 finding gaps 和现存信息键只能支持本报告所述有限结论。
- 重建使用每轮已保存的 audit 和能唯一对应的 claim 标识；历史 claim 的所有中间抽取过程并未全部单独快照。本次重建的键与数据库完全一致，但这不是对所有历史模型输入的逐字复原。
- 活跃期间数据库读取在各自事务内一致；审计目录的多次读取并非同一个跨文件事务。终态 metrics 记录审计 closure 已验证，本报告没有代替专用汇总器重做全部 archive 的闭合哈希验证。
- 没有用户访谈、支付材料或人工行为观察。条目数、模型支持标签、模型调用成功及流程推进均不能代替真实需求验证。
