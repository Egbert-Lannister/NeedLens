# 可版本化验收运行层 v1

状态：**准备、环境隔离、fresh 执行及自然关闭终态入口已实现；最新离线测试、实际 Prisma 无连接及 Vitest 配置/worker 收集 canary 为 32/32，通过不代表真实四例或语义验收已通过。新 runtime 暂不实现 resume，不会从错误分类推导重试权限。** 本模块开发与测试未启动模型、读取真实密钥或写入真实研究数据库。根协调者先前启动的 r1 准备已自然失败；r2 准备成功后四例均在配置加载阶段自然失败，均无研究调用/数据库。原失败结果与锁保留，不补造可恢复终态；使用新的 r3 批次。

## 为什么需要新的运行层

旧 fresh harness 的环境白名单没有包含知乎官方 API 字段，但已安装生成式 Prisma 客户端仍可能读取根目录 `.env`。显式设置 datasource URL 不会自动关闭 dotenv 读取。因此，不能由旧白名单反推“旧研究未用知乎官方接口”，也不能把修好的新 manifest 补签到旧研究。

此外，旧 transport helper 会把非 2xx 响应改写为通用错误，丢失服务方错误码与 `Retry-After`。这属于验收运行边界，不是正式 Planner/Evaluator 的判断逻辑。

## 不改变旧合同

- 新 kind：`versioned_current_production_acceptance_runtime_v1`，runtimeVersion 为 `1`。
- 新批次名前缀：`acceptance-runtime-`，固定消费产品、开发者工具、工具迁移、稀缺证据四例；题目、所有者、双市场范围及原审批约束保持原样。
- 六个已封存共享 helper 和旧 worker 不修改。每批准备时复制完整登记闭包，实际入口指向这份冻结 config/worker，不再依赖之后修改的根脚本。
- 新配置文件明确使用 `research-acceptance-runtime-v07.config.mts`，使 Vite 以 ESM 加载包含顶层 await 的原 helper。旧 `.ts` 配置被项目的 CommonJS 默认规则打包而导致的启动失败保留在 r2，修复不修改旧批次。
- 旧 worker 字节不变。新 config 仅重定向两条明确 import 边：运行身份/完整性 helper，以及 transport helper。正式 controller、model、权限、来源选择和业务结论均不替换。
- 新 transport 原样保留 Response 的状态、正文、错误码、限流头、重试头和原始 transport error；不自行重试或修改研究模型输出。

## 显式登记配置

准备阶段不读凭证。源登记只允许字段名、固定 endpoint、操作员声明的公开 API 资格，不能保存凭证值。示例（不是可用性证明）：

```json
{
  "kind": "explicit_public_source_configuration_v1",
  "searchProvider": "tavily",
  "scrapeProvider": "auto",
  "services": [
    {
      "id": "tavily",
      "credentialRef": "TAVILY_API_KEY",
      "endpoint": "https://api.tavily.com",
      "qualification": "operator_declared_public_api_access_not_network_verified"
    },
    {
      "id": "zhihu",
      "credentialRef": "ZHIHU_ACCESS_SECRET",
      "endpoint": "https://developer.zhihu.com",
      "qualification": "operator_declared_public_api_access_not_network_verified"
    }
  ]
}
```

可登记 Tavily、Firecrawl、GitHub、Stack Exchange、V2EX、知乎官方 API 和获批准的 Reddit API。知乎只选定一个凭证引用名，endpoint 固定为项目连接器使用的官方站点。Reddit 必须显式登记应用身份和资格，不接受“已登录”替代 API 批准。

不登记的平台仍可执行正式工具的免登录公开路径；不存在的 Cookie、浏览器服务、私有导入或人工访谈能力不能被补造。所有 Browser/Cookie、任意环境字段、私有 profile 和自定义 API host 均拒绝传入。

启动阶段的专用 reader 只从本地配置选择登记字段，返回选择结果，不把原 `.env` 整包赋给子进程。公开执行记录记录 presence/endpoint/声明，不保存值，也不将 presence 称为已访问成功。

## 参数与完整性

- 明确固定 `gpt-6-luna` / `https://sytokens.cn/v1`、单调用超时 300 秒、正式模型每请求最多两次自动重试、一个 worker、整次研究无固定上限、费用未知。
- 子进程不继承 Cookie、浏览器、代理、HOME/profile、NODE_OPTIONS、数据库或替代模型配置。最先加载已审 dotenv 禁读 preload；Vitest 使用 `envDir:false`。Prisma CLI 及 fork 子进程也继承同一预加载保护。
- 准备/独立 inspect 对实际 `node_modules` 文件内容做完整 pin，包含生成 Prisma 客户端、引擎/SDK/runner 入口。只有明确的 `.cache`、`.vite`、`.vite-temp` 可变缓存目录排除；这些不是可登记执行入口。
- 完整清单采用最多 6 路并发，每文件执行 before/hash/after；目录成员在扫描结束时再核对，最终文件键稳定排序。元数据仅作同时修改检测，绝不替代读取内容，也不跳过与上次相同的文件。阶段日志仅包含阶段、状态、文件/目录数量及耗时，不打印凭证或文件路径。
- harness import 使用 TypeScript AST 检查，未知 local/external/computed import 拒绝。冻结目录增加未登记文件也会失败。
- 每次进程首次进入做一次完整检查并缓存清单；模型边界只重验 manifest、package/lock/installed-lock、关键依赖与正式入口、全部冻结 harness 的精确 SHA，不重复逐文件扫描整个依赖树。
- `afterAll` 再做完整检查并写 `runtime-integrity.final.json`。下游只有同时取得自然终态和这份完整性收据，才能解释为本运行层完整结束；进程中断不能补造收据。
- 本地完整性 hook 的明确时限为 `2_147_000_000` 毫秒，避免沿用 120 秒的短 hook 超时误杀完整依赖扫描；这是本地校验边界，不改变模型单调用 300 秒或两次自动重试的设置。
- 这不是针对恶意文件系统写入者的沙箱，不声称对非关键文件在两次完整扫描之间保留元数据的篡改进行实时检测。需要更强并发敌对写入保证时，应另用独立只读安装/系统隔离，而不是把缓存校验宣传为防篡改容器。

## 单一版本化入口

`scripts/research-acceptance-runtime-v07.mjs` 提供：

- `prepareRuntime({ workspaceRoot, batch, registration, sourceSha256 })`：新目录、指定已审源码 SHA、无凭证/网络/DB；冻结并验证。
- `inspectRuntime(folder, { expectedManifestSha256 })`：只读完整检查。
- `readRuntimeCredentials(manifest)`：仅用于明确授权的启动阶段，选择登记字段；准备/inspect 不调用。
- `runtimeChildEnvironment(...)`：构造受限子进程环境和不含值的公开 presence。
- `launchDescriptor(...)`：返回冻结 config、实际依赖 runner 路径、env/cwd；**不 spawn**。
- `runFreshPreparedRuntime(checked, { caseId, executeAuthorized: true })`：每次明确启动固定四例之一，验证实际 launcher/harness 字节与冻结闭包一致，再排他 claim、登记父/子/worker 身份、启动原 worker。
- `inspectClosedRuntime(...)`：只读验证自然关闭、PID 及请求闭合、最终完整性收据和产物；返回 `versioned_acceptance_closed_terminal_v1`。`qualityAcceptance` 和 `humanAcceptance` 仍为 false。

CLI 使用同一个入口的 `--prepare`、`--inspect`、`--run`、`--terminal` 模式。`--run` 必须有 `--execute-authorized`、固定 `--case` 与准确 `--manifest-sha256`。可以调用已冻结入口并提供绝对 `--runtime` 目录；不能把旧命令或旧 manifest 当新协议使用。不存在 `--resume` 模式；后续恢复须通过统一协议及相同授权边界实现，不新增按个别失败原因或父代分叉的完整执行器。

## 执行和终态门禁

- fresh 要求空 arm；取得排他锁后、读取凭证及创建 execution 之前再次检查只存在本次锁。迟到竞争者只能归档自己未使用的锁，不得再次启动。
- owner、Vitest child、worker 分别登记；每次模型请求重新核对 worker 与锁归属及关键字节。未知在途请求、缺失自然关闭、仍活跃 worker、缺失最终全检均保留 claim，不自动再次发送。
- 明确证明从未产生 child 的配置失败可封存 `proven_not_started`。不能把无法证明未启动的状态归入此类。
- “completed” 标签本身不够：必须有非空且精确一致的报告/产物、Run/project/metrics/identity、已确认快照、计划/评估、全部十张研究表导出、准确请求数量及至少一个真实成功响应。
- `research.db` 必须真实存在，无 journal/WAL/SHM；以只读 SQLite 连接执行 `quick_check`，按固定表和 runId 读回并逐项匹配导出。Prisma 的 BOOLEAN false、DATETIME 与快照材料顺序按实际契约处理；不能用假 SQLite 头或缺失产物的合成标签冒充完成。
- 失败终态可以没有完成产物，错误分类区分超时、连接、schema、取消、配置/策略、无响应和未知。但分类不授予恢复或质量通过权限。

## 离线验收

2026-10-15 最新修订：32/32 通过，0 跳过。覆盖固定协议/四题、官方 source 登记、私有环境字段拒绝、原 env 不枚举继承、Reddit 资格、AST 闭包、唯一 import 路由、冻结 worker/入口、根 helper 后续改变不影响冻结副本、客户端代码改变失效、manifest 篡改、原 HTTP 控制面、执行内缓存/最终全检、并发清单确定性及内容/目录改变拒绝、阶段诊断、dotenv canary、完成产物/确认/DB/请求数匹配、延迟争锁、未知在途和仍活跃 worker 拒绝，以及实际 Vitest 配置加载/原 worker 动态收集。

两项独审发现先建立失败测试，再修复通过：缺产物的 completed 标签曾被接受；延迟竞争请求曾可能重复 launch。测试中的竞争顺序使用两个独立 claim 屏障，不依赖文件系统调度先后。普通沙箱全套为 30 通过、1 项实际子进程 canary 显式跳过；启用该 canary 并取得本地子进程权限后为 31/31。

随后真实 r2 启动暴露 ESM/CJS 配置边界缺口。新增实际已安装 Vitest 的 `list --config <冻结配置> --json` canary，先在 `.ts` 配置复现同样的顶层 await 错误，再用 `.mts` 配置收集到原 worker 的唯一正式测试。没有使用 `--filesOnly`、静态解析或替换 worker，也不执行研究测试；临时配置目录中无 arm、调用账本或研究数据库。该子进程用 preload 阻断网络及隐式 dotenv，加入后两个真实 canary 全开为 32/32；默认不允许子进程时为 30 通过、2 项明确跳过。

另只读核对已封存 R13 的十张研究表导出与实际 SQLite 全部一致；数据库 SHA 在检查前后相同。该检查仅用于验证新读回门禁能接受真实序列化形式，不补签旧 R13 为新 runtime，也不改变原研究或质量结论。

已安装 Prisma 实际子进程 canary 先在普通沙箱遇到 `spawnSync EPERM`，该次不计通过；明确限定本地子进程权限后重跑通过：仅构造和断开 client，未连接/创建任何数据库，没有读取真实 `.env`，显式合成知乎配置未变，Cookie/模型私密配置不存在。该检查没有网络请求。

这些结果只验证运行层工程边界，不等于新的四例已跑完、知乎接入已通过、模型结论已验收或 v0.7 完成。
