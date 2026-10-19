# 原生修订结果的独立内容复核接口

日期：2026-10-15。状态：实现与离线工程测试；**未实际准备研究动作或复核批次，未读密钥、未外发、未运行真实模型。** 原生产代码和已封存执行记录均未修改。

## 复用与边界

新增 `research-revision-result-{contract,reader,review}-v07.mjs`，通过显式内部协议 `sealed-revision-action-semantic-review-v1` 调用既有 `research-result-semantic-review-v07.mjs`。没有复制另一套网关执行器、重试器或响应解析器。

旧 `research-result-reader-v07.mjs` 不变。旧 CLI 仍只接受公开的 `acceptance-runtime` / `same-material` 注册，不接受修订动作、私有材料或新协议 manifest。未传内部协议时，原公开材料的请求正文、分区及覆盖结果保持原规则；既有 51 项回归通过。

新 reader 只读调用正式 `inspectRevisionClone(..., {allowAdvanced:true})` 与 `inspectRevisionTerminal`。仅接收真实终态 `completed_pending_independent_review`，还要求已经确认的新快照、关闭进程、原始授权、`outcome.binding`、数据库导出和完整产物一致。暂停等待确认、受限尚无完成产物、失败或未知执行不作为完成研究复核。

执行前、每次物理请求及有限重试的边界复核源文件哈希、原 DB 字节、相关授权/结果/快照 pins、无活动动作锁、无 DB sidecar、所选执行仍是最新执行。复核本身不领取或冒用动作 worker 锁。未知在途请求保留复核锁，不能自动重复外发。仍使用既有最多三个物理请求槽，不增加外层重试。

## 唯一非公开材料例外

仅允许原 `experiment-result-contract-v07.mjs` 登记的 sparse 案例单条精确合成工程结果；复用它的输入、授权和 evidence 绑定校验。禁止第二条私有材料、改写原文、换 result/experiment ID、添加未登记 metadata、改变观察类型、支付状态、地域或原限制。纠错动作不获得任何私有材料例外。

原 evidence 继续保留 `metadata.private=true`。每个相应原文 passage 显式携带 `private=true`、`synthetic=true`、`resultKind=self_report`、`realParticipant=false`、`paymentVerified=false`、原 provenance 标记和完整已登记 metadata；不只依赖原文中的“合成”字样。授权文本和本机路径不加入模型请求正文。

独立审查发现并关闭了顶层字段外发漏洞：合成材料曾能附加 `author` 并被通用原文分片带入请求。现在这条例外只接受正式 `submitExperimentResult` / `readEvidence` 生成的精确字段集合，拒绝额外作者、发表日期、翻译、描述等字段，不静默剥除；同时校验原生 ID、ISO 采集时间，以及重算 `contentHash` / `independentKey`。公开路径没有放宽。

正式分析后可能新增 `metadata.researchAnalysisV1`。此处仅接受原生账本的精确结构、协议、枚举、非负安全整数计数、唯一键和已批准假设／语言；这个没有已验证地域的合成材料不得登记地域。`sourceDigest` 与 `planDigest` 完整重算。完整分析 input key 还绑定所有者、修订号、原文块和当前纠错上下文：这些由已核验的原生终态／数据库闭包负责，本纯外发合同只检查既定前缀、64 位十六进制和唯一性，**不猜测缺失的纠错上下文为空、不宣称独立重算了完整 input key**。账本原样保留并携带 `analysisBookkeepingOnly=true`；候选计数和登记完成均不产生事实、语义通过或新增人群／市场权限。

## 全文与产物覆盖

- 原报告按原精确文字分区，保留规范结论、扣留候选、旧 AI 解释与技术失败账本的区分；未知插入段与尾文仍按规范正文审查。
- 全部原文仍进入 census，分区、引用锚点、完整字符覆盖和单请求尺寸限制不放宽、不截断。
- 新 packet 原样保留确认快照的完整 `artifacts`。`report` 由既有报告覆盖；其余所有嵌套 JSON 叶字段（包括 PRD、Prompt、任务清单及新增字段、空数组/对象、布尔值）分别生成 `normative_artifact` passage。已有引用关联其原文；没有登记引用的部分不捏造来源关联。
- 产物字段各自记录原值哈希、字符数、切片位置与单元 ID，不拼入或修改原报告。只有 report、没有其他产物时明确 `not_applicable`。
- 复核提示明确：实验功能不是已验证 MVP；合成自述不是实测行为、真实参与者或支付。工程覆盖完整不等于语义正确。

## 离线验证与后续入口

```powershell
node --require ./scripts/xhs-offline-no-env-v07.cjs --test --test-isolation=none scripts/research-result-semantic-review-v07.test.mjs scripts/research-result-semantic-contract-v07.test.mjs scripts/research-revision-result-v07.test.mjs
```

新增测试使用合成文件和注入的只读 inspector；不冒称它们完成了真实 SQLite 终态验收。正式 action/runtime 的真实 SQLite 与配置验证由对应原生动作测试提供。新 reader 与实际自然完成包的兼容验证仍待真实终态产生后只读执行。

新增 `research-revision-result-analysis-v07.test.ts` 的 18 项纯离线测试直接调用正式 `evidenceIdentity`、`readEvidence`、`selectAnalysisBatch`、`registerAnalysis`，经过 JSON 持久化形态后再送入分片合同。没有手造分析登记，也没有调用模型或真实数据库；覆盖有／无候选登记、额外自由字段、跨假设／市场、派生哈希错配、重复键和计数矛盾。配置为 `research-revision-result-analysis-v07.config.mts`，关闭 dotenv；此配置仅用于测试，不是新的研究执行器。

新 CLI `research-revision-result-review-v07.mjs` 沿用 `--inspect / --prepare / --check / --run / --resume` 参数。注册必须显式包含 `kind=revision-action`、固定案例、批次、执行及 manifest/process/terminal SHA。真实外发前必须完成作者之外的审查、全量离线回归与真实封存包 `--inspect`。`--run` / `--resume` 额外要求 `--execute-authorized`，此前步骤不读密钥。

部分单元可显式选择，但遗漏列表必须保留。即使所有选中单元结构合法，汇总仍是 `partial_reviews_completed_not_quality_acceptance`；`needs_revision` / `uncertain` 原样保留，不写回原报告，不替代用户抽查、跨单元综合或整个 v0.7 的验收。
