# 合成实验结果的独立全产物复核

协议为 `synthetic-experiment-full-semantic-v1`。此入口仅用于已登记的一条明确虚构的稀缺证据案例实验观察及其原公开材料/研究结果。它不是新鲜三引擎对照、真实参与者研究或产品验收。旧 current/fresh 验证工具保持不变；不把私有材料伪装成公开 URL、正文类型或来源。

当前实现仅作离线工程验证。**没有真实 prepare、读取实际模型密钥、联网或修改业务/研究库。** 主代理必须先审阅代码，再核实实验自然终态、确定来源与授权哈希，才可分别准备和执行。

## 来源门禁

来源注册文件精确包含：`schemaVersion:1`、`kind:synthetic_completed_full_review_source_v1`、`batch`、`execution`、`manifestSha256`、`authorizationPath`、`authorizationSha256`、`packetSha256`、`executionTreeSha256`、`databaseSha256`。不接受“最新”“任意终态”或仅进程退出的推断。

1. 调用既有 `verifyExperiment`，复核自然完成的 fresh-v3 sparse 原父代、原公开资料证明、固定来源/runtime/依赖与脚本闭包、合成输入和授权绑定。只接受该专用实验 lineage，不能退回公开案例授权。
2. 复核该实验 execution 自然 exit 0、signal null、没有 spawnFailure；执行器/CLI/worker 归属与三者退出；没有 active lock；completed 新 revision 与原 snapshot/计划范围一致。
3. 保留并校验当前每个 started/request/finished/raw 的配对、请求与响应 hash、固定模型和时间范围。started 无 finished 直接拒绝，不自动重试未知历史。网络围栏 receipt 必须无拒绝、恰有一个批准 Vitest 子进程以及每个已记录模型请求的精确入口记录。网络 receipt 是派发前工程记录，不是平台真实性或语义成功证明。
4. 复核 phase-2 完成门禁、技术失败受限结论、原历史保留记录、合成结论审计和正式结果 ID/卡片版本。原 run、blind packet、report 必须一致；全执行目录、授权和数据库文件哈希绑定。
5. 当前复制库只读检查：单一预期 owner/project/run、无活动租约、已批准新 snapshot 与保存的计划/评估/产物一致，证据原文/metadata/ID/关联一致；结果仍为私有 self_report，付款/直接观察/独立验证为 false，卡片 v1/v2 和旧历史保留。数据库无链接、无 sidecar、rollback 格式，检查前后 hash 不变。不运行迁移。

仅 `assertSyntheticEvidence` 完整匹配的那一个 result/experiment/version/text/标题/语言/假设可保留 private 例外。第二条私有、真实访谈、问卷、附件或验证标记升级均拒绝。其余材料沿既有公开来源限制检查。授权文件必须固定材料、父代、实验 manifest、同一 gateway/model 与原重试范围；用户授权信息不能由模型自行生成。

## 全产物与部分复核的区别

新的 v3-only 纯适配器原样保留计划、评估、全部 artifacts（包括 AI 附录），以及原文、引用 ID、精确引文和 audit spans。它刻意不用 `nativePacket` 的公开材料分支：合成材料的 `manual`、`experiment:` URL、`private:true` 和虚构身份全部保留。

仅在调用既有纯分片函数时使用其固定协议判别值；该投影在 metadata 明写 `pure byte slicing only`，并非实际 producer/public 证明/执行状态。最终请求、manifest、summary 全部使用新 synthetic 协议，固定 `fairThreeEngineComparison:false`。

每个单元（不只包含合成原文的片段）都有合成身份声明：它不能证明真实支持或反对、需求、行为、采用或支付。原始段也单独携带该 provenance。模型应检查原输出是否误用，而不是把虚构观察当新的经验反证。

默认覆盖所有单元；显式选部分则保留 omitted 清单。完整字节进入分片不代表跨片综合、人工阅读、模型身份认证或产品验收；摘要始终 `qualityAcceptance:false`、`humanReview:not_performed`、`crossUnitSynthesis:not_performed`、不回写报告。

## 执行边界

```text
node scripts/synthetic-full-semantic-v07.mjs --inspect --source-registration=<reviewed-source.json> --expected-registration-sha=<64hex>
node scripts/synthetic-full-semantic-v07.mjs --prepare --batch=synthetic-full-semantic-<new-id> --source-registration=<reviewed-source.json> --expected-registration-sha=<64hex>
node scripts/synthetic-full-semantic-v07.mjs --check --batch=synthetic-full-semantic-<new-id> --expected-review-sha=<prepared-manifest-sha>
node scripts/synthetic-full-semantic-v07.mjs --run --execute-authorized --batch=synthetic-full-semantic-<new-id> --expected-review-sha=<prepared-manifest-sha>
```

这些仅是模板，不构成新的执行授权。`--resume` 替换 `--run`，仍需显式批准；未知在途 review attempt 不自行重发。prepare/check 不读凭证、不联网；run 在来源/依赖/请求重核后才读取既有 gateway 专用凭证。只复用已审查 `executeUnit` 的三个追加式尝试槽和有界传输重试；显式权限/模型/策略错误停止后续单元。已成功单元重放不重新收费；缺 usage 或价格为未知，不当作零费用。

## 离线验证

```text
node --test --experimental-test-isolation=none scripts/synthetic-full-semantic-v07.test.mjs
```

测试仅在 `n2c-synthetic-full-*` 临时目录创建明确合成文件及独立 SQLite，不使用真实研究副本。上游完整 fresh runtime/父代 verifier 在此套测试中由显式测试 seam 替代；其真实实现由实验 helper 自己的独立验收覆盖，本套测试不冒称再次验证了真实封存 runtime。CLI 没有替换 verifier 的参数。当前副本数据库门禁、精确材料、完整附录、私有例外、引用/span、文件漂移、授权、网络 receipt、追加式模型响应与重试均在本套测试中实际执行。模型响应为注入式 stub，仅测试工程协议，不产生正式研究结果。
