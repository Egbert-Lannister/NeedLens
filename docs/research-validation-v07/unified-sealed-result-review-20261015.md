# 统一封存结果独立复核（2026-10-15）

这是独立复核工具，不是新的研究引擎，不修改原研究数据库、报告、确认快照或模型响应。仅接受四个已授权公开案例、固定 `sytokens.cn/v1` / `gpt-6-luna`；没有额外重试层。

## 入口与封存边界

- `scripts/research-result-reader-v07.mjs`：只读适配 `acceptance-runtime` 和 `same-material`。前者复用自然终态、进程归属、数据库／导出／快照检查；后者复用完整执行历史，并逐项绑定最终正式步骤、checkpoint、evaluation、gaps 和原报告。未完成、内容受阻、未知在途或仍持锁的生产者不进入完整复核。
- `scripts/research-result-semantic-contract-v07.mjs`：新版纯分片协议，区别正式结论、扣留候选和旧 AI 审核记录。精确重建当前 bound audit 区间；不明尾文保守按正文复核，不能被降为“无关元数据”。原文、完整报告及规范结论字段均有机器范围覆盖表；机器覆盖不代表模型理解正确。
- `scripts/research-result-semantic-review-v07.mjs`：统一 `inspect / prepare / check / run / resume`。复用既有输出验证器、`executeUnit` 和 `independentGatewayRequest`。每个单元最多使用既有三次物理调用槽位，仍遵循原限流／权限／Retry-After 规则。

新入口不修改仍在执行的旧 `current-agent-semantic-review-v07.mjs` 或 same-material 文件。新协议产物不与旧批次混用。

来源登记 JSON 必须包含且仅包含：

```json
{
  "kind": "acceptance-runtime 或 same-material",
  "batch": "实际封存批次名称",
  "caseId": "consumer / developer / specific / sparse 中之一",
  "execution": "实际自然结束的 execution 名称",
  "manifestSha256": "原 manifest.json 的 SHA-256",
  "terminalSha256": "原 terminal.json 的 SHA-256",
  "processSha256": "原 process-result.json 的 SHA-256"
}
```

示意用法（必须替换为真实已核验的登记文件和 SHA；不是可直接执行的授权）：

```text
node scripts/research-result-semantic-review-v07.mjs --inspect --source-registration=docs/.../completed-result.json
node scripts/research-result-semantic-review-v07.mjs --prepare --source-registration=docs/.../completed-result.json --batch=result-semantic-<new-name>
node scripts/research-result-semantic-review-v07.mjs --check --batch=result-semantic-<new-name> --manifest-sha256=<prepared-sha>
node scripts/research-result-semantic-review-v07.mjs --run --batch=result-semantic-<new-name> --manifest-sha256=<prepared-sha> --execute-authorized
```

`inspect / prepare / check` 不读取模型凭证、不联网。真实外发前须先完成独立工程审阅，并对实际封存包执行只读检查。仅 `run / resume` 在取得自身执行锁并重新核验输入后读取本机模型配置。没有研究重启、源 Cookie、私有材料或新服务授权。

## 覆盖与大小控制

规范结论按字段／假设／市场登记为原样片段，不能让所有长 rationale 和 market summary 在每个请求中无限重复。原文 census 依照已有假设 ID、语言分组，并附相应规范片段；该关联本身不是“已证实相关”的判断。无关联原文仍进入 census，无关联结论也单独复核。没有按支持／反对倾向筛材料，也没有全材料 × 全结论的无差别笛卡尔积。

报告全部字符（包括 statement audit 和旧 AI audit）均有范围与单元映射。扣留候选、审核解释及原文角色不同，不能将审核区里的错误候选当作正式结论，也不能因为扣留而删除其原稿或反证。每个请求有 96KB 安全边界，超过则明确拒绝而非截断。

## 账本与结果解释

调用账本必须双向闭合：请求字节、连续槽位、start、result、响应哈希、模型标识和单元身份对应；孤立 result／response／headers 不算调用，更不能复用为成功。单元 `result.json` 必须对应最后一个合法槽位。统计仅来自已核验账本。未知在途请求保留锁，不自动重放；普通 `resume` 仅复用明确闭合的既有槽位。

准备／首次／最终检查复验完整封存来源。物理调用边界精确重哈希实际 packet、request、源产物与脚本依赖，并检查生产者未重新激活及复核锁仍归本执行者；不在每个调用重复扫描整个安装依赖树。

输出始终区分 `needs_revision`、`uncertain`、技术失败与局部模型通过；保留未选单元，明确没有跨单元语义综合、没有人工验收，也不表示整个 v0.7 通过。same-material 永远标记 `nativeFreshRun: false`，不冒充三引擎公平对照。

## 本地工程检查

`research-result-semantic-review-v07.test.mjs` 使用合成临时目录／响应，覆盖双适配器、原文与报告绑定、扣留审核保留、公开范围、封存篡改、孤立调用、未知在途及唯一重试层。测试成功不代表真实内容验收；真实模型复核与用户抽查另记。

截至本次交接，两套新测试合计 42 项通过、0 跳过。主代理及独立代码审查代理分别复跑；纯分片协议另有独立覆盖测试。它们全部是离线工程检查，不是人工引用抽查或真实模型内容验收。真实完成包仍须自然闭合后通过 `--inspect`，不得用运行中的 step 估算或合成 fixture 替代。

### 2026-10-15 后续分区复核

独立检查发现旧审核区间曾从标题一直延伸到文末，可能将之后的未知正文误归为“审核元数据”。已改为逐段匹配登记标题、说明、审核理由、适用性、原文与失败回执；任何未登记的插入／尾随文字仍按规范正文送审。来源说明与未解决缺口也不能被审核区吞没。不同记录可有相同理由，但同一记录内不明确的边界拒绝。

用真实生产 renderer 的**合成工程材料**追加 `UNREGISTERED_TAIL_ALL_USERS_HAVE_PAID` 验证：修前被误归审核区，修后保留为需要复核的正文。该句不是任何真实案例或模型生成的结论；fixture 没有外发。新技术失败回执依旧只是审计，不产生事实权限，原文完整覆盖不变。

主代理与独立代理现分别运行三套完整离线检查，**51/51 通过、0 跳过**：

```powershell
node --require ./scripts/xhs-offline-no-env-v07.cjs --test --test-isolation=none scripts/research-result-semantic-contract-v07.test.mjs scripts/research-result-reader-v07.test.mjs scripts/research-result-semantic-review-v07.test.mjs
```

这是对前述 42 项时点记录的更新，不将两次数量相加；仍不表示真实模型语义验收或人工抽查完成。
