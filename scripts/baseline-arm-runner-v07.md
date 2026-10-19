# 固定 1008d3a 对照 runner：审阅后才启动

2026-10-04。当前交付是可执行旧 1/2 原入口的脚本及离线验证，不是已跑完的对照。没有运行 prepare-plan、prepare-arm 或 execute-arm；没有安装依赖、打开研究数据库或发送真实来源/模型请求。R5、R6、正在执行的引文 probe 均未操作。

## 实际缺口

| 项目 | 当前状态 |
| --- | --- |
| 固定旧源码与独立依赖身份 | 原 commit 受检文件逐一核对；548 个已安装 lock 条目对应；不是 npm ci 或 tarball 全认证 |
| 旧1/0.6独立 fresh runner | 已实现；原 create/advance/approval，无提示词/解析/停止逻辑回填 |
| 模型和来源 transport | 已接真实 DNS pin 实现；SDK/Google Play/v0.6 safeFetch 实际模块离线拦截通过；公网尚未测试 |
| 新版 fresh v3 arm | 独立 freeze/严格配置 delta/installer/seal/v3 执行 CLI 已实现并离线验证；尚未实际安装/prepare/实跑，R5/R6 不可替代 |
| Key/平台资格一致性 | 只定义合同；执行时重新检查 presence，真实资格按调用结果记录；presence 不算资格通过 |
| 十二 arm 真实研究、独立盲审 | 均未完成；尚不能形成公平效果结论 |
| 进程中断后的续跑 | 最小 runner 明确不自动恢复、不覆盖 fresh DB；需按真实退出/租约另行审阅恢复工具 |

## 文件和行为

- `baseline-arm-runner-v07.mjs`：分离离线准备与显式授权执行，固定四案例、engine 1/2、1008d3a、公共材料和同一访问合同，拒绝 R5/R6 batch、任意案例、engine 3、resume、key 参数。
- `baseline-arm-runner-v07.config.mjs` / `.worker.test.ts`：基线自有 Vitest、Prisma 客户端/迁移与原控制器。每一 arm 独立新库和子进程；不启动 Next server、cron 或 worker 服务。
- `baseline-public-fetch-v07.mjs`：只负责传输边界/计量，不决定研究结论。认证头、Tavily api_key、Stack Exchange key 不进入日志；公开请求字段及响应独立保存，认证请求不是逐字副本。
- `baseline-native-paths-v07.*`：真实固定 SDK/adapter/package 的离线测试；合成网络结果不写入研究库或报告。

准备时把 runner 及全部本地 helper 依赖复制到 arm 的 `harness/` 并逐文件 hash；旧源码和 node_modules 仍在独立 `baseline-1008d3a` 目录，通过固定 Git blob/关键依赖 hash 验证，没有复制或替换旧源码。执行前、每一步、执行后重新校验；版本身份与 helper 改变则拒绝。`envDir` 明确指向已校验无 `.env` 的基线目录，Vite cache 在隔离位置。

旧 SDK 4.104.0 默认使用 node-fetch，单改 global fetch 不够。runner 在 provider 首次加载前引入原 SDK 自带官方 `shims/web.mjs`，并检查原装 provider 生成 client 的模型、baseURL、fetch 身份。不改变 payload、SDK retry=2、原超时、JSON parser 或 prompt；官方 shim 和底层 DNS-pinned fetch 是披露的传输配置差别，不冒称线缆实现完全未改。

GitHub search 统一追加 `is:public`（已有 public 限定不重复），正文/评论前取得匿名 repo metadata，返回的 search 仓库亦逐个匿名核对；private/unknown 结果不保存或交给引擎。保留原 query 与实际 query 差异、所有新增资格检查物理请求。每跳仅允许公开 IPv4、实际 socket lookup 固定到已校验地址集；禁止模型 key 访问来源、通用 POST、cookie、签名 URL、host 覆盖或跨 host 认证重定向。

Firecrawl 是远程受托抓取：本机只能预检内层 URL/DNS 和返回 URL，不能固定服务端连接 IP 或证明全部重定向路径。跨源返回结果被拒绝；该边界不是端到端 DNS pin。每次请求/响应另有 8 MiB 安全限制，不能当研究总费用/轮次上限；共同安全限制必须在 v3 fresh runner 同样采用并披露。

旧1保留 20 搜索结果、6 入选来源、2 repo、14 tool calls 等默认上限；没有初始计划批准或同构引用/报告能力。仅设 `serverAdvance=false` 防未来调度接管，其他算法配置不改。原 PRD/Prompt 单独保留，结构化引用指标为 unsupported，不能以不存在的引用错误计零分。

旧0.6保留完整原 Planner/LangGraph/停止及重试行为；默认确认固定输入、双语无地理推断和九源范围。计划若仅改写目标/人群文本，runner 返回 `needs_operator_scope_review_not_native_failure`，不把范围检查冒充原引擎失败，也不自动篡改计划。改变市场、优先级、地域或来源则明确阻断，操作员不能用“同范围审阅”批准扩张。

### engine2 原生计划的显式同范围审阅

新增 `baseline-plan-review-v07.mjs`，仅允许已自然 exit 1、释放锁、owner/child 均退出、唯一固定案例 run、原 plan 未批准、无租约的范围检查点。只读检查 DB quick_check、前后 hash、metrics/run/plan/manifest/原进程记录，原始 Planner data 不被重写。默认 engine2；同一个入口显式 `--engine=3` 可审阅独立 v3，engine 亦绑定，不能跨引擎套用。

```text
node scripts/baseline-plan-review-v07.mjs --inspect-plan-review --batch=fresh-comparison-YYYYMMDD-rN --case=specific --expected-arm-sha256=<arm-sha>
```

root 阅读原始目标、原 plan 与固定案例后，只有确认“同一问题与人群的语义改写，无范围扩张”才记录审阅。审阅是工程操作员声明，不称为用户内容质量验收：

```text
node scripts/baseline-plan-review-v07.mjs --record-plan-review --approve-same-scope --batch=fresh-comparison-YYYYMMDD-rN --case=specific --expected-arm-sha256=<arm-sha> --expected-db-sha256=<closed-db-sha> --expected-run-sha256=<run-json-sha> --expected-plan-sha256=<native-plan-data-sha> --reason=<at-least-20-characters-of-actual-scope-review>
node scripts/baseline-arm-runner-v07.mjs --resume-reviewed-plan --execute-authorized --batch=fresh-comparison-YYYYMMDD-rN --case=specific --engine=2 --expected-arm-sha256=<arm-sha> --review=operator-reviews/review-<id>.json --expected-review-sha256=<review-file-sha>
```

记录审阅只写新的审计文件，零 DB 写/零网络。恢复是另一个显式授权命令，沿原 fresh arm/原 DB/原 plan 调用原生 approveResearchPlan；不迁移、不创建替代项目、不覆盖旧 execution。每次新 `resume-plan-...` 目录保留来源 execution/review SHA，审批前再次校验原 plan id/version/revision/data hash。若之后又产生改写的新计划，旧审阅不能继续授权。此工具不支持一般失败重试或任意中断恢复。

## 审阅后启动步骤

1. 先决定公平矩阵的 v3 源码/独立依赖冻结及共同访问合同。真实资格变化须共同记录；旧源码/依赖不得兼容升级。审阅 transport 范围变化及 Firecrawl 委托限制。
2. 依 `prepare-baseline-comparison-v07.md` 准备新 `fresh-comparison-YYYYMMDD-rN/comparison-plan.json`，提供实际 review 过的 current source、lock 和 `sha(JSON.stringify(ACCESS_PROFILE))`。此命令只建计划文件，不建库、联网或运行。
3. 取得 plan SHA，为一例一个旧 engine 离线冻结 runner。以下均为模板，不能把占位 hash 当成通过。

```text
node scripts/baseline-arm-runner-v07.mjs --prepare-arm --batch=fresh-comparison-YYYYMMDD-rN --case=specific --engine=2 --expected-plan-sha256=<reviewed-plan-file-sha256>
```

4. 审阅生成的 `arm-manifest.json`、冻结 helper、baseline/deps、公开授权和访问合同；取得 arm SHA。仅 root 确认后使用独立执行入口。它才读取现有 `.env.research-resume.local`/`.env`，凭证只经白名单子环境传入，不输出、不存正文或 hash。

```text
node scripts/baseline-arm-runner-v07.mjs --execute-arm --execute-authorized --batch=fresh-comparison-YYYYMMDD-rN --case=specific --engine=2 --expected-arm-sha256=<reviewed-arm-manifest-sha256>
```

5. 先完整审阅一个旧 arm 的真实 provenance、原生限制/访问失败、model path、引用和 actual output，再按同一合同启动其他 arm。不得从单 arm 成功推断十二组通过。每进程前台式逐步推进，无人为总轮次预算；工具/SDK 原生单次限制保留。

执行器使用独占 `.active-execution`，登记 owner/child PID；保存公开 calls、逐步 run/approval 记录、最后 native outputs、metrics、process-result 与释放锁。无 HTTP/usage 回执记 unknown，费用未知为 null。原生 research error 留在 run/step，harness error 只显示安全代码。进程突然终止时缺失终态如实缺失；不自动删锁或伪造失败完成。

## 本轮实际运行的离线验证

```text
node --test --experimental-test-isolation=none scripts/prepare-baseline-comparison-v07.test.mjs scripts/baseline-public-transport-v07.test.mjs scripts/baseline-public-fetch-v07.test.mjs scripts/baseline-arm-runner-v07.test.mjs
node prisma/backups/verification/bench-v07/baseline-1008d3a/node_modules/vitest/vitest.mjs run --config scripts/baseline-native-paths-v07.config.mjs
```

- 26 个 Node 测试通过；固定源码/依赖核对使用只读 git ls-tree。sandbox 初次阻止子进程（EPERM）不算通过；经本地子进程权限运行后全通过。
- 4 个实际旧模块离线测试通过：原 SDK 官方 shim 精确路由、原 Google Play package/adapter fetchImpl 被拒绝 DNS 拦截、原 v0.6 safeFetch 自带 dispatcher 无法绕过外层、基线前后身份不变。没有数据库导入或真实公网连接。
- 无执行授权 worker 在仅 OS 白名单环境中加载且 1 项安全跳过；不是研究成功。
- 真实 fresh DB 迁移/运行、有效来源权限、socket 公网成功、最终语义质量和公平三引擎效果仍未验收。不得将上述离线测试标为真实采集或人工验收。

后续脚本回归（含范围 inspect、独立配置变换、installer/seal、v3 CLI、真实本机 preload smoke）52 项、旧模块 4 项和当前 v3 模块 3 项离线验证通过；无实际 plan-review、freeze、prepare、安装或实跑。新的 terminal finally 保留原失败并独立捕获 getRun/verify/持久化失败。fresh v3 的独立配置合同、真实安装门槛与命令见 [v3 runtime 操作记录](comparison-v3-runtime-v07.md)。
