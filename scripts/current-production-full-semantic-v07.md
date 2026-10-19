# Current-production 全产物语义复核适配器

新增协议 `current-production-full-semantic-v1`；这是 **current-production 来源的独立复核**，不是 fresh 三引擎对照。`fairThreeEngineComparison:false` 固定写入请求 context、检查结果、准备 manifest 和最终摘要。旧 current/fresh 工具、冻结研究、原始报告与生产源码均不修改。

本轮仅新增入口及离线合成测试。**没有执行真实 prepare、run、联网或读取实际模型凭证。** R9/R10/R11 只有实际自然完成并经主代理检查后，才可另行给出具体来源和运行批准。

## 最小复用边界

1. 必须先调用原 `inspectReview`，复用正式 current 的固定四案例、批准范围、完成状态、snapshot/harness 指纹、原报告一致性、public-only 材料与原生引用闭合检查。只接受显式 `current-production-日期-rN` 和具体 blind packet 路径；prepare 另需 source manifest 和 blind packet 两个 SHA-256。
2. 补核自然 `exitCode:0 / signal:null`、无 spawnFailure、registered released owner/child 已退出、当前执行目录与时间界限。当前 execution 的每个 started 都必须有 request + finished；响应存在时验证原 raw 字节 hash。缺失 finished 直接失败，不能吞掉未明确结束的调用。
3. 只有上述 current 完成证明通过，才给 **纯函数** `nativePacket` 一个终态兼容投影：原始 `completed_pending_independent_semantic_review` → 纯内容适配器所需 `completed_pending_independent_review`。原 producer、原状态、投影状态及用途单独写在 `compatibilityProjection`；原始执行记录不变，**投影不是实际执行器状态**。
4. 复用 nativePacket 的全原生产物（包括 AI 附录）、structured IDs / 原文及 audit quote spans 校验；复用纯 `buildFreshReviewUnits` 的精确分片与 companion 原文上下文。输出立即使用新的 current 协议、current source pins/local identity 与重新计算的请求 hash，不把 current batch 改名为 fresh。
5. 复用 `executeUnit` 的追加式 3 个物理尝试槽、原始响应/用量账目，以及既定 transport retry、重复 JSON key 拒绝、显式模型/权限错误停止策略。未知 in-flight attempt 不自动重发；成功记录重放不重复收费请求。

原 owner/public/ancestor/resume 证明沿既有 inspector 与批准的固定 worker 约束，不在这里访问数据库重新构造。历史的未知调用不得假定成功；**不按时间或文本猜测每条材料关联哪个来源请求**。终态完整性也不等同于原文真实性、平台资格或语义正确。

## 命令

以下为模板，不含现有真实产物路径或授权，不能直接当作执行批准：

```text
node scripts/current-production-full-semantic-v07.mjs --inspect --source=<exact-current-blind-path> --allow-source-batch=<exact-current-production-batch> --expected-source-manifest-sha=<64hex> --expected-source-packet-sha=<64hex>
node scripts/current-production-full-semantic-v07.mjs --prepare --batch=current-full-semantic-<new-id> --source=<exact-current-blind-path> --allow-source-batch=<exact-current-production-batch> --expected-source-manifest-sha=<64hex> --expected-source-packet-sha=<64hex>
node scripts/current-production-full-semantic-v07.mjs --check --batch=current-full-semantic-<new-id> --expected-review-sha=<prepared-manifest-sha>
node scripts/current-production-full-semantic-v07.mjs --run --execute-authorized --batch=current-full-semantic-<new-id> --expected-review-sha=<prepared-manifest-sha>
```

恢复使用 `--resume` 替代 `--run`，仍需显式授权与 review manifest pin。默认准备所有单元；可在 prepare 显式 `--units=review-0001,...`，必须保存所选及未选清单，不能把局部复核当全覆盖。目标目录必须全新；不得覆写部分准备目录。

凭证只在授权 run/resume 完成来源/依赖/请求重核后读取，模型固定为已授权 `sytokens.cn/v1` 的 `gpt-6-luna`。不发源码、密钥正文、私有导入、访谈或问卷，不执行生成代码，不联系外部人员。

准备 manifest 绑定实际相对导入闭包，包括复用 runner、contract、decoder 和 retry transport。发送前后复核源文件、manifest、request 与依赖 pins；不依赖“同名脚本未变”的假设。全产物摘要 JSON 追加保存；原报告不回写。

## 验收解释与限制

- 全附录字节都进入分片，但每次模型只看到局部单元和其 companion 上下文；不宣称跨片综合、完整人类阅读、模型身份独立认证或产品验收。
- 引用 span 的机械精确性不保证解释正确；模型覆盖申明是 self-report。原生内部 policy/cache fingerprint 的全面验证不是此适配器新增能力。
- 精确 source pins 和 hash 证明文件未变，不证明平台内容本身真实。当前 lineage 与 fresh 公平对照不得合并成一个排名。
- 费用未知；缺 usage 的尝试不是零费用。exit 0 也只是所有所选模型单元通过，仍不是人工或全产品验收。

离线测试：

```text
node --test --experimental-test-isolation=none scripts/current-production-full-semantic-v07.test.mjs
```

测试仅创建 `n2c-current-full-synthetic-*` 临时目录、显式合成 source/terminal/raw 记录和注入式模拟响应，不包含真实研究结果。清理前验证临时目录范围；不调用模型或源站，不读写业务数据库。

## 独立工程复核记录

2026-10-05 UTC：实现者离线测试 9/9 通过，`node --check` 通过。主代理随后完整阅读 adapter、测试、本文及复用的 current inspector/sourceData、nativePacket 边界，并独立运行同一测试：session `3265` 自然 exit 0，9/9 通过，约 20.8 秒。未发现阻断；显式状态兼容投影、当前执行请求成对检查、输入 pins 及附录引用跨度检查符合预期。

此记录仅为代码与隔离合成测试的工程复核，不是模型内容或人工研究验收。记录时尚无已核准自然完成的 R9/R10/R11 父代；没有执行真实 prepare/run 或外发。源码及测试保持停编，后续真实使用仍需具体自然终态与哈希绑定。
