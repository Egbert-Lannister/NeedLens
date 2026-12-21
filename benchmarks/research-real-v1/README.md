# 真实问题研究评测集 research-real-v1

用固定的真实公开资料评测研究 Agent，对比不同版本（Skill、策略、模型分层、运行方式）的研究质量。

## 它测什么

每个案例 = 一个真实的开发前产品问题 + 一次性冻结的真实公开资料池 + 人工审阅的参考标签。

- **资料池是真实的**：由应用自己的采集器从公开来源抓取一次后冻结（`cases/*.json` 中的 `documents`），不调用模型。
- **Agent 自己检索**：评测运行时，Agent 照常写查询；固定资料池按词项重叠为它的查询排序返回结果，抓取原文时返回冻结内容。所以检索策略也在被评测，而且每个版本面对的资料完全相同。
- **评分**：LLM 评审只做一件事——判断每条研究观察说的是哪条参考事实（或都不是）。引用是否精确、是否落在标注证据上、来源独立性、结论是否在可接受集合内，全部由现有确定性评分器检查。
- **只有人工审阅过的标签计入正式结果**。模型起草的标签只进入“暂定”结果。

## 当前状态

六例开发案例已整理为独立的[试点评测集](../research-pilot-v1/README.md)，包含 60 条机器草稿事实、完整可读原文、版本绑定的审阅模板和[人工审阅清单](../research-pilot-v1/HUMAN_REVIEW.md)。原始资料池不变；试点标签仍待人工确认，不能作为正式效果结果。

- `questions.json`：24 个问题（16 个开发集、8 个留出集）。问题由开发代理起草，**需要你审阅或替换**——你自己的真实产品想法比起草的问题更有价值。
- 来源限于构建环境无需密钥即可访问的 Hacker News 和 Stack Overflow；中文来源和通用网页搜索在当前环境被拦截，后续配置后可加入中文问题。
- 标签：尚无人工审阅标签，因此正式质量结果为 `not_measured`。

## 流程

```powershell
# 1. 冻结真实资料（实时访问公开来源；不调用模型；已存在的案例跳过）
uv run need2code benchmark-build-pool

# 2. 可选：让模型起草标签（付费），起草结果状态为 draft_model
uv run need2code benchmark-draft-labels --live-model

# 3. 人工审阅标签：打开 cases/<id>.json 的 labels，核对/修改后把 status 改为 reviewed、reviewer 填你的名字

# 4. 运行被测版本（付费；隔离数据库；每个配置一个新目录）
uv run need2code benchmark-run --config benchmarks/research-real-v1/configs/workflow.json --output-dir data/bench/workflow-v1 --live-model

# 5. 评审与评分（评审付费；或用 --judgments 复用已保存的映射）
uv run need2code benchmark-score --runs data/bench/workflow-v1 --output-dir data/bench/workflow-v1-score --live-model

# 6. 两个版本配对对比
uv run need2code benchmark-compare --base data/bench/workflow-v1-score/report.json --candidate data/bench/agent-v1-score/report.json --output-dir data/bench/compare-1

# 7. 校准评审：人工映射一部分观察后，与评审结果比较一致性
uv run need2code benchmark-calibrate-judge --judgments data/bench/workflow-v1-score/judgments.json --human data/bench/human-mappings.json --output-dir data/bench/judge-calibration
```

模型地址与密钥使用服务器配置（`.env.python` 中的 `OPENAI_*` / `DEEPSEEK_*`，含按阶段分层变量）。评审模型可用 `BENCHMARK_JUDGE_MODEL`、`BENCHMARK_JUDGE_API_KEY`、`BENCHMARK_JUDGE_BASE_URL` 单独指定，建议用比被测模型更强、且与之不同的模型。

## 标注规则

在 `labels` 中：

| 字段 | 要求 |
| --- | --- |
| `facts` | 3–12 条原子事实：痛点、现有替代、反对意见、付费信号等。每条引用资料池中的证据 ID（如 `d003:1`）。 |
| `support_quotes` | 每个引用证据给一段**逐字摘录**的短关键句（3–25 词）。越短越好：观察的引用必须包含这段文字才算有据。 |
| `role` / `critical` | `support` / `oppose` / `context`；结论依赖的事实标 `critical: true`，存在关键反证时务必标出。 |
| `accepted_verdicts` | `promising`、`unpromising`、`mixed`、`insufficient` 中合理的一个或多个。 |
| `direct_feedback_sufficient` | 资料中是否有目标用户对问题的直接回答。 |
| 证据的 `independent_group` | 默认每条回复各自独立、帖子正文与其摘要同组；转载、同一作者多条回复请手动合并为同组。 |
| `status` / `reviewer` | 审阅完成后改为 `reviewed`，填写审阅人。之后不要再改；要改标签就等于新版本，旧报告无法与新报告配对。 |

标注时只看资料池，不看任何 Agent 运行结果；留出集案例的标签不要根据评测结果回头调整。

## 人工映射文件（用于评审校准）

每次 `benchmark-score` 输出 `human-calibration-template.json`，使用 `research-benchmark-human-mappings-v2`，绑定该次运行、原始观察和参考标签。人工只填写 `reviewer` 和每例 `mappings`：键是已实际审阅的 `observation_ref`，值是参考事实 ID 或显式 `null`。不要填写未审阅观察，也不要修改模板中的绑定、原文或参考标签。模型的映射不会预填给人工。

至少 50 条观察且 Cohen's kappa ≥ 0.8 时，报告建议接受该评审模型。旧 v1 文件缺少运行绑定，不能用于当前校准，应基于新模板重新核对。评分还输出 `human-output-review.json`，供未匹配事实裁决和报告、验证计划、PRD 的独立人工评分。

## 结果解读

- 报告分 `official`（仅审阅标签，按开发集/留出集）和 `provisional`（起草标签）。
- 对比只配对资料池与标签完全相同的案例；标签或资料变化的案例列入 `excluded`。
- 判断“新版本更好”应以**留出集、审阅标签**上的配对结果为准；开发集可能已经影响过改动。
- 运行记录保留了 `corpus_log`（Agent 实际发出的查询和返回数量）和调用用量，可用于分析检索策略与成本。
- `coverage` 用全部预期案例统计完成、失败、暂停、缺失和已评分数；质量均值只覆盖有得分的案例，必须一起看。对比报告的 `run_comparison` 保留未完成的对应案例。
- 公开目标用户自述不等同于应用的 survey/directFeedbackVerified 核验标记。当前 benchmark 将 `direct_feedback_accuracy` 保留为未测量，旁列生产门槛原值，标为 `partially_measured`；严格整例全部达标暂不成立，不能据此认定模型语义判断错误。这一项由独立人工量表评审。
- 评分前严格核对运行与当前问题、资料及标签哈希；复用映射还核对完整运行和观察内容。旧的未绑定或陈旧评审须重新核对；超出评分容量时明确拒绝，不静默截断。
