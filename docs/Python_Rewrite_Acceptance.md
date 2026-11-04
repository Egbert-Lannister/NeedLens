# Python 重写验收矩阵

2026-11-03 已移除旧本机 `.env.local` 和三个历史 ZIP，并退役依赖旧源码归档的 `restore-reference` 命令。下文 2026-10-29 的报告、源码哈希和测试结果保留为该轮验收记录，不表示清理后的源码与当时逐文件一致。

当前提供源码运行和独立 wheel 安装，验收入口为 `verify-local`、`verify-wheel`。Docker 部署配置与专用验收入口已移除，下方 Docker 结果仅为历史记录。

2026-11-04 执行层拆分为 `harness`、`agent_runs` 和研究 Agent 适配层，新增显式排队的后台 worker。原业务模型、调用账本与恢复协议继续复用，调度状态使用新增的 `AgentRunJob` 表；需要应用新增数据库迁移。下方 2026-10-29 的平台报告不覆盖本次重构，后台执行也不代表真实来源或付费模型质量已验收。

本次 Windows 本机回归：1,774 项默认测试分组通过，另有 2 项研究浏览器测试通过，分别覆盖前台和后台模式；Ruff、mypy、Django 检查及迁移差异检查均通过。测试使用合成数据和本机测试服务，未执行真实来源或付费模型验收。

活跃应用、服务、页面、迁移、测试和部署入口均位于项目根目录，使用 Python 3.12、uv、Django 5.2、ASGI、Django Templates／HTMX。Next.js、React、Prisma 和 npm 已退出活跃源码和启动链。

核对结果：**46 个业务模型、59 个原 API 路由**。57 个已实现并有本地行为检查，2 个明确替代：Django Session／CSRF 认证、返回 410 的旧后台推进入口。逐项记录见 [contracts.json](../migration_baseline/contracts.json)。这表示本地实现覆盖，不表示外部来源、模型质量或生产切换已验收。

| 范围 | 实现与行为验证 | 边界 |
| --- | --- | --- |
| 账户与数据 | Session／CSRF、bcrypt 升级、enc:v1、46 模型独立导入、记录／外键／内容核对、FTS5 | 旧 Session 失效；缺失或错误密钥明确拒绝 |
| 基本产品 | 设置、项目、问卷发布回收导出、上传映射确认、中英文、移动问卷、空状态；product_flows、browser 及导入专项 | 不改变信息结构；重试确认不重复导入 |
| 原 v3／v4 全流程 | 原提示／校验／身份、规划、批准与记忆、采集、分析、两阶段核验、bound evaluation、重规划、报告、简报、MVP 独立复核、实验交接；test_legacy_* 原实现向量和本地 HTTP | 按保存协议执行；不能证明的检查点明确拒绝，不静默重新计费 |
| 恢复可靠性 | 物理尝试、未知用量、剩余额度、完整身份重放、inflightWork、租约／CAS／幂等、崩溃、并发、撤权；recovery、concurrent_recovery 和各 execution 专项 | 网络在写事务外；响应与用量原子保存；未知结果仍需显式恢复授权 |
| 前台研究 | 每请求一个步骤；新研究与原协议版本分别验证关闭页面停止后续外呼、已发步骤保存、重新打开续跑 | LangGraph 无独立 checkpoint 库 |
| 执行内核与后台调度 | 通用模型／工具循环、参数校验、权限与预算、上下文限制；新增 worker 仅领取显式排队的兼容任务 | 保留原阶段策略与审批；中断不自动重试；默认累计 100 步，显式上限最多 1000 步；本次重构不包含在历史平台报告中 |
| 纠错与实验 | 七类纠错、新 revision、精确范围复用、四类卡片、不可变实验版本、阈值确认、结果回填和版本对比 | 保留旧快照／哈希；区分自述与观察；实验提案不是已验证效果 |
| 记忆与权限 | 分组、逐材料授权、撤回／恢复／清除、偏好、FTS5、适用性及批准恢复；memory、memory_execution、legacy_approval_execution | 快照不是授权；撤权材料可排除但不可复用 |
| Discovery／项目工具 | 搜索／抽取／GitHub、分页、删除传播、10 类 AI 工具、证据门槛、原文引用与提交重放；acquisition、project_tools、project_tool_flows | 新协议修正提示／校验；不改变恢复中的旧研究输入 |
| 证据板 | 来源归属、issue／comment 分计数、跨仓库共同模式及噪声；signals、github_aggregation 的 6 组原实现对照 | 启发式模式不等于已验证市场需求 |
| 采集 | HN、Stack Exchange、V2EX、Reddit、GitHub、Apple、Google Play RPC、YouTube、Discourse、知乎、Product Hunt、G2／Capterra／Chrome Store；搜索、RSS、网页及 Python 浏览器 | 本地 HTTP／DOM 验证有界窗口、分页、受阻状态及会话隔离；真实站点未验收 |
| 来源变化 | 修改／删除原文会撤下依赖判断、打开相关缺口、保留历史版本；source_retirement | 访问失败不等于没有反馈 |
| 资源与网络 | 真实解析子进程 OS 内存、超时、输出及并发预算；DNS pinning、重定向、SSRF、压缩限额、会话隔离 | Web 单进程、16 个 ASGI 并发；解析预算按应用进程计算，默认最多 2 个解析子进程／256 MiB，Web 与独立 worker 分别计数 |
| 部署 | 冻结依赖、独立 wheel、静态资源、健康检查、备份恢复、源码／wheel 验收 CLI 与 CI 配置 | Windows／Linux wheel 有独立验收记录；历史结果见下文 |

## 可复现命令

```sh
uv sync --frozen
uv run need2code install-browser
uv run need2code verify-local --browser --output-dir data/acceptance-new
uv run need2code verify-wheel --browser --output-dir data/wheel-new
```

输出目录必须不存在。保存逐项日志和 report.json，失败返回非零。verify-local 使用隔离合成库，不读取应用数据库或旧环境文件。真实来源与付费模型始终排除。

## 已执行记录（2026-10-29）

最终代码在 Windows 和 Linux 分别从冻结依赖安装 **非 editable wheel**，移开源码包，并断言模块来自新环境的安装目录。两端报告中的 319 个源码、模板、测试和契约文件哈希完全相同，且与该轮验收源码逐项匹配。

| 最终检查 | 实际结果 |
| --- | --- |
| Windows wheel 默认套件 | 1708 passed、4 deselected，562.62 秒 |
| Windows 真实 Chromium | 4 passed，113.06 秒 |
| Linux wheel 默认套件 | 1707 passed、1 skipped、4 deselected，344.74 秒 |
| Linux 真实 Chromium | 4 passed，77.88 秒 |
| Docker 实际部署 | 9 项全部通过：引擎、构建、健康、非 root、配置／ICU、解析资源边界、备份恢复、Chromium 沙箱、持久卷重启 |
| 静态与类型 | Ruff 通过；240 文件格式通过；Windows／Linux mypy 均通过，162 源码文件 |
| 数据库配置 | 全新隔离库 migrations 成功；Django 无问题；migrations 无漂移 |

Linux 唯一跳过项是 Windows Job Object 子进程树终止检查，已在 Windows 实际执行通过。4 个浏览器流程分别覆盖基本产品、中英文／移动问卷／导入／记忆，浏览器会话隔离，新研究关闭／恢复，以及原协议纠错 revision 的关闭／恢复／批准／导出。默认套件中的静态目录警告来自未执行 collectstatic 的测试请求；该轮验收的容器已收集静态资源并通过浏览器健康检查。

最后一轮还用冻结与倒退时钟验证了毫秒 CAS 严格递增，防止同毫秒修改接受过期 expectedUpdatedAt；在 Windows 验证了解析超时回收完整子进程树，避免解释器后代残留。原协议执行、恢复、并发及解析回收 54 项专项通过后，再执行上述两端完整 wheel 套件。

机器记录及源码哈希见 [acceptance-results.json](acceptance-results.json)。可提交的原始平台报告和测试日志保存在 [验收证据目录](artifacts/python-acceptance/2026-10-29/)；包括 [Windows 报告](artifacts/python-acceptance/2026-10-29/windows-report.json)、[Linux 报告](artifacts/python-acceptance/2026-10-29/linux-report.json) 和 [Docker 报告](artifacts/python-acceptance/2026-10-29/docker-report.json)。该轮未推送触发远程 CI。

## 数据与切换

旧 SQLite 独立快照已导入新目标，46 张业务表核对通过：8 账户、20 项目、829 公开评论、4 研究、41 证据、135 用量、273 记忆／调用操作。真实保存的 46 条判断审核、2 份 bound evaluation、1 份简报通过原协议只读校验，没有重算历史哈希冒充验证。

原库没有原地升级或覆盖，实际研究没有自动批准或付费续跑。最终选择新库前应停止旧入口写入、制作最终快照并再次 migrate-legacy 核对；新系统写入后的回退须先保全新增数据。

## 历史参考与外部效果

2026-10-29 曾对 1027 个原源码文件（包括此前未提交的源码修改）进行归档和恢复验证。该轮报告保留当时的验收结论；对应源码 ZIP 已移除，原 `restore-reference` 命令已退役。历史归档不含数据库、环境文件、浏览器资料和依赖。

兼容性依据固定测试数据和行为检查判定，不以文件或测试数量声称逐断言等价；固定研究 ID 的历史试验不在默认验收中重新运行。

真实来源及付费模型质量验收**未执行**。独立入口为 `verify-source --allow-network`、`verify-model --allow-paid-call`；连接探测不能替代完整来源接入或研究质量验收，不随安装、迁移、默认测试自动执行。
