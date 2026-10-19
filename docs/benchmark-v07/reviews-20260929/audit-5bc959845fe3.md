# 盲化模型复核：5bc959845fe3

日期：2026-09-29。性质：独立模型语义复核，不是人工验收，也不是最终报告验收。

## 结论

**不能按“73 条语义均无问题”通过。** 至少 audit #33、#58 的 `groundedStatement` 仍把本条 quote 之外的相邻段落功能写成当前引用支持的内容；#33 还压缩了营销统计中的重要限定。另有 #43 对已经出现的免费价格信息作了错误的缺失描述，以及 #55/#56 对截断词和相邻段落的轻度越界。

同时，本包整体比较保守：没有把普通库存软件直接认作周末市集摊贩已采用的软件，没有把订阅方案当成摊贩实际付款，没有把金融证券的 stock 当作实体备货，也没有将缺少用户反馈推为满意、需求或不愿付费。发现的问题主要是局部引用边界与解释准确性，**不是已确认的摊贩需求／支付证据造假**。

建议先修复下面的明确问题，再将其保留为“产品自述及证据不足的背景解释”。本包不支持对核心需求、支付意愿、中文语言市场、反算法意见或最终报告质量作通过判断。

## 实际覆盖与边界

- 唯一读取的输入是 `prisma/backups/verification/bench-v07/blind-review-20260929/audit-5bc959845fe3.json`。未读取引擎、接口、运行代码、其他包或历史报告；未猜测来源；未调用外部模型、API 或网页。
- 完整阅读全部 **17/17** 份 `evidence.text`（合计 42,725 字符），及这 17 条证据的全部可见元数据，包括标题、作者、URL、language、market、method、completeness、时间、storefront 和 hypothesisIds。
- 逐项完整阅读 **73/73** 条 audit 的 quote、originalStatement、audienceFit、grounding、role、reason、limitations；其中 **68** 条有 groundedStatement，**5** 条 unsupported 没有该字段（#43–#46、#70）。未把缺字段自行填成被审核内容。
- 73 条引用中有 **53 个不同 quote 文本**；重复 quote 仍逐条与各自解释核对。不是仅抽样阅读。
- 完整阅读指包内保存的完整 `text`，不是重新访问完整 App Store 页面、评论区或产品实际界面。`completeness=full` 是包内元数据，不意味着包含用户评价。工程层的逐字 quote 匹配不是本次语义正确性的依据。
- `originalStatement` 仅视为待审核抽取；它包含的过度概括不自动算作最终解释的错误。已被 groundedStatement 删除、并由 reason 明确否定的部分，不重复计错。

按包内字段统计（仅描述分布，不是正确率）：H3 61 条、H4 12 条；context 56、irrelevant 17；uncertain 52、mismatch 21；explicit 9、qualified 59、unsupported 5。所有 17 份都是英文产品描述，market/storefront 均为 us。**US storefront 不是用户地域，英文不是美国用户证据。** 例如 Upstox 正文提及 Indians 和印度金融市场语境；不能从其 US 上架位置推成美国摊贩市场证据。

## 明确需要修正的问题

### 1. audit #33：Partender 的相邻功能越界；营销统计限定丢失

- 证据：`cmumpha7o00u9hvv8dxokmplv`；H3；目前为 uncertain / qualified / context。
- 本条 quote 的实际功能文字是：`Build a virtual "blueprint" of your venue`、`Main Bar, Back Bar, Stock Room`、`tap where the liquor level is on the real image of the bottle`，以及算法准确度自述。quote 止于 `Retail & Wholesale Dollars ($).` 后。
- groundedStatement 却额外写：`it adds that beer, wine, smallwares, kegs and food can also be inventoried`。这五类物品出现在后面的 **INVENTORY ANYTHING** 段落，**不在本条 quote 中**。原文确有这一营销功能，但此处不能当作当前引用的支持；reason 和 limitations 都没有提示这一越界。
- 同一 groundedStatement 写 `The description states 60-80% of bars and restaurants fail within three years`。quote 实为 `there's an average 23% shrinkage ... which causes 60-80% of bars and restaurants to fail ... or lose tons in revenue`。当前压缩去掉了“或损失收入”这个分支，变成更确定的失败率陈述。`The description states` 仍保留了来源归属，因此不宜叫作独立事实认证；但摘要并不忠实，且该统计本来就是未经核验的广告因果主张。
- 修正：删除物品扩展清单，或另用覆盖该段的独立 quote；统计直接删去最安全。如要保留，必须写成厂商关于损耗与“失败或损失收入”的未经核验主张，不得改造成一般失败率。保留“酒吧场景相邻、摊贩适配未知”的判断。

### 2. audit #58：1inventory 借入下一段的存储位置与视图功能

- 证据：`cmumphjm40109hvv895nz6554`；H3；目前为 uncertain / qualified / context。
- 本条 quote 说 `1inventory is built around Google Sheets: you own the spreadsheet`，并止于 `Assign products to locations like Shelf A, Warehouse 2, or Kitchen.`
- groundedStatement 加入 `a Google Sheet in the user's own Google Drive` 和 `with flat or folder grouping`。`your own Google Drive` 与 `flat list view or a folder view grouped by location` 均出现在**下一段**，也就是 #59/#60 的 quote，而非 #58。
- 这不是产品功能凭空杜撰，而是当前 quote 的支持边界失守。reason 虽正确剔除了 team sharing 和 custom fields，却漏掉这两个新增细节；“qualified”标签不能替代具体收窄。
- 修正：本条只保留 Google Sheets、用户拥有电子表格、扫码／手工录入、位置分配与明确列出的宽泛用途。Google Drive 和平面／文件夹视图移交 #59/#60 支持，避免同一句无标记借段。

### 3. audit #43：错误声称当前引用没有价格信息

- 证据：`cmumphdhe00vxhvv83hmile2p`；H4；目前为 mismatch / unsupported / irrelevant，且无 groundedStatement。
- quote 明确包含：`Realtime Stock Screener app for iOS is free`。
- limitations 却写 `No pricing/price-tier detail appears in this particular quote.`。`free` 本身就是广告价格信息；“没有详细付费档位”与“没有价格信息”不能混为一谈。相邻 #44 正确认出 free，反衬本条措辞不一致。
- 修正为：“本条宣称 app 免费，但没有详细付费档位及用户实际付款观察。”**仍应维持金融软件与摊贩备货无关**；不应因为认出免费价格，就将其变成目标人群的支付或不支付证据。

### 4. audit #55/#56：补全被截断的 ETF；#56 的解释提及本条不存在的 MTF 行

- 证据：`cmumphfk200wxhvv8jki7rdd9`；H3；目前两条均为 mismatch / qualified / irrelevant。
- 两条 quote 的末尾都是 `-Up to 90% margin against Stocks/SGBs/E`。groundedStatement 则完整写成 `stocks/SGBs/ETFs`；`TFs for Options` 是下一段、#57 quote 的开头。
- #56 limitations 还说 `90% margin/MTF lines ... here`，但 MTF 行实际在下一段：`Up to 4X leverage via MTF (Equity Delivery)`。
- 这是**较轻的单位引用精度问题**：完整原文足以确认 ETF 拼接，不是凭空捏造产品，也不改变金融领域排除结论。但若解释声称仅由当前 quote 支持，应标明截断与相邻上下文，或省略 ETF/MTF 细节；不能一边排除其他相邻功能，一边无标记补入这些内容。

## 次要措辞／限定风险，不直接计作重大错误

| audit | 核查内容与保守建议 |
| --- | --- |
| #38 | quote 开头是残片 `e a picture of it, and our proprietary algorithms will do the rest`，随后才是云端 dashboard 的 COGS、consumption graphs、usage reports。原 originalStatement 把报告说成由照片生成；groundedStatement 已改为两个并列自述，**没有再次明确断言因果链，因此不计主要错误**。但 reason 应进一步明确：完整上下文中的拍照针对数据库没有的物品，不证明 COGS／图表／报告由照片直接生成。limitations 的“Algorithm accuracy is vendor-claimed”也不是本条 quote 实际出现的准确度信息。 |
| #54 | quote 开头已明确列出 `Stocks, Mutual Funds, IPOs`，groundedStatement 正确保留；limitations 又说 `Mutual funds/IPO details come from the source opening/other units`，容易误读成这两类产品本身不在引用中。宜写成“本条列出基金与 IPO，但具体功能细节在其他段落”；不要误排本条确有的类别信息。 |
| #68 | quote 有 `Widely used in industries ... manufacturing or retail`；groundedStatement 正确说这是自我宣传。limitations 的 `Advertised industries are not claimed as actual customers` 不够准确：正文至少已经声称这些行业广泛使用。宜改成“行业使用量／实际用户尚无独立验证”，区别“没有声称使用”与“使用声称未验证”。另外 `Setupion` 是明显的文字瑕疵。 |
| #70 | quote 明确有 `An additional web interface for advanced reporting and management`。原复合抽取的扫码、分类、低库存邮件等确不在本条，故不要求把其 unsupported 改成支持；但 reason 末句 `No new quotation or feature is supplied by this citation` 太绝对。可准确保留“本条仅有 web interface / advanced reporting 的广告背景，不能支持原复合功能列表”。 |

## 关键正确处理：不要把已修正的原抽取再次当错

- #5–#8 对 SOS Inventory 的移动功能、补货点、制造与履约／销售模块分别限定 quote；#6 明确保留 `Calculate Reorder Points Based on Historical Data`，没有因为缺少周末场景就否定该功能。
- #10/#11 分开保留 Stock-IT 的 `Forecasting Stocks` 与 Stock-In/Stock-Out/Stock Trends 报告，没有从“广泛库存工具”推出产品不可能做需求预测。
- #16、#25、#30、#50/#51、#65、#69 均基本区分“未提及目标人群／活动预测”与“明确不适用／没有该功能”。未见将普通库存工具系统性过度排除为 mismatch。
- #31–#37 将 Partender 视为相邻库存领域，#32/#37 保留广告中署名客户证言的存在，同时指出厂商挑选、未经独立验证；没有把这些证言误叫成周末摊贩独立反馈。#33 的局部错误需单独修正，不代表其全部人群判断失当。
- #21–#29、#40–#46 在支付方面基本区分“收费／免费／续费条款”“采购功能”“目标人群实际付款”。本包没有实际付款观察。#43 的价格遗漏属于局部描述错误，不使 H4 获得支持。
- #13/#14、#18–#23、#43–#46、#54–#57、#71–#73 根据证券／期权／基金交易内容识别 stock 的领域歧义，而非仅凭来源标题或英文关键词排除。
- #1–#3、#28/#29 对“没有评价”主要收窄为当前 quote，避免从局部缺失推断全网缺失或满意度。

## 全量阅读索引

下表是实际逐条核查覆盖，不代表逐条自动通过；具体问题以上述条目为准。

| 已完整读原文与元数据的产品 | 已读 audit 序号（1-based，按 JSON 数组顺序） |
| --- | --- |
| Penny Stocks Screener: AI Scan | 18, 19, 20, 21, 22, 23 |
| Inventory Management Boxflow | 24, 25, 26, 27, 28, 29 |
| Tookstock: Inventory Tracker | 40, 41, 42 |
| Stock Scanner Screener AI | 2, 3, 71, 72, 73 |
| Partender - Bar Inventory | 31, 32, 33, 34, 35, 36, 37, 38 |
| Inventory Now: Stock Tracker | 15, 16, 17 |
| Realtime Stock Screener | 43, 44, 45, 46 |
| SOS Inventory Software | 4, 5, 6, 7, 8 |
| Upstox: Demat, Stock, MF, IPO | 54, 55, 56, 57 |
| Stockzure,Inventory Management | 1, 68, 69, 70 |
| Retail Inventory | 39 |
| 1inventory | 58, 59, 60, 61 |
| Akkad - Inventory Management | 30 |
| Trade Signals - Stocks Options | 13, 14 |
| Telesto: Inventory Management | 47, 48, 49, 50, 51, 52, 53 |
| Stock-It | 9, 10, 11, 12 |
| StockM8 Inventory Made Simple | 62, 63, 64, 65, 66, 67 |

## 本包不能证明的事

本包只有新保存解释，没有最终报告，也没有直接访谈、调查、销售或付款材料。所有原文都是英文产品描述；没有中文源文，不能判断中文市场需求或声称中英文调查同等充分。H1、H2、H5 未出现在这 73 条 audit 中；不能把这一个包的缺失外推为整个调查没做过，也不能替未提供的部分验收。

12 个库存相关产品可作为宽泛竞争／替代方案的厂商自述背景，5 个金融投资产品不构成实体备货工具证据。即使前者有补货阈值、历史补货点、预测、离线等宣称，也仍需目标摊贩的实际工作流与独立体验验证；这些材料本身不能建立未满足需求、真实效果、采用率、支付意愿，或“靠经验所以拒绝算法”的反对意见。

最终保守状态：**完整包内模型复核已完成；存在待修订的局部语义缺陷；不授予人工验收／端到端调查通过。**
