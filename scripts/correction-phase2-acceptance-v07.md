# v0.7 纠错新 revision / quote-fidelity 验收工具 v2

日期：2026-10-04。分类：工程验收工具与离线协议测试，**不是人工内容验收，也不是四个真实案例已完成的证明**。

本工具独立于 `correction-revision-acceptance-v07.*`，不修改旧 harness 或冻结快照。脚本为 `correction-phase2-acceptance-v07.mjs`，真实 worker 使用独立 `N2C_CORRECTION_V2_*` 环境名称。

## 父代登记：不再假定所有案例都来自 R5

每个纠错批次只接一个案例、一个已自然完成的父代。operator 必须先只读核对并登记以下 JSON，再用文件 SHA256 固定它；没有 `latest`、从失败状态自动补全或默认挑选某批次的路径。

```json
{
  "schemaVersion": 1,
  "caseId": "consumer",
  "batch": "<真实父批次，current-production-YYYYMMDD-rN>",
  "execution": "<已自然完成的 execution 目录名>",
  "sourceSha256": "<父 manifest 的已核对源码 hash>",
  "manifestSha256": "<父 manifest.json 文件 hash>",
  "databaseSha256": "<已关闭父 research.db 文件 hash>",
  "executionTreeSha256": "<父 execution 全目录 treeDigest>",
  "baseRevision": 1,
  "baseSnapshotId": "<该 revision 已确认的真实 snapshot ID>"
}
```

这是字段示例，尖括号不是可用值，`baseRevision` 也必须按实际记录填写。支持 `consumer / developer / specific / sparse`；**未登记任何当前 R5/R6/R7 案例为成功父代**。

prepare 仍验证以下内容，而且在新目的目录创建/数据库复制之前验证父代：

- 父批次的源码、配置、迁移、安装依赖、旧 harness hash 均保持原有固定值。
- 自然终态报告通过 `inspectReview` 的固定公开案例检查；run 为 engine 3、foreground、`completed`，具有已批准且有产物的 snapshot。
- 只有合成验收 owner、一个固定案例 project/run；不含私有导入、问卷、跨项目 memory 或数据库中的模型/来源凭证。
- 无活跃执行锁，记录的父执行器和 child 已结束；数据库没有 WAL/SHM/journal、不是链接别名或硬链接，且为已关闭 rollback 格式。
- sealed run、DB revision、snapshot、plan、原文与身份相符，父 manifest/源码/DB/execution tree 的 hash 和登记逐项相符。
- prepare 前后父 arm 完整树不变；继续运行前后重新核验父代，不可把正在运行、失败、暂停或等待确认的父代冒充 completed。

## 使用边界

准备与执行分离。由 root/operator 在父代确实完成、原文纠错意见明确、且目标源码稳定后运行；本轮编写/离线测试未执行以下真实操作。

```text
node scripts/correction-phase2-acceptance-v07.mjs --prepare-correction --prepare-authorized --batch=<新独立批次> --case=<四例之一> --parent-contract=<已核对登记文件> --expected-parent-contract-sha256=<登记文件hash> --correction-file=<原文核对后的纠错文件> --expected-correction-sha256=<纠错文件hash> --source-sha256=<当前已审查目标源码hash>
node scripts/correction-phase2-acceptance-v07.mjs --run --execute-authorized --batch=<已准备的新批次>
node scripts/correction-phase2-acceptance-v07.mjs --resume --execute-authorized --batch=<同一已准备批次>
```

纠错文件沿用旧严格 schema 和 `engineering_ai_review_not_user_testimony` 来源说明，必须定位父 snapshot、具体证据和已批准假设。执行采用正式 insights 的 draft/apply、重复 apply 幂等验证，再用正式 `advance` 推进。只是测试 operator 保存报告，不等于用户内容认可。

目标源码必须含 `currentQuoteFidelity`、`fidelityBinding` 和 `effectiveQuoteReview`，并保存实际 policy 字符串及相关源码文件 hash；不把只存在 phase-one 审核的源码冒充 phase2。

仍只允许 source-only 升级：schema/migrations、package/lock、tsconfig 等必须与已登记父代相同，安装依赖也必须保持其固定值。遇到依赖或数据库迁移变化应单独核对并建立明确迁移契约，**不删掉 hash 门禁来强行通过**。旧数据库和结论不回写。

## 新增 phase2 验收

worker 从新 revision 的真实 claim rows、原文、计划与纠错上下文，调用冻结生产源码的 `semanticReviewUnits / currentQuoteFidelity / fidelityBinding / effectiveQuoteReview`，没有创建或篡改审核结果。

每个引用单位记录 claim ID、citation index、原始证据 ID、hypothesis/语言/地域、exact quote hash、phase-one role、phase2 有效 role、完整 binding 和当前审核结果：

- policy、semantic fingerprint、phase-one 输出 hash、exact quote hash 均必须匹配。
- 旧缺失/过期/损坏审核保持 pending，不因复制 revision 而通过。
- 同一原文的另一条通过引文不能替代当前引文；同一 evidence 的支持/反对角色分别核对。
- applicability 将 phase-one support 降为 context 时，最终引用只能使用有效 context 权限。
- rejected/uncertain 是终态审核记录，不必无限重试，但不能授权最终引用。
- 2026-10-04 18:30 更新：使用冻结生产 `currentQuoteFidelityFailure` 和显式 run/revision 识别 `check_failed`，另按 claim、原文、phase1、策略、批次及两个实际失败响应摘要独立核对。技术失败单独计数，不属于 passed/rejected/uncertain，不再误算永久 pending，也不提供事实或背景引用权限。存在技术失败时，受影响假设必须 insufficient，总体机会 uncertain、充分度不得 sufficient，才能作为受限报告继续；这不是语义验收通过。
- 结论确认前以及自然 completed 后，要求 pending 引文为 0、最终引用无未授权项、所有支持/反对 evidence role 均有对应已通过原文引用。
- 当前有效、内容绑定完全一致的审核允许随新 ID 复用；不要求每条都重复付费调用，审计不会把缓存命中称为新增模型复核。

产物新增 `phase2-after-revision-creation.json`、`checkpoints/phase2-before-approval-*.json`、`phase2-final-audit.json`。按当前 dirtyHypothesisIds、接受新门禁的全部假设和真实模型请求中出现的已登记假设分别记录范围；明确标识超出原纠错 dirty 范围但未扩张已授权研究计划的重评。compact evaluator 的 hN 按真实已批准问题与次序还原，不把短句柄 `h1` 当成真实 ID `h1`。

门禁仍只是结构/来源绑定验证。被模型认可的语义仍可能错；完成后必须独立复核原文解释、决定性反证、市场与人群适用性。指标保留 `qualityAcceptance:false`、`humanReview:not_performed`。

## 离线结果

- `node --test --test-isolation=none scripts/correction-phase2-acceptance-v07.test.mjs`：9/9。
- `node node_modules/vitest/vitest.mjs run --config scripts/correction-phase2-acceptance-v07.offline.config.ts`：8/8。
- `N2C_CORRECTION_V2_AUTHORIZED=0` 加载真实 worker config：成功加载、1 个真实测试明确 skipped，**不计实际验收通过**。
- `node --check scripts/correction-phase2-acceptance-v07.mjs`：通过。
- 应用 `tsc --noEmit --incremental false`：通过；项目 tsconfig 不含 scripts，此项不冒充 worker 的完整类型检查。

默认子进程启动受沙箱 `EPERM` 影响。Node 合成测试使用不另起文件进程的模式运行；Vitest 仅对上述离线/明确关闭授权的加载检查申请本地子进程权限。没有真实模型/平台请求，没有真实父代克隆或活库写入。

技术失败兼容补验（2026-10-04 18:30 UTC）：Node 合同测试增至 **13/13**、生产 failure recorder 的离线 Vitest 重放增至 **9/9**，作者与独立工程 AI 复跑通过。新增绑定／拒绝引用／受限结论测试，没有新增真实纠错运行。真实 worker 配置显式 `envDir: false`，仅接受执行器注入的白名单环境，不隐式合并根 `.env`。当前源码仍单独冻结；这些 helper 修改不回写任何已经封存的研究批次。
