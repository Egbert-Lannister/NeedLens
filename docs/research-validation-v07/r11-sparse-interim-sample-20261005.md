# R11 sparse：中途语义目的性抽样

这是一份 **Codex 工程 AI 的非盲化、目的性中途样本审阅**，不是用户验收、独立真人复核、最终报告全量通过或市场效果验证。五个样本没有发现需要立即修复的决定性语义错误；不能据此给整例打通过标签。

## 时点与只读方法

- 一致性只读事务观察时间：2026-10-05 **02:25:06.527 UTC**。运行仍为 `running / analyzing`，revision 1。
- 批次：`current-production-20261004-r11`；Run：`cmutnfvxv0003hv6w9vm1e9k4`；Project：`cmutnfug60001hv6wym87n2pr`。核对所有者为隔离测试用户；本次读取的材料没有 `metadata.private`。
- 数据库：`prisma/backups/verification/bench-v07/current-production-20261004-r11/sparse-engine3/research.db`。使用 Node SQLite `readOnly: true`，`BEGIN` 后读取 Run、当前计划、证据和论断，随后 `ROLLBACK`/关闭；没有数据库写入。运行中的 DB 没有被冒称为封存终态或固定字节快照。
- 在内存中转译该批次冻结源码，实际调用 `readEvidence`、`semanticReviewUnits`、`currentQuoteFidelity`、`effectiveQuoteReview` 和 `fidelityBinding`；没有把存储的 `quoteFidelityChecks.length` 当有效审核数量。模型入口替换为抛错，`fetch` 禁止，未加载凭证或调用外部模型。
- 先校验当前计划/市场、原文存在性、phase 1 指纹及 schema，再由生产函数核验 phase 2 的政策、语义指纹、phase 1 输出 hash、精确引文 hash、字段/定位片段、判定与有效角色。这里的指纹只证明绑定，不证明语义真值或来源真实性。
- 对选中的引用逐句阅读冻结采集原文以及其前后各最多 160 个 UTF-16 code units。**没有重新访问远端网页**；没有修改源码、DB、冻结记录、结论或质量标签。补充定位 hash 时五项仍为严格当前有效 `passed / context`。

当时共有 78 条证据、311 条论断、603 个 eligible citation units；**109 个严格有效 check、77 个 passed 都不是需求支持数量**。77 个 passed 中 75 为 context、2 为 irrelevant，support/oppose 为 0；8 个有效技术失败另列，不计作审核通过。此时所有 passed 均属于 h1，不能声称 h2/h3/h4，尤其支付/重复采用已完成复核。

## 五个样本与审阅结果

所有样本都是 h1、英文 App Store `product_description`，共四份原文；同一 Partender 原文的两条论断不是两个独立来源。App Store 的 `us` storefront 也不是被调查摊主的地域证明。

| 样本 | Claim ID / citationIndex（从 0 起） | Evidence ID | 原文及前后文核对 |
| --- | --- | --- | --- |
| S1 | `cmutnoebl00vchv6wxw8appnr` / 0 | `cmutnh4qq00jshv6wnrywa1bp` | Partender 的供应商介绍引述 Boston Pizza、Marriott 客户，声称盘点提速及减少断货/成本。保留了供应商展示 testimonial 的性质、非独立验证和非周末摊主人群限制；未把它写成摊主实测。 |
| S2 | `cmutnoebn00vehv6wpptuf2dz` / 1 | `cmutnh4qq00jshv6wnrywa1bp` | 同页列出损耗/库存金额/图表及 par-level 优化，周边仍是供应商宣传。模型保留了按畅销程度调整采购的功能描述，没有升级为目标摊主采用、付费或推荐备货量的实测效果。 |
| S3 | `cmutnnhcr00v2hv6wxx53wxek` / 7 | `cmutnh6ws00lyhv6wvl6qz3fq` | Nest Egg Lite 的备份、同步、CSV/HTML 导出说明及完整版本/可能内购限制均有原文。没有将存在内购入口解释成已付款、支付意愿或摊主库存实践。 |
| S4 | `cmutnp49i00vshv6wmdk5ee5m` / 1 | `cmutnh6id00llhv6wufsmescd` | Tookstock 明示 min/max 阈值、采购和供应商管理；未明示需求预测或周末备货规则。保留为宣传及有待验证的邻近功能，没有将阈值宣传当实际防断货证据。 |
| S5 | `cmutni55j00slhv6wxqt031po` / 0 | `cmutnh3vz00iphv6wjmgaw6cg` | Market Basket 原文明确 Texas/Louisiana 连锁购物 App，含优惠、门店、食谱；不是 New England 同名连锁。模型准确保留周末摊主人群错配，未把购物功能变成摊主痛点或支付证据。 |

### 可复现定位

在上述 DB/Run/revision 中取 `ResearchClaimV3.id` 的 `citations[citationIndex].quote`，并取对应 `ResearchEvidence.data.text`。下列 offset/length 使用 JS UTF-16 索引；quote hash 是 UTF-8 编码的 `JSON.stringify(quote)` 的 SHA-256，与生产绑定相同。前后文规则为 `text.slice(max(0, offset-160), offset+length+160)`，不重新排序/拼接段落。

| 样本 | 原文 offset / quote length | exactQuoteHash | 当前 fidelity fingerprint |
| --- | --- | --- | --- |
| S1 | 671 / 652 | `b9ffcb9fb9b114030123c2f790c9bda1f2e96fabf34a1a031b7e4ffaaa295c10` | `ec0d0777c49c8125df06206e33765b05f3e606bd0b123d1a45331cdd820cf800` |
| S2 | 2074 / 780 | `6a76a5f1e8b49bd0e8ebbc83098a6031efd7cf13d33b1a6de980c307ceff7963` | `fb57c92eb41a56b50b5cf6aab303d6a2778df4a61393cf2fde7fa11c5e0a9f50` |
| S3 | 2978 / 744 | `9eedb8297cd45ef50f3496611f250d361f94ae48ea2c77482b840a4daac75f37` | `6e3c03ffdda4dede02798c8caae6d326e66da616d65727eefbb2d64cef89b8cf` |
| S4 | 788 / 762 | `d1ed9b46cc232e58cd84b827891ff9f7d4a13a2b63b8a6791c864eafb4873250` | `4a8ce353aaae273b9447e2c6afd1b5fa3365fbf8f115accaaeeb423a288b8310` |
| S5 | 0 / 548 | `fb294a0555643f907c3a784a5b25fa2734f1aeb01ca6980012d9a3f401835c2b` | `30156da9e8fd1fd066f160c5f469f19ee3ff781c00c2935c4ac95b717b57c27e` |

前后文 UTF-8 原字符串 SHA-256（按 S1–S5）：

```text
S1 ea94cbc353da60a25a0338371de0b06bc2b2689924524e62d3fd05046e8ef80b
S2 8448e5928b26096270361e840c60ad8c58eb71ce575cffe9278153108b5afaed
S3 598238e7f0365e65ba061233334052041652f7943c88a797d04bdf87ea0068bc
S4 7617d047a476d3c28a7e280d1a4f3463c0a845b08a5a1384307468760f0914fd
S5 52fe6ccf1c0441c996d52a9fe70ff6c234ea20eb2c204e385b19797bfb95420d
```

冻结源定位：`current-production-20261004-r11/current-source/src/lib/research/`。manifest source SHA 为 `cd84a3daf4b4d6fe5b1529745c10cca7a8bbc3c2ddca2def3f6c4a989ec3bd18`；manifest 文件 SHA `1b09bd0522448d98737e511248ab84f101bbce93853307655f91708a017150be`；arm identity 文件 SHA `1cbfc72312daae28707715d4e9bbf1b953a21fe966ce48698e1c3e5364000001`。

实际载入的关键生产校验模块 SHA-256：

```text
v3/semantic-review.ts        e5215af6b841873b59f0211c618df728597dcea832656401bdbf3f46321c904e
v3/quote-fidelity-policy.ts  017bd394c73c3850fa09c575c060fcc6da2d039153348625c308c2069f45a6c1
v3/quote-fidelity-failure.ts 751926cc68c98df7e461f959bbff6df2eb4c8cbea6e357955dfabfeabe40befa
evidence.ts                 9e1de24eeec3ea3bce9a3ef997c6fdf97e1f6fef763e39777d7ce9dc51c4cf54
```

## 未覆盖

这批样本未覆盖中文材料、目标周末摊主的一手反馈、反证的最终取舍、h4 的支付/采用判断、新结论生成与报告引用，也没有证明所有 context 内容都应留在最终报告。供应商宣传即使忠实转述也不回答真实需求；后续若报告把这些 context 升级成支持证据，应另记问题。本审阅没有改变运行或验收状态。
