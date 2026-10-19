# Timeout-history 验收新入口（未验收草稿）

后续决策：用户已授权系统性统一整改。以下 timeout 专属入口保留作审计草稿，不再继续扩展或用于真实 prepare/run；实现方向由 `unified-recovery-20261015.md` 中的统一终态/证据合同取代。已有冻结 timeout 恢复 reader/历史不因此改写。

2026-10-15：因用户转向系统性根因分析，在安全文件边界停止开发。以下文件仅为离线候选，不能视为已完成入口或真实验收通过；没有真实 prepare/run、没有读取凭证或外发，也没有修改研究数据库。

- `scripts/fresh-matrix-timeout-semantic-review-v07.mjs`
- `scripts/fresh-matrix-timeout-semantic-runner-v07.mjs`
- `scripts/fresh-matrix-timeout-semantic-fixture-v07.mjs`
- `scripts/fresh-matrix-timeout-semantic-v07.test.mjs`
- `scripts/experiment-result-timeout-parent-v07.mjs`
- `scripts/experiment-result-timeout-parent-v07.test.mjs`
- `scripts/experiment-result-timeout-acceptance-v07.mjs`
- `scripts/experiment-result-timeout-acceptance-v07.worker.test.ts`
- `scripts/experiment-result-timeout-acceptance-v07.config.ts`

候选设计：语义入口只接受自然完成的 timeout-history，通过已封存新 terminal reader 校验历史，复用既有完整材料/产物分片、原文引用、public-only 来源证明、回执、最多三次物理调用和未知费用逻辑。新入口强制所有复核单元；不把模型复核或全量字节覆盖称为人工/整版验收。

实验父合同是独立 schema 5，固定 sparse/R2/engine 3 和 source/arm/root pins，显式保存 timeoutProof SHA、逐层祖先，并重新验证每次原生超时。继续要求自然完成、确认快照、完整来源/DB/runtime 一致性及逐份合成材料外发授权。原 schemas 1–4、原 runner、原网络 guard 及刚封存四个 timeout 恢复文件均未改。

已知状态：schema 5 的 9 项纯离线合同测试通过；已启动的新语义合成测试随后自然结束，3/3 通过（全部 provider 请求均为内存 stub，没有真实网络）。新实验 worker/config 的真实离线加载与隔离回归尚未执行，整体仍为未验收候选。不得跳过这些检查直接用于实际案例。

后续若继续，应先评估统一 RecoveryEnvelope/规范终态消费接口，避免按每种历史协议继续复制独立执行器和下游入口。
