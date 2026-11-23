# 研究质量评测

`evaluate-research` 提供两项分开的离线检查：按证据缺口安排任务的策略回放，以及导入研究输出的规范化评分。它不启动研究任务，不调用模型、来源、应用数据库或外部服务，也不修改审批、权限和调用账本。

本轮案例与标签由开发代理编写，属于公开可审阅的合成材料，尚未经过独立人工复核。案例覆盖用于检查具体规则，不能代表真实市场分布或证明模型研究质量提高。

**真实问题评测集**：`benchmarks/research-real-v1/` 用冻结的真实公开资料运行完整研究 Agent，由 LLM 评审把观察映射到人工审阅的参考事实，再用本页的确定性评分器打分，并支持版本间配对对比与评审校准。命令（`benchmark-build-pool`、`benchmark-run`、`benchmark-score`、`benchmark-compare`、`benchmark-calibrate-judge`）、标注规则与结果解读见[该目录的说明](../benchmarks/research-real-v1/README.md)。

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
