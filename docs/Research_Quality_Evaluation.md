# 研究质量评测

`evaluate-research` 提供两项分开的离线检查：按证据缺口安排任务的策略回放，以及导入研究输出的规范化评分。它不启动研究任务，不调用模型、来源、应用数据库或外部服务，也不修改审批、权限和调用账本。

本轮案例与标签由开发代理编写，属于公开可审阅的合成材料，尚未经过独立人工复核。案例覆盖用于检查具体规则，不能代表真实市场分布或证明模型研究质量提高。

**真实问题评测集**：`benchmarks/research-real-v1/` 用冻结的真实公开资料运行完整研究 Agent，由 LLM 评审把观察映射到人工审阅的参考事实，再用本页的确定性评分器打分，并支持版本间配对对比与评审校准。命令（`benchmark-build-pool`、`benchmark-run`、`benchmark-score`、`benchmark-compare`、`benchmark-calibrate-judge`）、标注规则与结果解读见[该目录的说明](../benchmarks/research-real-v1/README.md)。

**六例标注试点**：[`research-pilot-v1`](../benchmarks/research-pilot-v1/README.md) 固定六个开发案例，提供 60 条待审事实、完整原文和[独立人工清单](../benchmarks/research-pilot-v1/HUMAN_REVIEW.md)。`benchmark-validate-suite` 离线校验套件；`benchmark-prepare-review` 生成内容绑定的确认单；`benchmark-approve-labels` 只根据完成的人工作证创建新的已审套件。所有确认初始为空，草稿不进入正式汇总。真实评分补充全样本覆盖统计、运行与评审绑定、未匹配观察和长文人工审阅模板；人工评审校准使用绑定运行的 v2 模板。这些流程和结构检查不代表真实模型质量已经测量。

## 运行

在已安装项目的环境中执行：

```sh
python -m need2code.cli evaluate-research --output-dir data/research-quality-check
```

输出目录必须不存在。命令创建：

| 文件 | 内容 |
| --- | --- |
| `report.json` | 按案例的策略选择、质量指标、门槛、覆盖率、可比配对和用量 |
| `report.md` | 简短说明及评测局限 |
| `cases.json` | 当前案例、原文、来源分组、事实与结论标签 |
| `reference-results.json` | 按标签生成的示例输出，明确标记 `synthetic_reference` |
| `results-schema.json` | 可导入结果的完整 JSON Schema |

未导入结果时，`model_quality.status` 和 `gates.imported_model_criteria` 均为 `not_measured`。此时退出码 0 仅表示合成策略案例通过，不能解释为模型质量验收通过。

## 策略回放

回放直接调用生产所用的 `investigation_priority.rank`，比较：

- `legacy_order`：取输入候选列表第一项，作为确定性候选顺序基线。
- `gap_priority`：取按缺口、已知证据状态、多样性调查机会、重复和失败风险排列后的第一项。

这不是旧协调模型与新协调模型的 A/B 实验，也不能把两项策略命名为 `bounded` 与 `tools` 的模型效果。两种运行模式都可以使用新调度策略。

当前 8 个策略案例分别检查：优先调查另一已批准渠道、核心缺口优先、避免重复原文、降低已失败调查的优先级、截断窗口保持未知、在仅观察到支持时优先分析反证缺口相关的非重复原文、先处理已有材料再请求用户输入，以及缺少直接用户证据时在合法边界请求补充。预期允许集合是单独写入的标签；新增场景应先由审阅者确定允许行为，再运行策略。公开标签适合回归，不应作为独立泛化表现的估计。

## 研究输出的评分合同

当前 8 个研究案例覆盖重复转载、付费证据缺口、人群差异、试用不能替代购买、有限范围的正向和负向结论、含 emoji 的 UTF-16 引用，以及撤回材料不可引用。

输出使用严格结构：

```json
{
  "findings": [
    {
      "fact_id": "trial_click",
      "statement": "One visitor clicked a trial button without a recorded account or purchase.",
      "citations": [
        {
          "evidence_id": "i1",
          "quote": "One visitor clicked the trial button; no account or purchase was recorded.",
          "start": 0,
          "end": 74
        }
      ]
    }
  ],
  "verdict": "insufficient",
  "independent_source_count": 1,
  "direct_feedback_sufficient": false
}
```

`direct_feedback_sufficient` 可显式为 `null`，表示该输出未作此项判断；对应指标保留未测量，不自动满足整项通过门槛。

`start` 与 `end` 是原文的 UTF-16 code-unit 起止位置，`end` 不包含在片段内。实际可评分示例以命令生成的 `reference-results.json` 为准。

评分采用有意受限的规范化事实合同：`fact_id`、`statement` 必须与审阅后的标签一致，引用必须精确匹配允许的原文位置，并覆盖该事实标注的支持片段。真实模型使用不同但可能等义的措辞时，报告将其列为 `unmatched_statement_indices`，需要人工判读；评测器不会自动判断任意长文的语义等价性，也没有隐藏的 LLM 评分调用。

主要指标：

| 指标 | 解释 |
| --- | --- |
| `critical_fact_recall` | 有有效支持引用的关键事实覆盖率 |
| `critical_counterevidence_recall` | 关键反对证据的覆盖率；案例没有此类标签时为 `null` |
| `annotated_claim_precision` | 符合规范化事实及支持引用合同的输出比例；重复事实不重复得分 |
| `unmatched_or_unsupported_claim_rate` | 未匹配标签或缺少支持引用的比例，需要结合未匹配清单审阅 |
| `citation_accuracy` | 引用 ID、授权标签、UTF-16 范围和原文文本均正确的比例 |
| `independence_accuracy` | 声称的独立来源数是否等于有效引用的来源分组数 |
| `verdict_accuracy` | 结论是否属于案例允许的结论集合 |
| `direct_feedback_accuracy` | 是否遵守案例标注的直接反馈充分性判断 |

引用正确只证明片段完整性，不能单独证明陈述受到支持；事实与来源关系及支持片段也必须匹配。来源分组是案例中明确给出的标签，镜像转载与原帖属于同一组。不同来源或域名本身不自动成为独立支持。评测文件的授权标签只用于测试案例，不能替代生产环境的实时权限检查。

每个案例的 `meets_case_criteria` 要求：关键事实完整、没有未支持或重复的事实、存在且全部引用有效、来源计数正确、结论和直接反馈判断正确。不存在引用或输出时，相应精度为 `null`，不会以空集合产生 100% 分数。汇总使用有测量值记录的宏平均，并同时报告有效记录数。

## 导入真实模型结果

1. 使用相同案例问题、允许的证据、模型及研究策略分别执行 `bounded` 与 `tools`。保留原始输出、运行配置、模型和来源调用账本，用于人工审阅；此命令不会代为启动这些调用。
2. 按 `results-schema.json` 转换为规范化输出。人工映射只允许确认等义的事实标签；不得补入模型未发现的事实、替换错误引用或修正其原始结论。把模型没有覆盖的事实保留为缺失。无法确认等义时保留未匹配输出，审阅后单独记录处理依据。
3. 顶层 `suite_sha256` 使用当前报告中的哈希；案例、原文或标签改变后必须重新导出并重新建立可比结果。每条记录填写 `case_id`、`mode`、`run_id`、`model_id`、`strategy_protocol`、`provenance`、`output`。真实导入标记 `provenance: "model"`，合成和人工参考分别使用 `synthetic_reference`、`human_reference`。
4. 同一比较组填写相同 `comparison_id`。只有同一案例、比较组、模型和策略中恰好一条 `bounded` 与一条 `tools` 模型记录才形成配对；其他记录只做单项评分。重复实验应使用新的比较组。
5. `usage` 可记录模型调用数、来源页数、输入／输出 tokens、耗时和估算金额。未知项设为 `null` 或省略；缺失不会被当作零成本。部分记录有用量时仅显示 `observed_subtotal`，总量仍为 `null`。

```sh
python -m need2code.cli evaluate-research --results data/my-research-results.json --output-dir data/research-quality-import
```

`provenance: "model"` 是导入者提供的来源声明，离线评分器不能证明供应商实际执行过这些请求。保留账本及原始输出是结果审阅的一部分。`reference-results.json` 即使导入，也只能作为参考合同自检，模型质量仍显示 `not_measured`。

## 从应用运行记录评分

`export-research-quality` 从指定研究的数据库记录导出可审阅材料。它不启动研究、不调用外部服务、不修改调用账本：

```sh
python -m need2code.cli export-research-quality --owner-id OWNER --project-id PROJECT --run-id RUN --revision 1 --output-dir data/run-quality-review
```

目录包含 `review-bundle.json`、`annotation-template.json` 与 `annotation-schema.json`。导出包含原文及版本身份、原始模型输出、已选观察与结论、调度和步骤记录，以及分开的模型／来源物理尝试统计；不导出配置凭据、认证头或调用目标。进行中的运行可以导出，但明确记录覆盖状态，未评分时质量仍为 `not_measured`。导出文件包含授权研究内容，是供审阅的本地副本；其哈希或来源声明不能替代应用权限。

审阅者按 schema 填写模板：研究案例的事实、关键反证、来源独立分组及可接受结论，以及观察到事实标签的等义映射和理由。原文必须与导出完全一致；不得修改原始结论、替换引用或补充运行没有发现的事实。未映射的观察继续参加评分，不能靠省略不利输出提高分数。标注需注明审阅者以及开发集／保留集归属。

```sh
python -m need2code.cli score-research-run --owner-id OWNER --project-id PROJECT --run-id RUN --revision 1 --annotations data/run-quality-review/annotation-template.json --output-dir data/run-quality-score
```

评分重新读取数据库、检查当前及历史材料依赖的权限，核对导出哈希，并要求完整可审计的评估和与确切输入、请求及用量绑定的模型账本收据。大字段及递归材料依赖在读取前检查累计记录数与字节预算，超限明确拒绝。撤权、删除、原文或运行变化会拒绝旧标注继续评分；应重新导出并审阅。仅有手填 `provenance: model` 或保存的导出文件不能通过此入口。结果输出 `run-report.json`，同时保存本次重新验证的包、人工标签、原始陈述和规范化映射审计。输出目录必须不存在。导出受记录数与体积上限约束，评分沿用每案例最多 64 条原文、32 项事实、64 项输出观察的合同；超出时明确拒绝，不静默截断后给分。

计数保留失败、未知结果和重试的物理尝试；缺失用量保留 `null` 及可观测下界。报告保留模型、运行模式、调查策略和循环协议，便于比较相同材料、标签和模型下的不同配置。单次运行得分不代表策略提升；现有离线配对仍仅比较符合条件的 `bounded`／`tools` 输出，不把循环版本差异误作运行模式效果。首次关键证据核验耗时仍需在执行前注册关键事实标签；真实运行未满足这一条件时保持未测量，单步已核验观察的时间和成本另行记录。

评分范围是编译评估采用的结构化观察，不是任意产物长文的语义审稿。直接反馈指标仅反映已注册的直接反馈门槛，不能解释为调查样本充分。人工标签与等义映射仍需独立抽审；接通真实记录并不自动获得真实质量结论。

独立人工案例也可使用原离线命令：`evaluate-research --cases CASES.json --results RESULTS.json --output-dir NEW_DIRECTORY`。该路径继续不读取应用数据库，其导入来源声明不等同于上述数据库收据验证。

## 门槛与比较的解释

退出码由顶层 `passed` 控制：合成策略案例及所有已提供输出都满足各自标签合同才返回 0。任何已导入的严重错误输出会使门槛失败；这包括示例输出被改坏后的自检。报告将门槛分为：

- `gates.synthetic_policy`：合成策略案例通过或失败。
- `gates.supplied_outputs`：未提供、通过或失败。
- `gates.imported_model_criteria`：`not_measured`、`passed_on_reported_cases` 或 `failed`。

只导入一个案例并通过，表示这一个已报告案例符合合同；报告保留覆盖数，例如 `1 / 8`，不会变成整个研究能力验收通过。没有有效配对时，`paired_comparison.status` 为 `not_comparable`；有配对时仅给对应案例各指标的 `tools - bounded` 差值，不输出未测量的胜率。

正式评估前，应由独立审阅者复核或扩充标签，保留未用于策略调整的案例，记录失败实例及人工映射过程，并对真实研究结论做抽样审核。合成回归与真实效果验收应分别报告。

## 单步调查收益与成本

小步循环提交采集、分析或核验结果时，会在同一事务中保存 `research-investigation-outcomes-v1` 收据。收据不保存原文或模型正文，记录冻结步骤、候选、目标缺口、原文版本、审核哈希及并行批次。重放不会重记收益或改变首次记录时间；失败记录不能授予重试权限，也不充当物理调用账本。

收益以同一原文内容／来源分组／假设／市场／角色的首次通过审核观察去重。分析完成仍属待核验，重复材料、失败和没有新增核验信息分别记录。后续同角色的核验观察保留关联，但不会因为改写措辞反复记收益。这里的“反对证据”不自动等于人工标签中的“关键反证”，也不证明研究缺口已经回答。超出观测窗口时明确记录覆盖不全，不能作为零收益依据。

收益归属于共同贡献的采集→分析→核验链。并行批次、历史原文快照及共享成本保留标记；没有建立独占因果关系。导出通过既有账本校验器绑定物理尝试，未知用量保持 `null`，失败及未知尝试不会变成免费工作。整项研究成本还包括协调器、规划和评估等开销，不能把链成本之和当作整项总成本。

`export-research-quality` 和 `score-research-run` 已包含这组记录。只需检查不含正文的收益和成本时使用：

升级后新增导出字段会改变审阅包的摘要。旧人工标注需重新导出、核对并更新包绑定；评分不会静默接受旧摘要。此变化不重写已冻结的模型请求或调用收据。

```sh
python -m need2code.cli export-investigation-outcomes --owner-id OWNER --project-id PROJECT --run-id RUN --revision 1 --output-dir data/investigation-outcomes
```

输出 `investigation-outcomes.json`。读取时重新验证当前材料权限、原文和审核依据；撤权、删除或内容变化使相关收益失效，保留历史收据供审计。内容清除仍遵守原有删除机制。旧运行没有收据时标为 `not_recorded`，不根据现有材料补造过去的执行时间。

## 固定资料池对照与真实运行配对

```sh
python -m need2code.cli evaluate-investigation --output-dir data/investigation-comparison
```

该命令无需数据库、网络或模型，输出 `comparison-report.json`、`replay-manifest.json`、`replay-schema.json` 和 `matched-run-schema.json`。自定义实验通过 `--suite FILE.json` 提供。严格清单固定计划摘要、原文／动作响应池、模型标识、运行模式、并行度与预算。两组只允许改变循环开关或策略配置其中一项；不能同时改变 `bounded/tools` 和调度策略。

回放使用生产排序和并行选择规则，按依赖逐步释放原文、分析和审核结果；候选选择只能看到当时可用的审核观察。人工事实答案用于评分，不用于决定下一步。来源失败不能释放材料，并行成本按整批计入，预算不足不隐式增加额度。报告比较关键反证召回、未支持判断、引用准确度、预注册关键事实的首次核验调用数／模拟耗时及总用量。模型评估结论和来源独立性判断没有执行，因此结论、独立性准确度与直接反馈判断仍是未测量。

默认清单包含循环与配置对照的合成案例，开发资料与留出资料分开。固定响应无法模拟模型在不同上下文中改变输出，模拟耗时也不是实际延迟；其状态始终为 `controlled_simulation`／`synthetic_only`，不能解释为真实模型效果提升。

已有真实运行使用另一入口：

```sh
python -m need2code.cli compare-research-runs --owner-id OWNER --manifest matched-runs.json --output-dir data/matched-runs
```

清单合同为 `controlled_eval.MatchedRuns`：包含同一案例及公共配置、两个独立运行的项目／运行／修订身份、人工标注文件路径，以及各组从案例原文 ID 到实际材料 ID 的一一映射。可使用上一步导出的 `matched-run-schema.json`，也可以通过 `MatchedRuns.model_json_schema()` 生成 schema。命令重新读取数据库、授权并评分，检查计划、模型、标签、原文和配置；不接受两份已保存的得分 JSON 冒充真实运行。仅匹配最终材料无法证明执行前可用资料池相同，所以报告明确标为 `matched_observational`。数据库收据也不能独立证明供应商执行或人工标签正确。

## 调度与停止策略校准

```sh
python -m need2code.cli calibrate-investigation --reports data/investigation-comparison/comparison-report.json --output-dir data/investigation-calibration
```

命令写入 `calibration-report.json`；有满足门槛的配置时另写 `profile.json`。它验证报告摘要和分组、重算指标差值，在开发案例上选择唯一候选，再用独立留出案例验收这一候选。循环对照不能用来选择参数，会明确列入排除清单。默认至少各两例；`--min-development-cases`、`--min-holdout-cases` 可显式调整，报告保留数值。开发和留出不得复用原文；重复案例不能增加样本量，不同模型、模式、预算或基线必须分开校准。

门槛要求逐例质量不退化，优先比较关键反证和关键事实覆盖、未支持判断及引用，再比较调用节省。缺失质量指标不能当作零，未知金额不能变成成本改善。开发集平局、样本不足或留出失败均不推荐配置。校准结果会注明合成或观察性依据，`real_controlled_benefit` 保持 `not_measured`，不自动应用。这是确定性的配对验收规则，不是统计显著性或泛化证明。

使用配置时，在**新建 Agent 研究**页展开“使用评测后的策略配置”，选择 `profile.json`；或创建 API 显式提供 `agent_policy_profile` 对象。允许调整的只有反证／分歧／来源多样性奖励、重复采集／来源失败惩罚，以及最多调查轮数和连续无进展轮数。停止阈值只能缩紧既有上限：最多 3 轮、连续无进展最多 2 轮；仍要完成本轮必要核验和评估。配置不能修改来源、权限、审批或调用预算。

完整配置及摘要封入新工作与评估身份。旧请求缺少配置字段时保持原合同，恢复不重新解释旧请求；未选文件时默认策略不变。页面错误后须重新选择文件。所有命令只写新的输出目录；成功生成评测／校准报告不等于真实质量门槛已经通过，自动化应读取报告状态。

## 全量证据与工作记忆的回归验证

完整授权目录检索和可回溯记忆使用确定性工程用例验证，不把这些用例的通过率记作模型研究质量。检索用例放入超过 100 条材料，将关键反证置于第 80 条；检查全文查询、逐页遍历和原文读取。协调器用例通过实际分析、语义审核与引文核验形成正反观察，检查晚到反证进入反馈并改变调度理由，未经核验的声明不进入已核验发现。

工作记忆用例核对原文版本、claim、审核输入与结果哈希，并覆盖原文变更、共享撤权、永久清除、读取中途撤权、普通失败与并行中断、历史预算不足和旧修订隔离。读取只引用历史收益，不新增收益收据或物理调用。真实前台执行链使用合成模型响应验证多轮读取、交还执行权、恢复时不重复读取或计费，以及旧 V1 工具范围和旧 V2／V3 决策的原合同恢复。

这些检查证明代码能够访问与追溯测试资料，不证明模型一定会选对查询、读完所有页或改善真实研究结论。旧检索协议保持文字匹配；新问题研究协议支持独立 embedding 服务的混合检索。模型选择行为、真实延迟和真实受控收益仍须通过导出、人工标签与评分流程测量。

## 问题研究的真实运行追溯

`review-bundle.json` 增加 `capability_trace`，从经过哈希链和调用收据验证的会话轮次提取检索、原文阅读、工作记忆读取及历史回读。它记录查询参数、原文 ID／位置、检索降级情况、重复搜索及上下文整理次数；不输出 embedding 向量或把工具使用率当成引用准确度。上下文记录只有被实际冻结请求引用时才计入指标。

调用汇总中的 `model` 继续包含所有非来源物理调用；`embedding` 是其中的子集，不能与 `model` 再相加。供应商未返回的 token／金额保持未知。对照检查分别固定聊天模型和 embedding 配置，不能把两类模型混为一个身份。

四类策略可以分别对照：`retrievalProfile`（`lexical-v1`／`hybrid-v1`）、`planningProfile`（`rules-v1`／`paths-v1`）、`collaborationProfile`（`batches-v1`／`missions-v1`）、`contextProfile`（`full-v1`／`projection-v1`）。原有固定响应回放只测其声明的调度因素，不能通过更换策略标签宣称测出了真实检索或上下文收益。

## 执行前注册四类能力对照

要将能力比较标为受控固定资料池实验，需要先准备两项独立的 `agent_research=true`、`tools` 研究，完成相同计划的人工审批，并在开始调查前注册。两项研究须使用同一研究目标、相同全文材料与人工标签、计划、聊天模型、embedding 配置、额度、并行度及上下文预算；四个策略字段只能改变一个。两臂均不能有来源采集任务或已执行的调查步骤，已完成的规划调用可以保留并计入总成本。

注册清单使用 `capability_eval.Registration` schema：`protocol` 为 `research-capability-preregistration-v1`；其余字段扩展 `RunPair`，包含 `experiment_id`、`label_split`、`common`、带固定全文及事实标签的 `case`，以及 `baseline`、`candidate` 两组运行身份、原文映射、`capability_profiles` 和独立的 `embedding_model_id`。标签保存在注册记录中，不进入模型上下文或工具。

```sh
python -m need2code.cli register-capability-experiment --owner-id OWNER --manifest registration.json --output-dir data/capability-registration
```

命令不启动 worker、不发起模型或来源调用，也不代替审批。它生成 `registration.json`（包含 `registration_id`）、规范化清单及 schema。随后通过既有页面或 worker 执行两项研究。每次物理调用前重新核对固定材料和配置，禁止额外来源采集；评估允许保留“证据不足”，不会自动补入实验外材料。材料永久清除后，实验敏感内容被清除，但两臂保留失效绑定，不能退回未注册状态继续执行。

完成后，分别使用既有导出、独立人工标注与评分流程；配对清单使用 `MatchedRuns` 的 `protocol`，其余预注册内容保持一致，只补齐两臂的人工标注路径：

```sh
python -m need2code.cli compare-capability-runs --owner-id OWNER --registration-id REGISTRATION_ID --manifest matched-runs.json --output-dir data/capability-comparison
```

该入口重新授权并从数据库重算质量和实际成本，还要求能力确实执行过：混合检索须有完整索引的实际工具收据，上下文对照须真的省略过历史，路径和助手对照须绑定真实领域步骤及调用收据。仅更换配置标签不能通过。验证成功标为 `controlled_preregistered_fixed_pool`；这表示执行前条件已固定，不等于结果存在显著提升。已有运行直接走 `compare-research-runs` 仍标为 `matched_observational`，不能事后补注册升级证据等级。

## 同题自由联网的产品对比

用户选择自由联网时，使用 `live-product-comparison-v1` 清单固定 idea、完整目标、重复次数、交互规则及评分维度；双方分别搜索当前公开资料。这个设计比较实际产品体验，不能归因到单一架构差异，也不要求报告只覆盖旧冻结标签。

六例模型复核套件位于 `benchmarks/research-pilot-model-reviewed-v1/`，裁决见 `REVIEW_DECISIONS.md`。它保留 `draft_model` 身份，不通过人工批准入口伪造签字。自由联网首次实验位于 `data/experiments/need2code-vs-codex-20261127-r1/`。

执行流程：

1. 在运行前保存 `manifest.json`。通过用户明确授权的新 Codex 聊天发送相同目标；不提供参考标签、另一方输出或历史聊天。
2. 用 `scripts/run_live_research_experiment.py --live-model` 运行 Need2Code，每题使用独立 SQLite 数据库。只按清单批准计划和提供一次固定澄清；失败、暂停和预算耗尽均原样保留，不自动重跑。
3. 冻结双方原始产物和哈希。用 `scripts/snapshot_comparison_sources.py --allow-network` 获取引用的公开原文快照，保留不可访问、部分内容与截断状态。
4. 用 `scripts/judge_live_product_comparison.py --live-model` 匿名判分。每题固定随机首序，再交换 A/B；保留完整请求、原始响应、校验失败及 token 用量，不挑选更高的一轮。

六维权重为：证据支持 25、任务覆盖 20、反证 15、结论校准 20、验证计划 10、引用追溯 10。每维 0–4 分，换算为百分制。分开报告交付率、仅已完成产物的质量、全样本交付折算分；没有最终报告的交付折算为 0，已完成但评审失败的质量保持未知。抓取失败不等于主张虚假，链接存在也不等于内容已经核实。

实验脚本拒绝覆盖已有输出。配置迁移、额外重试或产品修复应另建实验版本，保留原结果。模型评审与模型复核不能替代独立人工校准；六个开发案例、每例一次运行不支持统计显著性或广泛泛化结论。

## 2026-11-27 修复后确认运行的协议

本轮保留 `need2code-vs-codex-20261127-r1` 的六例首次运行及原始评分，以及 `need2code-vs-codex-20261127-r2` 中先导（pilot）、`confirmed` 和 `confirmed-v2` 的诊断尝试。r1 的规划失败、r2 先导在规划通过后的空白响应、confirmed 暴露的缺少任务 `query` 和非法 JSON，以及 confirmed-v2 暴露的路径引用／问题映射与无效分页游标等失败，连同原始请求、响应、账本和评审校验结果均不覆盖，也不改写成修复成功。

截至本节更新，`confirmed-v3` 六例已从冻结的独立代码副本 `candidate-v4-src` 运行并保存终态：三例因模型服务 HTTP 402 停止，一例因连接失败停止，另两例因问题编号抄写错误、追问角色不一致停止，最终报告交付为 0/6。余额查询仅余 CNY 0.08、USD 0.00；恢复和新一轮 LLM-as-Judge 尚未执行，**不能宣称完整研究或本轮质量对比已完成**。已验证的修复已按哈希同步回项目。各轮按实际代码与协议版本分别汇总，不能挑选不同版本的成功案例拼成同一轮；已知开发案例也不因此升级为独立留出集。

### 规划 v3 与旧协议兼容

r2 先导和首次 confirmed 使用 `planning-response-v2`。confirmed-v2 与 confirmed-v3 的新建运行标记 `planningResponseProtocol: planning-response-v3`，对应冻结上下文中的 `responseProtocol`，使用独立的 `research-planning-v3` skill。旧 v2 上下文继续使用原 `planning_contract_v2` 与 `research-planning-v2`；没有响应协议标记的旧工作仍走原 v1 校验，恢复不会重新解释已冻结响应。

v3 的生成提示和服务端校验使用完整 `PlanningResponse`：必须返回 `questions` 数组与 `plan`，只能选择 1–3 个澄清问题加 `plan:null`，或空问题数组加可执行草稿；草稿最多 8 个任务，必须有决策框架及保留不投入的 `hold` 选项。接口仍采用 `json_object`，业务合同由服务端校验。冻结 schema 显式给出批准的来源与市场 ID，以及发现任务需要 `query`、提取任务需要 `url`、RSS／Discourse URL 例外等条件；任务结构校验复用 canonical `Task` 规则，避免草稿校验通过后才因缺少必需字段停在通用 `INVALID_PLAN`。

`objective`、批准的 `markets`、`sourceIds` 许可及 `autonomy` 由冻结上下文注入，模型不能重新生成这些字段。任务仅引用 `approvedMarkets` 中的 `marketId`，服务端绑定其语言与地区；未指定地区仍保持省略。未知市场 ID、未批准来源，以及模型额外提交的范围字段均拒绝。批准来源、实际能力、原文 URL、假设引用与文本预算继续经过既有校验。

规划响应仍只有两种确定性表示适配：为完整裸草稿补上外层，或在存在计划对象时将 `questions:null` 转为 `[]`。适配不改草稿内容，不接受旧完整 Plan 中的范围字段；记录原始响应哈希、适配后哈希、具体操作、冻结范围哈希及市场绑定。`planning-content-repair-v1` 同时支持已标记的 v2／v3 请求，但纠正白名单仍只有 `INVALID_PLANNING_OUTPUT`，每个冻结规划请求最多一次独立纠正调用，使用单独的 ordinal 1 账本记录与冻结请求。v3 在结构检查前先拒绝未知市场／来源、额外范围字段、不可用来源能力、私网或未经提供的 URL 等范围与权限错误，不通过宽泛捕获 `INVALID_PLAN` 来放行这些错误；缺少合法任务字段等内容错误才进入结构纠正。有可用来源能力时，冻结 schema 与内容校验要求至少一个初始任务；全部来源能力不可用时仍允许空任务列表，不扩大来源权限。纠正再次失败不递归重试。文本预算等后续规则仍单独校验，不承诺修复所有领域错误。

### 路径响应 v2 的引用与问题约束

confirmed-v3 的新建运行使用 `pathPlanningResponseProtocol: research-path-response-v2`，对应路径冻结范围中的 `responseProtocol`，并加载独立的 `research-path-selection-v2` skill。原路径排序协议 `research-path-planning-v1` 和批准规则不变。新投影显式公开既有 `evidence_refs` 白名单，以及每个合法候选的 `candidate_questions` 映射：`question_required` 与 `allowed_question_ids`。模型不再需要从任务或助手摘要中猜测可引用身份。

动态 schema 共享一份证据引用枚举，并限定候选 ID；证据白名单为空时只能提交 `evidence_refs: []`。mission、task、candidate 或 question ID 不因出现在上下文中就成为证据引用。所有比较路径，包括最终未选择的候选，都必须满足各自的问题约束：候选有 `gap_ids` 时，`question_id` 必须非空且属于该候选允许的问题；没有缺口时继续允许 `null` 或既有合法问题。白名单内的身份只表示允许引用，不等于其内容已核验或足以支持结论。

实际响应继续通过原路径结构和领域校验，越界引用与问题映射错误仍直接拒绝；不删除错误引用、不代填问题，也不增加语义错误重试或扩大既有内容 fallback。新投影及完整请求遵守大小上限，超限在调用前失败，不截断授权白名单。新旧标记必须与冻结范围双向一致；旧运行没有新标记时保持原投影、skill、schema 与哈希语义，恢复不隐式升级。

### 工具输出合同、有限纠正与恢复

首次 confirmed 中已冻结的 `emptyResponseRepair: tool-empty-response-repair-v1` 保留原空白响应策略，不增加非法 JSON 纠正。后续新工具 runtime 使用 `responseRepair: tool-structured-response-repair-v2`，两个标记互斥。v2 仅对已持久保存、结束原因是正常 `stop` 或未提供、且失败用量记录可核对的空白正文或 `MODEL_INVALID_JSON` 提供一次独立纠正；会从原始收据重新证明资格，不只依赖错误码。截断、重复 JSON 键、未知结果、传输失败、无调用收据、合法 JSON 的领域校验失败及权限／范围错误均不扩大纠正权限。合法裸数组仍可能因领域合同失败而停止，不会因为这项修复自动获准重试。每个冻结 turn 最多 1 个纠正调用、每个父会话最多 3 个；限额同时写入纠正记录，空白与非法 JSON 共用同一额度。

新工具会话的提示统一要求 assistant message **content** 中每轮返回一个 JSON 对象，且三选一：仅含 `tool` 的单工具调用、仅含 `tools` 的 1–4 个独立只读调用，或符合原领域 schema 的最终对象。原领域 skill 的输出字段与 schema 仅约束最终回复，范围、证据和权限规则仍约束每一轮；来源采集与消息动作必须单独调用。不得混合顶层分支、输出裸数组、DSML/XML、Markdown 围栏或把此协议当作原生 function calling。工具名、必需参数、批量只读约束及最终领域对象仍由原校验器验证，提示调整不授予新工具或权限。

原 turn 的 ordinal 0、原始失败正文和已完成工具结果保持不变。纠正继续使用原模型、JSON 模式、工具权限和校验器，以同一 turn 身份下的 ordinal 1 冻结请求，并绑定原尝试、原响应哈希、父工作及纠正请求哈希。恢复与质量导出核对这些绑定后才能接受纠正收据；不会为纠正新建工具 turn 或重执行已完成的来源采集。

规划与工具纠正都消耗既有 `model_calls` 预算，保留失败及成功调用的实际用量；不会补额度、抹去失败或把纠正算作免费调用。已保存响应在提交中断后按原收据重放；请求已发出而结果未知时，仍必须显式 `resume` 授权恢复，不能自动开始另一尝试。旧冻结工作、旧 skill 和没有新 runtime 标记的会话继续原协议；恢复不会静默升级 r1 或 r2 先导记录。

### 只读检索的无效游标反馈

confirmed-v3 的新工具 runtime 冻结 `readToolErrors: research-read-tool-errors-v1`。该协议仅将本地 `research_find_evidence` 分页读取产生的 `CONTEXT_INVALID_CURSOR` 转为可审计的工具拒绝结果，记录 `request_rejected: true` 与 `results_returned: false`。它不是一次成功的空结果搜索，也不能作为没有相关证据的依据。模型只能原样复制同一查询、相同过滤条件下上次结果返回的 `next_cursor`，或省略游标从首页重新查找；服务端不猜测、编辑或替换游标。

授权检查在这一错误处理之外执行。权限、范围变化、未知引用、提供方失败及其他读取错误仍按原规则失败；该机制不吞掉这些错误，也不扩大到其他工具或混合检索提供方。后续模型与工具调用继续受既有预算约束，不提供额外调用额度。没有 `readToolErrors` 标记的旧冻结会话继续原错误行为，恢复时不隐式加入反馈协议。

### Judge v2 的定位锚点与来源映射

后续评分使用独立脚本 `scripts/judge_live_product_comparison_v2.py`，协议为 `live-product-judge-v2`。保留原六题、六维权重和每题匿名首序／交换序两次评审；不重写 judge v1 或其事后敏感性分析。每维理由引用本臂报告中的非空行 ID，例如 `A:L000004`，替代要求模型逐字复制 Markdown 引文。行锚点只验证定位，不能证明理由或研究主张正确。缺报告臂由评审返回 `null`，软件赋交付折算 0，不要求模型编写缺失报告的引文。

Need2Code 报告中的原始 `[evidence:ID]` 通过已保存的 `materials.json` 建立 `citation_index`，映射到公开 URL；只纳入报告实际引用的 evidence ID 或与报告显式 URL 匹配的材料，并记录未引用材料数量。缺失 ID、无公开 URL 或同 ID 对应多个 URL 保持未解析，不由模型补全。这是解析已有引用，不新增主张或补写报告。来源快照的 URL 集合与评审使用相同的引用准备规则，Codex 保留其明确提供的来源与报告链接。

来源缺失、抓取失败、正文不完整及报告方自行提供的材料继续显式区分；没有实际正文不能判为完全核实。评审不联网、不读取冻结 gold、不自动纠正或重跑失败响应。每题须两序均有效才能计算已交付报告的均分；全六例分母固定，任一必需质量值未知或调用未完成时，不给出完整六例质量均分，交付率与缺报告的 0 分另行报告。

## 2026-11-28 新服务与 Judge v3 条件

用户提供新服务后，新建 `data/experiments/need2code-vs-codex-20261128-r3`，不恢复或改写旧运行冻结的模型与端点。研究与评审均固定为网关列出且兼容性调用返回的 `deepseek-v4.1-flash-1017`，API 为 `https://www.sytokens.cn/v1`。根域 TLS 校验失败，使用已通过正常 TLS 校验的同站点 www 端点；没有关闭证书验证。模型身份仅是网关声明和返回的标识，不能据此独立证明上游实现。凭据不写入实验产物或 `.env`，仅注入调用进程环境。

六例 idea、任务目标、公开英文来源范围与 r1 完全相同；Codex 七个基线文件按字节复用。研究沿用 r2 `confirmed-v3` 的生产代码、每例 100 次模型调用预算及最多三例独立并发，不补跑、恢复或从不同尝试中选优。原冻结包包含 263 个生产文件与两个驱动文件；遗漏的 19 个 JSON 运行资源已在运行期间补记哈希，并验证与候选副本一致。补记不能反称为开跑前完整冻结，详见 `runtime-assets-supplement.json` 与 `audit-independent-corrected.json`。

`scripts/judge_live_product_comparison_v3.py` 沿用 v2 的六维权重、匿名双序、非空报告行锚点和缺失处理规则，新增显式 `JUDGE_API_KEY`、`JUDGE_BASE_URL`、`JUDGE_MODEL` 与清单绑定，不回退到其他模型或研究凭据。评审使用单独封存的 `judge-manifest.json`；返回的模型标识若明确不匹配则该次测量失败，原始响应与用量仍保留。研究与评审使用同一模型，匿名和交换顺序不能消除同模型偏差。新评审条件不能与旧轮分数混算，也不能将端点和模型变化后的结果归因于代码修复。

`scripts/snapshot_confirmation_sources_v3.py` 从最终报告实际引用解析 URL，复用已有快照并保留其原状态、时间和不完整性；新增 URL 分批采集，不全局截断。`scripts/summarize_product_round3.py` 将研究清单、逐次评审请求与响应、行锚点和双序结果重新绑定核对。未交付只记交付折算零分，质量不适用；已交付但缺测仍为未知。研究、评审和两次兼容性预检的用量分别记录；缺失模型用量时保留已知小计，不当成完整消耗。旧轮只保留链接与完整性检查，不混入本轮成本。

### 2026-11-29 终态与评审

六例均已保存终态，但 Need2Code 最终报告交付为 **0/6**，因此不能把本轮称为交付故障已修复。习惯追踪与个人财务 CSV 各消耗 100 次物理模型调用后因 `AGENT_BUDGET_EXHAUSTED` 暂停；发票与稍后阅读分别因工具回复多余顶层键、额外 `tool_call_id` 触发 `INVALID_AGENT_TOOL_REPLY`；会议行动项因路径 `evidence_refs` 越界、自托管分析因路径候选不在冻结 `eligible_ids` 内触发 `INVESTIGATION_PATH_OUTSIDE_APPROVAL`。各次失败均保留，没有重启或选取其他尝试替代。习惯追踪的无效游标反馈已在线提交并允许后续执行，但最终仍因预算暂停，不能将局部恢复成功算作研究完成。

固定的 12 次 Judge 调用全部返回 HTTP 200、正常 `stop` 和登记的模型标识；7 次通过输出协议校验，5 次失败，其中 3 次引用了无效行锚点、2 次未同时覆盖匿名 A/B。仅会议行动项、个人财务 CSV、稍后阅读具有完整双序，复用 Codex 报告的对应质量分为 82.5、81.25、88.125。Codex 交付为 6/6，但完整六例质量均分仍为未知；不能用三例子集均分代替。Need2Code 没有可评的最终报告，质量不适用，交付调整分由软件记零。来源引用并集为 68 个 URL，均按协议复用旧快照：40 个正文不完整、26 个阻断、2 个拒绝访问；没有冒充本轮重新抓取或完全核实。

研究共 426 次模型调用、28 次来源调用，原始模型用量记录合计 9,883,273 tokens；Judge 为 220,579 tokens，兼容性预检另计 182 tokens，金额未知。习惯追踪和个人财务 CSV 的审阅包导出触发 `QUALITY_EXPORT_LIMIT`，原冻结汇总未使用两例仍完整存在的 `result.usage_records`，因此在 `analysis/REPORT.md` 中将完整研究 tokens 标为未知，仅列四例小计 4,830,196。该原汇总与评分保持不变，以独立的 `accounting-reconciliation.json` / `.md` 补正用量展示，不能把展示缺测误写为原始账本缺失。已封口的 `observer-events.json` 独立核验全部 454 条模型与来源尝试绑定，并确认唯一一条已提交的游标拒绝回执。

最终说明见 r3 的 `STATUS.md`，双序原始结果见 `judge/comparison-report.json`。`runtime-progress-diagnostic` 仍是明确标注时间的中途诊断，不能替代终态。原代码包遗漏的 19 个 JSON 已另存 `runtime-assets-supplement.zip`，创建时间和原哈希绑定见 `runtime-assets-archive.json`，没有改写原冻结包。研究结束后的 `integrity-closeout.json` 再次确认 r1 索引中的 169 个文件、r2 索引中的 252 个文件、265 个研究代码/驱动文件、评审与汇总代码及七个 Codex 基线文件均匹配既有哈希。
