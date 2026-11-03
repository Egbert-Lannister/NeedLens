# Python 迁移记录

## 2026-11-03：移除旧本机配置和源码 ZIP

已移除 `.env.local`、`migration_baseline/legacy-source.zip`、`migration_baseline/before-root-rewrite.zip` 和 `prisma/backups/verification/bench-v07/baseline-1008d3a.zip`；依赖归档的 `restore-reference` 命令同时退役。迁移契约、兼容向量、历史源码哈希清单和 2026-10-29 验收报告继续保留。下方记录中的归档与恢复结果描述当时操作，不表示这些 ZIP 现在仍然存在；当时的源码哈希和验收结论不自动覆盖后续清理修改。

## 2026-10-29：全项目根目录替换与验收

当前状态以 [验收矩阵](Python_Rewrite_Acceptance.md) 和 migration_baseline/contracts.json 为准。活跃运行器已统一 Python；57 个旧业务 API 已实现并有本地检查，2 个明确替代。原 v3／v4 的非终态执行、继承 inflightWork、纠错／实验结果版本和终态交接均已接入；损坏或不明检查点继续明确拒绝。

原源码 1027 文件（包含未提交修改）已逐文件校验归档并恢复验证，退出活跃目录。最终独立 wheel 验收：Windows 默认 1708 项通过；Linux 默认 1707 项通过、1 项 Windows 专用检查跳过；两端分别 4 项真实浏览器流程通过。319 个验收文件哈希与该轮验收源码一致。Docker 9 项实际部署检查、Ruff、两端 mypy、Django 检查及迁移无漂移均通过。完整报告见 [acceptance-results.json](acceptance-results.json)。真实来源与付费模型未执行，原业务库未改写、未自动批准研究，也未进行生产切换。

以下为历史记录，描述当时阶段，不代表当前实现边界。

## 2026-10-29：较早的基础迁移记录

用户要求已改为全项目 Python 重写，代码直接置于仓库根目录；以下旧日期记录保留当时决策，不能作为当前完成证明。新约定中 v1/v2 仅保留历史读取与导出，不再迁移其执行入口。

当前可运行范围包括 Django Session/CSRF、46 模型与独立旧库迁移、账户/项目/问卷/材料导入、公开反馈导入、研究历史、记忆授权/撤回/清除、Discovery 历史管理，以及保存中的 v3 澄清和未批准计划编辑。计划编辑保留历史版本与未知协议字段；控制事务校验所有权、revision、毫秒更新时间、租约和幂等键。API 请求拒绝非 JSON 的 NaN/Infinity；UTF-16 长度、JavaScript 空白与整数表示有针对性兼容检查。

公开评论支持粘贴、CSV/XLS/XLSX 预览和字段映射；确认草稿与插入评论同事务完成。实际 8 线程并发确认只插入一次。修复浏览器表单 CRLF 导致空行分隔失效的问题。来源列表只读取各来源最新分析，不加载所有历史分析正文。

HN、Stack Exchange、V2EX、Reddit 原生适配器已用本地 HTTP 服务验证分页、父评论关系和检查点。Reddit 默认拒绝未明确批准的 API 访问；缺失分支和删除记录不作为“没有反馈”。这些适配器尚未接入整条研究推进事务，真实来源未验收。

本阶段验证：默认 Python 套件 **61 项通过**；真实浏览器流程 **1 项通过**，覆盖注册、项目、移动端问卷、文件导入、公开反馈、保存的 v3 计划编辑/澄清、Discovery 来源选择/删除、记忆偏好及项目删除。Ruff、mypy（61 个源码文件）、Django migrations 无漂移、git diff --check 通过。浏览器测试使用合成检查点，不能替代模型驱动的整条研究验收。

迁移矩阵 59 个旧 API 路由中，26 个具有实现及本地验证、7 个部分实现、1 个明确替代、25 个待迁移。这不是整项目完成。完整 v3 创建/推进/恢复、bound evaluation/判断简报校验、其余来源及浏览器服务、证据板/AI/纠错/实验、Linux Docker 等仍须完成，详见 `Python_Rewrite_Acceptance.md`。原业务库未改写，未切换入口。

## 2026-10-28：第一轮边界与离线试验

用户授权按评估建议依次推进。当前结论是保留现有应用，按模块验证迁移价值；本轮没有完成整个研究引擎的分层重构。

### 主链路与兼容决策

- v3 为后续功能开发主线。v1/v2 保留历史读取、执行及显式配置入口，停止为旧引擎扩展新研究能力；兼容和安全修复仍允许。
- 不删除历史数据或强制升级运行中的 Run。dispatch 仍按已保存的 engineVersion 路由。
- 关闭页面停止推进的现有语义保持；后台调度属于独立产品变更。

### 目标职责

| 职责 | 当前归属与后续边界 |
| --- | --- |
| HTTP、会话、项目归属 | Next.js 路由负责接入与身份检查 |
| 运行推进与批准 | TypeScript controller；保留租约、幂等、暂停和取消语义 |
| 来源访问 | discovery 与现有 sidecar；负责网络访问、来源状态和超时 |
| 文档处理 | 新增 document-extraction.ts 纯处理入口；不访问网络或数据库 |
| 证据与模型调用 | 继续由现有研究模块处理；后续逐项拆分，不能丢失授权和用量恢复 |
| 持久化和迁移 | Prisma 为唯一业务写入与 schema 迁移所有者 |

本轮 builtin-scrape 已改为调用纯文档处理入口，默认仍使用原提取实现。该入口可注入替代实现，以便独立评估，不引入 Python 运行时依赖到正式链路。

### Python 试验

`sidecars/document-extract/extract.py` 使用标准库 HTMLParser，通过标准输入接收 HTML JSON，返回 title/content。没有网络、数据库、凭据和模型依赖。输入上限为 2 MB（离线读取完成后的检查，不是 HTTP 请求体保护）。

该实现是探索性原型：输出是文本，不承诺与原 Markdown 相同；尚未充分覆盖损坏 HTML、多个 article、链接保留和嵌套块的文字连续性。不能作为正式生产替代。

### 验证

命令：

```powershell
.\node_modules\.bin\vitest.cmd run src/lib/discovery/document-extraction.test.ts src/lib/discovery/html-extract.test.ts src/lib/research/v3/dispatch.test.ts
```

本轮结果：3 个文件、10 项测试通过。首次沙箱运行因临时编译文件 rename EPERM 未执行测试；限定命令在沙箱外复验通过。

三份共享合成材料覆盖英文正文、中文正文和 HTML 实体，检查标题、关键句和噪声排除。另测处理失败传播与原提取器、历史引擎路由。测试记录 TypeScript 调用和 Python 进程总耗时，但二者计时范围不同，不能据此比较算法性能。没有执行完整构建、全量回归或真实研究验收。

### 后续顺序与扩大条件

1. 为 controller 的执行、证据处理、模型和持久化边界逐项补充契约，再分步移动实现；保持授权与事务原子性。
2. 扩充固定真实 HTML 材料，包含论坛、评论、文章、长文和损坏结构；人工标注正文保留、噪声、出处和链接。
3. 对同材料测内容质量、冷启动/常驻处理耗时、峰值内存、异常输入和失败恢复。当前三份合成材料不足以确认收益。
4. Python 明确改善质量或维护成本后，才实现受令牌保护、loopback 监听、请求体限额和截止时间的 FastAPI 接口及 TypeScript 客户端。客户端须显式标记实际处理器；故障不可静默产生不同来源的证据。
5. 小范围启用后再评估扩大；业务数据仍由 Prisma 写入，Python 不直接更改研究状态。

本轮决策：保持离线试验，尚无充分证据切换生产提取器或迁移研究核心。

## 2026-10-28：第二轮核心边界与真实材料

### ESLint 与核心分层

上次未返回的 ESLint 已用相同三个文件重新执行，退出码 0。

- `v3/persistence.ts` 接管 fenced 事务边界；原样保留开始时写入租约栅栏、同一 tx 执行业务、提交前再检查租约以及 15 秒事务限时。controller 保留 re-export，原调用方和测试入口兼容。
- `v3/evidence-authorization.ts` 接管证据引用的记忆版本授权检查。调用方传入事务客户端；该层不创建事务、不调用模型、不调度研究。
- controller 继续负责运行编排与模型上下文。此次只是提取两个具体职责，没有宣称整个核心分层已完成；原工作区未提交的逻辑改动保留。

验证：authorization-boundary、request-sqlite、controller-read-boundary 三组测试共 **86 项通过**，包含隔离 SQLite 的取消、租约、回滚和恢复边界。提取器三组测试 **7 项通过**；新增长文覆盖指标后真实材料测试再验 **1 项通过**（不重复计数）。核心三个变更文件及真实材料测试 ESLint 均通过；`tsc --noEmit --incremental false` 通过。未执行完整生产构建和全量研究验收。

### 固定真实材料与观察

新增 `docs/artifacts/extraction-corpus/`：Python 官方 HTMLParser 长文档、Hacker News item 1 的讨论页。manifest 保存请求 URL、最终 URL、UTC 抓取时间、字节数和 SHA-256；测试先核验原始文件摘要。同一份 HTML 分别输入现有 TS 与 Python 原型，全程离线，无模型调用。

测试中的人工选择检查点仅代表有限内容覆盖，不是人工完整语义验收。原始 HTML 中保留其来源版权声明；不将网页脚本作为代码执行。

| 材料 | TS | Python 原型 |
| --- | --- | --- |
| 官方长文档 | 1,351 字符；三个中后部覆盖短语均缺失 | 11,949 字符；三个覆盖短语均保留，但包含 Report a bug / Please donate 页脚噪声 |
| HN 讨论 | 两个评论片段保留，检查的外链保留；导航噪声残留 | 两个评论片段保留，检查的外链丢失；导航噪声残留 |

完整机器报告：`docs/artifacts/extraction-corpus/comparison.json`。报告将噪声、覆盖缺失和链接丢失显式记录为质量缺陷，不把测试通过解释为生产提取器通过验收。计时为 TS 单次调用和 Python 冷进程总耗时，不能进行公平吞吐比较。

复跑：

```powershell
$env:WRITE_EXTRACTION_REPORT='1'
.\node_modules\.bin\vitest.cmd run src/lib/discovery/document-extraction-real.test.ts
```

### 后续与决策

继续保持原生产处理器。下一轮优先定位 TS 长文截断，以及 Python 主体选择、行内文本与链接保留问题，再复跑固定材料；增加中文真实正文和损坏 HTML 派生样本（明确标记派生），补充分段完整性、常驻处理和内存测量。现有两页不能代表所有站点。

核心后续继续拆分执行与模型边界；不得把事务内授权移到事务外，也不得通过新的独立写入路径破坏模型响应和用量的原子保存。FastAPI 服务仍须等待真实收益证据。

## 2026-10-28：第三轮提取修复与扩大验证

### 修复

- TS：正文选择不再用非贪婪 div 正则。跟踪 article/main/div/body 容器闭合范围，处理嵌套 div、带引号的属性内 `>`、未闭合容器和 HTML 注释。保持原候选优先级与最小正文长度规则。英文长文此前在第一个嵌套 div 结束处截断。
- Python：使用标准库解析器构建节点结构，增加 role=main 选择，过滤 footer/nav、navigation/contentinfo 和明确的 footer/sphinxsidebar/yclinks 容器。链接保留为 Markdown，保留相对路径，调用方仍负责携带来源 URL；丢弃不允许的链接协议但保留标签文字。行内 span 不再强制插入换行。
- 没有更改业务数据库、模型或 FastAPI 服务。Python 仍是离线试验；TS 修复已作用于原提取入口。

### 复验材料和结果

保留原英文文档和 HN 文件及哈希，增加公开中文官方文档（manifest 保存来源、抓取时间和 SHA-256）。增加一份从冻结英文文档派生的样本：将 role 属性改为无引号，并插入含伪 div 标签的注释；manifest 明确标注 parentSha256 与变换，不算新增真实抓取。另有合成的嵌套正文、未闭合 main、行内中文链接、页脚和危险链接协议案例。

| 项目 | 修复前 | 修复后 |
| --- | --- | --- |
| TS 英文长文 | 1,351 字符；三个正文覆盖检查点缺失 | 12,014 字符；三个检查点全部保留，目标链接保留 |
| Python 英文长文 | 两处标注页脚噪声；目标链接缺失 | 标注噪声均排除；目标链接保留 |
| Python HN | 两处标注导航噪声；外链缺失 | 标注噪声均排除；评论片段与外链保留 |
| 中文官方长文 | 新增验证材料 | 两套提取器均保留三个覆盖检查点和目标链接 |
| 派生无引号/注释样本 | 新增验证材料 | 两套提取器均保留英文覆盖检查点与链接 |

`comparison-before-fixes.json` 保留上一轮指标；`comparison.json` 是本轮重跑结果。覆盖和链接指标已升级为必须通过的断言，Python 标注噪声也必须排除。TS HN 导航噪声仍如实记录，未声称消除。字符数仅为诊断，不能代替完整性或语义质量评分。

最终定向测试 **3 个文件、10 项通过**；ESLint 和 TypeScript 检查通过。新增派生样本时，辅助编辑脚本受 Windows 默认编码影响中止，导致检查配置缺失的一次测试失败；补齐配置后完整定向复验通过。未运行全量研究模型验收或生产构建。

### 剩余边界

三份真实页面仅来自两个站点，不代表通用网页提取质量。噪声检查是显式标注点，不证明所有导航或推广内容均已清除。两套实现仍不是完整浏览器 HTML 修复算法；多个 article 的选择、极深嵌套、复杂表格、代码排版和更多损坏结构需要进一步样本。常驻吞吐与峰值内存尚未测量，不能用本轮冷进程计时支持迁移结论。暂不切换生产至 Python/FastAPI。

## 2026-10-28：第四轮导航过滤、真实材料与常驻基准

### 质量修复与验证

TS 新增按完整容器移除导航的处理，覆盖 nav/footer、navigation/contentinfo 角色和明确的 footer/sphinxsidebar/yclinks/pagetop 类。HN 顶部与底部导航检查点均已消除；评论片段、外链和正文仍保留。专门测试了嵌套导航、邻接正文以及 footer-note 等相似类名不会被误删。Python 同步过滤 pagetop。

新增 RFC 8259 和 SQLite 事务说明两份公开真实页面，仍保存最终 URL、抓取时间与 SHA-256。总计 **5 份真实页面、4 个站点（Python、HN、RFC Editor、SQLite）**，另保留 1 份派生样本。新 RFC 材料使用 span.h1 而非 title/h1，首次测试发现标题为空；两套提取器增加旧式标题兼容后复验通过，没有伪造缺失标题。

最终 **3 个测试文件、11 项测试通过**；ESLint 和 TypeScript 检查通过。真实材料的正文检查点、目标链接与标注噪声均通过。RFC 和 SQLite 尚未额外标注噪声点，不能将其空列表当作页面完全无噪声。未执行全量研究验收或生产构建。

### 可复现常驻基准

执行：`python scripts/benchmark-document-extraction.py`（Windows）。结果写入 `docs/artifacts/extraction-corpus/persistent-benchmark.json`，包含环境、源码哈希、语料 manifest 哈希、每轮原始指标和输出哈希。

- 每种运行时新建 3 次进程，交替执行顺序，每个进程先预热 3 轮语料，再测 20 轮；每轮为相同的 5 份真实 HTML。每个进程测 100 次请求，两种运行时共测 600 次请求。
- 并发为 1。通过 JSON-lines 标准输入输出传输完整 HTML 和提取结果；计时包含 IPC、JSON 和输出序列化，不包含抓取、模型、数据库、HTTP 或磁盘材料加载。TS 在测试进程之外预先转译，测试进程不加载 TypeScript 编译器。
- 冷启动单列。每个材料输出与预热输出哈希比较，防止不同轮次改变结果。无效请求返回错误后，下一正常请求仍成功；此测试不等于服务重启恢复。
- Windows GetProcessMemoryInfo 提供操作系统记录的 PeakWorkingSetSize，包含运行时和启动过程，并非轮询采样估算，也不是提取器增量分配。分别记录启动工作集和负载后的峰值。

| 指标 | TS / Node | Python |
| --- | ---: | ---: |
| 三轮吞吐中位数（页/秒） | 377.68 | 105.09 |
| 吞吐范围（页/秒） | 376.8–384.1 | 104.9–106.0 |
| 三轮 P95 延迟中位数 | 4.47 ms | 17.36 ms |
| 冷启动范围 | 91.5–111.6 ms | 227.3–240.9 ms |
| 三轮最高峰值工作集 | 65.07 MiB | 25.66 MiB |
| 启动工作集范围 | 37.70–37.83 MiB | 22.54–23.30 MiB |

这是本机、小规模固定材料、串行常驻进程结果；不能外推到多用户服务容量。吞吐包含父进程输出完整性校验开销。不同实现输出长度不完全一致。没有测 FastAPI/Uvicorn 的额外内存和 HTTP 开销，没有做长时间泄漏压力测试、并发或极端大页测试。

### 本轮迁移决定

**暂不接入 Python/FastAPI。** TS 已修复当前可复现质量缺陷；在现有标注检查点上，两套实现都通过，Python 没有展示可确认的质量优势，而当前常驻吞吐约为 TS 的 28%。Python 独立进程占用更低，但现有应用仍需 Node，新增 Python 服务会增加部署、IPC 和运行时维护成本，不能直接将两者工作集差额视为整站节省。

继续使用修复后的 TS 生产路径，保留 Python 原型、固定语料与基准脚本作为后续决策依据。以后出现 Python 专属解析/OCR能力，或更广泛人工标注材料证明明显质量收益时，再评估服务接入。后续优先回到研究核心执行/模型边界的分层重构；提取器需要多文章、代码/表格和极深嵌套样本时继续扩充，不为迁移本身扩大服务数量。

## 2026-10-28：按用户明确要求接入 Python/FastAPI

用户明确要求接入，覆盖上一轮“暂不接入”的实施决定。保留原性能观察作为取舍记录，不再以性能门槛阻止用户已授权的接入。

### 已实施

- `sidecars/document-extract/server.py` 提供带令牌鉴权的 `/health` 和 `/extract`。仅监听 loopback，处理 HTML，不抓取 URL、不访问业务数据库。
- `src/lib/discovery/python-extract.ts` 提供协议验证、请求/响应限额、15 秒超时、取消信号和禁止重定向的客户端。
- `WEB_SCRAPE_PROVIDER=python` 接入手动 Discovery 通用抓取链路，provider 明确记录为 python；研究公开 HTML 路径使用同一客户端，并记录 `:python:document-extract-v1` method。原生 API 与结构化站点适配器保留原路径。
- 主应用仍负责页面获取、权限、证据和业务落库。Python 服务错误不静默回退 TS；研究中错误令牌按既有连接器规则显示 needs_configuration。
- 增加 `npm run sidecar:extract` 启动器、固定直接依赖版本、服务 README 和 `.env.example`。启动器优先本地 .venv，否则使用 PATH 中的 Python。
- 本地被忽略的 `.env` 已设为 python，生成/保留独立本地随机令牌；没有打印或提交令牌。已启动隐藏的本地服务，`http://127.0.0.1:8767/health` 鉴权检查通过，并用冻结中文真实材料验证 `/extract` 的正文与链接。

### 验证和范围

Python 服务 **5 项测试通过**：鉴权、输入结构、HTML/请求体限额、过深嵌套、错误后恢复、缺失令牌拒绝启动。Node **5 个文件、20 项测试通过**，含临时真实 FastAPI 服务、全部固定材料、手动抓取调度、研究公开页面链路、实际 method、401 不回退、取消和协议错误。首次研究测试对 401 状态误预期 failed，按既有 needs_configuration 语义修正断言后通过。ESLint 和 TypeScript 检查通过。

实际常驻服务的启动日志和 launcher PID 位于忽略的 `sidecars/document-extract/.runtime/`。现有 Node/Python 环境已具备固定版本依赖，本轮未升级全局包。主应用若已在运行，需重新加载 `.env`（生产进程需重启）；本轮没有终止其他正在运行的主应用。

服务每进程一次处理一个请求，忙时 503；不新增后台研究 Worker。客户端取消不会强杀已经执行的 Python 解析线程。FastAPI/HTTP 性能未以此前纯 IPC 基准代替测试，也未声称迁移提升吞吐。没有部署公网、迁移数据库、重写全后端或执行付费模型验收。

运行、安装和回退说明见 `sidecars/document-extract/README.md`。回退为 builtin 后需重启主应用；停止服务不会删除业务数据。

## 2026-10-28：接入审阅问题修复

1. 修复正文候选绕过祖先排除的问题。此前独立渲染 template/nav 下的 article，会选中隐藏内容并丢掉后续真正的 main，且 HTTP 返回 200。现在每个节点继承正文排除状态；候选、输出、回退标题统一使用该状态。另设元数据排除状态，保留正常 head 的 title/OG 标题，排除 template 中的伪标题。覆盖 nav、footer、导航角色/类、hidden 与 aria-hidden；不宣称覆盖所有 CSS 可见性规则。
2. 修复启动器把整份主应用环境传入 Python 的问题。新增环境白名单模块，仅传运行路径、用户/临时目录、语言配置和提取服务 TOKEN/PORT。模型 Key、数据库地址、应用认证/加密密钥、浏览器令牌和 PYTHONPATH 不再传入子进程。

验证：Python 服务 **8 项通过**（其中祖先排除用例含 7 组子场景），环境隔离 **2 项通过**（含实际子进程确认），Node/FastAPI 与固定语料 **20 项通过**。JavaScript 语法、Python 编译检查通过。本轮没有 TypeScript 代码变更，未重复执行全量类型或研究测试。

已核对先前启动器和 Python 子进程身份后，仅重启该提取服务。真实运行实例的健康检查与隐藏模板回归请求均通过：保留 REAL EVIDENCE，排除 HIDDEN TEMPLATE，正确选择可见标题。正常应用进程和业务数据未修改。

## 2026-10-29：CSV／Excel 导入解析迁入 Python 独立进程

按用户要求，首个继续迁移的模块为表格导入解析。生产 `parseImportTable` 现在通过 stdin/stdout 调用 `sidecars/table-import/worker.py`，每文件一个可强杀的独立 Python 进程；不进入现有 FastAPI 的解析线程。接口仍返回 `{headers, rows}`，现有上传、预览、列映射、确认导入和评论归一化调用保持原入口，权限和数据库写入归属不变。

### 实现与兼容处理

- CSV 使用 Python csv；XLSX 使用 openpyxl 只读和缓存值模式；XLS 使用 xlrd；数值表头使用 SSF 格式化。固定直接及传递依赖，已安装到本项目忽略的 `.venv`，没有升级全局 Python 环境。
- 保留 UTF-8/BOM、UTF-16 LE/BE、GB18030 回退，CSV 与 Excel 各自的重名表头规则，第一工作表选择、空字符串/缺失单元格、布尔、数字、缓存公式、日期序列数与整数表头排序。
- 对照中发现并修复 Excel 显式空字符串丢失、内置日期格式 14 差异、日期序列 60、偏移区域以及裸 CP936 BIFF5 不被 xlrd 直接接受的问题。BIFF5 通过补充最小工作簿容器交由 xlrd 解析，未回退 Node。
- 保留 10 MiB 文件、11 MiB 请求、10 秒解析、10,000 行、200 列、64,000 UTF-16 单元格长度及 8 Mi UTF-16 JSON 输出限制。保留 ZIP 条目数、单项/累计解压和压缩比限制，并独立验证真实 deflate 长度，防止伪造目录尺寸绕过。
- Windows Job Object 限制 128 MiB 进程提交内存，POSIX 使用 RLIMIT_AS；相比旧 Node 的 128 MiB 堆上限更严格。限制建立失败即终止。父进程限 stdout、超时 SIGKILL、处理 EPIPE/启动失败/异常退出/协议错误。
- Python 使用 `-I` 和环境白名单，模型密钥、数据库连接、应用密钥与侧车令牌不传入解析器。Next 文件追踪改为包含 Python worker/requirements，排除本地虚拟环境。旧 Node worker 仅作为测试基准保留。

### 验证

- Node 导入相关 **57 项通过**：完整导入套件 55 项通过后，新增启动失败和协议错误两项，进程生命周期子集 6 项复验通过。
- Python **3 项通过**：实际子进程申请超限内存被 OS 拒绝、伪造 ZIP 展开大小拒绝、超压缩比拒绝。
- 对照材料包含中文 CSV、多编码、转义引号与多行、空行、重复/数字表头、XLSX/XLS、CP936 BIFF5、空单元格、首表选择、偏移区域、数值/布尔/日期、1904 日期系统、公式缓存和缺失缓存、行列/单元格/输出边界。
- 流程测试调用真实 Python worker，覆盖 CSV/XLSX 上传→预览→映射确认→重复确认；数据库和会话使用 mock，没有写入用户业务数据。
- 全量 ESLint 0 错误，保留其他文件既有 8 条警告；本次导入文件定向 lint 无警告。TypeScript noEmit、git diff --check 通过。沙箱中 Vitest 临时文件 rename 出现 EPERM，按相同测试命令在获准环境运行通过。

当前验证平台是 Windows / Python 3.12。POSIX 内存限制代码尚未在 Linux/macOS 实机验证；没有做新的并发容量或吞吐结论，也不声称覆盖任意 Excel 文件。运行说明见 `sidecars/table-import/README.md`：部署时必须安装 Python 环境及 requirements，可用 `TABLE_IMPORT_PYTHON` 指定解释器；无需启动新的常驻服务。现有 FastAPI 提取服务没有改动。

## 2026-10-29：CSV／Excel 迁移审阅修复

- 修复 CSV 兼容性：Python strict csv 会拒绝旧解析器接受的闭合引号后空格。现在仅移除引号外、分隔符/行末前的空白，保留字段内空格、转义引号与换行；新增与旧 Node worker 的对照回归。
- 修复 XLSX 缺少 dimension 时的列丢失：原 read-only 迭代行宽不固定，后续首次出现的列会被与表头 zip 的操作丢弃。现在扫描实际范围，使用固定行列边界，包含偏移起点的无 dimension 文件。扫描过程中释放行元素，避免保留整棵空单元格 XML 树。
- dimension 过小的对照确认旧 Node 实现同样会静默截断。对此有意收紧行为：声明范围与实际单元格冲突时明确拒绝，提示重新保存文件，不将截断数据作为成功导入。
- 加固父进程协议校验：复核每行列名、危险键、基础值类型、有限数字、列数和单元格长度，使用 Set 校验列归属；忽略进程已结束后的迟到输出。新增超长单元格、嵌套值、null 和危险行键回归，避免仅依赖 Python 自检。

验证：导入完整套件 **65 项通过**；Python 实际 OS 内存限制、ZIP 假展开大小、超压缩比 **3 项通过**。定向 ESLint 与全项目 TypeScript noEmit 通过。仍未验证 POSIX 实机限制，也未增加整站并发配额；128 MiB 是每子进程限制，不是所有导入请求的合计限制。

## 2026-10-29：并发进程预算与 Linux 实机验证

### 已实施

- 新增同一个 Node 进程内跨导入路由、重复模块加载共享的准入计数器。默认 `TABLE_IMPORT_MAX_PROCESSES=2`、`TABLE_IMPORT_MEMORY_BUDGET_MIB=256`，每个解析任务固定预留 128 MiB，进程数与内存预算同时校验。配置可下调/上调，设定有效范围并拒绝无效配置。
- 在读取 File.arrayBuffer 前预留名额，不创建文件等待队列。读文件失败、同步 spawn 失败释放名额；实际子进程存在时仅在 close 后释放。超时/超输出 kill 后先返回错误但保留名额，避免旧进程尚未退出时启动新进程超过预算。
- `TABLE_IMPORT_MAX_UPLOADS=2` 独立限制正在读取的请求体数量，沿用单请求 11 MiB 与 30 秒限额。满额快速拒绝；问卷上传、确认、评论导入和预览接口统一返回 503 与 Retry-After: 1，避免忙碌被误报为文件格式错误。
- 新增并发拒绝且不读文件/不启动进程、超时后等待 close、同步启动/读文件失败释放、内存预算优先、模块重载共享状态、上传槽释放、真实接口过载不落库等回归。新增跨平台真实 Python 子进程测试，包括并发 CSV、XLSX 日期序列和 CP936 BIFF5。

### 验证结果

- Node 导入套件 **73 项通过**；定向 ESLint 与全项目 TypeScript noEmit 通过。
- Windows Python **6 项通过，1 项 POSIX 专属检查跳过**。
- 在可用的 UbuntuRecovered / WSL2（Linux 6.18.33.2-microsoft-standard-WSL2、Python 3.12.3）运行真实 POSIX 检查：RLIMIT_AS 软硬值均为 128 MiB，8 MiB 普通分配成功，140 MiB 分配被拒绝。原生 Linux 文件系统上的完整 Python 套件 **7 项通过，耗时 0.393 秒**，涵盖真实 CSV/XLS/XLSX 子进程。没有将 Windows 模拟或静态检查视为 POSIX 验证。
- 首次 Linux 集成执行早于依赖安装完成，随后在 `/mnt/d` 上安装完成后，XLSX 冷启动仍触发 10 秒超时。改用 Linux 原生临时目录、相同固定依赖与代码后通过。保留原来的 10 秒期限；README 明确 WSL 虚拟环境应位于原生文件系统。没有修复或更改磁盘缺失的另一 Ubuntu 注册项，也没有修改现有 FastAPI 服务。

### 预算作用域

256 MiB 是单个 Node 实例下 Python 解析进程的合计预算，不是 Node/整站 RSS 上限。上传缓冲、stdout、JSON 解析对象分别受并发及大小上限约束，但 Node 和后续业务对象仍有额外开销。PM2 cluster/多个容器各有独立计数器，多实例需分摊预算；若要求整个服务树硬性总内存/CPU 上限，部署层需额外使用容器/cgroup 配额。本轮没有把进程内计数器宣称为跨实例或跨主机限额。Linux 已实机验证，macOS 尚未验证。
