# 四案例、三引擎真实对照：离线准备与执行门槛

截至 2026-10-04：本工具仍只有离线计划准备入口。新增独立的 baseline 1/2 runner 与真实模块离线测试，见 [runner 审阅与操作](baseline-arm-runner-v07.md)；**尚未准备或启动真实新矩阵、未安装依赖、未调用真实来源/模型、未建研究数据库**。不能把脚本测试、原始版本校验或计划文件创建记作研究验收通过。现有 R5/R6 是混合历史的工程修复续跑，必须单列，不可冒充本矩阵的四个 fresh v3 arm。

配套 `baseline-public-transport-v07.mjs` 提供纯策略；新增 `baseline-public-fetch-v07.mjs` 已连接真实 DNS-pinned Undici dispatcher、逐跳检查、匿名 GitHub metadata、响应公开性检查及去凭证日志。26 项 Node 离线测试、4 项真实旧模块离线拦截测试通过；无授权 worker 加载安全跳过。**尚未发起真实公网连接或运行真实研究，因此不声称真实接入已通过。** 本机只能预检 Firecrawl 内层目标，无法控制服务端实际 DNS/重定向；该限制明确保留。日志摘要不含查询/Key，独立 raw 记录保留公开请求字段及响应，凭证字段移除，不能称认证请求的逐字副本。

GitHub纯策略对原始搜索追加 `is:public`，返回 `scopeFenceApplied`、原/实际 query，保留分页/排序，不重写 source 或模型提示；已有public限定不改。此变化是共同权限边界，未来结果必须披露，不能称完全未变的线缆请求。私有/内部限定直接拒绝；repo正文/数字repo路径须先有匿名public metadata；search/issues的每个仓库也须核实，才能保存或进入模型。模型key只允许精确sytokens端点的Authorization，不能出现在任何source正文、URL或其他header。

## 已只读确认的基线

- 固定 commit 为 `1008d3af2a14a1338d3f3d3520b52d7cf21f951f`，目录 `prisma/backups/verification/bench-v07/baseline-1008d3a`。
- driver 对 `src`、迁移、schema、包文件和 tsconfig 的每个文件逐个比较 Git blob；只允许归档产生的 CRLF 差异，不允许语义等效“修正”。拒绝额外源码文件、链接和潜在加载的 `.env`。
- 旧 archive 具有独立 `node_modules`；本轮只读检测到 548 个已安装 lock 项，其 version/resolved/integrity 均与旧 lock 对应项一致。缺省平台 optional 包不假称安装。
- OpenAI SDK 为基线自带 4.104.0。旧 provider 的 OpenAI 分支虽未显式传 baseURL，其原装 SDK 读取 `OPENAI_BASE_URL`；可配置 `https://sytokens.cn/v1` / `gpt-6-luna`，无需替换 provider 或升级 SDK。
- Prisma generate 会格式化生成目录中的 schema。检查忽略字符串外空白，但保留字段、默认值与字符串本身；这是生成物格式差异，不修改旧源 schema。
- 这些是包身份和关键文件检查，不是全安装 tarball 完整性认证、重新 npm ci、运行烟测或真实模型调用。

## 新矩阵

四例分别为：收藏转复习／行动、GitHub issue 去重分诊、Postman/Bruno/Insomnia 选型迁移、周末市集备货。全部沿用 `current-agent-acceptance-v07.mjs` 中固定原题、人群、默认中英文等优先和无地理推断的 instruction。

| 引擎 | 真实入口 | 必须保留的区别 |
|---|---|---|
| 1，固定旧工作流 | 基线 `agent/orchestrator` 的 create/advance | 默认 20 搜索结果、6 入选来源、2 GitHub repo、14 tool calls 等原生上限；无初始计划确认、无等价结构化研究报告/引用，不伪造能力 |
| 2，0.6 Agent | 基线 `research/controller` 的 create/advance 与确认入口 | 原来的 Planner、LangGraph、工具、停止和重试行为，不移植 v3 深采／纠错规则 |
| 3，新版 | 独立冻结新版 `research/dispatch`，包含 v3 command/version guards | 必须从空库新建；不能复制 R5/R6 证据、claims、确认或产生过的结论 |

每例有三个独立 DB 和三个独立子进程；旧1/2可使用同一只读基线依赖目录，但不得解析到工作树 `node_modules`。新版须独立 snapshot 与其自有 npm ci/生成客户端，不能沿用 R5 的“当前已安装依赖”标签充作独立依赖。版本内部原生 prompt、temperature、parser、SDK retry、调用超时均如实保留；“同模型配置”指相同端点、模型身份、用户输入及服务资格，不应偷偷改旧算法以统一输出格式。

公共访问合同固定 Tavily、scrape=auto，所需服务凭证仅为 Tavily/Firecrawl/GitHub/Stack Exchange；没有 Reddit 资格、V2EX token、浏览器登录等资料就明确保持不可用。`ACCESS_PROFILE` 是待运行时核对的要求，不是“已验证全部 Key”。需要新增平台权限时须重新冻结所有 arm 的共享访问合同，不能只增强某一组。

## 执行安全与观察层（逐项要求；当前实现及未验收项见 runner 记录）

1. **环境白名单**：只继承 OS 运行必需变量；显式注入同批次模型和 source 凭证；不得继承业务 DB、认证密钥、备用 provider、proxy、`NODE_OPTIONS`、任意 endpoint 或 browser profile。日志只记存在/权限状态，不存 key 正文或 key hash。旧脚本顶层 `loadEnvConfig`、`...process.env` 不能继续沿用。
2. **真实模型路径**：实例由各引擎原装 provider/SDK 产生，检查 baseURL/model；只包装 transport 进行精确目标验证、秘密泄漏检查及原始请求/响应计量，不 mock 输出、不替换 parser、不修复旧提示词。保留原 SDK retry 与 status/Retry-After 语义，物理重试均记账。
3. **公共源 transport**：GET/HEAD 只许无 cookie、无 URL 凭证的公共目标；校验 DNS 并固定实际连接 IP；每个重定向重新验目标并防跨 host credential 泄漏。POST 仅允许冻结模型/Tavily/Firecrawl，以及 Google Play 公开只读 batchexecute 等审查过的路径；不得通用放开 POST。Firecrawl 内层目标同样要验证。
4. **覆盖绕行**：基线 Google Play 包使用 `fetchImpl=adapterFetch`，该路径可观察。仅当 `GOOGLE_PLAY_PROXY`/HTTP(S)/ALL_PROXY 存在时适配器才用单独 `undici.fetch`，因此运行环境必须剔除此分支。验证不能只靠一次 global fetch mock 成功；要用实际基线模块的离线拒绝测试，确认每个允许入口受同一 guard。
5. **GitHub public-only**：旧代码会把 token 发给 search/repositories 与 repo issues 路径。单有 token 不能证明材料公开。必须在真实执行前确定对两代一致的 public-only scope 策略（包括 search 和匿名 metadata 资格验证）。不得悄悄把 private 结果传模型，不能在看到 private 后才写入 raw。不能通过给旧 workflow 扩能力来“修”搜索；若 transport 增加公开范围限定，要明确记作共同安全边界，并保留原请求和实际线上请求的差异。未审查此处前不得启动。
6. **保留旧限制**：旧 Google Play 候选 fallback 为原地区→en/US→en/SG→en/GB，剔重后在本轮禁止代理配置下实际只尝试前两个 locale；不得修改旧源码使其表现同 v3。逐调用记录实际 lang/country，不能把英文回退填充中文/中国市场覆盖。同样不帮旧引擎补正文/评论、修错引文或强行拉满九源。
7. **可恢复记录**：原始公有请求/响应、开始/结束计量、run/step/DB snapshots、lock owner/child、exit/中断、确认 actor 全部留存。断网无 usage 的请求记 unknown，不填 0；模型自报总 token 与真实费用分开。无研究总耗时/费用/轮次硬上限，保留引擎每次调用自有安全限制。
8. **执行前、过程中、之后**：source/schema/deps/helper/配置摘要复核；arm 独占锁；旧 run 禁 serverAdvance，运行器不启动 cron。没有初始计划确认能力的旧1不伪造该批准；有计划的引擎只能确认固定目标/市场/source scope，不替模型扩大研究。

## 比较与盲审

公平结果需从新矩阵真实运行与独立原文核查得到。不能把旧 DeepSeek 数据同 gpt-6-luna 新例混为同条件对照。每 arm 记录开始结束日期、已使用资格和来源状态，承认实时网页/顺序执行仍是混杂因素；使用共同归档材料 replay 是另一类能力实验，不能假称全链路自主发现。

共同指标：有效独立事实、支持/反证/冲突保留、关键引用语义准确性、目标问题回答程度、中英文及地区适配、人工操作、实际耗时、token 和已知/未知费用。旧1没有结构化引用时做原文层面的对应核查，标 `unsupported`，不能把缺少 citation ID 判为零引用错误即通过。原生 PRD/Prompt 与新版研究报告分别标产物类型。

盲化只移除引擎映射，保留来源/日期/局限和真实输出；映射保存在隔离目录。工程 AI 核查、sytokens 模型复核、用户人工抽查各自记名。消费正面初次导入、迁移同工具/跨工具区分、背景教程不充用户证据、支付未知等必须逐项核对；不能仅统计更多 records 宣称质量提高。

## 命令（仅在根 review 后准备计划）

```powershell
node scripts/prepare-baseline-comparison-v07.mjs --prepare-plan --batch=fresh-comparison-YYYYMMDD-r1 --expected-current-source-sha256=<reviewed-src-sha256> --expected-current-lock-sha256=<reviewed-lock-sha256> --expected-access-profile-sha256=<sha256-of-JSON.stringify-ACCESS_PROFILE>
```

输出是 `comparison-plan.json`，明确 `runnable:false`、0 completed arms、0 network/DB writes。不建库、不外发、不 npm install、不触发研究；目录已存在会拒绝。本轮只运行了零网络测试，**尚未执行此 prepare 命令**。
