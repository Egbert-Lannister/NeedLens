# Need2Code Agent 架构

## 问题驱动研究协议（2026-11-22）

新研究页面默认创建 `orchestration_mode="agent"`、`agent_runtime="tools"`、`agent_research=true` 的研究。API 不传 `agent_research` 时保留原有行为；已有运行、冻结请求及旧上下文协议不会被改写。新的 `research-inquiries-v1` 将问题、调查路径、助手任务、混合检索和有界上下文接到原有研究执行与审批链。

计划审批页明确展示 `autonomy`：默认最多 12 个派生查询、整个 run 累计 8 个助手执行段和 100 次 embedding 调用。它们仍受原有累计动作／模型／来源额度约束。批准的假设、问题、市场与来源构成派生范围；查询作为新任务独立冻结并保存授权证明，不覆盖原任务。核验和分析前置条件属于硬门槛，规则评分是建议；协调器比较最多三条合法路径，每一步完成后重新调度。模型输出格式失败时可记录明确的规则回退，越权、证据变化、预算和未知调用错误不走此回退。

`ResearchInquiry` 持久化问题与授权，`ResearchMission` 持久化职责、发现、追问及执行段，`ResearchDerivedTask` 绑定派生任务与批准证明。反证、替代解释和市场差异助手限一层、最多四个并发执行单元。助手观察必须继续经过领域分析与核验，不能直接成为已核验判断；并行结果仍由父事务提交。

### 独立向量服务

设置页配置 OpenAI 兼容的 embedding 服务基址（例如 `http://127.0.0.1:8080/v1`）、模型名、可选密钥、模型版本、查询／文档前缀及每批数量。应用仅发送 `/embeddings` 请求，不下载或加载 embedding 模型。本机和内网地址走独立模型配置校验，证据采集的公网限制保持不变；没有聊天凭证继承、自动重定向或备用服务切换。模型权重更新后应更新模型版本字段以失效旧索引。

聊天和 embedding 请求复用按 CA 内容哈希绑定的单个 TLS 校验上下文，避免每次调用重复加载证书；CA 文件变化后重新构建。证书与主机名校验保持开启，每次请求仍使用独立客户端，缓存不保存模型密钥或 HTTP 连接。

SQLite 保存 FTS5 和带原文 UTF-16 位置的向量分块；NumPy 分批计算相似度。词项及向量各取前 50，以 RRF 合并，结果去重后分页；连续中文查询另有授权语料内的有界子串召回通道，补足 FTS 分词限制。默认约 1,000 字符一块、重叠 150 字符、每请求最多 32 块。索引设置、原文版本和权限均参与验证；资源预检超限必须明确返回，不能悄悄只索引前几条。模型可对同一查询提出最多两个有原因的改写，查询向量各自记账。

文档与查询 embedding 使用现有物理调用账本，另外记录可恢复冻结批次；成功响应重放不重新发送，未知结果仍需按原机制恢复。`model_calls` 包括 embedding，`embedding_calls` 是其中的单独统计。只有完整索引可以返回 `hybrid`；未配置、构建未完成、服务失败或子额度不足时，明确返回 `lexical_only` 和原因。零命中不代表没有反证。

### 上下文与历史

新执行段默认请求预算为 196,608 UTF-8 字节，可在创建 API 用 `agent_context_bytes` 设置为 65,536～1,048,576。这个值是请求体字节上限，不是精确 token 数或服务端上下文窗口声明。必需领域输入、约束、用户澄清和完整工具交互不能被静默截断。

`ContextProjection` 使用独立 `AgentStep` 记录，包含当前问题、有效工作记忆页、近期完整交互、被省略历史的引用和哈希。原始会话和工具收据完整保留，去重及累计预算不随投影重置。`research_read_history` 只能读取本会话或同一个 mission 已提交执行段的封印轮次，读取前重新检查原文权限。单段仍最多 16 轮；后续段由协调器在检查进展和剩余额度后安排。

候选枚举在单次调用内复用相同计划和原文的摘要；同一事务中没有中间写入的会话读取复用已经核验的快照。它们不跨调用缓存授权，写入后和调用边界仍重新检查权限、哈希及账本。Unicode 编码的快速路径保持旧请求字节身份。

### 前端与验证

默认工作区先展示问题、判断、支持／反证、缺口、下一步与审批；原画布保留为执行视图。证据、检索、记忆、上下文和收益详情按需加载，服务端分页事件与浏览器的“画布动态”分开。新增记录同步推进内容版本；授权变化沿用权限时钟并清空旧正文。

新能力对应的策略字段为 `retrievalProfile`、`planningProfile`、`collaborationProfile`、`contextProfile`。创建 API 的 `agent_profiles` 可用于单因素对照；运行过程中不能用改变策略来重新解释已冻结工作。真实质量导出包含 `capability_trace`：封印工具轮次、实际查阅范围、检索模式和上下文投影。调用、查阅或测试通过都不等同于研究质量改善，质量仍由已有人工标签与核验结果评测。

Need2Code 保留开发前需求研究与验证的产品用途。Agent 由模型适配器、执行循环、工具、Skills、持久化会话和权限策略组成；Web 页面与后台 worker 共用同一条执行链。启用 `agent_runtime="tools"` 后，动作选择、来源单页采集和原文分析可以在完成一个已授权研究单元前，多轮读取上下文、选择 Skill 和调用工具；并行子 Agent 各自保存会话并可交换建议。

新建 Agent 研究默认使用 `research-investigation-v1`：先按当前证据缺口与调查机会对合法动作排序，再选择下一单元；评估后的继续调查依据经核验覆盖里程碑。策略评估可离线回放，实际模型研究效果由单独的研究输出评测记录，不由运行通过或调用次数推断。

```mermaid
flowchart TD
    UI["页面 / API"] --> Host["agent_runs.services / worker"]
    Host --> Session["research.foreground · 持久化会话与恢复"]
    Session --> Strategy["controller / workflow · 选择合法研究单元"]
    Priority["investigation_priority · 缺口、核验需要、调查机会"] --> Strategy
    Questions["inquiries / path_planning · 问题、路径比较、批准范围"] --> Strategy
    Strategy --> Missions["missions · 反证、替代解释、市场差异与追问"]
    Missions --> Prepare
    Strategy --> Prepare["领域 prepare + definition · 准备请求"]
    Skills["skills/*/SKILL.md · 版本化研究指令"] --> Prepare
    Prepare --> Frozen["foreground / parallel · 冻结单元或批准批次"]
    Frozen --> Agent["harness.Agent / Runtime · 独立运行上下文"]
    Agent --> Bounded["bounded · 已选动作与提交收据"]
    Agent --> Loop["tools · PersistentAdapter 多轮工具反馈"]
    Loop --> Read["context_tools · 全量目录、分页原文、状态、Skills"]
    Read --> Retrieval["embedding_index · FTS5 + 独立向量 API"]
    Read --> Corpus["evidence_corpus · 授权语料与版本依赖"]
    Read --> Memory["working_memory · 核验发现、冲突、缺口、尝试路径"]
    Memory --> Projection["context_projection · 有界请求与历史引用"]
    Projection --> Loop
    Corpus --> Priority
    State --> Memory
    Loop --> Peers["同一冻结批次的子会话与消息"]
    Loop <--> Durable["session_store · 会话、轮次、消息记录"]
    Loop --> IO["模型 / 来源服务 + 物理调用账本"]
    Bounded --> IO
    IO --> Loop
    Loop --> Commit["领域校验 + 父事务原子提交"]
    Bounded --> Commit
    Commit --> State[("研究状态、证据、步骤、用量")]
    State --> Session
    State --> Progress["investigation_progress · 核验覆盖里程碑"]
    Progress --> Strategy
    State --> View["reads / status / canvas · 只读展示"]
    State --> Quality["capability_eval / quality_runs · 预注册、真实记录与人工标签评分"]
    View --> UI
```

## 各层的边界

| 层 | 实现 | 责任 |
| --- | --- | --- |
| Agent 定义与组装 | `harness/agent.py` | `AgentDefinition` 组合基础指令和选定 Skills；`Agent` 组合模型适配器、工具注册表和执行策略，使用隔离的运行上下文 |
| 执行内核 | `harness/runtime.py`、`contracts.py`、`context.py` | 规范化模型回复、循环执行工具、反馈结果、检查停止条件；不依赖 Django |
| 模型端口 | `harness/model_adapter.py`、`research/agent.py` | 内核只依赖 `ModelAdapter.complete`；研究适配器复用已有模型/来源请求、响应校验和账本 |
| 多轮研究适配器 | `research/tool_loop.py` | 模型根据工具结果选择下一次调用，执行累计轮次限制、分段继续、领域最终输出校验和会话恢复 |
| 工具与权限 | `harness/tools.py`、`policy.py`、`research/tools.py` | 参数 schema、整批预检、工具许可、取消和额度；领域回调再次核对执行资格 |
| 按需上下文 | `research/context_tools.py` | 冻结可读证据与技能集合；按授权 ID 查询和分块读取，每次外发或回放前重验历史依赖 |
| 完整证据目录 | `research/evidence_corpus.py` | SQL 预检资源预算，分批扫描当前授权语料，冻结原文身份与传递版本依赖；分页限制输出，不以最早材料窗口限制搜索 |
| 可回溯工作记忆 | `research/working_memory.py` | 从当前有效的原文、审核、缺口与执行收据重建确定性记忆；保存身份和哈希，按需展示发现与来源，不新增模型摘要或研究权限 |
| 问题与调查路径 | `research/inquiries.py`、`path_planning.py` | 冻结批准范围，区分硬门槛与排序建议，比较候选路径并验证派生查询 |
| 持久问题助手 | `research/missions.py` | 保存职责、追问、已提交执行段和未核验发现，父事务提交并限制累计执行段 |
| 混合检索 | `research/embedding_index.py`、`embedding_client.py` | 独立向量 API、可恢复计费批次、全文与语义排序、索引进度及明确降级 |
| 上下文投影 | `research/context_projection.py` | 按请求预算装配约束、证据绑定的记忆及近期完整交互；通过引用回读保留的历史 |
| 执行前注册对照 | `research/capability_eval.py`、`research_trace.py` | 固定资料池、标签、配置和单一策略差异；从实际请求、工具收据和账本验证能力是否被执行 |
| 并行委派 | `harness/delegation.py`、`research/parallel.py` | 有界执行、复制线程上下文并等待全部子任务结束；研究宿主冻结子任务、逐项授权、保存响应，最后在父事务提交 |
| Skills | `harness/skills.py`、`research/skills/` | 显式加载可信本地指令，提供名称、描述、版本和正文哈希；不注册 Python 函数或授予权限 |
| 研究能力 | `research/capabilities.py` | 集中声明阶段、处理器和合法动作类型，懒加载已注册处理器；`tools.handler_for` 保留兼容入口 |
| 调查优先级 | `research/investigation_priority.py`、`controller.py` | 在合法动作中比较核心缺口、已有材料处理、来源多样性机会与重复／失败风险，冻结 V3 决策依据并在恢复时重建检查 |
| 调查进展 | `research/investigation_progress.py`、`evaluation.py` | 从完整复核的评估记录有限覆盖里程碑，仅新增核心里程碑重置无进展计数 |
| 单步调查收益 | `research/investigation_outcomes.py`、`foreground.py`、`parallel.py` | 同事务写入幂等行动收据，按原文链关联审核收益与批次，读取时重验权限、版本和审核依据；调用成本继续来自物理账本 |
| 受控回放与配对 | `research/controlled_eval.py`、`controlled_cases.json`、`quality_runs.py` | 固定合成响应池下比较单一策略因素；真实运行重新授权与评分，保留观察性比较边界 |
| 配置与校准 | `research/investigation_calibration.py`、`agent_policy.py` | 有界参数版本化并冻结；开发集选唯一配置、留出集验收，只在用户明确选择的新研究中应用 |
| 研究效果评测 | `research/quality_eval.py`、`quality_cases.json` | 纯策略回放和规范化输出评分；显式区分合成参考、导入模型记录及尚未测量的质量 |
| 请求组装 | `research/definition.py` | 为各研究模型步骤选择 Skill，组装原有 JSON 请求，并生成可追溯的 Agent/Skill 清单 |
| 持久化会话 | `research/session_store.py`、`foreground.py`、`ledger.py` | 冻结输入、会话检查点、逐轮请求、收件箱、幂等、租约、响应重放、未知调用处理和事务提交；前台与 worker 共用 |
| 调度与产品 | `agent_runs/`、`core/` | 登录与项目归属、API、队列、步数上限、人工输入、进度和结果展示 |

`Agent.run` 为单次调用复制上下文，并通过 checkpoint 回调保存工具或最终回复后的进度；成功时返回 `AgentResult.context`，原输入保持不变。研究产品的长期状态由数据库管理，内存中的 `RunContext` 不承担恢复责任。`ValidationRun` 保存研究状态和执行租约，`AgentStep` 保存冻结请求、会话、轮次、消息和上下文投影，调用账本保存物理尝试和响应，`AgentRunJob` 管理后台调度。问题、助手、派生任务、向量配置、分块和冻结批次使用新增数据库表；部署前需应用迁移。

## 配置与兼容

| 配置 | 取值与默认 | 作用 |
| --- | --- | --- |
| `orchestration_mode` | `workflow`（API 默认） / `agent`（新页面默认） | 按阶段推进，或在批准范围内选择下一项调查动作 |
| `execution_mode` | `foreground`（默认） / `worker` | 页面发起推进，或后台进程领取执行 |
| `agent_runtime` | `bounded` / `tools` | 已选动作的原单步适配器，或适用研究单元的多轮工具循环 |
| `agent_parallelism` | 整数 `1..4`，默认 `1` | 同时工作的独立研究子任务上限 |

旧 API 请求、旧表单和已有研究缺少 `agent_runtime` 时保持 `bounded`；缺少并行配置时保持 `1`。新创建页默认选择 `agent`、`tools` 和问题研究协议。`workflow` 只接受 `bounded` 和并行度 `1`。这些选项只影响新创建研究，已冻结工作不会因为配置默认值或部署变化而改用新协议。

例如，创建请求可以带以下配置字段：

```json
{
  "orchestration_mode": "agent",
  "execution_mode": "worker",
  "agent_runtime": "tools",
  "agent_parallelism": 2,
  "agent_research": true
}
```

`tools` 用于协调器的候选动作与路径选择、问题助手、具有实际任务的来源单页采集，以及 `analyzing` 或已批准小步调查期间 `executing` 阶段的原文分析。规划、语义审查、引文核验、评估和报告等其他步骤继续使用现有领域执行方式。内置 Skill 目录覆盖的研究阶段多于当前启用多轮工具循环的阶段。

调度策略与工具循环独立。新建 `agent` 模式在 `agentControl.strategy` 保存 `research-investigation-v1`，无论其运行方式为 `bounded` 或 `tools`。旧 state 缺少策略字段时沿用原协调协议；旧 V1／V2 决策仍按保存版本的 schema、反馈和完整请求恢复，不重新排序或替换已选动作。`workflow` 的原阶段流程保持不变。

## 基础调查策略与旧协议兼容

以下说明 V3 调查策略及其兼容路径。问题研究在此基础上使用 V4 路径比较与持久助手；核验、分析前置条件保持为硬门槛，同层规则分数作为可解释建议。

`controller` 仍只接受服务器生成的合法候选；`investigation_priority.build` 读取当前批准计划、授权材料、领域任务记录，以及 `agent_observation` 已复核的反馈。纯函数 `rank` 生成确定性优先级和成本下界，供生产和离线案例共同使用。它不创建新任务、不修改范围、不调用模型，也不把尚未核验的主张正文放入决策依据。

每项评估包含候选 ID、目标缺口、优先级、预期用途、停止条件、理由代码、已核验观察引用、调用成本下界和不确定性说明。核心未解缺口、处理已取得的原文和完成必要核验具有较高优先级；已批准的新来源渠道只表示补充视角的机会，不表示已获得独立支持。重复原文和同范围的先前来源失败会降低对应调查优先级。证据窗口截断时明确保留未知，不把窗口外没有看见的来源或反证断言为不存在。

采集结束时，已有待分析或待核验材料优先进入后续处理；缺少直接用户证据时，可以在原有合法边界选择用户补充。建议新范围仍通过原有重规划和计划确认流程。模型从最高优先级的候选集合中选择，并引用该候选的目标缺口；这些理由描述预期价值，不能证明动作已取得收益或问题已回答。

新决策使用 `observation_version=3` 保存完整评估及依据哈希，执行与恢复时重建并比较。依据不读取该决策自身递增的调用账本、会话轮次或时间戳，避免请求在执行过程中自失效。原文版本依赖保留为结构化 `versionId`，授权撤回、删除或永久清除不能靠冻结评估绕过。每次真实模型／来源调用依然经过原账本和额度检查；评估中的数字仅是单元调用次数下界，不是实际金额或完整调用次数承诺。

`parallel` 在已批准同类候选中使用相同评估选择兄弟任务，并在相同优先级内优先覆盖不同问题范围。执行并发范围、单个父租约、逐项授权、等待全部子任务结束和父事务原子提交保持原机制。

## 已批准范围内的小步调查

新建 Agent 的 `agentControl.cycle` 为 `research-investigation-cycle-v1`。采集阶段可以同时枚举已批准来源页、已有原文的分析单元，以及已完成相关分析的原文所产生的待核验主张。排序先完成合法的语义／引用核验，再分析已有原文，随后选择下一页来源；每层仍使用原有证据缺口、核心问题、重复、失败与成本规则。核验完成后，下一次协调决策读取重新审计的反馈。尚未核验的主张不能作为已发现的研究事实。

宿主在这一循环期间仍处于 `executing`，不新增数据库阶段。所有采集及本地处理结束后才进入原有分析收尾、评估与报告流程。同一原文在所有假设、市场和片段上的相关分析必须完成，才允许它的主张进入核验；其他原文尚未分析不会阻塞已完整处理原文的核验。来源未来重试时间不推迟可执行的本地分析和核验。已有待处理原文但模型额度用尽时进入原有预算暂停，不继续消耗来源页额度。后续采集若给相同原文扩展批准假设范围，原文身份变化会使它的旧分析／核验失效并重开相关缺口；其他原文和全部调用账本保留。已知技术核验失败沿用原隔离规则；未知物理调用仍须明确恢复。

协议标记冻结在工作顶层 `agentCycle`，不加入领域 `context`，因此原分析请求、引文审查输入哈希和评估复核规则保持原定义。每次执行、提交与恢复重新检查标记、批准计划及当前材料权限。并行仍只允许同一批采集页或同一批独立分析单元，禁止混合采集和分析以免来源更新使分析输入失效；核验串行进行。缺少新标记的旧研究继续原阶段屏障，不在部署时自动迁移。

## 继续调查与停止

既有流程已经能根据评估建议追加采集。新策略保留该流程和最多三个研究轮次的边界，将无进展判断从单纯新增原文数量改为 `research-investigation-progress-v1` 的有限覆盖里程碑：批准假设／市场中的首次已核验支持、首次已核验反对、必要的直接反馈，以及有见证的缺口回答。里程碑绑定原文、引文与审核结果，并在当前修订内只计一次。

只有新增核心假设里程碑会重置无进展计数。更多页面、同一主张的不同措辞、相同角色的额外观察和非核心覆盖不能无限延长调查。里程碑表示已经经过核验的有限覆盖，不表示语义信息量、概率、需求强度或独立来源数；历史里程碑也不能替代当前授权或充分性判定。计划／报告审批、原评估 verdict、引用核验和用户补充机制继续独立执行。旧策略及已冻结的旧评估保持原停止协议，新修订重新建立对应计划的里程碑记录。

策略回放与规范化研究输出评分见[研究质量评测](Research_Quality_Evaluation.md)。`python -m need2code.cli evaluate-research --output-dir data/research-quality-check` 在无数据库、无网络、无模型调用的环境中运行，并将合成策略门槛与导入模型质量分开记录。未提供真实模型输出时质量是 `not_measured`；公开合成案例不能替代独立人工复核、保留案例与真实研究效果验收。

## Skills 怎样进入真实请求

当前 14 个 Skills 覆盖规划、动作选择、调查优先级选择、路径比较、问题助手、原文分析、语义审查、引用核验、评估、评估审查、产物撰写、产物审查、实验设计和历史原文适用性。原有指令和 schema 分隔方式保留；`research-investigation-selection` 服务 V3 调查决策，`research-path-selection` 和 `research-mission` 服务问题研究，旧 `research-selection` 继续用于原决策协议。

每个目录包含一个 `SKILL.md`：

```yaml
---
name: research-planning
description: Plan research within the approved scope.
version: "1"
---
这里是发送给模型的研究指令正文。
```

加载器只接受 `name`、`description`、`version` 三个元数据字段。正文按 UTF-8 原样读取，名称和路径有边界校验，元数据与正文有大小限制。`catalog()` 提供元数据清单，`load(name)` 显式选择技能；用户材料、模型回复和远端页面不能指定技能文件路径。`.gitattributes` 固定内置 Skill 文件为 LF，保证不同系统的提示词哈希一致。

领域处理器调用 `prepare_model_work(...)`，传入技能名、模型目标、业务上下文、模型输入和输出 schema。返回值包含原有 `purpose`、`context`、`request`，并增加 `agent` 清单。会话层把清单与完整请求一起写入冻结步骤；这些元数据不会发送给模型供应商。

```json
{
  "protocol": "research-definition-v1",
  "name": "need2code-research",
  "skills": [
    {"name": "research-selection", "version": "1", "sha256": "正文的 SHA-256"}
  ]
}
```

恢复中断任务时直接使用已保存的请求，不重新读取当前 Skill。缺少 `agent` 清单的旧步骤仍沿用原恢复协议。更新 Skill 只影响后续新准备的请求，不能改变已冻结的提示词、重新选择已保存动作或重发已有响应的模型调用。

多轮工具模式额外冻结允许的 Skill 目录、正文、版本和哈希。模型可调用 `research_list_skills` 查看目录，再通过 `research_read_skill(name)` 读取需要的指令。领域原有任务说明和输出 schema 仍有效；读取另一项 Skill 不会启用对应领域动作、注册工具或授予权限。已冻结会话读取保存的 Skill 正文，因此可以在当前技能文件被更新或移除后恢复。

候选合法性检查通过 `context_only=True` 重建阶段业务上下文，并执行原有 `authorize`；它不加载 Skill 或构造模型请求。计划、材料、版本和来源权限仍会重新检查，技能文件的部署变化不会改变已有动作的授权身份。

## 按阶段选择模型

`model_client.configured_target` 解析账户的地址、密钥和默认模型，并附带可选的分层配置（`ModelRoutingSettings`，或服务器的 `{OPENAI|DEEPSEEK}_FAST_MODEL`、`_REASONING_MODEL`、`_REASONING_EFFORT`；账户逐项优先）。`for_purpose(target, purpose)` 只替换模型名，地址与密钥不变，且总是从默认模型推导，重复路由结果一致。

| 层级 | 用途（purpose） |
| --- | --- |
| 快速 | `source_page`、`research_analysis`、`research_semantic`、`research_fidelity`、`memory_applicability` |
| 推理 | `research_planning`、`agent_decision`、`research_mission`、`research_evaluation_*`、`research_report`、`research_artifacts`、`research_artifact_review`、`research_registered_experiment_handoff`、`research_experiment_design` |
| 默认 | 其余用途，包括旧协议模块与项目业务调用 |

`prepare_model_work` 按用途写入请求的 `model`；推理层配置了强度时发送 `reasoning_effort` 并去掉 `temperature`，未配置分层时请求与原来逐字相同。`foreground`、`parallel` 与 `tool_loop` 冻结的 `target`、`targetLabel` 和 `modelTarget` 都是同一用途的路由结果；并行批次同类，父步骤取第一个子任务的用途。恢复时按冻结步骤的用途重新解析并比较，分层配置变化会以 `MODEL_RECOVERY_REQUEST_CHANGED` 拒绝，不会把已冻结请求改发到另一个模型。用量记录的模型标签是实际层级模型，例如 `openai/fast-model`。

## 执行循环与人工确认

通用 `Runtime` 支持连续多轮模型/工具反馈。`bounded` 沿用 `ResearchModelAdapter` / `SelectedActionAdapter`：执行已冻结请求或已选动作，结束回合只返回本地收据。`tools` 使用 `PersistentAdapter`，每轮真实调用模型，接收工具请求或领域最终 JSON；工具结果成为下一轮消息。工具选择采用严格 JSON 协议并校验注册工具和参数，不依赖供应商原生 function-calling 格式。

新准备的多轮单元使用 `research-tool-loop-v2`：一轮可以用 `{"tools":[...]}` 请求最多 4 个相互独立的只读工具（`research.read` 权限，如检索、读原文、读工作记忆、读 Skill），结果按请求顺序返回。`research_message_subagent` 和 `research_collect_page` 有副作用或每轮幂等键，只能单独成轮；混入批次会被拒绝为 `AGENT_TOOL_BATCH_NOT_READ_ONLY`，不执行任何工具。批内每个调用都计入 16 次工具调用额度，超额批次整体拒绝。整批完成后才写入该轮收据；中途崩溃时重放已付费的模型回复并重新执行只读工具，不重复计费。已冻结的 `research-tool-loop-v1` 会话保持原指令和一轮一个工具的格式，不接受批次。

每个多轮会话累计最多 **16 个模型轮次、16 次工具调用**（V2 中一轮可含多个只读调用），每次 `advance` 最多执行 **3 个模型轮次**。最后一个模型轮次须用于最终输出。达到本次推进的轮次窗口后保存检查点，以 `AGENT_SESSION_YIELD` 正常交还执行权：父步骤及未完成子任务回到 `pending`，研究保持 `running`，释放租约，下一次页面推进或 worker 领取直接继续。继续同一动作不重复预留动作额度，累计轮次也不会重置。

每次模型或来源请求开始前，在现有执行资格仍有效时延长同一个父租约的请求窗口。后台 worker 的独立领取期限不变；剩余期限不足以容纳一个完整请求窗口时，保存冻结轮次并提前交还执行权，下次领取继续。已过期、暂停或撤销的租约和领取资格不能续期。

来源子任务只能调用 `research_collect_page` 执行自身冻结的那一页，然后完成会话；不能借工具参数选择新来源或新任务。原文分析和协调器最终输出仍分别经过原领域输出校验和合法候选校验。模型工具不直接提交领域结果，宿主在获得最终收据后统一提交。

来源访问仍受项目与材料权限约束，未知结果的物理调用仍需显式恢复，worker 的调度重试不会重试研究模型请求。计划和报告由用户确认，阶段转换、核验、评估与产物生成继续串行执行。

## 按需读取与会话记录

新准备的多轮单元通过 `context_tools.freeze_full_scope` 使用 `research-context-v2`，封存 owner、project、run、revision、批准计划身份、完整授权语料的身份与内容哈希、结构化版本依赖、工作记忆引用，以及允许的 Skill 正文。目录放在冻结工作的 `agentRuntime.scope`；原文正文按需读取，不把完整语料展开进模型提示词。已冻结的 `research-context-v1` 继续使用原 `freeze_scope`、64 条窗口和原五种上下文工具，恢复时不升级范围或重建请求。

| 工具 | 可读内容 |
| --- | --- |
| `research_state` | 冻结研究目标、阶段、批准计划概要、已注册缺口、语料覆盖与工作记忆状态 |
| `research_find_evidence` | 在完整冻结授权语料中按文字或已批准假设 ID 检索，每页最多 8 项，返回绑定范围与查询的游标 |
| `research_read_evidence` | 按允许的 evidence ID 和 UTF-16 偏移读取原文，单片段最多 8,000 UTF-16 单位 |
| `research_read_working_memory` | 按类别、假设或文字分页读取核验发现、正反冲突、未解缺口、已分析单元与历史尝试，每页最多 8 项 |
| `research_list_skills` / `research_read_skill` | 读取冻结目录及指定 Skill 的保存正文 |
| `research_list_subagents` / `research_message_subagent` | 查看同一冻结批次的子会话，向仍可接收消息的同批子会话排入建议 |

上下文工具单次结果不超过 32 KiB。V2 在 SQL 层预检语料，最多 10,000 条、原始 JSON 与假设 ID 字段合计 16 Mi 字符，再以 32 条为批次授权扫描；超过总预算明确报 `CONTEXT_CORPUS_LIMIT`。单条超过 256 Ki 字符时省略正文并返回覆盖不足原因。检索扫描全部已冻结且可读取的原文，分页只限制返回量。新加入的材料须进入后续新单元的目录；它不能扩展正在恢复的旧请求。V1/V2 保持确定性文字匹配；问题研究使用 V3 混合检索，配置和降级规则见上文。原文片段保留 UTF-16 位置、完整正文哈希和部分读取标记，不能替代引文核验。

`research-feedback-v2` 同样先扫描授权语料和声明，再选取有界反馈，避免最早 32 条原文或 96 条声明挡住晚到反证。每个问题保留有限发现，优先呈现反证、角色差异和已核验直接反馈；支持与反对并存时保留分歧。全量扫描、声明数量、分析单元与输出都有预算，超限报错或明确标记截断，不能把未知当作不存在。旧 V1 反馈和旧 V2／V3 决策按原算法重建。新协调器将完整版本依赖保存在 `context.investigationDependencies`，模型只接收该目录的数量和哈希。

工作记忆使用 `research-working-memory-v1`：快照只保存原文、claim、审核、缺口、已处理单元、领域步骤与收益收据的身份及哈希。读取发现时重放原有语义审核与引文核验，返回原文 ID、版本、引用位置、分析工作 key 和审核哈希；冲突条目分别引用支持与反对，不能自动合并为结论。历史收益只引用既有收据，不再次记为新收益；历史尝试不授予重试权限。该视图贯穿当前修订的调查阶段，保留原有跨研究 `memory_query` 复用流程。新修订按新批准范围重建记忆。

记忆保留有完整绑定收据的普通失败与并行中断，明确区分已提交、隔离失败和未提交尝试。历史步骤先按修订与协议过滤，再按剩余读取预算选择；过大的单条步骤或累计历史超限会标记 `oversized_history_steps`／`history_step_budget`，不会用历史正文挤掉当前证据与收益记录。覆盖不足不表示没有尝试过其他路径。未核对完整评估的缺口标签保持未知，不能仅凭数据库中的 `answered` 标记宣称问题已解决。

每次读取、外发和回放前都检查当前研究及冻结目录中的全部材料依赖，并核对工作记忆的审核和记录身份；排除、删除、替换、审核变化、共享授权撤回或永久清除会阻断旧会话继续披露内容。快照不构成长期访问授权。版本依赖使用结构化 `versionId`，永久删除流程可以定位并清除引用它们的冻结步骤和会话。模型不能通过参数指定另一个 owner、run、任意文件路径或扩大读取范围。

`session_store.py` 使用三种独立 `AgentStep` 记录：`research_agent_session` 保存会话检查点、累计计数及收件箱引用，`research_agent_turn` 保存逐轮冻结请求与校验后的响应／工具收据，`research_agent_message` 保存有界消息及消费记录。轮次身份包含前一轮哈希、请求哈希和模型目标；已经保存的轮次不会被新消息或部署变更改写。运行页面可展示会话轮次、工具次数、待收消息，并向可接收消息的会话发送补充说明。

单个子任务的会话可以跨多次推进继续，已完成的兄弟会话保留结果。父批次成功提交前保存本修订的会话统计；后续修订不会沿用过期统计。消息作为不可信建议进入后续上下文，不是研究证据，也不能确认计划、批准报告或扩大范围。

## 并行子 Agent

创建 `agent` 模式研究时，可设置整数 `agent_parallelism`，默认 `1`，范围 `1..4`；旧研究缺少此字段时按 `1` 处理。`workflow` 模式只接受 `1`。前台与 worker 共用同一实现，创建页可以选择同时工作的研究助手上限。

协调器沿用已保存的选择，只从当前合法候选中补充同类独立任务。基础协议允许并行不同采集任务的单页工作（`collect_page`）及原文分析的独立单元（`analyze`）；问题协议还支持同一批独立问题助手。同一采集任务的后续分页仍依赖前页检查点；语义审查、引用核验、阶段转换和人工审批不进入并行批次。实际批大小还受可用候选、剩余动作／调用额度及助手累计执行段限制，少于两个可并行任务时继续逐项执行。

`research.parallel` 在父步骤的执行租约内创建有界批次，不为子任务另建 worker 队列。父步骤保存完整批次和各子任务哈希；每个子任务都有独立 `AgentStep`、冻结请求、逻辑任务键和 Agent 运行上下文。`tools` 模式再为每个孩子建立持久化会话，每个模型轮次有独立冻结请求和调用身份；来源页保留原有单页账本。子任务沿用领域授权、来源访问限制、响应校验和 Skills 请求组装。

所有子任务共享研究的累计额度：每个子动作分别计入 `actions`，每次新的模型／来源物理尝试分别计入对应调用额度；重放保存响应不再次扣调用额度。worker 的累计步骤按一次推进计数：一批任务在一次推进内完成时占一个后台步骤；多轮会话跨多次推进继续时，每次领取仍占一个步骤。批内子任务、模型轮次与来源页分别消耗对应额度，继续已有动作不会再次扣 `actions`。

各线程执行本次允许的模型／工具轮次并保存响应与会话检查点；协调器等待全部子任务结束后，再次验证整批权限，并在一个父事务内提交所有领域结果与子步骤完成状态。有孩子正常交还执行权时保留整批工作继续；同时存在真实错误时，真实错误优先处理。一个子任务失败时保留其他子任务已保存的响应，不产生部分领域提交；暂停、取消、租约失效或撤权仍阻止后续提交。线程各自持有数据库连接，并继承父执行领取上下文，父执行在全部线程结束后才收尾。

显式恢复会从冻结单页请求及会话轮次清单枚举可恢复调用，逐项核对请求、目标、序号和物理尝试身份；不会根据账本里恰好存在的记录推导新权限。只有当前冻结批次或会话内结果未知的调用可以取得显式重试许可。已有响应从各自账本重放，父步骤、子请求与既有尝试保持原样。扩额仅解除额度等待，不能替代未知调用的显式恢复；正常交还执行权或 worker 重新领取也不会扩大重试权限。

委派范围仍由服务端预先冻结：模型可以在自己的研究单元内多轮选择工具、读取允许的上下文并向同批孩子发建议，但没有任意 `spawn`、嵌套委派、创建新研究范围或动态引入外部工具的接口。新计划仍经过现有规划与用户确认流程。

## 如何扩展

1. **调整研究指令**：修改对应 Skill，提升 `version`，更新原提示词兼容测试中该版本的预期哈希，并验证相关领域输出；不要改写已经保存的请求。
2. **增加研究能力**：实现 `prepare / authorize / validate / commit` 处理器，按需提供 `execute`，在 `capabilities.py` 注册阶段、模块及动作，再补充候选生成和结果校验。目录只是分派入口，授权仍由领域处理器负责。
3. **接入模型**：实现或适配 `ModelAdapter.complete(context, tool_definitions)`，返回 `ModelReply`。研究产品的实际外部调用须继续经过凭据、账本与用量管理，不能在适配器里自行重试未知请求。
4. **增加通用工具**：定义 Pydantic 参数模型，通过 `ToolRegistry` 注册回调，在 `ExecutionPolicy` 中明确允许的工具与权限；研究工具还应冻结参数范围、输出边界及可恢复收据。Skill 中的文字不能替代这一步。
5. **扩大多轮研究范围**：在 `tool_loop.prepare` 增加领域入口前，明确最终输出校验、只读依赖、可执行动作与原子提交方式；不能只提高轮次上限或把所有处理器暴露给模型。

Agent 组装与 Skills 的核心测试位于 `test_harness_agent.py`、`test_harness_skills.py`、`test_research_capabilities.py` 和 `test_research_definition.py`。并行基础边界见 `test_harness_delegation.py`、`test_parallel_research.py`、`test_parallel_recovery_contracts.py` 和 `test_parallel_product.py`；按需上下文与分段推进边界见 `test_research_context_tools.py` 和 `test_tool_loop_foreground.py`。调查优先级与权限边界见 `test_investigation_priority.py`，效果评测的标签、规范化合同和局限见[研究质量评测](Research_Quality_Evaluation.md)。本轮集成与最终验收结果统一见[验收矩阵](Python_Rewrite_Acceptance.md)。
