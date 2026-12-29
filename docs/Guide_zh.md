# NeedLens 使用与维护指南

[English](../README.md) · [简体中文](../README_zh.md) · [文档导航](README.md)

本指南介绍研究配置、执行方式、部署、迁移和验证。首次使用请先阅读[快速开始](../README_zh.md#快速开始)。

功能范围与验证情况见[验收矩阵](Python_Rewrite_Acceptance.md)，其他资料见[文档导航](README.md)。

新研究页默认启用问题研究：在已批准范围内比较调查路径、派生查询并分配持久问题助手；上下文按预算装配，原始历史保留供回读。混合检索使用单独配置的 OpenAI 兼容 embedding API，支持本机或内网服务，模型不加载到应用进程。设置页提供独立地址、模型名、版本、前缀、密钥和显式连接测试；未配置或索引不完整时会显示文字检索降级。升级需先运行 `uv run --env-file .env.python need2code init-db` 和 `uv run --env-file .env.python need2code collect-static`，再重启 Web 与 worker；已有研究保持冻结协议。

### 在网页中开始研究

先在项目里粘贴材料或导入评论表格，再打开「配置并开始研究」。选择「仅用项目材料」会禁止本次研究发起外部检索。需要外部资料时，可点击「全选」授权全部渠道。批准前请检查首批任务、查询词和来源状态。授权范围、实际请求和最终采纳的证据会分别记录。解析到非公网地址、需要登录或未配置的渠道无法提供原文，不能据此推断市场需求。

新建的 Web Agent 研究使用 `approved-first-v1`。就绪的已批准检索和必做核验由程序直接调度，模型负责规划、分析、核验和存在多种研究方向时的判断。片段编号不匹配、引文角色越权等可纠正错误共用原有的三次请求上限，每次纠正仍须通过同一套核验。

新版 Web 表单选择第六版交付策略和多轮调查时，采用 `adaptive-evidence-v9` 分批深读。旧表单及已批准的研究保留原规则。筛选时按问题和市场检查原文片段，结合目标人群、场景、实际操作、限制条件和异常排查步骤判断相关性。产品手册省略了使用人群时，可由同一检索任务的两个独立概念、标题与正文中的具体操作共同判断相关性。通用的流程词本身不足以确定使用场景。搜索摘要和重复片段不参与深读。

首轮规划会区分流程中负责操作、产生记录和核对结果的角色。若没有取得相关原文，Agent 可在同一研究问题和市场内组合不同检索任务已批准的公开用语，按缺口寻找其他发布方的原始表单、操作手册、接口说明、政策原文或原始统计资料。只有已有发现回执里的网页才可进入抓取队列。排序和查询改写在本地完成，不额外调用模型。发布方线索只影响调查顺序，每条引文仍需对照原文核验。

规划器按用户要分别判断的结果拆分问题，优先把机制、局限和反例列为同一问题的取证任务。针对实际操作，优先查找发布方的原始记录。同站帮助文档链接可用于本地判断检索站点，不会自动访问链接，也不会从链接转发新词或查询参数。每项追查仍受来源、问题、市场和公开查询授权约束。

每批结束后，系统依据已通过语义与引文核验的结果判断还缺什么证据。没有新增信息的背景材料可暂缓阅读，独立佐证、实测结果、一手经历或相反证据仍有机会进入下一批。证据趋于重复、相关候选耗尽或剩余额度需要留给核验与评估时停止。筛选本身不调用模型。

进度页显示各来源的实际深读范围，报告记录批次和停止原因。展开报告中的「查看材料去向」，可逐行查看每份原文在不同问题和市场下的处理结果。某题采纳的引文不能直接用作其他问题的证据。停止深读并不代表问题已有定论，未读材料也不能用来证明需求或反例不存在。

涉及效果比较时，计划会说明可比组、指标口径、实际动作与待完成结果的区别，并提出独立核对范围、遗漏和失访处理。比较单项措施时，两组应保持其余操作相同。对有期限的事件，检查适用时限、首次纳入、既有逾期及其他终止原因，区分原始事件与后续损害。判断条件区分核实的损害与统计不确定性。方案在批准前可见，网页和导出使用同一条已批准记录。批准研究不会执行方案。

为减少模型输入，新版合并相同的来源状态，省略与首段完全重复的开头及内部存储标识。原文、引用位置、复核判定与审批记录继续完整保存。方案检查、阅读排序和来源状态整理不增加模型请求。总消耗仍取决于实际问题、材料和重试次数。

### 配置公开检索

默认使用系统 DNS。若本机代理把公网域名全部解析到 `198.18.0.0/15`，可在启动 Web 和 worker 所用的环境文件中设置 `NEED2CODE_SOURCE_DNS="google-https-on-fake-ip"` 并重启两者。只有系统对该域名返回的全部地址都属于这个占位网段，才会通过 HTTPS 向 [Google Public DNS](https://developers.google.com/speed/public-dns/docs/doh/json) 查询域名的 A 和 AAAA 记录。不会向 DNS 服务发送页面路径、查询词或凭据。私网、混合地址和异常响应仍会被拒绝，连接绑定到校验后的公网 IP，每次跳转重新校验。

环境中原搜索服务不可用时，可显式设置 `WEB_SEARCH_PROVIDER="keenable"` 并重启。公开网页检索会发送检索词及适用的站点限定词给 [Keenable](https://docs.keenable.ai/api-reference/search-public)。通用网页单次最多请求 10 条线索，校验后在本地排序并保留前 5 条。专用渠道单次最多请求 5 条。请在批准前检查检索词。服务受限时会记录状态，不自动切换服务商。标题和摘要只供发现原文，采纳证据仍需读取原文并通过核验。删除 DNS 选项并恢复原来的搜索配置后重启即可还原。

新建的默认 Web 研究会在原有规划请求中判断哪些机构、产品、用户或研究团队可能持有原始记录，分别检索操作依据、实测效果和反例。网页候选按主题相关度、原始发布线索和来源多样性排序，优先读取可能补足缺口的原文。排序线索不能证明来源身份或提高证据等级。

启用 `gap-search-v1` 的研究在选中「公开网页」且派生查询额度大于零时允许自主追查。批准前可在首批任务中核对拟用的公开词和发布方。首轮检索未取得可用原文、结果偏题或只有间接线索时，Agent 可按记录名称、限定站点或改查其他发布方继续检索。改写查询只使用获批的公开词和返回结果中的公开域名，无需额外调用模型，也不会把原文或项目私有记录发送给搜索服务。追查仍受已批准的研究范围、派生查询上限、来源额度和网站访问限制约束。将派生查询上限调为零可关闭追查。执行后，展开「网页追查记录」可查看对应问题、追查原因和改写前后的检索词。

启用 `gap-search-v2` 的研究在相同授权条件下，还可从同一次网页检索返回的公开标题、摘要或原文小标题中提炼短术语，搭配已批准的公开情境词继续查找。Agent 也可限定在新发现的相关一手文档站点内检索，或去掉品牌名，重新组合公开词来查找尚未覆盖的情境。「网页追查记录」会标明实际采用的方式，并突出显示从本轮结果提炼的提示词。提示词只用于查找原文，采纳证据仍须核验原文。提词和改写均不增加模型调用，也不会向搜索服务发送整段原文、个人标识或私有材料。派生查询上限、来源额度、安全检查和网站访问限制仍然适用。

通用网页返回登录或验证提示、纯导航、明显乱码时，这些内容不作为证据。若一次网页检索没有取得符合条件的原文，且审批范围允许补读，Agent 会从该次已保存的候选中依序补读，每条查询最多补两页。它不会增加本次来源总额度，也不会把补读作为访问受限站点的重试。每次补读都重新核对审批、父任务和原始检索回执。

计划中的拟议验证方法可在审批前审阅。若对应的核心问题仍缺少证据，报告会列出具体做法、衡量指标、独立核对方法和继续或停止条件。这是供人决策的建议，批准研究不会授权系统执行试验、花钱或联系受访者。

如果服务端自定义模型支持工具回复，可在网页的「研究执行方式」中选「逐题核对原文，证据不足时保留待验证问题」。模型选择登记过的引文片段，服务端按原文恢复位置，随后仍执行引文、角色与评估核验。设置 `CUSTOM_GROUNDED_REVIEW="1"` 可为使用服务端自定义模型的新建网页研究预选此项。个人配置的接口、模型和密钥不受此开关影响。手动选项优先，已创建的研究保留原协议。

## 架构与模块

项目根目录 `Need2Code/` 保存代码、模板、测试、文档和本地数据；其中 `need2code/` 是 Python 应用包。应用使用 Python 3.12、Django、Uvicorn 和 SQLite。页面由 Django 模板生成，HTMX 和 JavaScript 负责提交操作、刷新进度及显示研究画布。

当前是**共享数据库的模块化单体**。Django 注册的业务 app 是 `core` 和 `agent_runs`；`research`、`harness`、`sources`、`parsers` 是按职责组织的 Python 包。Web 与独立 worker 使用同一份数据库和运行配置。

下面表示研究任务的主要调用路径，读取进度和授权校验不全部展开：

```mermaid
flowchart TD
    browser["浏览器 · 表单、进度、画布"] --> web["Uvicorn / Django · settings、asgi、urls"]
    web --> pages["core/research_views · 页面与表单"]
    web --> api["agent_runs/views · 研究 API"]
    pages --> services["agent_runs/services · 创建、输入、审批、暂停、恢复"]
    api --> services
    services --> engine["research/agent + foreground · 共用单步执行"]
    worker["agent_runs/worker · 后台领取任务"] --> engine
    engine --> strategy["workflow 阶段处理 / agent 候选决策"]
    strategy --> runtime["harness.Runtime · 校验、权限、预算、工具循环"]
    runtime --> capabilities["研究阶段能力 · 模型调用 / sources / parsers"]
    capabilities --> records["保存研究状态、证据、响应与用量"]
    records --> db[(SQLite)]
    services --> db
    worker --> db
    db --> projection["reads / canvas / status · 读取已保存进度"]
    projection --> browser
```

### 各部分负责什么

| 位置 | 职责与主要入口 |
| --- | --- |
| `manage.py`、`need2code/cli.py` | Django 管理命令与应用命令入口：启动、迁移、检查、备份和验收 |
| `need2code/settings.py`、`asgi.py`、`urls.py` | 配置、Web 服务入口和总路由；路径规则见下文 |
| `need2code/core/` | 用户、项目、问卷、证据等业务及页面；`models.py` 保存主要业务模型，`migrations/` 管理数据库结构变更 |
| `need2code/agent_runs/` | 研究 API、任务服务、后台排队与领取；`store.py` 操作调度记录和执行资格，`worker.py` 推进一步 |
| `need2code/research/` | 研究策略与业务：规划、采集、分析、评估、报告、人工审批和中断恢复；也负责把保存的数据组织成页面需要的内容 |
| `need2code/harness/` | Agent 定义与组装、Skills 加载、模型适配接口、工具循环和参数校验、可保存的结果上下文、有界并行委派、权限、预算与取消 |
| `need2code/sources/` | 对接外部来源，处理网络请求、分页和浏览器采集 |
| `need2code/parsers/` | 将网页、文档和表格转换为可用内容；文档与表格解析在受限子进程中运行 |
| `templates/`、`need2code/core/static/` | 页面模板、样式和浏览器脚本；研究画布使用 `research-canvas.js/css` |
| `tests/`、`migration_baseline/` | 自动化测试，以及迁移契约、固定兼容数据和旧 SQL 结构 |
| `data/`、`docs/` | 前者存本机运行数据，后者存说明和明确保留的验收记录 |

`harness` 不导入 Django 或其他业务包，由 `research/agent.py` 提供适配器和工具回调。`harness.Agent` 将 Agent 定义、模型适配器、工具和策略组合起来；`research/definition.py` 从 14 个版本化 Skills 组装研究请求，`research/capabilities.py` 集中注册阶段处理器。多轮模式通过 `tool_loop.py`、`session_store.py` 和 `context_tools.py` 实现持久化工具反馈、子会话消息、按需读取证据与 Skill。技能正文、工具范围和每轮实际请求均可追溯，恢复时使用已冻结输入。详细分层、适用范围和扩展方法见 [Agent 架构](Agent_Architecture.md)。

其余业务模块会直接访问 `core.models`；研究执行也会回查 `agent_runs.store` 的领取资格。因此这些模块存在直接依赖，目前不按可独立部署的服务划分。

### 研究策略与执行方式是两个选择

| 选择 | 可选值 | 决定什么 |
| --- | --- | --- |
| `orchestration_mode`：研究策略 | `workflow`（API 默认） / `agent`（新页面默认） | 下一步怎样选：按既有流程推进，或在批准范围内选择具体调查动作 |
| `execution_mode`：执行方式 | `foreground`（默认） / `worker` | 谁发起下一次推进：当前页面，或独立后台进程 |

两者可以组合。例如 `agent + foreground` 表示 Agent 选择动作、页面发起推进；`workflow + worker` 表示后台按既有流程执行。隐藏或关闭前台页面会停止发起新步骤，已发出的步骤仍可能保存结果；后台任务在 worker 运行时可以继续。澄清、计划确认和报告审批仍需要用户操作。

Agent 模式可通过创建页或 `agent_parallelism` 设置同时工作的研究助手上限，默认 `1`，只接受 `1..4` 的整数。基础协议并行处理已批准范围内不同采集任务的单页工作和原文分析的独立单元，问题研究还可以并行执行独立问题助手；同一采集任务的后续分页、核验、阶段转换和人工审批继续按顺序处理。`workflow` 模式只接受 `1`，旧研究缺少配置时也按 `1` 执行。

Agent 的 `agent_runtime` 可选择 `bounded`（逐次行动）或 `tools`（多轮工具研究）。旧 API、旧表单和已有研究缺少字段时保持 `bounded`；新创建页预选 `tools`，选择 Agent 策略后提交。多轮模式用于候选动作选择、来源单页采集和原文分析：模型可以查看结果后继续调用授权工具、读取证据片段和 Skill；每个子任务保留会话，可接收用户补充和同批子任务建议。委派仍是服务器冻结的批准批次，没有任意创建或嵌套派生子任务的接口。

`agent_research=true` 的问题研究进一步使用 V4 路径比较、独立向量混合检索、持久化问题助手和证据绑定的上下文投影。助手限一层，派生查询与后续执行段均受批准范围及累计额度约束；它们的发现仍须经过原有分析和核验。上面的基础执行方式和旧请求恢复合同继续有效。四项能力可执行前注册单因素固定资料池对照，命令及实际质量判定边界见[研究质量评测](Research_Quality_Evaluation.md#执行前注册四类能力对照)。

模型可以按研究阶段分层：在同一模型地址和密钥下，设置页或 `{OPENAI|DEEPSEEK}_FAST_MODEL`、`_REASONING_MODEL`、`_REASONING_EFFORT` 可为采集、原文分析和语义／引文核验指定快速模型，为规划、调度决策、问题助手、评估和报告指定推理模型；账户设置优先于服务器默认值，留空沿用默认模型。推理强度只发给推理阶段，并替代 temperature。分层只影响新准备的步骤；已冻结步骤保存了模型名，配置变化后恢复会以 `MODEL_RECOVERY_REQUEST_CHANGED` 拒绝，而不是悄悄换模型。升级需运行 `need2code init-db` 应用 `core.0007_model_routing_settings`。

每个多轮会话累计最多 16 个模型轮次、16 次工具调用，每次推进最多 3 个模型轮次；新会话（`research-tool-loop-v2`）一轮可并行请求最多 4 个只读工具，消息和来源采集仍单独成轮，保存检查点后可直接继续。上下文读取限定本研究修订的授权证据，返回大小和原文片段长度受限；当前授权每次重新核对，已保存快照不绕过撤权或删除。

新创建的 Agent 研究默认保存 `research-investigation-v1` 调度策略，`bounded` 和 `tools` 均可使用。协调器先在现有合法候选内按核心证据缺口、已有材料的处理与核验需要、补充来源视角的机会、重复内容、来源失败和调用成本下界形成评估，再从最高优先级候选中选择。分数是可审阅的排序规则，不是信息增益概率或已经取得的研究效果；来源不同也不等于独立支持。采集边界若已有待分析原文，会优先处理这些材料，避免提前要求用户补充。旧研究缺少策略字段时保持原协调方式，已冻结 V1／V2 观察、选择和请求不升级或重写。

新建 Agent 同时保存 `research-investigation-cycle-v1`：在已批准范围内交替执行采集、原文分析、语义与引用核验，再依据更新后的已核验反馈安排后续任务。已有原文优先处理，同一原文的全部相关分析完成后才开放核验；并行批次只包含同类独立工作。旧研究没有循环标记时继续原阶段流程，冻结请求和审核哈希保持原样。

新策略的评估后补采与停止依据有限的经核验覆盖里程碑：核心假设／市场首次出现已核验支持、反对、必要的直接反馈，或有见证的缺口回答。同一里程碑在当前批准修订中只计一次；新增页面、改写相同主张或仅增加同角色证据不自动重置无进展计数。原有研究轮次上限、计划和报告审批、权限核对及调用账本继续生效。更多说明、真实运行导出及人工标注评分见[研究质量评测](Research_Quality_Evaluation.md)。

可在不访问数据库、模型或外部来源的情况下运行策略案例：

```sh
python -m need2code.cli evaluate-research --output-dir data/research-quality-check
```

输出目录必须不存在。合成策略回放和导入研究输出评分分别报告；没有导入真实模型结果时，模型质量为 `not_measured`。公开合成案例通过不能证明真实模型质量提升，正式效果评估仍需独立复核标签、保留案例和真实研究输出。

小步调查还保存每次行动的结果与整条采集／分析／核验链的成本关联。`export-investigation-outcomes` 可读取当前有效及已失效的收益收据；`evaluate-investigation` 在固定资料和预算下比较循环或配置，`compare-research-runs` 重新授权并评分已有真实运行，`calibrate-investigation` 用开发集选择配置、独立留出集验收。校准不会自动生效；新建研究时可选择生成的 `profile.json`，只调整有限的排序权重与更保守的停止阈值。用法及模拟、观察性比较的边界见[研究质量评测](Research_Quality_Evaluation.md)。

研究策略相关文件可以按以下顺序理解：

| 文件 | 在一次推进中做什么 |
| --- | --- |
| `research/foreground.py` | 共用的单步执行与恢复：检查权限、冻结请求、持有执行资格、调用处理器并保存结果。名称虽含 foreground，前台和 worker 都使用它 |
| `research/controller.py` | Agent 模式下选择下一项候选，或继续执行已经保存的选择；只有一个可执行候选时直接选用 |
| `research/parallel.py`、`harness/delegation.py` | 在父执行租约内冻结并发子任务，分别授权、执行与保存响应，等待全部结束后统一提交 |
| `research/agent_actions.py` | 根据批准计划、现有材料、来源和阶段生成允许执行的具体单元 |
| `research/agent_contracts.py` | 定义候选、模型选择、观察和执行收据的数据格式 |
| `research/agent_policy.py` | 检查并累计 Agent 的动作、模型调用和来源页额度 |
| `research/investigation_priority.py` | 从当前合法候选、授权材料及核验反馈生成可冻结的缺口优先级、预期用途、停止条件与调用下界；并行时在同优先级中分散问题范围 |
| `research/investigation_progress.py` | 从完整复核的评估生成有限覆盖里程碑，按新增核心里程碑更新无进展计数，保留历史停止协议 |
| `research/investigation_cycle.py` | 新任务的小步调查协议与冻结工作授权；允许已批准采集期间先分析、核验原文 |
| `research/quality_runs.py` | 只读导出真实运行、材料与调用收据，重新核对权限和账本后使用人工标签评分 |
| `research/quality_eval.py`、`quality_cases.json` | 无网络的策略回放及规范化研究输出评分，分别报告合成检查与已导入模型结果 |
| `research/agent.py`、`tools.py`、`acceptance.py` | 将领域能力接入内核，注册执行/提交工具，并复用结果校验 |
| `research/tool_loop.py`、`session_store.py` | 多轮模型与工具反馈、逐轮请求与会话检查点、消息收件箱、累计限制及正常交还执行权 |
| `research/context_tools.py`、`evidence_corpus.py` | 冻结完整授权证据目录，按需分页检索、读取原文与 Skill；旧冻结窗口保持兼容 |
| `research/working_memory.py` | 按原文与审核身份重建可回溯发现、冲突、缺口和历史尝试，变更或撤权使旧记忆失效 |
| `research/definition.py`、`skills/` | 按研究步骤加载版本化指令，组装模型请求并记录技能名称、版本与哈希 |
| `research/capabilities.py` | 集中声明阶段、处理器和合法动作，供策略选择与工具分派共同使用 |
| `planning.py`、`collection.py`、`analysis.py`、`evaluation.py`、`reporting.py` 等 | 实际完成研究阶段工作；准备输入、校验输出、提交业务结果 |

Agent 的 `agent_budgets` 分别限制 `actions`、`model_calls`、`source_pages`，默认各 100、范围 1–10000，跨研究修订累计。子任务共享累计上限，每个子动作和每次新的物理调用分别计数；决策调用和结果未知的物理尝试计入额度，保存响应的重放不重复扣调用额度。显式扩额不增加未知调用重试权限；这些次数上限与 worker 的累计步骤上限独立，也不是金额上限。worker 每次领取计一次推进，多轮批次可能跨多次推进完成；继续已有动作不重复扣 `actions`，新的模型轮次仍分别扣调用额度。

一次推进执行当前决策、研究单元或并行批次允许的工作片段。子任务保存独立的冻结请求、逐轮会话和调用账本，全部完成并重新授权后由父事务原子提交。正常达到本次轮次窗口时保存进度直接继续；中途失败保留已保存响应，未知调用仍需显式恢复，已有响应直接重放。当前 Agent 只能选择服务器提供的合法候选；缺少材料或需要重新规划时交回用户处理，计划与报告审批保持原机制。LangGraph 保留现有单步命令边界；数据库中的冻结请求、响应账本和检查点负责恢复。

### 数据、进度与画布

登录后，项目列表的主入口直接打开该项目最新的研究画布；尚无研究记录的项目进入来源与执行配置。项目资料入口保留材料导入、问卷、研究记忆等工具，新建项目与研究配置沿用真实 Django 表单提交。全站共用 `core/static/app.css` 的深色界面，画布在此基础上加载 `research-canvas.css`。

主要业务记录继续位于 `core.models`：`ValidationRun` 是研究任务，`AgentStep` 是执行步骤，其他模型保存计划、证据、快照和用量。`agent_runs.models` 保存后台调度记录，以及读版本和 worker 心跳等运行辅助记录；新增数据库结构由该 app 的迁移管理。

`research/reads.py` 组织经过权限检查的研究数据；`research/canvas.py` 把数据转换为画布节点和连线，浏览器脚本负责拖动、缩放和展示。画布显示已保存的进度，不负责选择或执行研究动作。可拖动、缩放或开启“跟随流程”；实线表示记录的数据关联，虚线表示执行顺序，刷新保留浏览位置，重新规划切换至新版本。`core/insight_form_drafts.py` 则在提交失败后恢复表单草稿，方便继续修改。

`agent_runs/status.py` 提供轻量进度摘要，`health.py` 管理 worker 心跳，`read_versions.py` 管理读取版本与失效标记。它们与完整报告和画布的读取职责分开；具体接口以 `agent_runs/urls.py` 为准。

### 可视化研究报告

在报告确认页或「阅读已保存成果」中打开研究报告，可查看研究速览、展开原文依据和限制，并跳至报告全文。复制和下载保留完整的 Markdown。已有研究中，通过当前评估和正文校验的快照可以在本地生成速览，打开页面不会调用模型，也不会改写快照。

新研究完成证据核验后，报告阶段会增加一次推理模型请求，沿用原有调用记录和重试机制。`research/report_datasets.py` 根据本次结果提供可用的数据和图表类型。模型读取研究目标、统计和简短预览，选择要展示的内容、图表、顺序和宽度。服务端拒绝模型提供的数字、文案、脚本和未知字段。连续三次返回无效布局时，服务端根据可用数据自动排版。

布局单独保存在快照的 `artifacts.reportLayout` 中，关联研究版本、评估和报告正文。读取时重新检查来源权限和评估结果，按已验证的数据生成图表。未经采纳的反证单独标明，研究覆盖率仅表示已通过核验的回答占比。布局不参与结论审批和 MVP 证据门槛判断。

要在浏览器中观看完整流程，可在已安装开发依赖和 Edge 或 Playwright Chromium 的环境里用 PowerShell 运行以下命令。测试启动独立的本地服务，用模拟模型和四条门店记录验证登录、创建研究、审批、查看反证、复制、下载和手机排版。截图保存到指定目录，数据库留在测试临时目录。省略 `NEED2CODE_REPORT_WEB_SHOW` 时默认无头运行。

```powershell
$env:NEED2CODE_REPORT_WEB_SHOW = "1"
$env:NEED2CODE_REPORT_WEB_OUTPUT = ".tmp/report-screenshots"
python -m pytest -m browser -q tests/test_report_web_flow.py
```

### 从一个操作开始读代码

点击“创建研究”时，页面表单进入 `core/research_views.new_page()`，再调用 `agent_runs.services.create()` 和 `research.intake.create()`，保存任务并返回编号。选择后台模式时同时建立调度记录。任务创建后，页面或 worker 才会调用共用执行入口继续推进。

第一遍先跟踪这条调用链，再看一个阶段的准备、校验和提交。需要核对数据时看模型，需要理解后台运行时看 worker，需要理解 Agent 选动作时看 controller。

当前目录划分可以继续沿用。后续维护重点是 `core` 中的业务/页面混合，以及 `research` 中执行、恢复、修正和实验逻辑逐渐集中；适合在修改相关功能时按职责拆分，现阶段不为目录外观移动数据库模型和历史协议代码。`research/urls.py` 是证据 URL 规范化工具，并非 Django 路由；`legacy_*` 与 `legacy_bound/` 仍承载历史协议执行和恢复。

## 数据目录与路径规则

路径在 `need2code/settings.py` 中配置。`BASE_DIR = Path(__file__).resolve().parent.parent` 根据配置文件自身位置确定根目录；源码运行时就是项目根目录。`PACKAGE_DIR` 指向 `need2code/` 包目录，随代码位置变化。

| 内容 | 默认位置 | 环境变量覆盖 |
| --- | --- | --- |
| 运行数据目录 | `<项目根目录>/data/` | `NEED2CODE_DATA_DIR` |
| SQLite 数据库 | `<运行数据目录>/python.db` | `NEED2CODE_DATABASE` |
| 收集后的静态文件 | `<运行数据目录>/staticfiles/` | 随数据目录变化 |
| 页面模板 | `<项目根目录>/templates/`，再查找包内 `need2code/templates/` | — |

默认数据路径不受启动目录影响。环境变量按以下规则覆盖：

- `NEED2CODE_DATA_DIR` 修改数据目录，默认数据库和收集后的静态文件一起跟随。例如设为 `data/dev` 后，分别位于 `data/dev/python.db` 和 `data/dev/staticfiles/`。
- `NEED2CODE_DATABASE` 单独指定数据库，优先于数据目录中的默认数据库；测试值 `:memory:` 表示 SQLite 内存数据库。
- 两者都支持绝对路径和相对路径。相对路径统一以 `BASE_DIR` 为基准，包括单独指定的数据库路径。

独立安装 wheel 时，路径基准随 Python 包的安装位置变化，应设置绝对的 `NEED2CODE_DATA_DIR` 指向可写的持久化目录。

命令行显式传入的 `--source`、`--target`、`--output-dir` 和 `--env-file` 仍按启动目录解释相对路径；从其他目录运行时可传绝对路径。临时输出放在 `data/` 或 `.tmp/`，避免散落在根目录。

`data/legacy/original.db` 是迁移前的原始业务库备份，当前应用不会自动使用。

## 安装和运行

要求 Python 3.12、uv。以下命令在项目根目录执行；首次安装和配置：

```powershell
uv sync --frozen
Copy-Item .env.example .env.python
uv run python -c "import secrets; print(secrets.token_urlsafe(48))"
```

将生成的值填入 `.env.python` 的 `NEED2CODE_SECRET_KEY`。使用加密凭证时设置 `CREDENTIALS_ENCRYPTION_KEY`；导入历史凭证必须保留原密钥。应用通过 `uv run --env-file` 显式加载配置。确认配置后：

```powershell
uv run --env-file .env.python need2code init-db
uv run --env-file .env.python need2code check
uv run --env-file .env.python need2code collect-static
uv run --env-file .env.python need2code serve
```

打开 `http://127.0.0.1:8000`。默认使用单个服务进程。Linux 使用相同 uv 命令，复制配置文件时使用 `cp`，并需安装系统 ICU 库（libicu）。

需要浏览器采集时，可运行 `uv run need2code install-browser` 安装 Chromium；Linux 可添加 `--with-deps` 同时安装浏览器的系统依赖，Windows 默认使用已有 Edge。交互式浏览器登录需要显示环境。独立安装包可用 `uv build --wheel` 构建，包含模板、静态文件、解析器和数据库迁移。

### 后台研究

更新已有 Python 数据库时，先停止服务并执行 `uv run --env-file .env.python need2code init-db` 应用迁移。随后启动 Web 服务，在另一个终端使用相同配置和数据库启动 worker：

```powershell
uv run --env-file .env.python python manage.py run_agent_worker
```

`--once` 领取并处理至多一个步骤后退出，`--poll-interval 2` 将空闲轮询间隔设为 2 秒。创建研究时选择“后台执行”；未启动 worker 时任务保持排队。worker 每次领取一个步骤，正常完成后继续排队，等待用户输入或审批时停止推进。

每个后台任务默认最多累计执行 100 步，可通过显式操作提高 `step_limit`，最大为 1000；失败尝试也计入步数。超限后暂停排队，需提高上限再继续。执行异常或领取超时会标记中断，须按页面提示核对检查点并恢复；结果未知的模型调用沿用现有账本与重试授权规则，不会由 worker 自动重试。暂停、取消会撤销当前执行资格。

已核对恢复的步骤若因累计步数上限或再次领取超时而停住，可在页面中提高上限（如有需要）并“确认并重新排队”。重新排队会校验原冻结请求并保留已有恢复授权，不会额外授权未知调用重试。后台进度连接中断后，点击“刷新进度”并成功载入进度后，会恢复自动更新。

等待澄清、计划确认或报告确认时暂停研究，再恢复会回到原确认步骤，保留已有计划与报告。worker 会隔离无法解析的任务检查点并继续处理其他任务；领取超时后，已经提交的完成、暂停、取消、失败或等待确认状态会保留，仍在执行中的任务需要显式恢复。

创建研究时，请至少选择一个外部来源，或在项目已有可用材料时勾选「仅用项目材料」。创建失败会保留已填目标与配置。计划编辑失败会保留草稿和保存的研究进度。若提示版本冲突，先核对并刷新最新进度，再重新应用修改。

纠错、实验编辑和结果回填失败时，页面保留对应表单的文字、选项、指标及原提交版本；已失效的编辑会显示为只读草稿。进度轮询只读取状态和版本，版本改变时更新页面，报告和证据正文在展开时读取。刷新保留展开位置、输入焦点和未提交草稿；材料撤权、清除或登录失效后会移除旧内容。

worker 对领取和收尾时的已知短暂数据库故障最多尝试三次，耗尽后等待下轮领取或租约过期处理，不重新执行研究步骤。独立心跳在长步骤期间持续更新，页面区分排队、等待来源到期、人工确认、额度不足、中断及后台服务离线；项目列表显示需要处理的状态。心跳只表示服务存活，不授予执行资格。本轮新增 `agent_runs.0002_read_clocks_and_worker_heartbeat` 迁移，升级后须先运行上面的 `init-db`。

API 继续使用原研究路径，新增调度参数与查询入口：

| 操作 | 路径与参数 |
| --- | --- |
| 创建研究 | `POST /api/projects/{project_id}/agent/runs`；`execution_mode` 为 `foreground`（默认）或 `worker`；`orchestration_mode` 为 `workflow`（默认）或 `agent`；可指定 `step_limit`，Agent 模式可指定 `agent_budgets` 和整数 `agent_parallelism`（默认 `1`，范围 `1..4`） |
| 将兼容的研究排队或调整累计上限后继续 | `POST /api/projects/{project_id}/agent/runs/{run_id}/queue`；携带 `expectedRevision`、`expectedUpdatedAt`、`idempotencyKey`，可指定 `step_limit` |
| 读取执行方式与调度状态 | `GET /api/projects/{project_id}/agent/runs/{run_id}/execution` |

这些接口沿用当前登录用户、项目归属和 CSRF 检查。已交给 worker 的研究不能同时由前台 `advance` 推进；旧 `/api/cron/agent-advance` 入口仍返回 410。

## 数据迁移、备份与恢复

```powershell
uv run --env-file .env.python need2code migrate-legacy --source data/legacy/original.db --target data/imported-python.db
uv run need2code backup --source data/python.db --target data/backup.db
uv run need2code restore --source data/backup.db --target data/restored.db
```

所有目标文件必须不存在。迁移从旧库的只读一致性快照导入新库，并检查数据、外键和 SQLite 完整性；备份与恢复使用 SQLite backup API，源库保持不变。

迁移或恢复后，通过 `NEED2CODE_DATABASE` 显式选择新库，再运行 `need2code check`。历史数据的兼容范围与研究恢复限制见[验收矩阵](Python_Rewrite_Acceptance.md)，过程记录见[迁移记录](Python_Migration_Progress.md)。

## 验证

```powershell
uv run pytest
uv run ruff check need2code tests
uv run ruff format --check need2code tests
uv run --env-file .env.python mypy need2code
uv run --env-file .env.python python manage.py makemigrations --check --dry-run
```

默认测试使用合成数据库和本地测试服务，不调用真实来源或付费模型。安装浏览器后，运行 `uv run pytest -m browser` 执行浏览器测试。

完整验收在项目根目录执行，输出目录必须不存在：

```powershell
uv run need2code verify-local --browser --output-dir data/acceptance-new
uv run need2code verify-wheel --browser --output-dir data/wheel-new
```

分别检查源码环境和独立 wheel 安装；验收结果与报告入口统一见[验收矩阵](Python_Rewrite_Acceptance.md)。

外部探测只在显式执行时发生，使用本人账户 ID；模型探测还需要所属项目和幂等键，可能产生费用：

```powershell
uv run --env-file .env.python need2code verify-source --owner-id OWNER --source-id youtube --url https://www.youtube.com/watch?v=VIDEO_ID --pages 3 --allow-network
uv run --env-file .env.python need2code verify-model --owner-id OWNER --project-id PROJECT --idempotency-key probe-20261029 --allow-paid-call
```

模型探测重复使用同一键会重放保存结果；未知调用须显式添加 `--retry-unknown` 才能重试。这些命令检查连接与响应格式，不代表研究质量验收。

## 历史目录快照

以下文件树按 **2026-11-06** 的工作区快照整理，逐项说明 **733 个工程文件**，包含源码、模板、测试、配置及保留的文档与历史资料。根目录下的 `.git/`、`.venv/`、`data/`、`.idea/`、`.agents/`、`.codex/`、`.tmp/` 和各类缓存目录只列用途，内部文件不展开，也不计入工程文件数；子目录中的 Python 字节码和工具缓存同样不计入。`.env` 只列用途，不展示配置内容。

本机同步的工程清单位于 `data/project-file-inventory/PROJECT_FILE_TREE.txt`。同目录的 `ALL_FILES_TREE.txt` 是 **2026-11-04** 的历史完整快照，包含当时的本地依赖与数据目录，不代表当前工程文件集合。这些清单属于本机运行产物，不提交 Git；本地配置、忽略文件和缓存也不会全部出现在新克隆的仓库中。

`legacy_*` 和 `legacy_bound/` 是当前 Python 应用仍使用的协议兼容代码。历史文档与验收记录保留当时的含义，不代表当前功能或验收状态。

<details>
<summary>展开完整文件用途树（733 个工程文件）</summary>

```text
Need2Code/
├── .agents/  # 本机代理工具配置目录，内部内容折叠，不计入工程文件数
├── .codex/  # 本机 Codex 配置目录，内部内容折叠，不计入工程文件数
├── .git/  # Git 版本历史与本机仓库配置，内部内容折叠，不计入工程文件数
├── .github/  # GitHub 仓库自动化配置
│   └── workflows/  # 自动验收工作流
│       └── python-acceptance.yml  # Windows／Linux 源码与 wheel 自动验收工作流
├── .idea/  # 本机 IDE 项目设置，内部内容折叠，不计入工程文件数
├── .mypy_cache/  # mypy 可再生检查缓存，内部内容折叠，不计入工程文件数
├── .pytest_cache/  # pytest 可再生测试缓存，内部内容折叠，不计入工程文件数
├── .ruff_cache/  # Ruff 可再生检查缓存，内部内容折叠，不计入工程文件数
├── .tmp/  # 本机临时测试与检查产物，内部内容折叠，不计入工程文件数
├── .venv/  # Python 虚拟环境及第三方依赖，内部内容折叠，不计入工程文件数
├── data/  # 本机运行数据、数据库、验收输出和原始库备份，内部内容折叠，不计入工程文件数
├── docs/  # 当前文档导航、Python 迁移验收以及归档资料
│   ├── archive/  # 历史版本资料，不作为当前 Python 安装运行说明
│   │   ├── alpha/  # 历史资料分组，内容不代表当前验收状态
│   │   │   ├── previews/  # 历史资料分组，内容不代表当前验收状态
│   │   │   │   ├── astral-sh_uv_VA_Preview.md  # 历史：面向 uv 维护者分享的仓库分析预览
│   │   │   │   └── continuedev_continue_VA_Preview.md  # 历史：面向 Continue 维护者分享的分析预览
│   │   │   ├── Async_Maintainer_Feedback_Form.md  # 历史：维护者异步试用反馈表模板
│   │   │   ├── Async_Maintainer_Validation_Plan.md  # 历史：维护者异步需求验证计划
│   │   │   ├── Async_Outreach_Batch_2026-07-23.md  # 历史：维护者异步邀请批次与准备材料记录
│   │   │   ├── Maintainer_Alpha_Agent_Rehearsal.md  # 历史：维护者场景的 Agent 演练记录
│   │   │   ├── Maintainer_Alpha_Candidate_List.md  # 历史：维护者试用候选人与联系状态清单
│   │   │   ├── Maintainer_Alpha_Outreach.md  # 历史：维护者试用招募方式与邀请文案记录
│   │   │   ├── Maintainer_Alpha_Session_Template.md  # 历史：维护者试用会话记录模板
│   │   │   └── Repo_Analysis_Share_Template.md  # 历史：向维护者分享仓库分析结果的模板
│   │   ├── artifacts/  # 历史资料分组，内容不代表当前验收状态
│   │   │   ├── frontend-demo/  # 历史资料分组，内容不代表当前验收状态
│   │   │   │   ├── 01-home.png  # 历史：首页的验证截图
│   │   │   │   ├── 02-signup.png  # 历史：注册页面的验证截图
│   │   │   │   ├── 03-after-signup.png  # 历史：注册完成状态的验证截图
│   │   │   │   ├── 04-new-project.png  # 历史：新建项目页面的验证截图
│   │   │   │   ├── 05-new-project-filled.png  # 历史：项目表单填入状态的验证截图
│   │   │   │   ├── 06-project-overview.png  # 历史：项目总览的验证截图
│   │   │   │   ├── 06b-project-loaded.png  # 历史：项目加载完成状态的验证截图
│   │   │   │   ├── 07-hypotheses.png  # 历史：假设页面的验证截图
│   │   │   │   ├── 07b-hypotheses.png  # 历史：假设页面续验的验证截图
│   │   │   │   ├── 07c-hypotheses-generated.png  # 历史：生成假设后状态的验证截图
│   │   │   │   ├── 08-discovery.png  # 历史：来源发现页面的验证截图
│   │   │   │   ├── 08b-discovery.png  # 历史：来源发现续验的验证截图
│   │   │   │   ├── 09-discovery-keywords.png  # 历史：发现关键词页面的验证截图
│   │   │   │   ├── 09b-keywords.png  # 历史：关键词续验的验证截图
│   │   │   │   ├── 10b-search-results.png  # 历史：来源搜索结果的验证截图
│   │   │   │   ├── 10c-github-import.png  # 历史：GitHub 导入的验证截图
│   │   │   │   ├── 11-public-signals.png  # 历史：公开信号页面的验证截图
│   │   │   │   ├── 11b-public.png  # 历史：公开信号续验的验证截图
│   │   │   │   ├── 12-evidence-board.png  # 历史：证据板的验证截图
│   │   │   │   ├── 12b-evidence.png  # 历史：证据板续验的验证截图
│   │   │   │   ├── 12c-evidence-after.png  # 历史：证据处理后状态的验证截图
│   │   │   │   ├── 13-agent.png  # 历史：验证 Agent 页面的验证截图
│   │   │   │   ├── 13b-agent.png  # 历史：Agent 研究续验的验证截图
│   │   │   │   ├── 13c-prd.png  # 历史：生成 PRD 后状态的验证截图
│   │   │   │   ├── 14-dashboard.png  # 历史：项目仪表盘的验证截图
│   │   │   │   ├── 99-error.png  # 历史：演示错误状态的验证截图
│   │   │   │   ├── CONTINUE_SUMMARY.md  # 历史：前端演示续跑步骤与页面观察摘要
│   │   │   │   ├── demo-report.json  # 历史：前端演示步骤、错误与执行结果机器记录
│   │   │   │   └── DEMO_SUMMARY.md  # 历史：前端功能演示步骤和实际结果摘要
│   │   │   ├── data-source-smoke-latest.json  # 历史：数据源冒烟探测的逐项机器结果
│   │   │   ├── scraper-matrix-latest.json  # 历史：采集能力矩阵的逐项机器结果
│   │   │   └── xhs-playwright-dump.html  # 历史：小红书页面抓取调试快照（本机忽略文件）
│   │   ├── benchmark-v07/  # 历史资料分组，内容不代表当前验收状态
│   │   │   ├── reviews-20260929/  # 历史资料分组，内容不代表当前验收状态
│   │   │   │   ├── audit-4a9c82bc107a.md  # 历史：独立模型语义复核记录（模型审阅）
│   │   │   │   ├── audit-5bc959845fe3.md  # 历史：盲化模型复核记录（模型审阅）
│   │   │   │   ├── audit-7f380ff7b75a8f13253c64a4.md  # 历史：盲化语义复核记录（模型审阅）
│   │   │   │   ├── audit-8b7420b3c557.md  # 历史：独立语义复核记录（模型审阅）
│   │   │   │   ├── audit-dbd2365f0d36c001e2935584.md  # 历史：盲化语义审核记录（模型审阅）
│   │   │   │   ├── blind-2105833006fa.md  # 历史：盲化语义复核记录（模型审阅）
│   │   │   │   ├── blind-58016b2f7dab.md  # 历史：盲化模型复核记录（模型审阅）
│   │   │   │   ├── blind-7fcc38bf6b3e.md  # 历史：盲化模型复核记录（模型审阅）
│   │   │   │   ├── blind-8c3b31df52d4.md  # 历史：盲化模型复核记录（模型审阅）
│   │   │   │   ├── blind-ef994b93f798.md  # 历史：独立盲化模型复核记录（模型审阅）
│   │   │   │   ├── information-gain-consumer-versioned-r1.md  # 历史：Consumer versioned-r1 信息增量与停止依据审计记录（模型审阅）
│   │   │   │   └── probe-af934e7ba3780fab4a201672.md  # 历史：固定新内容切片盲审记录（模型审阅）
│   │   │   ├── reviews-20261003/  # 历史资料分组，内容不代表当前验收状态
│   │   │   │   ├── audit-34e03c0eecff551963ee2c22.md  # 历史：固定切片盲化语义审查记录（模型审阅）
│   │   │   │   ├── report-538a6cbc31e74d19dbd4461c.md  # 历史：独立模型复核记录（模型审阅）
│   │   │   │   ├── report-855955d503d312700b0feb7f.md  # 历史：独立模型内容审阅记录（模型审阅）
│   │   │   │   ├── review-670c3ee67edb1f74eba96d17.md  # 历史：独立盲审记录（模型审阅）
│   │   │   │   ├── review-d2f8e99351eec97cbb3bbe57.md  # 历史：固定材料解释保真独立盲审记录（模型审阅）
│   │   │   │   └── semantic-fidelity-probe-20261003-r1-blind-packet-provenance.json  # 历史：语义保真盲审材料的来源、映射与哈希
│   │   │   ├── acceptance-tavily-20260928-r1.json  # 历史：Tavily 来源对照批次的实际执行结果
│   │   │   ├── applicability-independent-review-20261004.md  # 历史：独立 applicability / effectiveRole 工程审查
│   │   │   ├── applicability-input-expectation-apicat-20261004.md  # 历史：输入独立预期：Apicat记录
│   │   │   ├── applicability-input-expectation-bookmarks-reminder-20261004.md  # 历史：输入独立预期：Bookmarks reminders记录
│   │   │   ├── applicability-input-expectation-cubox-20261004.md  # 历史：输入独立预期：Cubox记录
│   │   │   ├── applicability-input-expectation-v2ex-bruno-discovery-20261004.md  # 历史：输入独立预期：V2EX / Bruno discovery记录
│   │   │   ├── applicability-probe-independent-review-20261004.md  # 历史：四单元 applicability probe：独立语义复核
│   │   │   ├── consumer-hypothesis-coverage-diagnosis-20261003.md  # 历史：消费产品 H2/H4 候选覆盖缺口：只读诊断与最小修复建议
│   │   │   ├── consumer-legacy-engineering-review.md  # 历史：已完成消费案例：工程核对（非盲审、非人工验收记录
│   │   │   ├── developer-model-continuation-20261003-r1-single-summary.json  # 历史：开发者案例模型续跑结果摘要（机器数据）
│   │   │   ├── developer-model-continuation-20261003-r1-single-summary.md  # 历史：开发者案例模型续跑结果摘要
│   │   │   ├── developer-triad-r1.json  # 历史：开发者案例三引擎第一轮执行结果
│   │   │   ├── developer-v3-r2.json  # 历史：开发者案例 v3 第二轮执行结果
│   │   │   ├── experiment-region-export-regression-20261004.md  # 历史：实验地域归属与材料导出回归记录
│   │   │   ├── fidelity-diagnostic-independent-review-20261004.md  # 历史：原文分句失败诊断通道：独立工程审阅
│   │   │   ├── field-repair-continuation-20261003-r1-single-summary.json  # 历史：字段修复后的消费案例续跑结果摘要（机器数据）
│   │   │   ├── field-repair-continuation-20261003-r1-single-summary.md  # 历史：字段修复后的消费案例续跑结果摘要
│   │   │   ├── fresh-comparison-r1-preflight-20261004.md  # 历史：Fresh 对照 R1：启动前拒绝与独立安装记录
│   │   │   ├── fresh-r2-closed-baseline-failure-review-20261005.md  # 历史：Fresh R2：已自然停止的旧引擎失败原因复核
│   │   │   ├── fresh-r2-specific-execution-20261005.md  # 历史：新对照 R2 指定案例的执行观察记录
│   │   │   ├── gateway-luna-acceptance-20261004.md  # 历史：sytokens.cn / gpt-6-luna 验收续跑记录
│   │   │   ├── gateway-luna-effects-20261004.md  # 历史：Luna 网关本轮实跑产出与效果边界记录
│   │   │   ├── information-progress-replay-20261003.json  # 历史：信息增量历史回放：离线工程验证（机器数据）
│   │   │   ├── information-progress-replay-20261003.md  # 历史：信息增量历史回放：离线工程验证
│   │   │   ├── interruption-recovery-20261004-1615.md  # 历史：R5 执行中断后的恢复核查记录
│   │   │   ├── legacy-ui-selection-repair-20261004.md  # 历史：Legacy 新研究选择错误：修复与离线回归记录
│   │   │   ├── market-reference-repair-independent-review-20261004.md  # 历史：R6 稀缺案例：市场引用局部修复独立核对记录
│   │   │   ├── policy-transition-continuation-20261003-r1-summary.json  # 历史：核验策略切换后的续跑结果摘要（机器数据）
│   │   │   ├── policy-transition-continuation-20261003-r1-summary.md  # 历史：核验策略切换后的续跑结果摘要
│   │   │   ├── probe-full-continuation-20261003-r1-summary.json  # 历史：单项探针通过后完整续跑的结果摘要（机器数据）
│   │   │   ├── probe-full-continuation-20261003-r1-summary.md  # 历史：单项探针通过后完整续跑的结果摘要
│   │   │   ├── production-agent-acceptance-20261004.md  # 历史：正式 Agent 修复与当前代码实跑记录
│   │   │   ├── provider-change-20260929.md  # 历史：新接口续跑记录（非同模型对照
│   │   │   ├── provider-continuation-20260929-r5-summary.json  # 历史：更换模型接口后的第五轮续跑摘要（机器数据）
│   │   │   ├── provider-continuation-20260929-r5-summary.md  # 历史：更换模型接口后的第五轮续跑摘要
│   │   │   ├── provider-repair-20260929-r1-summary.json  # 历史：运行层修复后的模型接口续跑摘要（机器数据）
│   │   │   ├── provider-repair-20260929-r1-summary.md  # 历史：运行层修复后的模型接口续跑摘要
│   │   │   ├── provider-versioned-repair-20260929-r1-summary.json  # 历史：版本化修复后的多案例续跑摘要（机器数据）
│   │   │   ├── provider-versioned-repair-20260929-r1-summary.md  # 历史：版本化修复后的多案例续跑摘要
│   │   │   ├── provider-versioned-repair-20260929-specific-r1-summary.json  # 历史：版本化修复后的指定案例续跑摘要（机器数据）
│   │   │   ├── provider-versioned-repair-20260929-specific-r1-summary.md  # 历史：版本化修复后的指定案例续跑摘要
│   │   │   ├── quote-audience-probe-independent-review-20261004.md  # 历史：Bookmarks 人群适用性单项重测：独立语义复核
│   │   │   ├── r11-sparse-preparation-audit-20261004.json  # 历史：R11 稀缺案例续跑准备的审计回执
│   │   │   ├── r5-consumer-postpause-audit-20261004.json  # 历史：R5 消费案例正式暂停后的状态审计
│   │   │   ├── r5-consumer-specific-duplicate-prepause-audit-20261004.json  # 历史：R5 失败与跨案例重复响应的暂停前审计（机器数据）
│   │   │   ├── r5-consumer-specific-duplicate-prepause-audit-20261004.md  # 历史：R5 失败与跨案例重复响应的暂停前审计
│   │   │   ├── r5-high-risk-phase-one-review-20261004.md  # 历史：R5 高风险引用独立工程观察记录
│   │   │   ├── r8-prepause-audit-20261004.json  # 历史：R8 失败状态与暂停前检查回执
│   │   │   ├── r9-r10-continuation-launch-20261004.md  # 历史：R9/R10 固定失败状态的续跑启动记录
│   │   │   ├── README.md  # 历史：v0.7 三引擎效果对照的范围与结果索引
│   │   │   ├── repair-20260929-summary.json  # 历史：余额恢复后的真实对照续跑记录（机器数据）
│   │   │   ├── repair-20260929-summary.md  # 历史：余额恢复后的真实对照续跑记录
│   │   │   ├── repair-20260929.md  # 历史：真实续跑后的修复与重测记录
│   │   │   ├── repair-final-20260929-summary.json  # 历史：余额恢复后的真实对照续跑记录（机器数据）
│   │   │   ├── repair-final-20260929-summary.md  # 历史：余额恢复后的真实对照续跑记录
│   │   │   ├── repair-r4-source-limits.md  # 历史：完整修复批次 r4：来源限制只读诊断
│   │   │   ├── repair-v3-20260929-diagnostics.md  # 历史：v3 修复快照真实重测诊断
│   │   │   ├── repair-v3-20260929-r1.json  # 历史：v3 修复版第一轮多案例执行结果
│   │   │   ├── repair-v3-20260929-r4-diagnostics.md  # 历史：四案例 v3 第四轮修复实跑诊断
│   │   │   ├── repair-v3-20260929-r4.json  # 历史：v3 修复版第四轮多案例执行结果
│   │   │   ├── replay-evaluation-20260929-r6-diagnostics.md  # 历史：第六轮仅评价阶段恢复结果诊断
│   │   │   ├── replay-semantic-20260929-r3-diagnostics.md  # 历史：r3：已有材料的 AI 语义核验与评价重放记录
│   │   │   ├── replay-semantic-20260929-r4-diagnostics.md  # 历史：第四轮保存材料的语义及评价重放诊断
│   │   │   ├── replay-semantic-20260929-r5-diagnostics.md  # 历史：第五轮部分恢复与评价重放诊断
│   │   │   ├── resume-20260929-summary.json  # 历史：余额恢复后的真实对照续跑记录（机器数据）
│   │   │   ├── resume-20260929-summary.md  # 历史：余额恢复后的真实对照续跑记录
│   │   │   ├── resume-baselines-20260929-diagnostics.md  # 历史：基线真实对照续跑诊断
│   │   │   ├── resume-baselines-20260929-r1.json  # 历史：旧引擎基线恢复执行的机器结果
│   │   │   ├── resume-consumer-v2-20260929-r1.json  # 历史：消费案例 v2 恢复执行的机器结果
│   │   │   ├── resume-v3-20260929-diagnostics.md  # 历史：v3 冻结基线续跑诊断
│   │   │   ├── resume-v3-20260929-r1.json  # 历史：v3 冻结基线恢复执行的机器结果
│   │   │   ├── retry-sparse-legacy-20260929-r1.json  # 历史：旧引擎稀缺证据案例重试的机器结果
│   │   │   ├── selection-protocol-continuation-20261003-r1-single-summary.json  # 历史：审核选择协议调整后的续跑结果摘要（机器数据）
│   │   │   ├── selection-protocol-continuation-20261003-r1-single-summary.md  # 历史：审核选择协议调整后的续跑结果摘要
│   │   │   ├── semantic-fidelity-probe-20261003-r1-review-summary.md  # 历史：语义保真对照：独立标签隐藏复核结果
│   │   │   ├── semantic-fidelity-probe-20261003-r1-verified-summary.json  # 历史：语义保真定点对照：独立终态核验记录（机器数据）
│   │   │   ├── semantic-fidelity-probe-20261003-r1-verified-summary.md  # 历史：语义保真定点对照：独立终态核验记录
│   │   │   ├── semantic-fidelity-v4-retest-20261003-r1-review-summary.md  # 历史：固定材料 v3/v4 复测：解盲与质量结论记录
│   │   │   ├── semantic-fidelity-v4-retest-20261003-r1-verified-summary.json  # 历史：v3 / v4 语义保真定点复测：独立终态核验记录（机器数据）
│   │   │   ├── semantic-fidelity-v4-retest-20261003-r1-verified-summary.md  # 历史：v3 / v4 语义保真定点复测：独立终态核验记录
│   │   │   ├── smoke.json  # 历史：基线运行器冒烟结果，不是效果验收
│   │   │   ├── source-projection-replay-20261003-r1-summary.json  # 历史：固定语料来源投影与评价重放诊断（机器数据）
│   │   │   ├── source-projection-replay-20261003-r1-summary.md  # 历史：固定语料来源投影与评价重放诊断
│   │   │   ├── v3-final-freeze-20260928-r2.json  # 历史：v3 基线待执行冻结快照与受阻状态回执
│   │   │   ├── v3-final-freeze-20260928-r3.json  # 历史：v3 基线待执行冻结快照与受阻状态回执
│   │   │   ├── v3-postfix-freeze-20260928.json  # 历史：v3 基线待执行冻结快照与受阻状态回执
│   │   │   ├── v3-repair-freeze-20260929-r1.json  # 历史：v3 修复版待执行冻结快照与受阻状态回执
│   │   │   ├── v3-repair-freeze-20260929-r2.json  # 历史：v3 修复版待执行冻结快照与受阻状态回执
│   │   │   ├── v3-repair-freeze-20260929-r3.json  # 历史：v3 修复版待执行冻结快照与受阻状态回执
│   │   │   └── v3-repair-freeze-20260929-r4.json  # 历史：v3 修复版待执行冻结快照与受阻状态回执
│   │   ├── cases/  # 历史资料分组，内容不代表当前验收状态
│   │   │   ├── artifacts/  # 历史资料分组，内容不代表当前验收状态
│   │   │   │   ├── Case_05_Final_Coding_Prompt.md  # 历史：开发者维护工具案例产出的开发提示词
│   │   │   │   ├── Case_05_Final_PRD.md  # 历史：开发者维护工具案例产出的产品需求文档
│   │   │   │   ├── Case_05_Final_Report.json  # 历史：维护工具案例的证据聚合与交付检查结果
│   │   │   │   ├── Maintainer_Alpha_Agent_Rehearsal_Report.json  # 历史：维护者场景 Agent 演练的机器结果
│   │   │   │   ├── VA_Controlled_Run_astral_uv.json  # 历史：uv 仓库受控研究的状态、证据与日志导出
│   │   │   │   ├── VA_Controlled_Run_continuedev_continue.json  # 历史：Continue 仓库受控研究的结果导出
│   │   │   │   ├── VA_Preview_Export_cmrx80yap0001hv40kfn62yeu.json  # 历史：uv 案例预览、替代方案与交付摘录
│   │   │   │   └── VA_Preview_Export_cmrx8afa60001hv8sz0kkjijd.json  # 历史：Continue 案例预览与交付摘录
│   │   │   ├── Case_01_Need2Code_Meta_Validation.md  # 历史：Case 01：Need2Code 自身需求验证（Meta Validation
│   │   │   ├── Case_05_Developer_Maintainer_Tool.md  # 历史：Case 05：开发者 / Maintainer 工具需求验证
│   │   │   └── Case_05_H4_B_Group_DeepSeek.md  # 历史：Case 05 H4 B 组：Direct AI 输出（DeepSeek记录
│   │   ├── research-validation/  # 历史资料分组，内容不代表当前验收状态
│   │   │   ├── live-vertical.json  # 历史：单一真实来源研究流程的有界验证结果
│   │   │   ├── model-protocol.json  # 历史：研究模型协议多案例验证的机器结果
│   │   │   ├── README.md  # 历史：v0.6 研究流程验收状态与证据索引
│   │   │   ├── ui-conclusion.png  # 历史：v0.6 研究结论页面的验证截图
│   │   │   ├── ui-plan.png  # 历史：v0.6 研究计划页面的验证截图
│   │   │   └── v07-revisions.md  # 历史：v0.7 纠错与实验版本后端实现说明
│   │   ├── research-validation-v07/  # 历史资料分组，内容不代表当前验收状态
│   │   │   ├── registrations/  # 历史资料分组，内容不代表当前验收状态
│   │   │   │   ├── r13-sparse-same-material.json  # 历史：R13 稀缺案例同材料验证的固定输入登记
│   │   │   │   └── system-remediation-public-sources-20261015.json  # 历史：系统整改实跑允许使用的公开来源配置
│   │   │   ├── screenshots/  # 历史资料分组，内容不代表当前验收状态
│   │   │   │   └── revision-history.png  # 历史：研究修订历史页面的验证截图
│   │   │   ├── acceptance-gates-20261005.md  # 历史：v0.7 当前验收闸门记录
│   │   │   ├── applicability-engineering-20261004.md  # 历史：假设适用性修复：工程验证检查点
│   │   │   ├── blocker-diagnosis-20261020.md  # 历史：两处验收阻断的原因诊断
│   │   │   ├── blocker-remediation-20261020.md  # 历史：事务耗时与草稿限定引用整改
│   │   │   ├── bound-locator-review-v2-20261015.md  # 历史：最终论断审核：服务器定位协议 v2
│   │   │   ├── current-acceptance-results-20261015.md  # 历史：v0.7 本轮实际结果（持续更新
│   │   │   ├── current-queue-diagnosis-20261015.md  # 历史：R9 / R10 / R14 队列只读诊断
│   │   │   ├── current-r9-r10-r11-readonly-recovery-audit-20261015.md  # 历史：R9 / R10 / R11 续跑前只读核查
│   │   │   ├── database.json  # 历史：旧 Prisma 新库及快照升级的迁移验证
│   │   │   ├── efficiency-recovery-remediation-20261015.md  # 历史：v0.7 执行效率、复核校准与恢复整改
│   │   │   ├── evaluation-envelope-repair-20261004.md  # 历史：评价输出结构修复与验证记录
│   │   │   ├── experiment-handoff-checkpoint-20261004.md  # 历史：实验交接与地域声明：工程检查点
│   │   │   ├── experiment-market-projection-20261004.md  # 历史：实验地域归属字段的语义与导出修复记录
│   │   │   ├── explicit-followup-transport-recovery-20261015.md  # 历史：Fresh R2：显式后续 transport 续跑协议
│   │   │   ├── explicit-timeout-continuation-20261015.md  # 历史：Fresh R2：原生模型超时的显式续跑协议
│   │   │   ├── final-round-stop-20261016.md  # 历史：v0.7 本轮收口：修复、实际重跑与停止记录
│   │   │   ├── fresh-comparison-r2-launch-20261005.md  # 历史：Fresh R2：剩余对照启动记录（UTC
│   │   │   ├── fresh-comparison-r2-recovery-20261005.md  # 历史：新对照 R2 中断审计与恢复准备
│   │   │   ├── fresh-comparison-r2-setup-20261004.md  # 历史：新对照 R2 隔离环境的准备记录
│   │   │   ├── fresh-r2-interim-coverage-20261005.md  # 历史：Fresh R2：四案例 V3 中途计划与采集范围核对
│   │   │   ├── fresh-r2-resume-inventory-20261015.md  # 历史：Fresh R2 v3：只读续跑盘点记录
│   │   │   ├── interruption-r3-stop-20261016.md  # 历史：v0.7 中断恢复 r3：准备失败与本轮停止记录
│   │   │   ├── live-acceptance-sol-20261020.md  # 历史：v0.7 / GPT-5.6 Sol 真实验收记录
│   │   │   ├── memory-move-revocation-ui-review-20261004.md  # 历史：项目组移动与共享撤销：只读验收缺口审查
│   │   │   ├── quote-check-technical-failure-downstream-20261004.md  # 历史：引文核验技术失败的下游传播验证
│   │   │   ├── quote-fidelity-r2-independent-review-20261004.md  # 历史：六项固定引文核验的独立工程复核
│   │   │   ├── quote-fidelity-scope-review-20261004.md  # 历史：引文保真与假设适用性的有界验证
│   │   │   ├── r11-action-length-repair-20261015.md  # 历史：R11 评估字段长度修复记录
│   │   │   ├── r11-sparse-interim-sample-20261005.md  # 历史：R11 sparse：中途语义目的性抽样记录
│   │   │   ├── r12-market-dependency-repair-20261015.md  # 历史：R12 市场引用依赖修复与后续验收入口记录
│   │   │   ├── r13-actual-before-after-20261015.md  # 历史：R12 → R13：同案例真实结果与新发现
│   │   │   ├── r5-developer-superseded-pause-audit-20261005.md  # 历史：R5 developer：旧策略中间检查点正式暂停的独立只读复核
│   │   │   ├── r5-specific-failure-20261004.md  # 历史：R5 specific 失败、正式暂停与单案例公开库存审计
│   │   │   ├── r5-specific-failure-prepause-20261004.json  # 历史：R5 指定案例失败后暂停前的只读审计
│   │   │   ├── r5-specific-formal-pause-20261004.json  # 历史：R5 指定案例正式暂停的状态核验
│   │   │   ├── r5-specific-github-verification-20261004.json  # 历史：R5 指定案例 GitHub 库存的审计核验
│   │   │   ├── r6-sparse-failure-20261004.md  # 历史：R6 稀缺案例：真实失败与受控续跑准备记录
│   │   │   ├── r7-quote-fragment-diagnostics-20261004.md  # 历史：R7 稀缺证据案例：逐字片段诊断修复
│   │   │   ├── r7-sparse-failure-20261004.md  # 历史：R7 稀缺证据案例失败封存与 R8 续跑准备记录
│   │   │   ├── r8-sparse-technical-failure-20261004.md  # 历史：R8 稀缺案例：真实失败与技术终态回放记录
│   │   │   ├── r9-r10-restart-20261005.md  # 历史：R9 / R10 中断后原生恢复 — UTC记录
│   │   │   ├── README.md  # 历史：v0.7 工程、来源与内容验证分层索引
│   │   │   ├── remaining-gates-stop-20261016.md  # 历史：v0.7 本轮收口：仍未验收项目记录
│   │   │   ├── repair-checkpoint-20261004-1738.md  # 历史：v0.7 修复检查点：旧版新建与精确诊断
│   │   │   ├── repair-checkpoint-20261004-1823.md  # 历史：旧版新建、诊断和交接修复的工程检查点
│   │   │   ├── resume-checkpoint-20261005-0132.md  # 历史：中断恢复检查点
│   │   │   ├── resume-checkpoint-20261015.md  # 历史：v0.7 续验检查点
│   │   │   ├── review-unit-expansion-20261015.md  # 历史：封存稀缺证据案例：独立复核单元膨胀诊断
│   │   │   ├── revision-result-review-runtime-20261015.md  # 历史：原生修订结果的独立内容复核接口
│   │   │   ├── revision-runtime-plan-20261015.md  # 历史：当前纠错／实验闭环与统一 revision 验收方案
│   │   │   ├── revoked-failure-audit-20261015.md  # 历史：共享撤权后失败审计正文阻写：同例前后回归
│   │   │   ├── root-cause-remediation-20261016.md  # 历史：审核漏项与在途请求承接的整改记录
│   │   │   ├── runtime-progress-diagnosis-20261015.md  # 历史：R5 四案例长跑进展的只读诊断
│   │   │   ├── same-material-bound-input-20261015.md  # 历史：同材料绑定评价输入的离线契约说明
│   │   │   ├── same-material-call2-review-observation-20261015.md  # 历史：同材料 R2：反证枚举与说明不一致的只读核查
│   │   │   ├── source-capability-status-20261015.md  # 历史：九源能力状态核对记录
│   │   │   ├── statement-semantics-actual-comparison-20261016.md  # 历史：证据用途限制整改的局部真实对照与 R6 终态
│   │   │   ├── system-remediation-20261015.md  # 历史：v0.7 系统整改与验收账本
│   │   │   ├── system-remediation-matrix-inventory-20261015.md  # 历史：v0.7 系统整改：四案例 × 三引擎真实验收盘点
│   │   │   ├── system-remediation-r1-actual-20261015.md  # 历史：同材料系统整改 R1：实际失败与机制定位
│   │   │   ├── systematic-coverage-audit-20261015.md  # 历史：v0.7 系统性回归覆盖核对记录
│   │   │   ├── timeout-acceptance-entry-draft-20261015.md  # 历史：Timeout-history 验收新入口（未验收草稿记录
│   │   │   ├── ui-controls-20261004.md  # 历史：合成数据下研究控制按钮的浏览器验证
│   │   │   ├── ui-crash-recovery-20261004.png  # 历史：研究崩溃恢复状态的验证截图
│   │   │   ├── ui-engine-rollback-20261004.md  # 历史：三引擎回退：真实浏览器检查与已发现故障记录
│   │   │   ├── ui-inflight-cancel-20261004.jpg  # 历史：在途研究取消状态的验证截图
│   │   │   ├── ui-memory-preference-revoked-20261004.png  # 历史：记忆偏好撤销状态的验证截图
│   │   │   ├── ui-memory-preference-revoked-final-20261004.png  # 历史：记忆偏好撤销最终状态的验证截图
│   │   │   ├── ui-memory-purge-20261004.json  # 历史：合成数据下研究记忆清除的机器核验
│   │   │   ├── ui-memory-stale-confirmation-20261004.png  # 历史：过期记忆确认请求状态的验证截图
│   │   │   ├── ui-purge-report-20261004.jpg  # 历史：记忆清除后的研究报告的验证截图
│   │   │   ├── ui-quote-failure-after-20261004.jpg  # 历史：引文核验失败修复后状态的验证截图
│   │   │   ├── ui-quote-failure-before-20261004.jpg  # 历史：引文核验失败修复前状态的验证截图
│   │   │   ├── ui-quote-failure-independent-audit-20261005.md  # 历史：技术复核失败 → 新版本重试：实际 UI 与只读独审
│   │   │   ├── ui-rollback-legacy-failure-20261004.jpg  # 历史：旧引擎回退失败状态的验证截图
│   │   │   ├── ui-rollback-r3-legacy-created-20261004.jpg  # 历史：回退第三轮旧引擎研究创建状态的验证截图
│   │   │   ├── ui-rollback-r3-v2-keyless-20261004.jpg  # 历史：回退第三轮 v2 未配置密钥状态的验证截图
│   │   │   ├── ui-rollback-r3-v3-keyless-20261004.jpg  # 历史：回退第三轮 v3 未配置密钥状态的验证截图
│   │   │   ├── ui-rollback-v2-keyless-20261004.jpg  # 历史：v2 回退未配置密钥状态的验证截图
│   │   │   ├── ui-rollback-v3-keyless-20261004.jpg  # 历史：v3 回退未配置密钥状态的验证截图
│   │   │   ├── ui.json  # 历史：v0.7 浏览器界面实测范围与结果
│   │   │   ├── unified-recovery-20261015.md  # 历史：统一恢复封装的离线候选方案
│   │   │   ├── unified-recovery-readonly-20261015.md  # 历史：统一恢复读取器的只读检查记录
│   │   │   ├── unified-sealed-result-review-20261015.md  # 历史：统一封存结果独立复核
│   │   │   ├── v3-duplicate-json-keys-20261004.md  # 历史：v3 模型响应重复 JSON 键拒绝规则验证
│   │   │   ├── versioned-acceptance-runtime-20261015.md  # 历史：可版本化验收运行层 v1记录
│   │   │   └── xhs-cookie-compatibility-offline-20261005.md  # 历史：小红书已配置 Cookie 的离线兼容验证
│   │   ├── security-v07/  # 历史资料分组，内容不代表当前验收状态
│   │   │   ├── audit-baseline.json  # 历史：Node 基线依赖 npm 安全审计原始结果
│   │   │   ├── audit-compat-investigation-20261004.json  # 历史：依赖兼容调查时的 npm 安全审计结果
│   │   │   ├── audit-patched.json  # 历史：隔离修复候选的 npm 安全审计结果
│   │   │   ├── audit-resume-20261004.json  # 历史：续验时根 Node 依赖的安全审计结果
│   │   │   ├── audit-resume-20261015.md  # 历史：在线安全审计刷新（根依赖未修改
│   │   │   ├── braces-reachability-20261015.md  # 历史：braces 残余漏洞：官方状态与实际可达性（，只读记录
│   │   │   ├── current-source-candidate-r3-20261015.md  # 历史：R3：当前源码与已审核安全锁的独立兼容验证
│   │   │   ├── prisma6-scoped-override-validation-plan.md  # 历史：Prisma 6 局部依赖修复的隔离验证计划
│   │   │   ├── README.md  # 历史：Node 依赖安全审计与兼容验证索引
│   │   │   ├── registered-candidate-runtime-20261015.md  # 历史：登记式安全候选兼容运行器准备说明
│   │   │   ├── root-integration-ready-20261015.md  # 历史：根依赖整合准备记录（尚未执行，也不授权现在执行
│   │   │   ├── root-security-integration-checklist.md  # 历史：尚未执行的根依赖整合与回退清单
│   │   │   └── root-security-integration-execution-review-20261005.md  # 历史：根依赖安全整合：最小执行与回退审阅（未执行记录
│   │   ├── source-probes/  # 历史资料分组，内容不代表当前验收状态
│   │   │   ├── duckduckgo.json  # 历史：使用 DuckDuckGo 的逐源搜索及抽取探测
│   │   │   ├── README.md  # 历史：九类来源的实际接入探测记录说明
│   │   │   └── tavily.json  # 历史：使用 Tavily 的逐源搜索及抽取探测
│   │   ├── source-probes-v07/  # 历史资料分组，内容不代表当前验收状态
│   │   │   ├── acceptance-20261004.md  # 历史：公开来源深度补验记录
│   │   │   ├── latest.json  # 历史：2026-09-28 逐源深度采集实测基线
│   │   │   ├── r14-runtime-environment-audit-20261015.md  # 历史：R14 运行环境与公开材料边界核查
│   │   │   ├── README.md  # 历史：v0.7 深度采集的逐源实测记录索引
│   │   │   ├── xhs-owner-live-20261015.md  # 历史：小红书账户绑定与真实会话验收记录
│   │   │   └── zhihu-official-20261005.md  # 历史：知乎官方搜索正文独立实测记录
│   │   ├── test-data/  # 历史资料分组，内容不代表当前验收状态
│   │   │   ├── public_comments_conflict.csv  # 历史：公开评论导入与冲突证据测试样例
│   │   │   ├── public_comments_noise.csv  # 历史：公开评论导入与噪声过滤测试样例
│   │   │   └── public_comments_positive.csv  # 历史：公开评论导入与正向信号测试样例
│   │   ├── DEPLOY_PUBLIC_TRIAL.md  # 历史：旧 Node 应用公网试用的部署指南
│   │   ├── IMPROVEMENT_PLAN_v1.md  # 历史：Need2Code 改造计划 v1
│   │   ├── Legacy_Node_ENV.example  # 历史：旧 Node 项目的环境变量配置示例
│   │   ├── Legacy_Node_README.md  # 历史：旧 Node 版本英文安装及功能说明
│   │   ├── Legacy_Node_README_zh.md  # 历史：旧 Node 版本中文安装及功能说明
│   │   ├── Need2Code_Maintainer_Alpha_Plan.md  # 历史：早期维护者试用范围、目标与执行计划
│   │   ├── Need2Code_Product_Development_Doc.md  # 历史：MVP v0.1 产品需求与技术实现设计
│   │   ├── Need2Code_Product_Guide.md  # 历史：MVP v0.1 功能及使用指南
│   │   ├── Need2Code_Research_Decisions.md  # 历史：旧研究引擎的需求决策与实施记录
│   │   ├── Need2Code_v0.2_beta_QA_Checklist.md  # 历史：v0.2 问卷与公开信号联动验收清单
│   │   ├── Need2Code_v0.3_beta_Alpha_Readiness_Checklist.md  # 历史：v0.3 邀请维护者试用前的准备清单
│   │   ├── Need2Code_v0.3_beta_Case_Test_Template.md  # 历史：Need2Code v0.3-beta 真实案例测试记录模板
│   │   ├── Need2Code_v0.3_beta_Demo_Cases.md  # 历史：Need2Code v0.3-beta 预置 Demo 案例记录
│   │   ├── Need2Code_v0.3_beta_QA_Checklist.md  # 历史：v0.3 采集、导入与证据板手工验收清单
│   │   ├── Need2Code_v0.3_beta_User_Guide.md  # 历史：Need2Code v0.3-beta 用户使用指南
│   │   ├── Need2Code_v0.3_beta_Validation_Summary.md  # 历史：v0.3 功能验证与案例验证状态汇总
│   │   ├── Need2Code_v0.7_Implementation_Record.md  # 历史：v0.7 功能实施、整改与验收状态索引
│   │   ├── Need2Code_Validation_Agent_Spec.md  # 历史：研究 Agent 流程、证据与审批协议规格
│   │   ├── Need2Code_Version_Upgrade_Full_Roadmap.md  # 历史：旧版本产品能力升级的完整路线图
│   │   ├── README.md  # 历史资料导航与旧版本说明适用边界
│   │   ├── SIDECARS.md  # 历史：旧 Node 侧车服务配置、会话与实测说明
│   │   └── WORKLOG_DATA_SOURCES.md  # 历史：旧数据源改造与联网验证工作记录
│   ├── artifacts/  # 当前文档引用的验收证据与固定语料
│   │   ├── extraction-corpus/  # 文档提取对照语料及其历史测试结果
│   │   │   ├── comparison-before-fixes.json  # 修复前 Node/Python 正文抽取对照结果
│   │   │   ├── comparison.json  # 修复后 Node/Python 正文抽取对照结果
│   │   │   ├── hn-discussion.html  # 正文提取测试用的 Hacker News 讨论原始页面
│   │   │   ├── manifest.json  # 正文提取对照语料的来源与材料清单
│   │   │   ├── persistent-benchmark.json  # 正文提取常驻处理器基准结果与源码哈希
│   │   │   ├── python-html-unquoted.html  # 正文提取测试用的未加引号属性 HTML 样例
│   │   │   ├── python-html-zh.html  # 正文提取测试用的中文 HTML 样例
│   │   │   ├── python-html.html  # 正文提取测试用的英文 Python 介绍页面
│   │   │   ├── rfc-json.html  # 正文提取对照用的 JSON RFC 原始页面
│   │   │   └── sqlite-transactions.html  # 正文提取对照用的 SQLite 事务原始页面
│   │   └── python-acceptance/  # Windows、Linux、Docker 的历史验收报告和日志
│   │       └── 2026-10-29/  # 相关文件分组目录
│   │           ├── django-check.txt  # Python Django 配置检查的保存结果
│   │           ├── docker-report.json  # Python Docker 部署、资源和浏览器验收报告
│   │           ├── format.txt  # Python Ruff 格式检查的保存结果
│   │           ├── linux-browser.log  # Linux 真实浏览器验收的测试日志
│   │           ├── linux-report.json  # Linux 独立 wheel 验收结果与文件哈希
│   │           ├── linux-tests.log  # Linux Python 默认测试套件执行日志
│   │           ├── migration-drift.txt  # Django 数据模型迁移漂移检查的保存结果
│   │           ├── mypy-linux.txt  # Linux Python 静态类型检查的保存结果
│   │           ├── mypy-windows.txt  # Windows Python 静态类型检查的保存结果
│   │           ├── ruff.txt  # Python Ruff 代码静态检查的保存结果
│   │           ├── windows-browser.log  # Windows 真实浏览器验收的测试日志
│   │           ├── windows-report.json  # Windows 独立 wheel 验收结果与文件哈希
│   │           └── windows-tests.log  # Windows Python 默认测试套件执行日志
│   ├── acceptance-results.json  # Python 版跨平台验收结果、源码哈希及完成边界
│   ├── Python_Migration_Progress.md  # Python 重写过程、阶段决策与最终迁移记录
│   ├── Python_Rewrite_Acceptance.md  # Python 版实现范围、验收证据和外部验证边界
│   └── README.md  # 当前文档入口及各类资料的存放约定
├── migration_baseline/  # 当前迁移和兼容测试依赖的契约、固定向量及 SQL 结构
│   ├── analysis-scope-vectors.json  # 旧实现的分析作用域及完成来源固定测试向量
│   ├── bound-failure-vectors.json  # 旧实现的绑定评估终止失败固定测试向量
│   ├── bound-model-vectors.json  # 旧实现的限定条件草稿与字段修复固定测试向量
│   ├── bound-reuse-vectors.json  # 旧实现的已确认评估作用域复用固定测试向量
│   ├── bound-review-vectors.json  # 旧实现的绑定评估、引文定位与审核固定测试向量
│   ├── bound-transition-vectors.json  # 旧实现的绑定评估任务状态转换固定测试向量
│   ├── bound-work-vectors.json  # 旧实现的绑定评估任务准备与指纹固定测试向量
│   ├── brief-model-vectors.json  # 旧实现的判断简报请求及渲染固定测试向量
│   ├── collation-vectors.json  # 旧实现的Intl 字符串排序固定测试向量
│   ├── contracts.json  # 46 个旧模型、59 条路由及 Python 迁移契约矩阵
│   ├── experiment-result-vectors.json  # 旧实现的实验结果结构校验固定测试向量
│   ├── github-aggregation-vectors.json  # 旧实现的GitHub 跨仓库反馈聚合固定测试向量
│   ├── identity-vectors.json  # 旧实现的JSON、Unicode、哈希、URL 与日期固定测试向量
│   ├── inflight-vectors.json  # 旧实现的未完成任务继承与上下文身份固定测试向量
│   ├── information-progress-vectors.json  # 旧实现的信息进展与事实计分固定测试向量
│   ├── insight-projection-vectors.json  # 旧实现的洞察引用上下文及修订差异固定测试向量
│   ├── legacy-claims-vectors.json  # 旧实现的候选判断提取及响应诊断固定测试向量
│   ├── legacy-experiment-vectors.json  # 旧实现的实验设计及输出修复固定测试向量
│   ├── legacy-fidelity-vectors.json  # 旧实现的引文忠实性审核固定测试向量
│   ├── legacy-handoff-vectors.json  # 旧实现的MVP 设计复核及 PRD／Prompt 交接固定测试向量
│   ├── legacy-memory-vectors.json  # 旧实现的记忆检索与适用性审核固定测试向量
│   ├── legacy-planning-vectors.json  # 旧实现的研究规划请求与输出校验固定测试向量
│   ├── legacy-review-failure-vectors.json  # 旧实现的语义与引文审核终止失败固定测试向量
│   ├── legacy-semantic-vectors.json  # 旧实现的候选判断语义审核固定测试向量
│   ├── legacy_schema.sql  # 旧 SQLite 数据库冻结结构，用于迁移兼容性验证
│   ├── README.md  # 固定兼容数据、迁移契约和 SQL 基线的用途与维护规则
│   ├── replanning-vectors.json  # 旧实现的重规划任务与发现窗口固定测试向量
│   ├── report-vectors.json  # 旧实现的报告渲染、采集披露与来源追溯固定测试向量
│   ├── revision-vectors.json  # 旧实现的修订引用重映射与完成记录转移固定测试向量
│   └── source-profile-vectors.json  # 旧实现的来源材料类型及适用角色识别固定测试向量
├── need2code/  # 当前 Python 应用源码
│   ├── agent_runs/  # 研究任务的 Django 集成、HTTP 接口与后台调度
│   │   ├── management/  # 应用提供的 Django 管理命令
│   │   │   ├── commands/  # 可由 manage.py 调用的任务命令
│   │   │   │   ├── __init__.py  # Django 管理命令包标记
│   │   │   │   └── run_agent_worker.py  # 启动后台 worker，支持单步领取与轮询间隔设置
│   │   │   └── __init__.py  # Django 管理功能包标记
│   │   ├── migrations/  # 后台任务调度表的结构迁移
│   │   │   ├── 0001_initial.py  # 创建 AgentRunJob 调度表、索引和约束
│   │   │   ├── 0002_read_clocks_and_worker_heartbeat.py  # 新增内容与授权版本记录、worker 心跳表及关联数据库更新规则
│   │   │   └── __init__.py  # 研究任务迁移包标记
│   │   ├── __init__.py  # 研究任务 Django 应用包标记
│   │   ├── apps.py  # 注册 Django 研究任务应用
│   │   ├── health.py  # 发布 worker 心跳，汇总在线、忙碌和暂时退避状态
│   │   ├── models.py  # 任务调度、读取版本与 worker 心跳的数据模型
│   │   ├── read_versions.py  # 读取研究内容及用户授权版本，支撑进度刷新与缓存失效判断
│   │   ├── services.py  # 协调创建、排队、输入、审批、暂停、取消和恢复操作
│   │   ├── status.py  # 按用户权限读取轻量研究状态和后续操作提示，不加载证据正文
│   │   ├── store.py  # ORM 状态同步、独占领取、执行资格校验和超时中断
│   │   ├── urls.py  # 研究运行 API 与排队、执行状态路由
│   │   ├── views.py  # 研究任务 HTTP 接口及认证、所有权和错误边界
│   │   └── worker.py  # 领取显式排队任务，每次推进一步并保存调度结果
│   ├── core/  # 账户、项目、问卷、证据、Discovery、设置等业务接入
│   │   ├── migrations/  # Django 数据库结构及数据迁移版本
│   │   │   ├── 0001_initial.py  # 创建初始业务表、字段、关系和索引
│   │   │   ├── 0002_memory_fts.py  # 创建研究记忆的 SQLite FTS5 全文检索表
│   │   │   ├── 0003_nullable_usage.py  # 允许未知模型用量字段为空，保留调用状态
│   │   │   ├── 0004_extracted_provenance.py  # 为抽取内容增加来源追溯元数据字段
│   │   │   └── __init__.py  # Django 数据库迁移包标记
│   │   ├── static/  # 应用直接提供给浏览器的脚本资源
│   │   │   ├── vendor/  # 随应用分发的 HTMX 及许可证和来源记录
│   │   │   │   ├── htmx-2.0.11.min.js  # 随应用分发的 HTMX 页面局部更新库
│   │   │   │   ├── HTMX-LICENSE.txt  # HTMX 第三方代码许可证
│   │   │   │   └── htmx-provenance.json  # HTMX 版本、来源地址、校验值及许可记录
│   │   │   ├── research-canvas.css  # 研究节点画布、卡片、连线和移动端控件样式
│   │   │   ├── research-canvas.js  # 按保存的研究快照增量渲染画布，处理布局、避让连线、拖动和缩放
│   │   │   └── research.js  # 推进前台研究或刷新后台进度，并处理等待、断线及页面替换
│   │   ├── templatetags/  # Django 模板语言辅助功能
│   │   │   ├── __init__.py  # Django 自定义模板标签包标记
│   │   │   ├── language.py  # 根据会话语言选择中英文模板文案
│   │   │   └── research_canvas.py  # 将研究画布快照编码为由 Django 自动转义的模板文本
│   │   ├── __init__.py  # 核心业务应用包标记
│   │   ├── acquisition.py  # Discovery 有界采集、持久化重放和提交校验
│   │   ├── action_plan.py  # 按旧版确定性规则生成验证行动计划
│   │   ├── apps.py  # 注册 Django 核心业务应用
│   │   ├── auth.py  # 账户认证及旧 bcrypt 密码校验、升级
│   │   ├── business_ai.py  # 项目 AI 工具的页面、请求编排和结果保存
│   │   ├── business_calls.py  # 项目工具模型调用的持久化记录、重放和用量处理
│   │   ├── business_contracts.py  # 假设、问卷、分析等项目工具的严格输出结构
│   │   ├── discovery.py  # 发现来源、查询历史、选择和删除的页面与 API
│   │   ├── evidence_board.py  # 汇总项目证据板、来源归属及证据计数
│   │   ├── forms.py  # 项目创建和用户注册表单校验
│   │   ├── github_aggregation.py  # 归纳跨 GitHub 仓库的主题与启发式共同模式
│   │   ├── github_patterns.json  # GitHub 反馈主题匹配规则及对应产品用途
│   │   ├── http.py  # 通用 API 异常、研究错误响应及 JSON 请求与响应序列化
│   │   ├── imports.py  # 问卷回复文件上传、预览、确认导入的页面与 API
│   │   ├── insight_form_drafts.py  # 为被拒绝的洞察表单保留授权范围内的输入草稿和原字段对应关系
│   │   ├── memory_views.py  # 项目分组、研究记忆和授权管理的页面与 API
│   │   ├── models.py  # 账户、项目、问卷、证据、研究与记忆的 ORM 模型
│   │   ├── pages.py  # 语言切换、注册、新建项目和设置页面处理
│   │   ├── projects.py  # 项目、假设及项目详情的 API 操作
│   │   ├── research_views.py  # 研究页面与表单，接入任务服务、草稿保留和画布展示
│   │   ├── settings_api.py  # 账户模型及来源设置的 JSON API
│   │   ├── settings_service.py  # 设置读写及凭据隐藏、加密处理
│   │   ├── share.py  # 生成中英文分享文案，不自动发送消息
│   │   ├── share_templates.json  # 社区分享、私信与访谈邀请的双语文案模板
│   │   ├── signals.py  # 公开反馈粘贴、文件映射、预览和幂等导入
│   │   ├── source_views.py  # 来源能力目录及浏览器登录会话管理接口
│   │   ├── survey_service.py  # 问卷编辑、结构读取和回复导出服务
│   │   ├── surveys.py  # 问卷发布、关闭、公开填答和导出入口
│   │   ├── views.py  # 登录注册、会话退出、项目列表与工作区页面
│   │   └── worth_score.py  # 按历史证据数量规则计算项目评分
│   ├── harness/  # 独立于 Django 的通用 Agent 执行内核
│   │   ├── __init__.py  # 通用 Agent 执行内核包标记
│   │   ├── context.py  # 组织模型消息和工具结果，校验 JSON 上下文与体积
│   │   ├── contracts.py  # 定义工具调用、结果、模型回复和运行上下文
│   │   ├── delegation.py  # 有界并行委派，隔离线程上下文并等待全部子任务结束
│   │   ├── model_adapter.py  # 定义模型适配协议并接入已有调用函数
│   │   ├── policy.py  # 工具权限、模型与工具调用预算、上下文上限和取消检查
│   │   ├── runtime.py  # 执行有界模型与工具循环，预检调用并保留异常语义
│   │   └── tools.py  # 工具注册、参数严格校验与受控执行
│   ├── parsers/  # 受限文档、网页和表格解析及子进程资源控制
│   │   ├── __init__.py  # 受限文件和内容解析器包标记
│   │   ├── document.py  # 在受限子进程中提取 HTML 文档正文
│   │   ├── document_worker.py  # 单份 HTML 文档的独立解析子进程入口
│   │   ├── html_extract.py  # 离线 HTML 正文、标题和结构提取实现
│   │   ├── review_extract.py  # 专门评论页面的有界 HTML 解码和抽取
│   │   ├── source_worker.py  # 来源响应解码子进程，不访问网络或应用状态
│   │   ├── table.py  # 表格解析父进程：并发、内存、超时及结果校验
│   │   ├── table_worker.py  # CSV、XLS、XLSX 解析和压缩文件边界检查
│   │   └── windows_job.py  # 用 Windows Job Object 限制并回收解析进程树
│   ├── research/  # 研究规划、授权、执行、恢复、评估、报告、记忆和实验
│   │   ├── legacy_bound/  # 当前仍使用的原 v3 协议兼容模型、规则及核验器
│   │   │   ├── __init__.py  # 原 v3 证据绑定与审核契约实现包标记
│   │   │   ├── analysis_scope.py  # 登记原文分析范围、分块、完成身份及调度
│   │   │   ├── bound_model.py  # 原绑定评估模型任务序列及受限选择修复
│   │   │   ├── bound_model_contract.json  # 原绑定判断、复核、汇总及缺口任务的冻结协议
│   │   │   ├── bound_repair_contract.json  # 原绑定评估字段修复指令和允许变更范围
│   │   │   ├── bound_reuse.py  # 核对确认范围内依赖并应用历史复用凭据
│   │   │   ├── bound_tasks.py  # 构造原绑定评估模型任务、上下文和校验要求
│   │   │   ├── bound_transition.py  # 将已校验评估任务结果确定性写入检查点
│   │   │   ├── bound_work.py  # 登记绑定评估输入、工作身份和完成指纹
│   │   │   ├── brief.py  # 校验并读取原 decision-brief-v1 判断简报
│   │   │   ├── brief_model.py  # 原判断简报的证据综合、独立复核和渲染
│   │   │   ├── brief_model_contract.json  # 原判断简报生成及复核的冻结模型协议
│   │   │   ├── claims_model.py  # 原文片段选择模型契约及来源绑定判断身份
│   │   │   ├── claims_model_contract.json  # 原判断抽取的版本化提示与响应结构
│   │   │   ├── collection_disclosure.py  # 汇总服务器采集计数、覆盖范围和限制说明
│   │   │   ├── common.py  # 原协议字段、哈希、市场和范围的公共校验
│   │   │   ├── compile.py  # 将通过审核的原协议绑定结果编译为评估
│   │   │   ├── coverage.py  # 计算原文审核覆盖和范围复用凭据
│   │   │   ├── evaluation.py  # 验证原绑定评估封印，不重签历史结果
│   │   │   ├── experiment_model.py  # 构造原实验模型请求、诊断与修复输入
│   │   │   ├── experiment_model_contract.json  # 原实验设计的冻结提示、结构及修复规则
│   │   │   ├── experiment_result.py  # 校验旧实验回填结果及自述证据结构
│   │   │   ├── experiments.py  # 验证旧实验卡片并按原指纹规则渲染
│   │   │   ├── failures.py  # 保留原模型失败尝试并校验确定失败凭据
│   │   │   ├── fidelity.py  # 旧引文忠实性审核结构与 UTF-16 位置校验
│   │   │   ├── fidelity_model.py  # 执行原协议第二阶段引文定位与忠实性核验
│   │   │   ├── fidelity_model_contract.json  # 原引文忠实性核验的冻结模型协议
│   │   │   ├── guardrails.py  # 评估后证据限制及独立上游来源计数规则
│   │   │   ├── handoff_model.py  # 原证据支持的拟议设计、独立复核与交接渲染
│   │   │   ├── handoff_model_contract.json  # 原实验与 MVP 交接设计、复核的冻结协议
│   │   │   ├── identity_collation.json  # 原协议身份排序的语言及主排序配置
│   │   │   ├── inflight.py  # 精确选择继承中的原工作，防止扩展授权批次
│   │   │   ├── locators.py  # 登记并规范化原绑定评估的 UTF-16 原文位置
│   │   │   ├── memory_model.py  # 原记忆适用性提示、输入、响应和结果投影
│   │   │   ├── memory_model_contract.json  # 原记忆适用性判断的冻结系统提示与结构
│   │   │   ├── planning_model.py  # 原 v3 规划输入、结构诊断和语义修复流程
│   │   │   ├── planning_model_contract.json  # 原研究规划提示、市场模板、限制及响应结构
│   │   │   ├── progress.py  # 追加原 v3 信息增量、里程碑和历史基线记录
│   │   │   ├── qualification_repair.py  # 仅修复已登记失败的证据限定条件组合
│   │   │   ├── qualification_templates.json  # 服务器定义的证据使用限定说明模板
│   │   │   ├── qualifications.py  # 登记、生成并核验证据限定说明与引文身份
│   │   │   ├── references.py  # 验证旧评估引用、语义审核和失败审核范围
│   │   │   ├── replanning_contract.json  # 旧研究缺口驱动重规划的冻结模型协议
│   │   │   ├── replanning_model.py  # 原缺口驱动重规划和受范围约束的来源选择
│   │   │   ├── report.py  # 从已验证旧评估渲染报告及完整审核附件
│   │   │   ├── report_provenance.py  # 保存并展示原来源关系和追溯信息
│   │   │   ├── review_sequence.py  # 执行原双阶段审核序列并保留失败审核记录
│   │   │   ├── reviews.py  # 重新验证已保存判断审核及其引用选择
│   │   │   ├── revision.py  # 迁移修订内的引用身份，保留原历史封印
│   │   │   ├── semantic_model.py  # 原 v3 语义审核单元选择、指纹和模型响应校验
│   │   │   └── semantic_model_contract.json  # 原语义审核的版本化冻结提示与响应结构
│   │   ├── __init__.py  # 研究协议、持久化及执行服务包标记
│   │   ├── acceptance.py  # 接入已有研究结果校验并检查执行回执结构
│   │   ├── access.py  # 检查当前材料授权，防止历史快照替代访问权限
│   │   ├── agent.py  # 组装研究模型适配器、领域工具和执行策略，接入通用内核
│   │   ├── agent_actions.py  # 根据批准计划、当前授权和来源状态生成并执行具体研究候选动作
│   │   ├── agent_contracts.py  # 定义 Agent 候选、选择、观察及执行收据的严格数据结构
│   │   ├── agent_policy.py  # 管理跨修订累计动作、模型调用和来源页配额，以及显式扩额规则
│   │   ├── analysis.py  # 新协议原文判断提取及独立语义、引文核验
│   │   ├── approval.py  # 原子批准研究计划和结论，登记任务与材料边界
│   │   ├── canvas.py  # 将已授权的研究读模型转换为节点与连线，只展示实际保存的工作
│   │   ├── collection.py  # 新协议单页采集、响应重放与证据提交
│   │   ├── controller.py  # 保存 Agent 决策、选择获准动作并组织人工输入或新计划交接
│   │   ├── controls.py  # 停止或取消研究，并撤销活动执行租约
│   │   ├── decision_brief.py  # 从已核验评估确定性生成并验证判断简报
│   │   ├── evaluation.py  # 新协议绑定原文的判断、复核和评估结果编译
│   │   ├── evaluation_audit.py  # 从原文绑定与审核记录离线复核已保存评估
│   │   ├── evidence.py  # 创建证据身份及不可变原始材料版本关联
│   │   ├── experiments.py  # 新协议实验卡片设计、结果结构和版本化交接
│   │   ├── foreground.py  # 前台与 worker 共用的单步事务、执行租约与检查点恢复
│   │   ├── graph.py  # 封装单节点 LangGraph 调用，状态由 SQLite 保存
│   │   ├── identity.py  # 兼容旧 ECMAScript JSON 序列化与内容哈希
│   │   ├── insight_projection.py  # 只读投影判断引用上下文和修订版本差异
│   │   ├── insights.py  # 处理判断纠错、实验结果及新研究修订
│   │   ├── intake.py  # 按账户与幂等键原子创建研究任务
│   │   ├── ledger.py  # 记录真实模型调用尝试、用量与未知结果
│   │   ├── legacy_analysis.py  # 按原 v3 协议执行判断抽取并保存来源关系
│   │   ├── legacy_approval.py  # 按原协议确认计划和冻结记忆适用性判断
│   │   ├── legacy_collection.py  # 执行原 v3 采集任务并保存可恢复的分页记录
│   │   ├── legacy_evaluation.py  # 前台单步执行原协议绑定评估及持久化重放
│   │   ├── legacy_execution.py  # 原模型序列的准备、调用、恢复和尝试对账
│   │   ├── legacy_experiment_design.py  # 按原协议显式设计实验并持久化模型调用
│   │   ├── legacy_experiment_execution.py  # 执行和恢复原实验、MVP 交接产物生成流程
│   │   ├── legacy_inflight.py  # 验证导入中途工作与原调用额度的准确映射
│   │   ├── legacy_materials.py  # 原 v3 采集材料关联及来源变化后的撤回处理
│   │   ├── legacy_planning.py  # 依据冻结的原模型协议继续旧研究规划
│   │   ├── legacy_recovery.py  # 校验并恢复原协议终态处理和历史快照
│   │   ├── legacy_replanning.py  # 针对研究缺口按原协议重规划并保护批准范围
│   │   ├── legacy_reporting.py  # 完成原 v3 修订、审核简报并保存不可变快照
│   │   ├── legacy_revisions.py  # 追加原 v3 纠错和实验结果修订，保留历史
│   │   ├── legacy_source_retry.py  # 显式重试旧来源采集并保留此前分页记录
│   │   ├── memory.py  # 研究记忆版本、项目分组、授权及偏好管理
│   │   ├── memory_deletion.py  # 预览并执行材料清除及关联派生内容失效
│   │   ├── memory_query.py  # 评估已授权历史材料对当前研究问题的适用性
│   │   ├── model_client.py  # 冻结请求的真实模型调用、用量计费与事务提交
│   │   ├── parallel.py  # 冻结并行子任务、逐项授权与账本隔离、父事务统一提交
│   │   ├── persistence.py  # 研究写入租约、乐观并发检查及单调时间戳
│   │   ├── plan_commands.py  # 在所有权、版本和租约检查下保存人工计划编辑
│   │   ├── planning.py  # 新 Python 协议的研究规划请求及结果校验
│   │   ├── plans.py  # 研究计划、决策框架和任务身份的结构契约
│   │   ├── policies.py  # 检查保存的执行策略和前台运行约束
│   │   ├── reads.py  # 只读查询研究详情、证据、用量并导出快照
│   │   ├── recovery_contracts.py  # 校验持久化检查点、中途工作和调用尝试结构
│   │   ├── reporting.py  # 新协议核验报告及拟议 PRD、Prompt 等产物生成
│   │   ├── request.py  # 解析研究写请求的版本、时间戳和幂等身份
│   │   ├── revisions.py  # 新协议显式重规划，保留旧检查点及调用记录
│   │   ├── source_profile.py  # 识别原始来源形态与链接位置，保留 UTF-16 定位
│   │   ├── tools.py  # 映射研究阶段并注册领域工具，校验提交参数与执行权限
│   │   ├── upgrade.py  # 用历史材料创建新研究，保留原研究不变
│   │   └── urls.py  # 兼容旧 WHATWG URL 与查询参数的规范化身份
│   ├── sources/  # 外部来源适配器、受限 HTTP 访问及浏览器会话
│   │   ├── __init__.py  # 外部来源采集适配器包标记
│   │   ├── browser.py  # Python Playwright 登录、可见页面采集及会话隔离
│   │   ├── catalog.json  # 来源列表、域名、鉴权要求、能力和限制配置
│   │   ├── catalog.py  # 读取来源目录并校验 URL 与资源类型匹配
│   │   ├── configuration.py  # 研究与 Discovery 共用的采集器配置及状态
│   │   ├── deep.py  # 原生单页采集分发及 HN、Reddit、V2EX、Stack Exchange 适配
│   │   ├── forums.py  # Discourse 公开帖子与知乎官方搜索内容采集
│   │   ├── github.py  # GitHub 仓库、issue、评论采集及响应归属核验
│   │   ├── language.py  # 保守识别来源正文语言并附加语言标记
│   │   ├── services.py  # 请求操作者显式配置的 Python HTTP 服务
│   │   ├── specialists.py  # 专门评论网站和 Product Hunt 的有界内容采集
│   │   ├── stores.py  # Apple App Store 与 Google Play 评论分页采集
│   │   ├── transport.py  # 带 DNS 固定、逐跳授权和响应限制的 HTTP 传输
│   │   ├── web.py  # 搜索引擎、有界网页正文及 RSS 来源采集
│   │   └── youtube.py  # YouTube 视频、评论串及回复的有界 API 分页
│   ├── __init__.py  # Python 应用包标记及包级说明
│   ├── acceptance.py  # 隔离执行本地和 wheel 验收并汇总报告
│   ├── asgi.py  # Django ASGI 入口，接入上传资源限制中间件
│   ├── cli.py  # 安装、启动、迁移、备份恢复及验收命令入口
│   ├── collation.py  # 调用系统 ICU，兼容旧 JavaScript 英文排序规则
│   ├── compat.py  # 兼容旧协议的 UTF-16 切片、空白和毫秒日期
│   ├── credentials.py  # 加解密模型及来源凭据，兼容历史 enc:v1 格式
│   ├── legacy.py  # SQLite 一致性快照、数据清点与无损备份恢复
│   ├── migrate_legacy.py  # 将旧 SQLite 快照导入全新 Django 数据库
│   ├── settings.py  # Django 数据库、模板、会话、静态资源及安全配置
│   ├── upload_gate.py  # 在 Django 落盘前限制上传体积、并发和时间
│   ├── urls.py  # 全站页面和 API 路由、健康检查及退役入口
│   └── verification.py  # 需显式启用的真实来源连接和付费模型探测
├── templates/  # Django 服务端渲染页面模板
│   ├── memory/  # 对应业务的 Django 页面模板
│   │   └── project.html  # 研究记忆版本、分组和材料授权管理页面
│   ├── research/  # 对应业务的 Django 页面模板
│   │   ├── agent_input.html  # Agent 等待补充材料或重新规划时的人工确认表单
│   │   ├── agent_status.html  # 显示 Agent 决策、等待原因和累计配额及扩额操作
│   │   ├── brief.html  # 研究判断简报及其证据依据展示片段
│   │   ├── canvas.html  # 研究节点画布容器、视图控件与保存快照的模板
│   │   ├── content.html  # 按请求展示已授权的证据正文、报告和研究产物
│   │   ├── envelope.html  # 研究表单共用的 CSRF、版本和幂等隐藏字段
│   │   ├── insight_envelope.html  # 洞察表单的 CSRF、研究版本、时间戳和幂等键字段
│   │   ├── insight_unsaved.html  # 表单已不可提交时保留未保存输入，供用户复制和核对
│   │   ├── insights.html  # 判断、证据引用、研究缺口及实验纠错界面
│   │   ├── legacy_controls.html  # 旧协议研究恢复、补充材料和重新规划控件
│   │   ├── new.html  # 新建研究目标和研究参数表单页面
│   │   ├── progress.html  # 研究状态、计划、推进批准及结果展示片段
│   │   ├── run.html  # 研究记录页面容器及前台推进脚本加载
│   │   └── status.html  # 显示研究状态、下一步提示与后台服务心跳概况
│   ├── surveys/  # 问卷填写和管理页面模板
│   │   ├── editor.html  # 问卷编辑、发布、关闭及回复查看页面
│   │   └── public.html  # 公开问卷填写、提交与关闭状态页面
│   ├── base.html  # 共享页面布局、样式、导航及基础静态资源
│   ├── dashboard.html  # 账户下研究项目列表及新建入口
│   ├── discovery.html  # 来源搜索、发现历史和来源选择页面
│   ├── evidence_board.html  # 项目证据板、旧规则评分和来源说明页面
│   ├── imports.html  # 问卷回复文件上传、预览及确认导入页面
│   ├── login.html  # 账户邮箱密码登录页面
│   ├── new_project.html  # 新建研究项目表单页面
│   ├── project_tools.html  # 假设、问卷、分析等项目 AI 工具操作页面
│   ├── settings.html  # 模型提供商及来源凭据设置页面
│   ├── share.html  # 选择类型和语言并预览项目分享文案
│   ├── signals.html  # 公开反馈粘贴、表格导入及来源展示页面
│   ├── signup.html  # 新账户注册表单页面
│   ├── sources.html  # 来源能力、状态及浏览器登录管理页面
│   └── workspace.html  # 项目工作区及问卷、材料、证据、研究功能入口
├── tests/  # 当前 Python 应用的单元、集成、兼容及浏览器测试
│   ├── conftest.py  # 测试公共配置、隔离数据库迁移及安装包路径校验
│   ├── fixture_model.py  # 测试专用的确定性本地 HTTP 模型模拟服务
│   ├── test_acceptance.py  # 验证验收失败报告和配置隔离
│   ├── test_acquisition.py  # 验证来源采集、仓库导入、分页重放与删除保护
│   ├── test_agent_actions.py  # 验证具体候选执行、批准范围、材料授权和来源等待条件
│   ├── test_agent_controller.py  # 验证 Agent 决策保存、真实动作选择、崩溃恢复和人工交接
│   ├── test_agent_policy.py  # 验证跨修订配额、未知调用计数、响应重放和显式扩额边界
│   ├── test_agent_runs.py  # 验证任务归属、排队幂等、并发领取、恢复、取消和累计步数
│   ├── test_agent_strategy_browser.py  # 真实浏览器验证 Agent 决策、前台可见性和来源等待后的推进
│   ├── test_agent_strategy_web.py  # 验证策略与执行方式独立、Agent 状态、人工确认和配额接口
│   ├── test_browser.py  # 真实浏览器验证注册、项目、问卷、导入及移动界面
│   ├── test_browser_source_service.py  # 验证浏览器采集会话隔离、记录标识与 SSRF 防护
│   ├── test_collation.py  # 对照旧 Intl 实现验证字符串排序行为
│   ├── test_compatibility_vectors.py  # 验证旧 JSON、哈希、UTF-16、URL 与日期兼容性
│   ├── test_concurrent_recovery.py  # 真实进程和 SQLite 下验证并发租约、幂等与恢复
│   ├── test_deep_sources.py  # 验证深度采集、论坛回复树、分页及检查点原子提交
│   ├── test_deployment.py  # 验证 CLI 启动、静态资源、数据库备份与恢复
│   ├── test_discovery.py  # 验证搜索历史选择、批次删除及项目间访问隔离
│   ├── test_foreground.py  # 本地模型与真实 SQLite 下验证研究前台执行和恢复
│   ├── test_forum_sources.py  # 验证 Discourse、知乎及多原文链接的采集边界
│   ├── test_foundation.py  # 验证 UTF-16 偏移、时间戳与无损迁移暂存
│   ├── test_github_aggregation.py  # 对照旧实现验证跨仓库反馈聚合
│   ├── test_harness.py  # 验证通用内核的工具循环、权限、参数、预算和取消边界
│   ├── test_insight_contracts.py  # 验证七类纠错、历史保留及实验确认约束
│   ├── test_insight_form_drafts.py  # 验证失败洞察表单保留原输入、版本、确认状态及用户隔离
│   ├── test_insight_input_errors.py  # 验证异常洞察输入在 HTTP 边界被拒绝且不写入数据
│   ├── test_insight_projection.py  # 对照旧实现验证引用上下文及修订差异投影
│   ├── test_legacy_analysis_execution.py  # 验证旧分析作用域登记与提交丢失后的重放
│   ├── test_legacy_analysis_scope.py  # 验证旧分析范围选择及完成记录的来源信息
│   ├── test_legacy_approval_execution.py  # 验证旧计划确认、记忆授权与恢复流程
│   ├── test_legacy_bound.py  # 验证旧评估、简报、定位、审核及实验交接协议
│   ├── test_legacy_bound_compile.py  # 验证旧评估结果编译及校验封印
│   ├── test_legacy_bound_failures.py  # 验证旧绑定评估的终止失败记录
│   ├── test_legacy_bound_model.py  # 验证旧限定条件草稿的注册字段修复协议
│   ├── test_legacy_bound_reuse.py  # 验证旧评估仅复用已确认且未改变的作用域
│   ├── test_legacy_bound_tasks.py  # 验证旧绑定评估任务请求、响应及检查点转换
│   ├── test_legacy_bound_work.py  # 验证旧绑定评估任务准备与工作指纹
│   ├── test_legacy_brief_model.py  # 验证旧判断简报的模型请求、结果与渲染
│   ├── test_legacy_browser.py  # 真实浏览器验证旧研究纠错、恢复和报告流程
│   ├── test_legacy_claims_model.py  # 验证旧候选判断提取请求及输出诊断
│   ├── test_legacy_collection_execution.py  # 验证旧采集任务在提交崩溃后的续跑语义
│   ├── test_legacy_continuation_execution.py  # 验证旧重规划保留已存游标和重试截止时间
│   ├── test_legacy_evaluation_execution.py  # 验证旧评估执行的持久重放与内容失败处理
│   ├── test_legacy_experiment_execution.py  # 验证旧实验设计修复及崩溃后的精确重放
│   ├── test_legacy_experiment_model.py  # 验证旧实验设计请求、结构校验与修复契约
│   ├── test_legacy_experiment_result.py  # 验证旧实验结果输入的结构和边界
│   ├── test_legacy_fidelity_model.py  # 验证旧引文忠实性审核请求与响应契约
│   ├── test_legacy_handoff_execution.py  # 验证旧 MVP 复核、崩溃恢复与交接原子发布
│   ├── test_legacy_handoff_model.py  # 验证旧交接请求、逻辑身份、结构及 PRD 渲染
│   ├── test_legacy_inflight.py  # 验证旧未完成任务继承及上下文哈希
│   ├── test_legacy_information_progress.py  # 验证旧研究信息增量与重叠事实计分
│   ├── test_legacy_memory_model.py  # 验证旧记忆查询及适用性评估的模型契约
│   ├── test_legacy_planning_execution.py  # 验证旧计划生成修复及原步骤恢复
│   ├── test_legacy_planning_model.py  # 验证旧研究规划请求与响应契约
│   ├── test_legacy_replan_execution.py  # 验证旧重规划保留历史、未完成工作并重审范围
│   ├── test_legacy_replanning.py  # 验证旧重规划任务及来源发现窗口范围
│   ├── test_legacy_report.py  # 验证旧报告、审计包、采集披露和来源追溯
│   ├── test_legacy_review_failures.py  # 验证旧审核终止失败的任务绑定与范围
│   ├── test_legacy_revision.py  # 验证旧修订引用重映射与分析完成记录转移
│   ├── test_legacy_revision_execution.py  # 验证旧研究纠错、实验结果修订及撤权材料限制
│   ├── test_legacy_semantic_model.py  # 验证旧候选判断语义审核请求与响应契约
│   ├── test_legacy_source_retry.py  # 验证旧来源显式重试保留尝试记录并限制窗口
│   ├── test_memory.py  # 验证记忆分组、授权、隐私、清除与偏好版本冲突
│   ├── test_memory_conclusion_access.py  # 验证共享结论仍受原材料授权约束，撤权或依赖损坏时拒绝读取
│   ├── test_memory_execution.py  # 验证记忆适用性结果重放及请求期间撤权
│   ├── test_memory_purge_inflight.py  # 验证清除记忆同时清除尚未提交的冻结引用并保持用户隔离
│   ├── test_migration.py  # 验证完整旧数据库结构的逐表导入与数据保持
│   ├── test_model_client.py  # 验证模型 HTTP 调用重放、未知用量及事务边界
│   ├── test_model_target_security.py  # 验证服务器模型密钥绑定配置端点，用户自定义地址不能转发该密钥
│   ├── test_parser_boundaries.py  # 验证解析子进程内存、超时、压缩炸弹与进程回收
│   ├── test_pause_gates.py  # 验证暂停恢复仍回到原人工确认步骤，保留计划与报告审批
│   ├── test_plan_commands.py  # 验证计划修改幂等、租约、版本冲突和时间戳 CAS
│   ├── test_product_flows.py  # 验证项目、问卷、上传、记忆和停止研究的业务流程
│   ├── test_project_tool_flows.py  # 验证项目 AI 工具的 HTTP、原子提交及幂等重放
│   ├── test_project_tools.py  # 验证证据板、分享、价值评分及项目模型调用边界
│   ├── test_read_versions.py  # 验证批量写入、授权变化及事务回滚对内容和授权读取版本的更新
│   ├── test_recovery.py  # 验证租约恢复、请求重放、未知调用预算及用量统计
│   ├── test_report_opposition.py  # 验证报告保留未采纳或未选中的反对证据
│   ├── test_research_agent.py  # 验证研究内核适配、结果提交、调用计费和 worker 审批等待
│   ├── test_research_browser.py  # 真实浏览器验证前台与后台研究、关闭页面、恢复和审批流程
│   ├── test_research_canvas.py  # 验证画布只呈现已保存且获准的任务、证据、执行关系及评分
│   ├── test_research_canvas_browser.py  # 真实浏览器验证画布增量更新、拖放缩放、移动端和版本切换
│   ├── test_research_graph.py  # 验证研究图每次只执行一个操作并传播失败
│   ├── test_research_page_errors.py  # 验证页面错误保留输入与研究进度，并阻止越权展示和自动推进
│   ├── test_research_polling_browser.py  # 真实浏览器验证轻量状态轮询、正文刷新和未保存表单边界
│   ├── test_research_status.py  # 验证轻量状态轮询、内容版本、用户隔离和按需读取正文的边界
│   ├── test_review_failures.py  # 验证引文审核失败仅在显式新修订中重试
│   ├── test_signals.py  # 验证反馈粘贴、上传映射、原子确认及输出转义
│   ├── test_source_configuration.py  # 验证来源采集不依赖无关加密凭证
│   ├── test_source_profile.py  # 对照旧实现验证材料类型识别及 UTF-16 引导片段
│   ├── test_source_retirement.py  # 验证原文变化重开相关问题并保留旧版本
│   ├── test_source_transport.py  # 验证 DNS 绑定、重定向、SSRF、响应与上传限额
│   ├── test_specialist_sources.py  # 验证专业评论站和 Product Hunt 的隔离解析边界
│   ├── test_store_github_sources.py  # 验证 Apple、Google Play 与 GitHub 的分页及身份
│   ├── test_upgrade.py  # 验证旧研究升级保留原记录并要求新计划
│   ├── test_web.py  # 验证账户、项目权限、CSRF、加密凭证与问卷接口
│   ├── test_web_sources.py  # 验证搜索、网页、订阅源子进程与地址安全约束
│   ├── test_worker_health.py  # 验证长步骤期间的后台心跳、在线状态与研究领取资格彼此独立
│   ├── test_worker_recovery.py  # 验证调度数据库暂时失败的有限重试，不重复执行研究或计费调用
│   └── test_youtube_source.py  # 验证 YouTube 评论分页、缺失回复及游标循环限制
├── typings/  # 第三方库的本地静态类型补充
│   └── ssf/  # SSF 表格格式化库的类型补充
│       └── __init__.pyi  # SSF 表格数值格式化库的本地类型声明，供 mypy 使用
├── .env  # 保留的本机环境配置；当前 Python 应用不自动加载
├── .env.example  # 当前 Python 应用环境变量示例，复制后显式加载
├── .gitignore  # 排除本机数据、密钥、依赖、缓存和旧构建产物
├── .python-version  # 固定项目使用的 Python 3.12 版本系列
├── LICENSE  # 项目源码使用与分发的许可证
├── manage.py  # Django 管理命令入口，如检查和数据库迁移
├── pyproject.toml  # 项目依赖、打包、命令入口、pytest 和 mypy 配置
├── README.md  # 当前 Python 项目的目录、安装、运行、迁移与验证说明
└── uv.lock  # uv 解析后的依赖版本、来源与校验信息锁定文件
```

</details>
