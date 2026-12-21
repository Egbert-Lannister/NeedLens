# 六例需求研究试点评测集

本试点用于校准人工标签、检查评分流程，并为后续真实模型比较准备固定资料。6 个案例全部来自已有开发集，含 59 篇文档、118 条原文、60 条候选事实。全部标签为 `draft_model`，尚无人工金标或真实模型质量结果。

人工审阅入口是 [HUMAN_REVIEW.md](HUMAN_REVIEW.md)。每例的可读审阅包包含中文说明、候选事实、逐字引文、作者信息和全部冻结原文；无需重新上网找资料。

## 案例与范围

| 案例 | 事实数 | 主要检查 | 当前草稿结论 |
| --- | ---: | --- | --- |
| read-later-backlog | 10 | 积压痛点、免费替代、重复宣传与付费缺口 | mixed / insufficient |
| personal-finance-csv | 11 | 隐私、自动同步与手动导入的取舍 | mixed / insufficient |
| habit-tracker-retention | 11 | 作者自述、询价和真实留存的区别 | insufficient |
| meeting-notes-action-items | 9 | 现有替代、公司隐私约束、标价与购买的区别 | mixed / insufficient |
| invoice-freelancers | 9 | 催款痛点、手工替代和客户现金流边界 | mixed / insufficient |
| self-hosted-analytics | 10 | 历史付费、免费替代、托管与自托管客群区别 | mixed / insufficient |

原案例保持不变，试点副本保留原始问题和资料。dotfiles-sync 的资料较大（65 条原文，16 篇文档中 15 篇最终状态为 failed 或 partial），留作后续大资料池诊断。采集状态不等于正文为空：本试点有 failed/empty 文档仍保存重要原文，审阅时按实际正文和覆盖情况判断。

这六例偏向混合证据和证据不足，全部英文、以 Hacker News 为来源。它们适合试标注，不代表完整任务分布；没有独立留出，也没有补造证据充分的正向或负向案例。后续应补中文、非技术用户和不同结论强度的案例。

## 文件约定

- `suite-manifest.json` 固定六个案例 ID，缺失或多出文件会使加载失败，避免缩小分母。
- `cases/*.json` 是可执行案例及草稿标签。模型运行只接收问题和冻结来源，不把参考标签放入研究上下文。
- `curation/*.json` 记录选择理由、中文事实说明、证据限制和待人工裁决的问题。
- `review/*.md` 是初始可读审阅包；`review/*.review.json` 是绑定当前问题、资料和标签哈希的待填确认单。
- `configs/` 提供相同 300 次推进上限、零自动恢复、串行执行的两套配置。
- `validation.json` 只记录结构和逐字引文检查，不代表语义正确或模型效果。

## 标注和人工确认

先读每例原文，核对事实与引文、关键性、反证、来源分组、直接反馈门槛及结论边界。当前同作者合并方案只列为建议，尚未修改分组；确认后修改试点副本中相关 `independent_group`，并核对摘要实际属于哪个作者。

标注规范：

1. 一条事实表达一个有限主张。供应商声称、作者转述、个人体验必须保留归属，不能升级成市场事实。
2. `support_quotes` 必须来自标注的 original，逐字保留足以支持主张的短句；不要只截关键词而漏掉否定或条件。
3. `critical=true` 表示遗漏后可能改变核心判断。背景信息可以列为非关键事实，不要求每次报告穷举。
4. `accepted_verdicts` 是合理判断集合，允许证据不足。不能根据哪个模型输出更好看来修改标签。
5. `direct_feedback_sufficient` 只评价本题目标用户直接反馈门槛，不表示样本有统计代表性或已经验证购买。六例的具体争议见审阅清单。
6. 参考事实不是全部正确发现。对未匹配观察单独盲审，区分未标注但有支持、确实无支持、超出题目范围和需要更多上下文。

直接反馈的自动指标暂列未测量：生产系统记录的是 survey 或 `directFeedbackVerified` 门槛，而这里的人工标签判断的是公开原文中的目标用户自述。两者不能直接比较。评分单独保存生产门槛原值，`direct_feedback_accuracy=null`，并标记 `assessment_status=partially_measured`。因此严格的“全部指标达标”暂不会通过；这不表示模型对直接反馈判断错误。该语义判断放在人工量表中，先比较其余已测指标。

修改标签、问题或来源元数据后，重新导出审阅模板；旧确认单会失效。新模板默认全部待确认，不会继承对旧内容的批准。

```powershell
python -m need2code.cli benchmark-validate-suite --suite-dir benchmarks/research-pilot-v1

# 只有修改过案例后才需重新生成；目录必须不存在
python -m need2code.cli benchmark-prepare-review --suite-dir benchmarks/research-pilot-v1 --output-dir data/bench/pilot/review-r2
```

人工确认单需填写 `reviewer`、`reviewed_at`（YYYY-MM-DD）、`decision=approved`，逐条确认 facts，并将全部 checks 设为 true；未解决问题必须先裁决。可直接在聊天中按“案例 / 事实 ID / 修改意见”反馈，由协作者整理到文件，不必自己操作 JSON。没有你的实际审阅，不会填写这些确认。

以下命令只在人工确认完成后执行；它写入一个新套件，保留草稿和审计，不修改原始案例：

```powershell
# 若审阅期间未改案例，可用仓库内 review；若已修改，改为最新生成的审阅目录
python -m need2code.cli benchmark-approve-labels --suite-dir benchmarks/research-pilot-v1 --reviews benchmarks/research-pilot-v1/review --output-dir data/bench/pilot/reviewed-v1
python -m need2code.cli benchmark-validate-suite --suite-dir data/bench/pilot/reviewed-v1 --require-reviewed
```

## 运行与评分

正式试跑在人工标签批准并冻结后进行。模型凭据通过项目既有环境配置加载；下面命令不会自动读取 `.env` 文件，使用 `uv run --env-file <实际配置文件> need2code ...` 时应选择本机已有配置。研究和自动评审都会产生真实调用费用。

先运行一套 workflow 基线检查流程，再运行 agent-tools。两者使用同一聊天模型及分层设置、相同套件和评审模型。各次重复写入新目录，建议完整试点每配置重复 3 次；不要把重复运行放进同一个 `runs/` 目录。

```powershell
python -m need2code.cli benchmark-run --suite-dir data/bench/pilot/reviewed-v1 --config benchmarks/research-pilot-v1/configs/workflow.json --output-dir data/bench/pilot/workflow-r1 --live-model
python -m need2code.cli benchmark-run --suite-dir data/bench/pilot/reviewed-v1 --config benchmarks/research-pilot-v1/configs/agent-tools.json --output-dir data/bench/pilot/agent-tools-r1 --live-model

python -m need2code.cli benchmark-score --suite-dir data/bench/pilot/reviewed-v1 --runs data/bench/pilot/workflow-r1 --output-dir data/bench/pilot/workflow-r1-score --live-model
python -m need2code.cli benchmark-score --suite-dir data/bench/pilot/reviewed-v1 --runs data/bench/pilot/agent-tools-r1 --output-dir data/bench/pilot/agent-tools-r1-score --live-model

python -m need2code.cli benchmark-compare --base data/bench/pilot/workflow-r1-score/report.json --candidate data/bench/pilot/agent-tools-r1-score/report.json --output-dir data/bench/pilot/comparison-r1
```

Agent 配置显式使用 lexical-v1，避免试点依赖尚未确认的 embedding 服务。两套配置是产品方案比较，多项策略不同；相同推进上限不等于相同调用量或费用。Agent 沿用应用默认累计 actions/model_calls/source_pages 各 100 的额度，workflow 不采用这组 Agent 额度。报告必须同时展示实际成本，不能宣称单项检索或协作的因果收益。能力单因素比较另用既有预注册流程。

## 评分文件与人工任务

`benchmark-score` 先校验全部运行的案例哈希，再执行或复用评审。问题、资料或标签变化时需要新运行；旧评审没有绑定或绑定不同运行时需要重新评审。报告保留完整预期案例、缺失、失败、暂停和完成状态；`--only` 是明确子集，不应把子集成绩称为六例结果。

每次评分输出：

- `report.json`：确定性指标、草稿/正式分组和全样本覆盖统计。质量均值只覆盖可评分案例，必须与 `coverage` 一起看。
- `judgments.json`：与原运行和标签绑定的语义映射；相同输入可用 `--judgments` 离线复评分。
- `human-output-review.json`：未匹配观察裁决，以及报告、验证计划、PRD 的 0/1/2 人工量表。填写实际产物路径、内容摘要和定位依据；没有产物就保持未测量。此表不自动并入事实分数。
- `human-calibration-template.json`：供人工独立映射抽样观察，初始 mappings 为空，避免照抄模型评审。

长文人工量表：0=不满足，1=部分满足且需实质修改，2=满足且可使用；null=未测量或不适用，必须解释原因。重点核对证据一致性、反证和未知、决策可用性、可证伪的验证计划，以及 PRD 中需求和验收标准的依据。

人工校准至少抽审 50 条观察，包含正确、错误、部分正确、未匹配和关键反证；Cohen's kappa ≥ 0.8 是当前工程接纳门槛，不是普遍可靠性证明。人工只编辑模板的 reviewer 和 mappings，未审阅的观察不填写。

```powershell
python -m need2code.cli benchmark-calibrate-judge --judgments data/bench/pilot/workflow-r1-score/judgments.json --human data/bench/pilot/workflow-r1-score/human-calibration-template.json --output-dir data/bench/pilot/judge-calibration-r1
```

未匹配但正确的发现不能直接改成“模型幻觉”。记录裁决及理由；如需扩大参考标签，创建新版本并对所有比较组使用同一标准重新运行、评分。不要只给某个版本补分。

## 报告的判断顺序

先看全样本完成率和失败类别，再看关键事实、关键反证、主张支持、引用、来源独立性和结论；长文人工评分单列。质量达到预先约定的要求后再比较费用与耗时。没有关键反证的案例，该项是未测量，不能按满分或零分计算。暂停请求补充与技术失败分开，合理保留未知与尚未交付也分开。

本阶段通过的含义是标注流程和评分合同可以使用。六例都是开发案例，试跑结果不构成留出集或真实市场效果证明。
