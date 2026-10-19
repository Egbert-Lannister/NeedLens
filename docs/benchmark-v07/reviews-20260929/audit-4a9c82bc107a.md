# 独立模型语义复核：4a9c82bc107a

日期：2026-09-29。结论：`needs_major_revision`（当日补读 `groundedStatement` 后修订，理由范围已收窄）。

这是独立模型复核，不是人工验收，也不是外部事实核查。结论针对这份引用审核的可依赖性，不是对研究项目商业可行性的结论。包内没有最终研究报告，不能声称这些错误已经改变最终建议。

## 更正记录（2026-09-29，同日第二次修订）

初版误写“包中没有 `groundedStatement` 字段”。这是本复核者的字段发现错误：初次投影读取未展示该字段，却把未展示误认为不存在。接到纠正后，仅从同一原中性包逐项补读全部 **81/81** 个实际存在的 `groundedStatement`，与已完整阅读的quote、originalStatement、reason及limitations对照；下文附81项逐项记录。原材料SHA-256未变，未读取引擎代码或最终报告。

本次实质更正：

- 撤回对audit79、95、154、158“未缩窄复合论断而仍标explicit”的批评：它们的groundedStatement已正确缩窄。audit19、22、25、27、78、89、102等也存在有效的收窄或改写，应记为审核优点。
- audit12、127 **没有groundedStatement，且role=irrelevant**。保留的发现仅是grounding标签/解释未指出原论断的局部不支持；不声称这些错误功能已被接受输出、进入最终报告或改变研究结论。初版把它们作为主要“错误支持”风险的表述过强，本版下调为被排除单元的审核元数据问题。
- audit29的groundedStatement已经删除原论断的跨设备同步，但仍保留本quote没有的加密/存储句；同一evidence全文确有该句。保留问题是定位与reason准确性，不是跨源虚构事实。
- 维持 `needs_major_revision` 的主要依据是97、124、152–153及同类人群未验证→无关的排除规则、119的人群确认过度；不再以12/127证明下游输出了错误事实。没有最终报告，决定性后果仍无法判断。

## 范围与精确覆盖

仅阅读指定中性材料包 `prisma/backups/verification/bench-v07/blind-review-20260929/audit-4a9c82bc107a.json`。未读取上游批次、引擎代码、既往评审；未访问外网、未调用额外真实模型 API、未执行原文内的代码或指令。唯一新增文件为本评审。

材料 SHA-256：`DD620E0BBFAF4D7757A54B850F3F9DFA35C8370DD31D06008FDE5282DD1FB22B`。

- audit 序号均为 `review.audits` 的一基序号。初版完整审读全部 **163/163** 单元的 `originalStatement`、`quote`、`audienceFit`、`grounding`、`role`、`reason`、`limitations`，但漏读可选字段groundedStatement；本次补齐 **81/81** 个实际存在的groundedStatement，另外82项没有该字段。重复 quote 合并展示后按各论断分别对照，共 **119 个不同 quote**。不是抽样审读这163个引用，也不再把初版称为所有语义输出字段均已检查。
- 全部163个 quote 均通过程序校验为相应 evidence 的 `text` 中的连续子串。此校验只证明文本可定位，不证明论断获支持；下述错误恰恰出现在“引用存在但解释越界”。
- 220条 evidence 的标题、语言、类型等元数据均筛查。**126/126 条 search_snippet（evidence 一基序号1–126）的包内 text 完整审读**。这不等于读过其网页全文，亦不等于验证搜索摘录可靠性。
- 另独立完整展示并审读12条原始 text：evidence 序号 **130、131、146、149、151、158、160、170、183、186、188、189**，对应ID见文末。按这一保守、可核查的“独立展示全文”口径，共 **138/220** 条包内 text 全读。其余82条不宣称全文审读；其中被审计引用涉及的部分已随163个 quote 全读，未引用的长篇 GitHub 材料只做标题/已有搜索摘录筛查。
- 163个审核单元对应 **60个 evidence ID**：29个英文 App Store 产品描述、23个中文 Google Play 产品描述、8个中文 V2EX 帖。重复论断/切片不是独立用户证言。H1=6，H3=10，H4=147；H2/H5无审核单元。H4中英文116条、中文31条；H1/H3全部中文。
- 包中有81个 `groundedStatement`。`originalStatement` 是待审原论断，不能自动视为审核后的输出；有groundedStatement时以实际改写文本核对，缺少该字段且role=irrelevant时不推定原论断仍被输出。字段漏读错误及受影响结论见更正记录。

## 结论摘要

审核正确挡住了大量游戏、股票交易、家庭储藏室及企业员工工具噪声，没有把商店标价当成已支付证据；81项groundedStatement中还存在多处有效收窄。仍存在必须修复的主要分类问题，以及较低影响的元数据/引用定位问题：

1. 把“未证明是周末摊主用户”反复升级为“与摊主无关”，从H4排除了真实存在的相邻库存/补货工具背景。这并不比保留边界清楚的背景更准确。
2. 被排除的audit12、127原论断中有不受当前evidence支持的功能，但grounding仍标explicit且reason未点出。它们没有groundedStatement；这是审核元数据不足，**不是已证实的输出事实错误**。另外少数实际groundedStatement结合了同源其他片段，而reason错误声称内容都在当前quote，需改善定位说明。

修正这些问题仍不能推出已验证需求、真实付款、市场饱和或“不需要工具”。输入本身不足是合理限制；错误排除不能以此辩护。被排除原论断的标签问题不应夸大为下游事实污染。

## 必须修复：具体已有审核错误

### 1. audit 97：补货预测产品被错误排除出H4背景

Evidence：`cmumkwgfj01hwhv2c4l0k0ctl`，库存管理通。

原文关键摘录：

> 专为小型零售商、供应商及中型制造企业打造。
> 实时追踪库存数量，预测补货需求，并在一个平台上轻松管理仓库商品。
> 库存不足提醒

被审论断：

> 一款中文库存与存货管理应用面向小型零售商、供应商及中型制造企业，提供实时库存追踪、补货需求预测和低库存提醒功能。

现标记：`mismatch / explicit / irrelevant`。reason认为其面向small retailers等而非individual weekend market stall vendors，故不是摊主规划证据。

问题：论断并没有说摊主实际使用、满意或付费，只在描述产品公开宣称的功能。H4包含“现有工具是否覆盖库存规划”的竞品背景问题；补货预测与该问题直接相邻。未明确周末摊主只能限制人群外推，不能证明功能背景无关。全文中的两段网店主/鞋厂主推荐语仍应保留“供应商自行刊载、非独立评价”的限制，不能升级成摊主评论。

建议：`uncertain / explicit / context`，保留“功能自报、目标使用未验证、不能证明未满足需求”。必须修复其排除理由；不是要求把它算为H1/H2支持。

### 2. audit 124：防缺货/过量订购功能被错误排除

Evidence：`cmumkv2yj014bhv2ctd7odmf2`，Tookstock。

原文：

> Min/Max Thresholds: Set thresholds to prevent stockouts or over-ordering.
> Vendor Management: Add vendors, track costs, and reorder from anyone.

被审论断：

> An existing inventory app publicly offers min/max thresholds and vendor-based reordering to prevent stockouts or over-ordering.

现标记：`mismatch / explicit / irrelevant`。reason承认原文列出该功能，但因为是general business inventory app的marketing copy而排除。

问题：营销描述不能证明真实采用，**但能支持“产品公开宣称有此功能”**。多地点/团队能力不是个人摊主不能使用某个功能的证据。当前理由混淆了事实来源性质、受众匹配和研究相关性。

建议：该条 `uncertain / explicit / context`。同源audit 121–126应按具体功能重新核对，而非整产品硬判无关。权限管理的研究优先级可以低，但不能由它倒推出其补货功能也无关。

### 3. audit 152–153：中文小生意工具和明确限定的标价被排除

Evidence：`cmumkvlcz01dnhv2c3urqeadm`，小生意库存管理。

原文：

> 专为小型商家、网拍卖家、仓库管理者设计……采用离线优先设计，即使没有网络也能完整使用。
> 实时追踪商品进出货记录……库存警示提醒，避免缺货……累计毛利自动统计
> 云端同步 (订阅服务)……月付只要 $2.99 USD
> 个人工作室……任何需要追踪商品库存的使用者

audit152论断：

> 一款中文小生意库存管理应用面向小型商家与网拍卖家，提供离线优先的进出货追踪、库存警示与毛利统计功能。

audit153论断：

> 该库存管理应用将云端同步列为订阅服务，标价月付2.99美元，属公开自报定价而非购买证据。

两条均为 `mismatch / explicit / irrelevant`。reason分别说“未针对周末市集摊主，且为产品描述非用户评价”及“与周末市集摊主无关，且非购买证据”。

问题：原文没有将周末摊主排除在潜在适用对象外；反过来，也没有确认他们是用户。153的论断已经正确限定为公开自报定价，不能再以“不是购买证据”当作删除H4定价背景的理由。

建议：两条 `uncertain / explicit / context`。2.99美元只能归于这款产品的云同步报价，不能升级成备货推荐工具的支付意愿、价格锚验证或中国地区实际价格。

### 4. 相同尺度没有一致应用

上述不是因为“任何库存软件都必须收录”，而是现有审核对相同边界给出了不兼容的理由：

| 对照 | 原文/论断边界 | 现分类与问题 |
|---|---|---|
| audit47，`cmumkw6vx01gkhv2c1wzqkj89` | 小规模零售店/仓库、多用户、最低库存警报和重新订购报告 | 合理保留 `uncertain/context`；与97、124、152的排除理由冲突 |
| audit77，`cmumkv5ed016bhv2c1oko0w3s` | 一般resellers/small shops；估算剩余库存天数、按数量或交货期重订货 | 合理保留 `uncertain/context`；不能仅因另一产品也是general business就排除 |
| audit36–39 vs40–43，`cmumkv477015bhv2cpezkpiji` | 同一Assetsy，原文“Built for owners and small teams, without a warehouse behind them” | 前组fit=uncertain，后组fit=mismatch；只是切换功能片段不能确定不同真实用户群 |
| audit92–93 vs94–95，`cmumkv250013nhv2c5iib9zwn` | 同一Boxflow，个人或团队使用 | 功能引用fit=uncertain，条款引用fit=mismatch；需统一判断人群证据 |
| audit69–70 vs158–163 | BoxHero的中英文商店描述，均一般零售/库存软件 | 中文uncertain/context；英文mismatch，且部分irrelevant。可以按功能选择摘要，但“没写周末摊主”不构成语言间不同排除标准 |

最低必要修复为97、124、152、153；同时应复核所有仅以“not specifically weekend vendors”推出mismatch的单元。保留context不等于承認目标用户已匹配，不应改为 `support`。

### 5. audit 12：被排除原论断的grounding标签遗漏（影响下调）

Evidence：`cmumkv3bf014nhv2c17d9zjqk`，Stockroom Inventory。

其完整376字符原文只描述库存跟踪、custom templates、custom fields。关键原文：

> We allow you to create custom templates to represent any kind of item that you may keep in inventory. Define custom fields unique to your inventory to track across all item or a subset of items.

被审论断还声称该app列有 **low-stock levels、team member access、CSV import/export、barcode creation、invoicing**。审核却是 `grounding=explicit`，reason仅复述templates/fields，不处理缺失功能。

这些功能确实在**另一 evidence ID** `cmumkv97s019nhv2cb8o9z7eb`（Stockroom Inventory Plus，audit11）出现，不能让audit12也自动成为支持它们的引用。即使可能是同一产品家族，材料未证明两份listing功能等同。

更正后的影响判断：该项没有groundedStatement且role=irrelevant，不能推断这些功能已成为审核输出或最终报告内容。建议在排除理由/grounding元数据中记录“原论断仅templates/fields得到本evidence支持”；若以后保留为背景，再输出缩窄论断。此处是应完善的审计标签，不作为已发生报告错误或单独major结论的依据。

### 6. audit 127：被排除原论断含另一app的“自动调数”（影响下调）

Evidence：`cmumkvbl101bbhv2cvbkpwfoe`，Inventory: Product Tracker App。

原文：

> Barcode Scanning: Easily scan product barcodes to add or update items in your inventory with just a few taps.

被审论断：

> An existing inventory app publicly lists barcode scanning with auto-adjusting counts to add or update inventory items.

审核 `grounding=explicit`。但该app完整2091字符原文没有auto-adjusting counts；“with just a few taps”也不能推出自动调整数量。准确的“Scan labels with auto-adjusting counts”出现在**另一个app Tookstock**（audit126，`cmumkv2yj014bhv2ctd7odmf2`）。

更正后的影响判断：127没有groundedStatement且role=irrelevant，当前包不能证明它输出了“自动调数”。应在审核标签/理由注明原论断此部分不受支持；若转为可保留背景，需删除auto-adjusting counts。它说明仅验证引用定位不足，但不能证明审核后的报告包含该特性。

### 7. audit 119：春节连续摆摊不等于周末市集人群

Evidence：`cmumky90001nfhv2c10ff3lch`。

标题：“大年初一开始摆了 7 天摊，日收入 1k，为失业做铺垫”。正文全文：

> 主要卖农村的各种干货：蘑菇，梨干，酸枣，汉烟..
> 每天 9 点出发，4 点多收摊，有点冷基本不吃午饭

审核 `audienceFit=match`，reason称其作为individual operating a stall即匹配目标人群。材料只能确认摆摊经历，不能确认周末频率或周末市场。应改 `uncertain/context`。实际groundedStatement也仅写“A V2EX poster self-describes selling rural dried goods at a stall…”并未写weekend；改写文本本身有据，错误限于受众match标签及reason，不是groundedStatement虚构周末身份，也不是需要完全删除的条目。

### 8. audit 29及其他切片：明确统一“本quote支持”还是“同源合并支持”

Evidence：`cmumkvals01anhv2cbi9frbgk`。

audit29的完整quote只有“Voice commands are processed securely. We never sell your information or share it with third parties.”及条款尾部。其实际groundedStatement为“The app's public description states that user data is encrypted and securely stored, and that voice commands are processed securely; this is a vendor self-report, not independently verified.”它已删除原论断的跨设备同步，正确保留自报限制，但仍结合了同源相邻片段的加密/存储描述。reason说本quote明确包含“Your data is encrypted and securely stored”，这句实际在audit28的quote，不在29。

同源全文确实支持改写后的安全声明，所以问题不是虚构产品事实。应改正“本quote包含”的错误理由，显式指向同源合并证据，或把29进一步缩窄。audit5、7、18、24、28、37、104、143、146、148、149也有实际groundedStatement需借助同源邻片段的部分；这些都能在本包同一evidence其他引用段中定位，应先修定位/说明，不能直接判为来源完全不支持。

**撤回初版错误批评：**audit79的groundedStatement只谈续订/取消，95只谈账户管理，154只谈扫描/云存储及公开定位，158只谈跟踪/扫码/实时更新/多地点及定位；均已经排除当前quote不含的原复合内容。它们的explicit与limitations并不因此矛盾。audit151没有groundedStatement，判unsupported也不构成与这些已缩窄单元的冲突。

## 反证检查：没有把未知强行变成支持或反对

- audit48–49（`cmumkyekx01o3hv2cmdtdhiw1`）确实是“周六日……菜市场早市”摊主，自述牛仔裤销售少、天气热。保留context合理：这是相关经营观察，但没有明确备货规划反复痛点。审核没有把“不提软件”当作“无需软件”，这点正确。
- audit88–89（`cmumkxuc901mghv2c20uhql1s`）保留开发者对直觉、模型和数据前提的观点为qualified/context合理。89的groundedStatement已经删除原论断“implying vendors lacking records cannot use demand-prediction algorithms”的人群外推，值得肯定。不能拿此帖证明摊主缺数据、弃用软件，或计算模型无用。尤其“因果相关性的那种预测不在这里讨论”不能被扩张为所有预测必需历史序列。
- audit90同帖原文“本来让 AI 搓个脚本或者 Excel 就足够用了……完全免费使用”。作为**真实摊主已选择Excel的反证**予以排除正确；但将它一概irrelevant会丢掉“开发者自述的轻量/免费替代品”背景。建议限定为作者观点的context，或保留到H4/后续访谈线索，而不是opposition。85–87的供需模型同理：可作机制背景，不是人群观察。此项应改进解释和背景保留，不足以单独造成最终决策反转。
- 本包没有可确认的目标人群“规划很简单”“试过后放弃工具”的直接证言。不能因为要主动找反证就把游戏讨论、开店计划或无软件提及强行充当反证。

## 属于输入覆盖限制，不是已证明的review层丢弃

以下原文没有抽取成任何本包audit。不能指控本审核器处理了它们然后删除，也不能让review层凭空新增支持引用；应在上游抽取/人工后续研究阶段处理。

1. `cmumku962003shv2chkgw1nnf`（evidence3，小红书摘录）：
   > 在1688上买了23个小夜灯……卖出去了18个 剩了5个自留还有送人……总共挣了44块钱……觉得还不错
   这是有限的真实摆摊自述和剩余品处置观察，既不是持续痛点证据，也不是需求否定；不可因缺“痛”字就认定无信息。应作为“未验证周末人群、首次/低量、摘录未核实”的后续线索保留。
2. `cmumku940003ehv2cjwxkmx94`（evidence1）：摆摊者说“生意一般的时候用半瓶，好的时候一瓶不够用”。可提示需求波动/容器补充的研究问题；不够证明缺货损失、反复备货困难或推荐工具需求。
3. `cmumku9f0005jhv2ct3719eui`（evidence12）：饰品进货建议“款式要多，每款的数量要少，因为并不知道哪一款货好卖”。这是相邻进货策略，不是已验证周末摊主行为；可用于访谈问题与替代方法背景，不应冒充目标证言。
4. 英文材料尤其薄弱：两个Reddit摘录一个是ManorLords游戏，另一个标题属于MagicItems、正文却出现“$18 sales on a $100 booth fee…”。后者标题/摘录不协调，不能直接认定真人市场经营数据；需原帖核查，而本次禁止外网。长GitHub文本未全文审读，不能声称其中绝无相关线索。

H2/H5没有audit不是“已证明没有需求/没有支付意愿”。它只说明该阶段没有提交可审的这些假设论断。H5研究设计需要在最终报告单独检查，本包不能验收。

## 市场与语言边界

没有看到已审核论断明确将中文等同中国大陆或英文等同美国，这是应保留的优点。audit3和46/96甚至明确提示语言与US storefront不能推出地域。

但仍有待维护的边界：

- XPOS（audit3–4）全文是孟加拉语与中文混合；只标zh不能把每一引文都当中文用户反馈。audit3 limitations已经说明混合语言，可接受为带限定的产品背景。
- 55条产品描述为商店资料，不是55位目标用户。中文Google Play商品的`market=us`不能证明中文地区实际采用；有中文文字也不能自动证明目标地理市场覆盖。
- evidence109的包内摘录为德语但元数据标en，说明未被审核引用的输入语言标签也有噪声。由于未在audit里使用，不是已发生市场合并错误。
- H1/H3没有英文审核单元，不能作两种语言市场的对称比较。H4 116比31的引用数也不是投入或证据强度的可比量尺：同一产品被切成多条引用。
- 本包不能验证最终报告是否明确分语言市场，亦不能验证“两种语言同等优先”的检索执行；这些必须留待最终报告/过程证据，不能用此处计数代替。

## 可以接受的保守限制

游戏（如1–2、31–32、45–46、96、114）、证券筛选（131–134）、明确家庭食品管理（98–99、111–112）、限定企业员工账号的仓库工具（113）均不能作真实摊主需求/采用证据。其irrelevant方向有原文依据。公开价格不等于购买，供应商刊载推荐语不等于独立用户评论，未提供访谈/销售/付款材料时保持未知均正确。

这些正确限制不能抵消“普通小商家产品未写周末所以无关”的错误，也不能证明剩余材料足以作研究结论。

## 通过前最低修复要求

1. 修正audit97、124、152–153的硬排除，统一相邻工具的`uncertain/context`边界；对同类mismatch原因进行一轮一致性复核。
2. 修正audit119的人群match；其groundedStatement已正确只称摆摊者，标签/理由应与它一致。
3. 改正audit29等的错误“本quote包含”表述，明确允许同源合并的引用尺度。不要再把已经有效缩窄的79、95、154、158列为错误。
4. 完善audit12、127的排除/grounding元数据，记录原论断局部缺依据；不声称其原论断已被输出。若将来保留，再输出范围正确的groundedStatement。
5. 最终报告明确保留研究未知、英文行为证据缺口、没有直接付款材料，以及未抽取线索的输入覆盖限制。以上修复不授权虚构新证言，也不要求当前review层从零改写研究报告。

更正后总体判决仍是 **needs_major_revision**，主要因系统性过度排除及人群标签失准；81项实际改写中存在大量有效限定，并未发现足以在本包内证明“跨产品错误事实已写入最终结论”的材料。此判决不是“163条都错”，不是“grounding explicit等于原句已输出”，更不是“220条全部人工检查”。

## 补读81个groundedStatement的逐项记录

本表只评价实际改写文本与quote/reason的对应，不等于认可所有audienceFit/role分类。`Q`=主要内容由当前quote直接支持；`C`=功能由当前quote支持，另带同源前文的人群定位，reason有时已经明确source context；`S`=含实质功能/条款需同一evidence邻片段支持，宜改定位或reason，不能当成跨源杜撰。共Q=62、C=7、S=12，合计81；无一项因只看originalStatement就判定输出失败。审读时同时检查未把供应商声明升级为真实用户行为或付款。

| audit | 核对 | actual groundedStatement核查摘要及reason结论 |
|---|---|---|
| 5 | S | 多存储/阈值在本段；扫码、CSV/Excel及供应商联系人需同源6。reason“quote explicitly lists”过宽。 |
| 6 | C | 权限、联系人、扫码、低库存、导出均在本段；pop-ups等受众在同源5。 |
| 7 | S | 已改写为安全会话/加密传输/web；CSV/Excel种类需同源6、受众需5，不再要求其支持原句全部库存功能。 |
| 8 | Q | 邀请员工、各人权限、共享工作区与受众可由本段支持。 |
| 9 | C | 已改写为具体可授予/撤销权限，本段有据；受众在5。 |
| 13 | Q | 明确“description states”用户数/国家数/媒体自报，未当独立采用事实。 |
| 14 | Q | 仓库、地点、阈值、扫描、UPCs均在本段。 |
| 15 | Q | 序列/lot/batch/到期日及“ideal”行业是自报功能。 |
| 16 | Q | 审计轨迹、加密云、协作、语言/货币数字均在本段。 |
| 17 | Q | 100项免费、0.99起、两周试用及地域定价均在本段。 |
| 18 | S | 自动续订在本段；地域定价和付款前显示价格在17，reason定位不准确。 |
| 19 | C | 已删除原句“query sales”；语音/文字增查库存在本段，受众来自source context，reason明确区分。 |
| 20 | C | 查库存、添商品、今日销售示例均在本段；market/pop-up受众在同源23，reason明确source context。 |
| 21 | Q | 精确限定为供应商“Smart Predictions”营销声明。 |
| 22 | Q | 已改写为本段明确的market vendors定位，不再要求本段同时支持pop-up/iOS详细定位。 |
| 23 | Q | market vendors/pop-up/iOS mobile POS均直接出现。 |
| 24 | S | 扫码与现金/卡POS在本段；PDF收据在25，reason全称显式列出过宽。 |
| 25 | Q | 已改写为收据、barcode checkout与inventory control，本段含这些内容。 |
| 26 | Q | free Regular/Pro subscription精确对应。 |
| 27 | Q | 已正确缩窄到Cloud Sync & Backup/跨设备安全访问，不再强保留原句加密。 |
| 28 | S | 加密/安全存储在本段；voice commands processed securely在29，全文有据。 |
| 29 | S | 已删跨设备同步；加密/存储在28而非本quote，reason需更正；未独立验证限制合理。 |
| 33 | Q | 产品库存、设置低量阈值和QR/条码均在本段。 |
| 34 | Q | Excel/PDF、筛选、备份及图表均在本段。 |
| 35 | Q | 扫码/手动列表与PDF/CSV导出均有据。 |
| 36 | Q | AI照片识别填写名称、分类、详情均有据。 |
| 37 | S | 警报/到期/今日关注有概括依据；每产品minimum level的具体机制在38，reason应精确。 |
| 38 | Q | per-product minimum、到期日和daily summary直接出现。 |
| 39 | Q | 每警报解释问题并建议一件事直接出现。 |
| 40 | Q | 半途保存、差异重数、完成历史均有据；audience mismatch另见正文。 |
| 41 | Q | 自定义字段、tags/folders、workspaces、成员权限直接出现。 |
| 42 | Q | 原文所列行业与owners/small teams/without warehouse准确保留。 |
| 43 | Q | 限量免费、月/年/终身premium及订阅七天试用均有据。 |
| 44 | Q | 手动/相机/蓝牙、wi-fi/cellular、免设备同步均有据。 |
| 48 | Q | 本段明确周六日早市、少卖、广东热；保持自述/自我天气归因。 |
| 49 | Q | 求一般经营建议、不提库存软件准确；未当“不使用”或“不需要”。 |
| 52 | Q | 餐厅/连锁供应库存管理清单及POS/accounting同步均在本段。 |
| 53 | Q | 餐厅POS/accounting同步直接出现。 |
| 54 | Q | 实时库存、扫码增改与行业定位在本段。 |
| 55 | C | check-in/out及蓝牙型号直接有据；具体行业来自同源54。 |
| 56 | C | margin/margin rate/markup rate直接有据；行业来自54。 |
| 57 | Q | CSV输入及XLSX/PDF/CSV/SQLite/ZIP输出均直接有据。 |
| 58 | C | 供应商与多库存创建/复制/重命名直接有据；行业来自54。 |
| 59 | Q | 所列条码格式均直接出现。 |
| 63 | Q | QBO整合、进销购/客户地点和移动盘点准确；QBO按上下文解释为QuickBooks Online。 |
| 64 | Q | 按地点日期查量、定价筛选、bin/physical count/扫码均有据。 |
| 65 | Q | 历史数据reorder points、cycle count、lots/transfers直接有据。 |
| 76 | Q | PDF发票细项与CSV进出均有据。 |
| 77 | Q | 库存剩余天数及数量/lead-time阈值直接出现。 |
| 78 | Q | 已缩窄为10/20美元起订阅与确认时扣费条款，未声称真实付款。 |
| 79 | Q | 已缩窄为续订/24小时取消/设置管理，撤回初版部分支持批评。 |
| 80 | Q | 多设备/成员同步与共同盘点核对直接出现。 |
| 88 | Q | 免费工具作者观点、计算与直觉限定合理，未改写为摊主弃用行为。 |
| 89 | Q | 删除原句对缺记录摊主的推断；保留作者对时序预测的观点。仍不能扩展为普遍预测定律。 |
| 91 | Q | 免费清单/计数/阈值/CSV/widgets准确，保留供应商自报。 |
| 92 | Q | Boxflow各workflow、组织与共享库存功能准确。 |
| 93 | Q | restock/date/follow-up reminders与custom fields准确。 |
| 94 | Q | 免费下载、周/年订阅及续订截止在本段。 |
| 95 | Q | 已缩窄为账户管理及关闭auto-renew，撤回初版批评。 |
| 101 | Q | 所列销售指标、阈值、扫码、批量导入、成本售价及order management在本段。 |
| 102 | Q | 已改为当前段的订单/税/团队/物流/导出清单，而非复述上一段sales metrics等。 |
| 103 | Q | 角色、发票、物流标签及物流商整合在本段。 |
| 104 | S | 实际改写仍列角色、标签、物流整合，主要在同源103而非本quote；reason定位过宽。 |
| 105 | Q | 七天/三人/不用付款信息的试用直接出现。 |
| 106 | Q | 15分钟、99.2%、usage Smart Orders均以listing claims表述，非独立效果验证。 |
| 119 | Q | 改写只称stall自述及作息，有据；须改的是audience match及reason。 |
| 137 | Q | 40+报告、低库存邮件、push与Shopify/WooCommerce直接出现。 |
| 143 | S | offline access不在本段，在同源144；reason全句显式支持需更正。 |
| 144 | Q | 所列Sortly功能包括offline access均直接出现。 |
| 145 | Q | 免费下载/受限功能/月年订阅/自动续订均直接出现。 |
| 146 | S | 自有spreadsheet在本段；Google Drive、浏览器/导出/分享细节需147。 |
| 147 | Q | 自有Drive的Sheet及打开/导出/分享均直接出现。 |
| 148 | S | 扫码自动查与地点在本段；expiry自定义字段在149。 |
| 149 | S | 地点及expiry自定义字段在本段；扫码自动查在148。 |
| 150 | Q | Free/Premium各项限额与七天试用准确，未当购买行为。 |
| 154 | Q | 已缩窄为扫描、云存储、供应商公开定位；撤回初版批评，不再要求支持原句邮件/报表。 |
| 155 | Q | 扫描/云/低库存邮件/报表均直接出现。 |
| 156 | Q | 工业/零售仓库用途以description states表述，未当独立市场采用证明。 |
| 157 | Q | 附加web界面的报表/管理直接出现。 |
| 158 | Q | 已缩窄为实时更新/扫码/多地点及受众，撤回初版批评。 |
| 159 | Q | 实时/扫码/云/低库存/多地点均在本段。 |

综上，补读揭示的是**多处有效修正被初版漏认**，并将剩余问题从“原复合句未全支持”准确收窄为具体实际改写、定位说明和分类问题。本表不证明产品功能在现实中可用，只证明供应商/帖子如何自述。

### 独立全文展示的12条非snippet原文ID

| evidence序号 | ID |
|---|---|
| 130 | cmumkv2yj014bhv2ctd7odmf2 |
| 131 | cmumkv3bf014nhv2c17d9zjqk |
| 146 | cmumkv97s019nhv2cb8o9z7eb |
| 149 | cmumkvals01anhv2cbi9frbgk |
| 151 | cmumkvbl101bbhv2cvbkpwfoe |
| 158 | cmumkvlcz01dnhv2c3urqeadm |
| 160 | cmumkvogg01ebhv2cbfj4aqcj |
| 170 | cmumkwgfj01hwhv2c4l0k0ctl |
| 183 | cmumkxuc901mghv2c20uhql1s |
| 186 | cmumky90001nfhv2c10ff3lch |
| 188 | cmumkyekx01o3hv2cmdtdhiw1 |
| 189 | cmumkygau01ofhv2clonmrquo |
