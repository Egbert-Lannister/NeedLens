# 信息增量历史回放：离线工程验证

本报告由 `scripts/replay-information-progress-v07.mjs --write` 自动生成；使用各轮保存的历史 AI 审核标签，不是新语义政策研究、语义质量验收或用户验收。来源运行在第 4 轮失败，失败记录保持不变。

## 可复现命令

```powershell
node scripts/replay-information-progress-v07.mjs
node scripts/replay-information-progress-v07.mjs --json
node --test scripts/replay-information-progress-v07.test.mjs
```

`--write` 仅首次创建本 Markdown 与同名 JSON；已有文件时拒绝覆盖。默认命令只读，不调用模型或网络，不修改数据库。TypeScript 函数在内存转译；算法模块逐一校验固定 SHA，模型入口为主动抛错的桩函数。

## 结果

| 轮次 | 旧算法／原记录增量 | 新账本从第一轮构建 | 新账本累计 |
|---|---:|---:|---:|
| 1 | 22 | 22 | 22 |
| 2 | 3 | 3 | 25 |
| 3 | 8 | 4 | 29 |

旧算法累计 33 个 key 与数据库完整一致。新算法累计 29：第三轮消除了 4 个旧事实身份漂移造成的重复信用，保留 4 个真正首次出现的历史审核单元。这里“事实”仅指当时 AI 授予 factual role 的计数单元，不保证解释正确。

### 第三轮消除的重复项

- `h1 / support / postman-performance-degradation-large-collections`，证据 `cmumpay2l00b6hvj8270ze5xw`。原引用与新账本身份均保持不变。
- `h1 / support / insomnia-forced-login-recurring-concern`，证据 `cmumpay2l00b6hvj8270ze5xw`。原引用与新账本身份均保持不变。
- `h3 / oppose / hoppscotch-storage-loss-unreliable`，证据 `cmumpay2l00b6hvj8270ze5xw`。原引用与新账本身份均保持不变。
- `h2 / support / rapidapi-sync-failure-500`，证据 `cmumpay2l00b6hvj8270ze5xw`。原引用与新账本身份均保持不变。

### 第三轮保留的新增项

- `h3 / support / rapidapi-offline-native-performance-choice`，证据 `cmus4u20x00f0hvjwp2pcekiy`，原文 SHA-256 `767dd7e47b05342c31449ffb309e99fa5045e5b469f9ac568139426c54bd3645`。
- `h3 / support / bruno-sufficient-for-basic-api-testing`，证据 `cmus4u24t00jhhvjww37arb5v`，原文 SHA-256 `95253a26792dc86c5c85ebb92877e9871eaee958d02031b1ea789b7e39cd1b5c`。
- `h2 / support / postman-data-import-migration-requirement`，证据 `cmus4u26700knhvjwkxc126k0`，原文 SHA-256 `498f6b500db94535282b2f1ceb2e2666e9db8270fae8db3d57f785cea0a785ed`。
- `h2 / support / curl-interoperability-and-response-persistence-requirement`，证据 `cmus4u26700knhvjwkxc126k0`，原文 SHA-256 `498f6b500db94535282b2f1ceb2e2666e9db8270fae8db3d57f785cea0a785ed`。

## 兼容迁移不能当作从头重算

如果从第二轮旧账本切入第三轮：`newInformationCount=null`，数据库 `creditedDelta=0` 仅兼容占位，不是实测零；新协议连续无新增计数为 0。旧 25 个 key 完整归档，5 个严格识别的旧 milestone 仅作历史排除，不作为当前结论。不能把离线 fresh 回放的 +4 冒充线上迁移轮已测得 +4。

## 输入与检查

- 本次绑定关闭失败库：`prisma/backups/verification/bench-v07/probe-full-continuation-20261003-r1/specific-engine3/research.db`。
- 数据库 SHA-256：`534ede62b33f65cd8b1d3038989f913b053bc7e7a2eee6f9ab8553f1c7715524`；回放前后均检查。
- 核对单独的 specific closed-child entry、最终 checkpoint 与数据库一致，以及全部 454 个审计事件的哈希、谱系、失效／重新审核关系、最终闭合声明。不会要求其他案例结束，也不锁定仍会新增旁支的整个 child-results 文件。
- 审计闭合 SHA-256：`881ab17555a8d8a8699040c8d042b77901a99809f22ff9eec8a48def09c46b7b`。
- SQL 读取范围：同一 Run/revision 的 plan、evidence、claims、evaluations、gaps 及研究状态。只读事务时间：`2026-10-03T10:11:24.402Z` 至 `2026-10-03T10:11:24.412Z`，随后关库并在内存计算。
- 全部读取行 SHA-256：`4df3bf0d15d7342db61b8d6ba3bc9ae7574e079848fceda68cbdae810e548aec`。
- 各轮历史事实标签与原始论断、原文及不可变 canonicalProof 精确匹配数：18/18、18/18、22/22。旧审核模块固定为 `4d7f02c84635b73c5aa596b6df39af0824901d39a640f13a55865456634f3325`，从未加载当前新审核政策。
- 所用审计文件清单 SHA-256：`b3a4c9037e7c01ae4ef9fc3b2c13377d8a97e1f5a964933fe5fc1b256e20de2f`。同名 JSON 保存文件级哈希、模块哈希、引用身份及逐轮明细，不输出原文、密钥或完整模型回答。

| 轮次 | 时间截点（UTC） | 计数输入 SHA-256 |
|---|---|---|
| 1 | 2026-09-29T17:17:40.509Z | `6dd33fa27d82bf72f80328beb5d8e992c54a27b364e74cf4067384200da03eef` |
| 2 | 2026-10-03T08:30:47.539Z | `17ee270f2765e64407594871293aea4e6acfcf9bab8323a99d4899b798f40357` |
| 3 | 2026-10-03T09:08:32.758Z | `e4082f503d21e3d804f80a7289ce947490b7ced9d4faf74c66c5eb7ef73a49c9` |

## 先前活动库观察与限制

首次诊断采用活动库短只读一致性视图（`2026-10-03T10:01:02.964Z`—`2026-10-03T10:01:02.992Z`），不称为冻结关闭库。当时读取行哈希 `4df3bf0d15d7342db61b8d6ba3bc9ae7574e079848fceda68cbdae810e548aec`；本次另绑定关闭库字节哈希和完整审计闭合，未改写先前口径。

- Offline engineering accounting comparison under each saved historical AI review label. Not a current-policy semantic review, human acceptance, or completed research report.
- The source arm failed during round 4. Its successful round 1-3 evaluation records and previous failures remain untouched.
- Historical gap snapshots are unavailable. Current gap rows supply hypothesis/market scope only; their statuses are forced open for replay, so no historical answered-gap milestone is fabricated.
- Round 1 has two historical factual labels later changed by rereview; current cached labels cannot reconstruct it. Each saved evaluation audit is matched uniquely to the original claim and immutable canonical proof, preserving its historical role.
- No model calls, network requests, source gathering, database writes, frozen source changes, or new-policy cache acceptance occur.
- Compatibility migration has unknown delta (null). creditedDelta=0 is a database compatibility placeholder, not a measured zero.
