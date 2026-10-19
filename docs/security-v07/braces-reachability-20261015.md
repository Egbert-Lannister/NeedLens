# braces 残余漏洞：官方状态与实际可达性（2026-10-15，只读）

结论：**目前没有可直接采用的官方兼容修复。当前 Need2Code 配置没有把研究内容或用户输入传到受影响 glob 入口，但漏洞包仍在开发依赖树中；这不是零风险或安全验收通过。** 没有修改根 package/lock/node_modules、源码、R2/R3 seal 或研究数据，没有安装／求解依赖。

## 官方状态和原始查询

在 `2026-10-15T13:12:14Z–13:12:20Z` 重新执行 9 个固定公开 URL 的无认证只读请求，全部 HTTP 200。原始 response、header、正文 SHA 及环境记录位于 `prisma/backups/verification/braces-readonly-20261015/`；`query-environment.json` 记录 Node `v24.15.0`、系统环境键名、固定目的地、无授权头、禁止跳转、0 自动重试。没有 npm 配置、模型 Key 或源站凭证读取。第一次在发请求之前因 Windows 自动添加系统环境键被断言拒绝；仅打印键名核对后明确接受系统字段，未输出值。

| 官方证据 | 实际结果 |
| --- | --- |
| [GitHub advisory](https://github.com/advisories/GHSA-vfj7-8cjw-p6xm)／其 API 原始回执 | `<=3.0.3` 受影响；`first_patched_version:null`；未撤回；最近更新 `2026-10-02T22:36:34Z` |
| [npm braces latest](https://registry.npmjs.org/braces/latest) | 仍为 `3.0.3`，没有已发布替换版本 |
| [npm micromatch latest](https://registry.npmjs.org/micromatch/latest) | `4.0.8`，依赖 `braces:^3.0.3` |
| [npm fast-glob latest](https://registry.npmjs.org/fast-glob/latest) | `3.3.3`，仍依赖 `micromatch:^4.0.8`；升级此补丁不会消除 braces |
| [上游 issue #70](https://github.com/micromatch/braces/issues/70) | open，最近更新 `2026-10-05T13:47:05Z`；维护者反对其风险描述，但没有发布修复或使 advisory 撤回 |
| [Next canary plugin manifest](https://raw.githubusercontent.com/vercel/next.js/canary/packages/eslint-plugin-next/package.json) | `16.5.0-canary.13` 仍依赖 `fast-glob:3.3.1`；不应为该告警盲目大版本升级 |

上游 master 的版本或意见不等于可安装修复；以实际 npm 发布和 advisory 状态区分。此前 R3 完整在线 audit 的 exit 1 与 5 个 high 节点仍有效。

## 本项目的入口，而非泛化的“网络漏洞”

R3 精确锁中的唯一入边为：

`eslint-config-next → @next/eslint-plugin-next@15.5.28 → fast-glob@3.3.1 → micromatch@4.0.8 → braces@3.0.3`

这些节点全部 dev-only。源码搜索没有业务侧直接调用这三个 glob 包；R3 生产构建的 NFT 检查也未包含该链。这限定当前部署可达面，但不消除开发／CI 工具风险。

实际源代码链：

- [get-root-dirs 官方源码](https://raw.githubusercontent.com/vercel/next.js/v15.5.28/packages/eslint-plugin-next/src/utils/get-root-dirs.ts)：只有 `context.settings.next.rootDir` 是 string 或数组时才调用 fast-glob；不设置时直接返回 `context.cwd`。
- 本地安装文件 `@next/eslint-plugin-next/dist/utils/get-root-dirs.js:15` 调 `globSync`；`:24–32` 是上述分支。
- `@next/eslint-plugin-next/dist/rules/no-html-link-for-pages.js:159` 调该 helper。仅关闭其它规则无帮助；关闭此规则也不会从插件包的依赖图移除漏洞包。
- `fast-glob/out/managers/tasks.js:25–26` 的 brace expansion 分支进入 `utils/pattern.js:137`，调用 `micromatch.braces(...,{expand:true})`；当前 Next 调用没有传递 maxLength／maxDepth 限制。
- `braces/lib/parse.js:37` 限制字符长度，而 `compile.js:50` 和 `expand.js:103` 仍有递归树遍历。没有在本机执行恶意深嵌套／崩溃载荷。

`2026-10-15T13:14:02.829Z` 的离线诊断真实加载 R3 自己的 ESLint 配置，针对 `src/app/page.tsx` 得到 `no-html-link-for-pages` 启用（severity 2）且 `settings.next.rootDir` 不存在。随后用原始 `getRootDirs` 字节在 VM 执行，但 fast-glob 替换为不做任何文件／网络操作的 stub：缺省配置 0 调用、string 设置 1 调用、两项数组新增 2 调用。结果保存于 `reachability-result.json`。这证明入口分支，不是利用测试，更不是修改后的安全证明。

当前风险区分：

- **远程研究用户／导入材料**：未找到研究字段、网页正文或文件名进入此配置 glob 的数据流；不能把 advisory 的通用 Network 分数直接说成本应用存在已证实远程入口。
- **本地仓库／CI 配置**：若之后把不可信项目配置、模板或外部参数转成 `settings.next.rootDir`，会打开受影响入口，可能中止 lint／build 进程。恶意仓库本身已能执行其 JavaScript ESLint 配置，这是更宽的信任边界，并不让依赖告警自动失效。
- **纯目录名／研究文本**：当前默认 `context.cwd` 不经过 glob 展开；不能仅凭字符串里有大括号推断这个入口已可达。其他代码将来直接调用 glob 时必须重审。

## 最小处理候选（本次未实施）

1. **立即可做的低影响缓解**：保持 `settings.next.rootDir` 未设置，不从不可信材料生成 lint 配置／glob；把该配置约束和上述默认分支测试做成离线回归。未来若确需 monorepo rootDir，先限制为可信、有限长度的字面目录或明确拒绝 glob，而不是直接接收外部表达式。仍保留 unresolved advisory；这不是修复。
2. **若必须实际消除这条依赖链**：另建经审阅的插件候选（不改封存 R3），保留 Next 全部规则，只将该 helper 改为缺省 cwd／受约束字面目录解析并明确拒绝 glob，同时从该插件 fork 的 manifest 删除 fast-glob。当前项目未配置 rootDir，预期正常行为不变；但 monorepo glob 功能将受限，必须显式记录。需要唯一 fork 版本、来源与完整性锁、许可证保留、完整规则／lint／build／audit 对照，不能冒充官方 15.5.28。这是需要维护的定制补丁方案，不是现成官方兼容升级。
3. **不采用**：降级 eslint-config-next、移除全部 Next lint 规则、只关闭单规则后宣称审计清零、改 advisory 严重度／忽略告警、强推 Next 16，或把未发布 master 当已修复版本。直接 fork braces 加深度限制同样需要完整语义和资源边界审查，影响面比收窄唯一插件入口更大，当前不优先。

建议先保留当前已证实的受限输入边界与开放风险记录，等待官方修复；如产品要求开发依赖也必须零告警，应单独批准并验证第 2 项候选，不在运行中的根依赖树热补丁。此文没有授予或执行该变更。
