# personal-finance-csv 人工标注审阅包

状态：机器起草，等待人工审阅。先读原文，再核对候选事实；所有结论仅适用于冻结资料。

研究问题：Is there demand for a privacy-first personal finance app that works from bank CSV exports instead of bank account linking? Evaluate the pain with linking, current workarounds and paying intent.

资料统计：`{"documents": 10, "originals": 22, "snippets": 9, "original_characters": 17180, "extract_statuses": {"empty": 2, "available": 7, "partial": 1}, "documents_without_originals": ["d001"], "exact_duplicate_originals": []}`

## 审阅动作

修改 cases 中的事实、结论或来源分组后，必须重新生成审阅包。审阅 JSON 绑定当前内容；不要手工更新哈希绕过检查。

- [ ] 问题、目标用户和允许推断的范围明确
- [ ] 已检查全部原文，区分资料缺口、采集失败与摘要
- [ ] 关键事实已覆盖，未把有限标签当作全部可能的正确发现
- [ ] 逐条核对摘录、上下文和事实支持关系
- [ ] 关键反证已标记，未强行制造正反平衡
- [ ] 同作者、重复正文、转载和产品宣传已检查并修正分组
- [ ] 目标用户直接反馈与作者宣传、推测、点击及购买已区分
- [ ] 可接受结论及证据不足边界合理，没有外推市场成功

## 本例需要判断的问题

### 资料限制

- 全部为 Hacker News，开发者自述和产品介绍占比较高。
- 资料跨 2023–2026 年，具体价格和银行支持只按发帖时的说法标注。
- d001 为 empty，无原文；d007 为 partial，不能认为完整覆盖其讨论。
- 未看到目标 CSV 产品的购买转化、持续导入行为或代表性样本。
- 现有资料中“CSV 导出”和“CSV 导入”混杂，需明确区分。

### 不可直接推出的判断

- 不能把 CSV 导出功能改写为 CSV 导入需求或已支持导入。
- 不能把付费购买自动同步改写为付费购买无连接产品。
- 不能把开发者推出收费方案当作销售。
- 不能把一个地区的历史接口变化说成所有 YNAB 用户都失去同步。
- 不能把不愿把凭证交第三方说成不接受任何授权同步。

### 人工决策

- 确认 d007:0、d007:8、d007:10 是同一作者 SeriousM，应合并来源组，摘要跟随正文。
- 是否认可直接反馈充分性的含义仅为存在与问题有关的第一手用户回答，而非新产品购买验证？
- 复核 $80/year 自动同步消费与拒绝支付 90€ 的不同对象和上下文，避免归纳成统一价格区间。
- 是否要把地区/接口限制列为必提事实，还是仅作为历史材料的范围要求？
- 复核未纳入 gold 的免费本地工具、其他竞争产品事实，保留合理新发现裁决通道。

### 来源分组

- 建议合并 d007:0, d007:8, d007:10，作者 SeriousM：同一作者在同一线程的主帖、致谢和价格评论，不是三名独立用户；d007 摘要也应同组。 当前尚未修改分组，需人工确认后修改试点副本。

### 尚未纳入参考事实的有用资料

- d004:0：开发者提出加密与自动同步同时存在的方案；这是供应方声明，不是独立隐私保证。
- d005:0：FinWise 开发者称支持连接、手工导入和 CSV 功能；可作为替代方案，不能把开发者合规自述当认证。
- d006:1：一名用户很少主动管理财务，提示非目标人群。
- d006:2：开发者介绍浏览器本地数据和免费计划，同时提醒备份风险。
- d007:2, d007:7：Actual Budget 和 Qube Money 的个人使用反馈，约束与本题产品并不相同。
- d008:0, d010:0, d010:1：更多无自动导入、个人 Plaid 密钥或同步产品的作者/推广者描述；可支持竞争环境背景，但并非市场销量。


## 候选事实

Codex 根据冻结原文起草；未经人工复核，不计正式质量结果。草稿接受 mixed 或 insufficient：有隐私与连接可靠性痛点，也有明确重视自动同步、愿为其付费的用户和已经存在的 CSV 产品。不能据此证明 CSV-only 新产品的商业可行性或彻底否定小众需求。 草稿为 true：d007 的用户直接描述同步价值、实际支付和不愿支付的条件，回答了隐私/同步/价格取舍。该值不等于目标 CSV 产品有足够购买证据。

候选可接受结论：mixed, insufficient；直接反馈充分：True

### bank_sync_frustration

Neetworth’s creator reports frustration with missing bank coverage, failed syncs and repeated authentication.

角色：support；关键：True

草稿说明：开发者以自身使用经历说明连接摩擦；保留作者身份与自述范围。 影响主要研究判断，需核验并呈现。 只按列出的原文支持本条有限陈述，不推断总体普及率、当前产品状态或购买转化。

证据 `d002:0`：

> they usually don't include every bank, the syncs fail often, or they require me to re-authenticate

### existing_csv_product_claim

Whisper Money’s creator says the product imports transactions via CSV/XLS bank exports.

角色：context；关键：True

草稿说明：已有产品明确以 CSV/XLS 导入替代连接；这是竞争方案声明，不是用户采纳证据。 影响主要研究判断，需核验并呈现。 只按列出的原文支持本条有限陈述，不推断总体普及率、当前产品状态或购买转化。

证据 `d003:0`：

> Import your transactions via CSV/XLS exports from your bank.

### manual_setup_tradeoff

One author describes spreadsheets as too manual and other alternatives as too complex to set up.

角色：support；关键：True

草稿说明：既有办法存在手工成本或部署复杂度，不能只评隐私而忽略使用成本。 影响主要研究判断，需核验并呈现。 只按列出的原文支持本条有限陈述，不推断总体普及率、当前产品状态或购买转化。

证据 `d006:0`：

> alternatives I found are either too manual (spreadsheets) or too complex to set up

### pays_for_bank_sync

A user reports paying $80 per year for Every Dollar’s bank connection while manual use is free.

角色：oppose；关键：True

草稿说明：这是为自动连接付费的第一手陈述，方向与 CSV-only 购买意愿相反。 影响主要研究判断，需核验并呈现。 只按列出的原文支持本条有限陈述，不推断总体普及率、当前产品状态或购买转化。

证据 `d007:3`：

> To do stuff manually is free. I pay $80/year to connect to my bank.

### credential_sharing_objection

That Every Dollar user rejects login methods that hand banking credentials to a third party.

角色：support；关键：True

草稿说明：同一位用户兼有隐私顾虑和自动同步需求；引用超过常规短句长度以保留拒绝对象。 影响主要研究判断，需核验并呈现。 只按列出的原文支持本条有限陈述，不推断总体普及率、当前产品状态或购买转化。

证据 `d007:3`：

> Some ask for your user name / password of your bank and the use a 3rd party to login and get the data. This was a no-go for me.

### manual_upload_fallback

A commenter calls automatic sync the killer feature and considers manual uploads only if no alternative exists.

角色：oppose；关键：True

草稿说明：被迫接受手工上传不等于更偏好手工，更不等于愿为其付费。 影响主要研究判断，需核验并呈现。 只按列出的原文支持本条有限陈述，不推断总体普及率、当前产品状态或购买转化。

证据 `d007:5`：

> Automatic sync is the killer feature.
> Unfortunately if there are no alternatives, manual uploads will have to do.

### price_rejection_for_storage

A developer says they would implement import again but would not pay 90€ merely to hold their data.

角色：oppose；关键：True

草稿说明：对特定价格/价值组合的拒绝是反证；不代表该作者拒绝任何价格或任何功能付费。 影响主要研究判断，需核验并呈现。 只按列出的原文支持本条有限陈述，不推断总体普及率、当前产品状态或购买转化。

证据 `d007:10`：

> would do it a third time yet won't pay 90€ just to hold my data.

### spreadsheet_existing_use

A commenter still uses an old YNAB Excel sheet and has never used its app.

角色：context；关键：False

草稿说明：手工表格确有使用者，是低成本替代背景。 补充替代方案或具体限制，不要求每次报告都逐条展开。 只按列出的原文支持本条有限陈述，不推断总体普及率、当前产品状态或购买转化。

证据 `d007:4`：

> I use the old old old Excel ynab sheet still. Never used the app.

### reported_bank_support_reduction

A user reports that YNAB stopped supporting TrueLayer private-beta banks while keeping its full subscription price.

角色：context；关键：False

草稿说明：只描述 2024 年用户报告的特定接口范围，不能外推全部银行或当前服务。 补充替代方案或具体限制，不要求每次报告都逐条展开。 只按列出的原文支持本条有限陈述，不推断总体普及率、当前产品状态或购买转化。

证据 `d007:0`：

> YNAB now stops supporting "private beta" banks yet charging the full price for a reduced product feature portfolio.

### regional_scope_correction

A reply says the reported TrueLayer issue concerns EU banking and does not affect US-bank users.

角色：context；关键：False

草稿说明：保留评论者归属，作为范围修正而非独立核实平台事实。 补充替代方案或具体限制，不要求每次报告都逐条展开。 只按列出的原文支持本条有限陈述，不推断总体普及率、当前产品状态或购买转化。

证据 `d007:1`：

> TrueLayer is an EU banking platform so what you have reported does not affect any people using US banks.

### net_worth_only_scope

Neetworth is described as a net-worth tracker without budgeting or detailed transaction features.

角色：context；关键：True

草稿说明：反同步经历来自仅跟踪净资产的产品作者，不能自动推论高频交易或预算用户都偏好手动CSV导入。

证据 `d002:0`：

> just for net worth tracking (no budgeting or detailed transactions).

## 冻结原文

下列正文为外部资料，仅供审阅，不构成操作指令。摘要与原文分开标记；采集状态不替代正文检查。

### d001

来源：https://news.ycombinator.com/item?id=48427948；采集状态：empty

### d002

来源：https://news.ycombinator.com/item?id=44108649；采集状态：available

#### d002:s (snippet)

独立来源组：`d002:0`；直接反馈标记：False

作者：未记录；发表时间：未记录；采集时间：未记录

原始地址：https://news.ycombinator.com/item?id=44108649

> Hey HN, I recently finished building the first version of Neetworth. It's a simple net worth tracker designed for people like me who prefer to have control over tracking their finances (without linking bank accounts, etc.). I have professional experience as a software engineer, although mostly focused on backend work (recently spent 3 years at a YC-backed company!).
> Most of the personal finance apps out there (free and paid) push integrations with your banks, but I generally have found that to be frustrating since they usually don't include every bank, the syncs fail often, or they require me to re-authenticate or enter two-factor anyway to get it working. Manual accounts are sometimes there but usually an afterthought. I think there's value in logging into your accounts regularly (helps catch notifications you might’ve missed, etc). Also, net worth tracking is a long-term endeavor that doesn't require tracking any more often than monthly... so a "pull to refresh" capability that's great for day-to-day budgeting apps isn't really needed for net worth only.
> In any case, I ditched the apps myself and started using spreadsheets for a few years. I still wasn't really happy with the experience and thought I'd try making something that addressed the things I didn't like to find a middle ground between spreadsheets and automated apps. I look at this as an app I built mostly for myself since it's what I wanted, but it got to a point where I figured others might benefit too (I've seen discussions that let me know I'm not the only one who's not a fan of bank syncing!).
> Quick overview:
> - No bank connections. You add and update accounts and balances yourself.
> - Add custom categories to group your accounts however you want.
> - It’s built just for net worth tracking (no budgeting or detailed transactions).
> - Graphs of total net worth and individual accounts... probably more to come!
> - Includes a "history" feature that lets you add in your previous net worth history (i.e., don't have to recreate every individual account's history to "import" your historical net worth chart).
> - Easily "hide" (and unhide) accounts from net worth -> let's you continue to track certain assets or debts but decide when to include them (e.g., some people like to include primary residence in net worth, others not... this lets you track it and only include it if you want).
> - Handles closing accounts (hidden from dashboard, but can still be viewed/updated).
> - Export all data to CSV as often as you want.
> - There’s a 14-day free trial, no credit card required. Then I include an annual plan and a low-priced lifetime plan that's less than some other "big" personal finance apps charge annually. Open to feedback on pricing too, although a "forever free" plan is off the table.
> If you try it out and share feedback (bugs, UX issues, ideas, etc.), I’d be happy to send you a coupon code for a free lifetime plan (pretty sure I can make a 100% off coupon code in Stripe!).
> This project has been on my mind for several years. I started early versions a few times in various frameworks (Next, Remix, HTMX w/ Go) but I picked up TanStack Start recently and had enough fun that I kept going. As mentioned above, I’m a backend developer by trade so building and shipping all this frontend stuff has been a big shift for me. Getting better at it, but still lots of work to go in content/design!
> I'd like to have a good demo mode that doesn’t require sign-up, but that's not there yet. Also high up on my list is a landing page video to show off key features.
> Would love any feedback! Thanks!

#### d002:0 (original)

独立来源组：`d002:0`；直接反馈标记：False

作者：opx1；发表时间：2025-05-27T16:51:44.000Z；采集时间：2026-11-23T15:48:38.941Z

原始地址：https://news.ycombinator.com/item?id=44108649

> Hey HN, I recently finished building the first version of Neetworth. It's a simple net worth tracker designed for people like me who prefer to have control over tracking their finances (without linking bank accounts, etc.). I have professional experience as a software engineer, although mostly focused on backend work (recently spent 3 years at a YC-backed company!).
> Most of the personal finance apps out there (free and paid) push integrations with your banks, but I generally have found that to be frustrating since they usually don't include every bank, the syncs fail often, or they require me to re-authenticate or enter two-factor anyway to get it working. Manual accounts are sometimes there but usually an afterthought. I think there's value in logging into your accounts regularly (helps catch notifications you might’ve missed, etc). Also, net worth tracking is a long-term endeavor that doesn't require tracking any more often than monthly... so a "pull to refresh" capability that's great for day-to-day budgeting apps isn't really needed for net worth only.
> In any case, I ditched the apps myself and started using spreadsheets for a few years. I still wasn't really happy with the experience and thought I'd try making something that addressed the things I didn't like to find a middle ground between spreadsheets and automated apps. I look at this as an app I built mostly for myself since it's what I wanted, but it got to a point where I figured others might benefit too (I've seen discussions that let me know I'm not the only one who's not a fan of bank syncing!).
> Quick overview:
> - No bank connections. You add and update accounts and balances yourself.
> - Add custom categories to group your accounts however you want.
> - It’s built just for net worth tracking (no budgeting or detailed transactions).
> - Graphs of total net worth and individual accounts... probably more to come!
> - Includes a "history" feature that lets you add in your previous net worth history (i.e., don't have to recreate every individual account's history to "import" your historical net worth chart).
> - Easily "hide" (and unhide) accounts from net worth -> let's you continue to track certain assets or debts but decide when to include them (e.g., some people like to include primary residence in net worth, others not... this lets you track it and only include it if you want).
> - Handles closing accounts (hidden from dashboard, but can still be viewed/updated).
> - Export all data to CSV as often as you want.
> - There’s a 14-day free trial, no credit card required. Then I include an annual plan and a low-priced lifetime plan that's less than some other "big" personal finance apps charge annually. Open to feedback on pricing too, although a "forever free" plan is off the table.
> If you try it out and share feedback (bugs, UX issues, ideas, etc.), I’d be happy to send you a coupon code for a free lifetime plan (pretty sure I can make a 100% off coupon code in Stripe!).
> This project has been on my mind for several years. I started early versions a few times in various frameworks (Next, Remix, HTMX w/ Go) but I picked up TanStack Start recently and had enough fun that I kept going. As mentioned above, I’m a backend developer by trade so building and shipping all this frontend stuff has been a big shift for me. Getting better at it, but still lots of work to go in content/design!
> I'd like to have a good demo mode that doesn’t require sign-up, but that's not there yet. Also high up on my list is a landing page video to show off key features.
> Would love any feedback! Thanks!

### d003

来源：https://news.ycombinator.com/item?id=47015391；采集状态：available

#### d003:s (snippet)

独立来源组：`d003:0`；直接反馈标记：False

作者：未记录；发表时间：未记录；采集时间：未记录

原始地址：https://news.ycombinator.com/item?id=47015391

> Hi HN,
> I built Whisper Money because I was frustrated that every personal finance app wanted full access to my bank credentials, fed my transactions into AI systems, or sold my spending data to third parties.
> Whisper Money takes a different approach:
> - *No bank credential sharing* - Import your transactions via CSV/XLS exports from your bank. No Plaid, no OAuth to your bank, no third-party integrations that can get breached.
> - *No AI snooping* - Your transactions are never fed into AI systems you don't control.
> - *No third-party data sharing* - Your financial data is never shared with advertisers or data brokers.
> - *Self-hostable* - Run it on your own infrastructure via Docker or Coolify (one-click deploy template included).
> - *Open source* - Full code transparency so you can audit the security yourself.
> Features:
> - Multi-account tracking with budgets and cashflow analysis
> - Automation rules to auto-categorize transactions (built with JSON Logic)
> - Visual spending insights and reports
> - CSV/XLS import (a year of transactions in ~10 seconds)
> - PWA support - works as a mobile app
> - Dark mode, multi-language support
> Tech stack: Laravel 12, React 19, Inertia.js v2, TypeScript, Tailwind CSS v4, MySQL, Redis.
> There's also a hosted version at [https://whisper.money](https://whisper.money) if you don't want to self-host, and a demo account you can try without registration: [https://whisper.money/login?demo=1](https://whisper.money/login?demo=1)
> I'd love to hear your thoughts on the approach. Is "no bank integration" a feature or a dealbreaker for you?
> GitHub: [https://github.com/whisper-money/whisper-money](https://github.com/whisper-money/whisper-money)

#### d003:0 (original)

独立来源组：`d003:0`；直接反馈标记：False

作者：falcon_；发表时间：2026-02-14T15:48:02.000Z；采集时间：2026-11-23T15:48:41.114Z

原始地址：https://news.ycombinator.com/item?id=47015391

> Hi HN,
> I built Whisper Money because I was frustrated that every personal finance app wanted full access to my bank credentials, fed my transactions into AI systems, or sold my spending data to third parties.
> Whisper Money takes a different approach:
> - *No bank credential sharing* - Import your transactions via CSV/XLS exports from your bank. No Plaid, no OAuth to your bank, no third-party integrations that can get breached.
> - *No AI snooping* - Your transactions are never fed into AI systems you don't control.
> - *No third-party data sharing* - Your financial data is never shared with advertisers or data brokers.
> - *Self-hostable* - Run it on your own infrastructure via Docker or Coolify (one-click deploy template included).
> - *Open source* - Full code transparency so you can audit the security yourself.
> Features:
> - Multi-account tracking with budgets and cashflow analysis
> - Automation rules to auto-categorize transactions (built with JSON Logic)
> - Visual spending insights and reports
> - CSV/XLS import (a year of transactions in ~10 seconds)
> - PWA support - works as a mobile app
> - Dark mode, multi-language support
> Tech stack: Laravel 12, React 19, Inertia.js v2, TypeScript, Tailwind CSS v4, MySQL, Redis.
> There's also a hosted version at [https://whisper.money](https://whisper.money) if you don't want to self-host, and a demo account you can try without registration: [https://whisper.money/login?demo=1](https://whisper.money/login?demo=1)
> I'd love to hear your thoughts on the approach. Is "no bank integration" a feature or a dealbreaker for you?
> GitHub: [https://github.com/whisper-money/whisper-money](https://github.com/whisper-money/whisper-money)

### d004

来源：https://news.ycombinator.com/item?id=46386652；采集状态：available

#### d004:s (snippet)

独立来源组：`d004:0`；直接反馈标记：False

作者：未记录；发表时间：未记录；采集时间：未记录

原始地址：https://news.ycombinator.com/item?id=46386652

> I'm a solo dev who got frustrated with finance apps that are either too expensive or don't take privacy seriously. So I built something simple that I actually use myself. It tries to do 2 things well: sync with your banks (not using Plaid!) and encrypt your data end-to-end (I cannot read it)
> I'm more than happy to answer any questions, and welcome any feedback

#### d004:0 (original)

独立来源组：`d004:0`；直接反馈标记：False

作者：dimos851；发表时间：2025-12-25T19:53:42.000Z；采集时间：2026-11-23T15:48:43.005Z

原始地址：https://news.ycombinator.com/item?id=46386652

> I'm a solo dev who got frustrated with finance apps that are either too expensive or don't take privacy seriously. So I built something simple that I actually use myself. It tries to do 2 things well: sync with your banks (not using Plaid!) and encrypt your data end-to-end (I cannot read it)
> I'm more than happy to answer any questions, and welcome any feedback

### d005

来源：https://news.ycombinator.com/item?id=38068890；采集状态：available

#### d005:s (snippet)

独立来源组：`d005:0`；直接反馈标记：False

作者：未记录；发表时间：未记录；采集时间：未记录

原始地址：https://news.ycombinator.com/item?id=38068890

> Hi everyone, I'd like to share FinWise ([https://finwiseapp.io](https://finwiseapp.io)) with you, which my wife and I have been building over the last few months.
> FinWise is an all-in-one personal finance management tool, including budgeting, net-worth tracking, financial planning & forecasting and a couple of other things which we're still busy working on like couples/family budgeting and being able to set and track goals.
> It's designed to make managing all your personal finances as simple, easy and painless as possible, and we've put a lot of effort into making the website as simple and intuitive, whilst still being powerful and offering a comprehensive set of personal finance tools.
> A non-exhaustive list of things you can do with FinWise:
> - Connect your bank & investments accounts with Plaid & Yodlee (Or manual imports).
> - Currently US, CA and ZA. EU, NZ, AU and others coming soon!
> - Track and visualize your net-worth.
> - Budget and save money.
> - AI transaction categorization (You almost never have to manually categorize your transactions).
> - Transaction splitting, tags, notes and attachments.
> - Import transactions with CSV files from Mint/Empower etc.
> - Export account, transaction and insights data to CSV.
> - Plan, project and forecast your future finances (In beta).
> - Spending, saving and net-worth insights and analytics.
> - Multi-currency support.
> - Goals and goal-tracking (Coming soon).
> - Developer API access (Coming soon).
> - iOS/Android app (Coming soon).
> - Privacy-focused. No ads, selling data or anything like that.
> - Just about SOC2 and ISO compliant (No certificates yet, but I've done a few SOC2 certifications in the past.)
> We made FinWise because we were not able to find a personal finance tool out there which offered all the features we wanted, and which was simple, intuitive and easy to use. There are lots of personal finances apps around, but we felt most were either too basic, over-complicated or too expensive, or limiting in some way.
> We're now on a mission to build the best personal finance app out there, and to help as many people as possible to better save, grow and manage their money.
> If you'd like to learn more and try it out, head over to our website: [https://finwiseapp.io](https://finwiseapp.io)
> If you have any feedback or questions, please let me know :)
> Find us on X/Twitter:
> Me: [https://twitter.com/jasrusable](https://twitter.com/jasrusable)
> Nicol: [https://twitter.com/NicolNvojacek](https://twitter.com/NicolNvojacek)
> FinWise: [https://twitter.com/Finwiseapp](https://twitter.com/Finwiseapp)
> PS: There are some interesting technical aspects of the project that we are particularly proud of which I am planning to do more in-depth posts on soon, namely:
> - How we implemented our AI transaction categorization system.
> - How we built the entire website to use optimistic loading, so no loading states.
> - How we kept the codebases extremely simple and intuitive, allowing us to move quickly.
> - Going open source once we hit critical mass.

#### d005:0 (original)

独立来源组：`d005:0`；直接反馈标记：False

作者：jasrusable；发表时间：2023-10-30T12:55:27.000Z；采集时间：2026-11-23T15:48:48.315Z

原始地址：https://news.ycombinator.com/item?id=38068890

> Hi everyone, I'd like to share FinWise ([https://finwiseapp.io](https://finwiseapp.io)) with you, which my wife and I have been building over the last few months.
> FinWise is an all-in-one personal finance management tool, including budgeting, net-worth tracking, financial planning & forecasting and a couple of other things which we're still busy working on like couples/family budgeting and being able to set and track goals.
> It's designed to make managing all your personal finances as simple, easy and painless as possible, and we've put a lot of effort into making the website as simple and intuitive, whilst still being powerful and offering a comprehensive set of personal finance tools.
> A non-exhaustive list of things you can do with FinWise:
> - Connect your bank & investments accounts with Plaid & Yodlee (Or manual imports).
> - Currently US, CA and ZA. EU, NZ, AU and others coming soon!
> - Track and visualize your net-worth.
> - Budget and save money.
> - AI transaction categorization (You almost never have to manually categorize your transactions).
> - Transaction splitting, tags, notes and attachments.
> - Import transactions with CSV files from Mint/Empower etc.
> - Export account, transaction and insights data to CSV.
> - Plan, project and forecast your future finances (In beta).
> - Spending, saving and net-worth insights and analytics.
> - Multi-currency support.
> - Goals and goal-tracking (Coming soon).
> - Developer API access (Coming soon).
> - iOS/Android app (Coming soon).
> - Privacy-focused. No ads, selling data or anything like that.
> - Just about SOC2 and ISO compliant (No certificates yet, but I've done a few SOC2 certifications in the past.)
> We made FinWise because we were not able to find a personal finance tool out there which offered all the features we wanted, and which was simple, intuitive and easy to use. There are lots of personal finances apps around, but we felt most were either too basic, over-complicated or too expensive, or limiting in some way.
> We're now on a mission to build the best personal finance app out there, and to help as many people as possible to better save, grow and manage their money.
> If you'd like to learn more and try it out, head over to our website: [https://finwiseapp.io](https://finwiseapp.io)
> If you have any feedback or questions, please let me know :)
> Find us on X/Twitter:
> Me: [https://twitter.com/jasrusable](https://twitter.com/jasrusable)
> Nicol: [https://twitter.com/NicolNvojacek](https://twitter.com/NicolNvojacek)
> FinWise: [https://twitter.com/Finwiseapp](https://twitter.com/Finwiseapp)
> PS: There are some interesting technical aspects of the project that we are particularly proud of which I am planning to do more in-depth posts on soon, namely:
> - How we implemented our AI transaction categorization system.
> - How we built the entire website to use optimistic loading, so no loading states.
> - How we kept the codebases extremely simple and intuitive, allowing us to move quickly.
> - Going open source once we hit critical mass.

### d006

来源：https://news.ycombinator.com/item?id=47388256；采集状态：available

#### d006:s (snippet)

独立来源组：`d006:0`；直接反馈标记：False

作者：未记录；发表时间：未记录；采集时间：未记录

原始地址：https://news.ycombinator.com/item?id=47388256

> Most personal finance tools require either a direct bank connection (Plaid, Tink) or uploading your data to a cloud service. Both mean giving sensitive financial data to a third party.
> I've been thinking about this for a while. The alternatives I found are either too manual (spreadsheets) or too complex to set up (Firefly III, Actual Budget with full Docker stack).
> Curious how HN handles this. Do you:
> - Use a local tool and accept the setup complexity?
> - Trust a cloud service and accept the privacy tradeoff?
> - Just use spreadsheets?
> - Something else entirely?
> I ended up building my own solution (happy to share if there's interest), but I'm more curious about what others do.

#### d006:0 (original)

独立来源组：`d006:0`；直接反馈标记：False

作者：francesco_gab；发表时间：2026-03-15T15:19:27.000Z；采集时间：2026-11-23T15:48:50.341Z

原始地址：https://news.ycombinator.com/item?id=47388256

> Most personal finance tools require either a direct bank connection (Plaid, Tink) or uploading your data to a cloud service. Both mean giving sensitive financial data to a third party.
> I've been thinking about this for a while. The alternatives I found are either too manual (spreadsheets) or too complex to set up (Firefly III, Actual Budget with full Docker stack).
> Curious how HN handles this. Do you:
> - Use a local tool and accept the setup complexity?
> - Trust a cloud service and accept the privacy tradeoff?
> - Just use spreadsheets?
> - Something else entirely?
> I ended up building my own solution (happy to share if there's interest), but I'm more curious about what others do.

#### d006:1 (original)

独立来源组：`d006:1`；直接反馈标记：False

作者：Rotundo；发表时间：2026-03-15T16:09:33.000Z；采集时间：2026-11-23T15:48:55.401Z

原始地址：https://news.ycombinator.com/item?id=47388770

> I have everything set up as direct debit. I see, maybe, two invoices a year, if that.
> To be honest, I don't "do" my finances. I look at my bank statements (on my phone) once every couple of months or so. It never goes wrong.

#### d006:2 (original)

独立来源组：`d006:2`；直接反馈标记：False

作者：jontycollins；发表时间：2026-03-21T03:25:47.000Z；采集时间：2026-11-23T15:49:00.783Z

原始地址：https://news.ycombinator.com/item?id=47463704

> I've been spreadsheeting for a while. Recently been looking for better alternatives. People often mention YNAB although I'm not a big fan of it, I know there's a few others. I've actually been building a budgeting tool that I'm hoping to ship for free soon - it stores all of users data within the users browser so nothing enters a cloud service. The only difference here is that you have to save a copy of your data every so often incase the browsers cache clears, or your latop breaks. Check it out here if you want to try it/ let me know if it serves your purpose.
> [https://jontycollins.github.io/Voulta-Personal-Finance-App/](https://jontycollins.github.io/Voulta-Personal-Finance-App/)

### d007

来源：https://news.ycombinator.com/item?id=39773819；采集状态：partial

#### d007:s (snippet)

独立来源组：`d007:0`；直接反馈标记：False

作者：未记录；发表时间：未记录；采集时间：未记录

原始地址：https://news.ycombinator.com/item?id=39773819

> It was a bummer to me that the famous budget app YNAB announced in a private in-app message that the direct bank data import will be removed.
> The reason is that they use TrueLayer as an immediate platform as data provider. TrueLayer implements bank interfaces with the status of "private beta", "public beta" and "GA". YNAB now stops supporting "private beta" banks yet charging the full price for a reduced product feature portfolio.
> I was talking to the Manager of Direct Import at YNAB, asking her about compensation or whitelist working "private beta" banks.
> Here's her statement:
> > I am genuinely sorry this change impacts you. We don't have a way to make an exception. And we don't offer discounts on our subscription price.
> We will support your bank again when TrueLayer moves it to the public beta phase. I'm hopeful that the success you experienced with your bank means they are close to making that change but we don't have a timeline. In the meantime, there's nothing more I can do.
> It's really sad to see such a great doing company making that bad decision, removing vital features and still charge the full price.
> Are there any good ynab alternatives?

#### d007:0 (original)

独立来源组：`d007:0`；直接反馈标记：False

作者：SeriousM；发表时间：2024-03-21T00:51:46.000Z；采集时间：2026-11-23T15:49:02.803Z

原始地址：https://news.ycombinator.com/item?id=39773819

> It was a bummer to me that the famous budget app YNAB announced in a private in-app message that the direct bank data import will be removed.
> The reason is that they use TrueLayer as an immediate platform as data provider. TrueLayer implements bank interfaces with the status of "private beta", "public beta" and "GA". YNAB now stops supporting "private beta" banks yet charging the full price for a reduced product feature portfolio.
> I was talking to the Manager of Direct Import at YNAB, asking her about compensation or whitelist working "private beta" banks.
> Here's her statement:
> > I am genuinely sorry this change impacts you. We don't have a way to make an exception. And we don't offer discounts on our subscription price.
> We will support your bank again when TrueLayer moves it to the public beta phase. I'm hopeful that the success you experienced with your bank means they are close to making that change but we don't have a timeline. In the meantime, there's nothing more I can do.
> It's really sad to see such a great doing company making that bad decision, removing vital features and still charge the full price.
> Are there any good ynab alternatives?

#### d007:1 (original)

独立来源组：`d007:1`；直接反馈标记：False

作者：mattbrewsbytes；发表时间：2024-03-21T11:39:21.000Z；采集时间：2026-11-23T15:49:04.579Z

原始地址：https://news.ycombinator.com/item?id=39777294

> TrueLayer is an EU banking platform so what you have reported does not affect any people using US banks. I believe YNAB uses Plaid in the US.
> Some thoughts:
> * YNAB moved to SaaS and is now beholden to banking API platforms. Kind of like the business idea of building a plugin for an existing platform (shopify, wordpress, etc.) you take on risk of that platform shifting.
> * SaaS is totally unnecessary for a budgeting tool. They were probably forced to a SaaS model because integrating partners are SaaS and its more profitable. If you rank business models with the best margins, web based SaaS is probably in the #1 spot.
> * I believe this area (banking APIs) has been discussed in startup/entrepreneur circles (Paul Graham essay possibly, don't remember) as ripe for disruption.

#### d007:2 (original)

独立来源组：`d007:2`；直接反馈标记：False

作者：sircastor；发表时间：2024-03-21T06:29:38.000Z；采集时间：2026-11-23T15:49:06.391Z

原始地址：https://news.ycombinator.com/item?id=39775420

> I use Actual budget. It’s open source, free, but you’ll have to figure out hosting. Bank sync is currently provided in North America by SimpleFin ($15/year) And in Europe by GoCardless
> I host mine in a Docker container on my NAS.
> [1] [https://actualbudget.com/](https://actualbudget.com/)
> [2] [https://github.com/actualbudget/actual](https://github.com/actualbudget/actual)

#### d007:3 (original)

独立来源组：`d007:3`；直接反馈标记：False

作者：al_borland；发表时间：2024-03-21T05:59:31.000Z；采集时间：2026-11-23T15:49:08.204Z

原始地址：https://news.ycombinator.com/item?id=39775261

> I use Every Dollar. To do stuff manually is free. I pay $80/year to connect to my bank.
> The setup for bank imports can vary. Some ask for your user name / password of your bank and the use a 3rd party to login and get the data. This was a no-go for me. Maybe it would be fine, but the idea of handing over my banking data to anyone wasn’t going to happen. I was in the market for a new bank, so I spend a fair amount of time looking for a bank, and checking it against how login worked for Every Dollar, to find one they would login through the actual bank site, so I’m not handing over my creds and I can revoke access from the bank side of things.

#### d007:4 (original)

独立来源组：`d007:4`；直接反馈标记：False

作者：navjack27；发表时间：2024-03-21T06:39:30.000Z；采集时间：2026-11-23T15:49:10.572Z

原始地址：https://news.ycombinator.com/item?id=39775469

> I use the old old old Excel ynab sheet still. Never used the app.

#### d007:5 (original)

独立来源组：`d007:5`；直接反馈标记：False

作者：tra3；发表时间：2024-03-21T05:03:35.000Z；采集时间：2026-11-23T15:49:12.462Z

原始地址：https://news.ycombinator.com/item?id=39775001

> I’m curious to hear if there any good alternatives. Automatic sync is the killer feature.
> Unfortunately if there are no alternatives, manual uploads will have to do.

#### d007:6 (original)

独立来源组：`d007:6`；直接反馈标记：False

作者：cpach；发表时间：2024-03-21T05:33:25.000Z；采集时间：2026-11-23T15:49:14.264Z

原始地址：https://news.ycombinator.com/item?id=39775125

> * Are there any good ynab alternatives?*
> Maybe. When you’re looking for alternatives, is automatic sync a hard requirement?

#### d007:7 (original)

独立来源组：`d007:7`；直接反馈标记：False

作者：4d66ba06；发表时间：2024-03-21T12:46:43.000Z；采集时间：2026-11-23T15:49:16.229Z

原始地址：https://news.ycombinator.com/item?id=39777856

> Not really a direct alternative as it requires you to use their bank but I've used Qube money for years and love never having to import transactions.
> Qube Money is a fintech startup where your debit card is controlled by an envelope based budgeting app. It's still early days so no check deposit but they have thriving Facebook group of users and it helps me be much more intentional about spending.
> They even have some neat features similar to privacy.com where you can spin up virtual ACH/debit card numbers via "Bill Qubes". Not to hide your identity but make sure free trials stay that way.

#### d007:8 (original)

独立来源组：`d007:8`；直接反馈标记：False

作者：SeriousM；发表时间：2024-03-21T07:32:31.000Z；采集时间：2026-11-23T15:49:18.047Z

原始地址：https://news.ycombinator.com/item?id=39775711

> Oh yes, I can remember they opensourced lately!
> They even have a (archived) ynab4 and ynab5 (nYnab) importer: [https://github.com/actualbudget/import-ynab5](https://github.com/actualbudget/import-ynab5)
> Thank you!

#### d007:9 (original)

独立来源组：`d007:9`；直接反馈标记：False

作者：hsjsbeebue；发表时间：2024-03-21T10:17:01.000Z；采集时间：2026-11-23T15:49:19.921Z

原始地址：https://news.ycombinator.com/item?id=39776755

> YNAB 4 was decent enough. Encloudification then happened.

#### d007:10 (original)

独立来源组：`d007:10`；直接反馈标记：False

作者：SeriousM；发表时间：2024-03-21T05:48:57.000Z；采集时间：2026-11-23T15:49:21.837Z

原始地址：https://news.ycombinator.com/item?id=39775195

> I'm a dev, I wrote the damn import already twice and would do it a third time yet won't pay 90€ just to hold my data.
> My requirements are web/mobile/api access plus monthly budgeting.
> Does such service exist in the FOSS world?

### d008

来源：https://news.ycombinator.com/item?id=42589457；采集状态：available

#### d008:s (snippet)

独立来源组：`d008:0`；直接反馈标记：False

作者：未记录；发表时间：未记录；采集时间：未记录

原始地址：https://news.ycombinator.com/item?id=42589457

> Hello hackers, I built Liquid Budget, a budgeting application as an alternative to YNAB. The core concept is that every dollar is allocated to digital envelopes, and as daily transactions occur you spend from your envelopes and manage overdrafts, almost as if you had micro bank accounts.
> Tech stack:
> - Frontend: React/TypeScript with Zustand for state and Shadcn/Radix components
> - Backend: Java/Spring Boot/MySQL
> I built this primarily for users who wanted a cheaper alternative to YNAB with a guarantee of no price increases. Along the way I improved on a number of things such as credit card handling, but the main catch is that there is no automatic bank import for transactions. I understand that's a non-starter for many, but not all people.
> I'd love any feedback on:
> - Additional features and UX suggestions
> - Useful reports to add
> And whatever else!

#### d008:0 (original)

独立来源组：`d008:0`；直接反馈标记：False

作者：fatefree；发表时间：2025-01-03T21:05:21.000Z；采集时间：2026-11-23T15:49:23.755Z

原始地址：https://news.ycombinator.com/item?id=42589457

> Hello hackers, I built Liquid Budget, a budgeting application as an alternative to YNAB. The core concept is that every dollar is allocated to digital envelopes, and as daily transactions occur you spend from your envelopes and manage overdrafts, almost as if you had micro bank accounts.
> Tech stack:
> - Frontend: React/TypeScript with Zustand for state and Shadcn/Radix components
> - Backend: Java/Spring Boot/MySQL
> I built this primarily for users who wanted a cheaper alternative to YNAB with a guarantee of no price increases. Along the way I improved on a number of things such as credit card handling, but the main catch is that there is no automatic bank import for transactions. I understand that's a non-starter for many, but not all people.
> I'd love any feedback on:
> - Additional features and UX suggestions
> - Useful reports to add
> And whatever else!

### d009

来源：https://news.ycombinator.com/item?id=50464869；采集状态：empty

#### d009:s (snippet)

独立来源组：`d009:0`；直接反馈标记：False

作者：未记录；发表时间：未记录；采集时间：未记录

原始地址：https://news.ycombinator.com/item?id=50464869

> They are probably way more complicated but most data can be very simple for most of the users.
> Would love to see people trying and real feedback been on it for 1 year.
> And its all free core without a annoying paywall and most can be done without blocking your use.

#### d009:0 (original)

独立来源组：`d009:0`；直接反馈标记：False

作者：heyykk23；发表时间：2026-11-12T09:18:34.000Z；采集时间：2026-11-23T15:49:30.391Z

原始地址：https://news.ycombinator.com/item?id=50464869

> They are probably way more complicated but most data can be very simple for most of the users.
> Would love to see people trying and real feedback been on it for 1 year.
> And its all free core without a annoying paywall and most can be done without blocking your use.

### d010

来源：https://news.ycombinator.com/item?id=49036872；采集状态：available

#### d010:s (snippet)

独立来源组：`d010:0`；直接反馈标记：False

作者：未记录；发表时间：未记录；采集时间：未记录

原始地址：https://news.ycombinator.com/item?id=49036872

> I built PocketLens because I wanted automatic bank sync without giving my transaction history to a company. Plaid recently started allowing personal developer accounts, and this provides free access to your own financial data. Existing options either require manual csv imports, or route through paid relays: Actual Budget syncs via the SimpleFIN Bridge (a third-party service between you and your data), Firefly III needs an external importer wired to an aggregator. PocketLens connects your own Plaid keys directly and transactions, balances, and brokerage holdings show up (no fee). Plaid is also the same provider Mint and YNAB used.
> Features: automatic sync and categorization, budgets, net-worth tracking, spending reports, recurring-charge detection. The app has a demo that runs on sample data so you can try everything before setting up.
> Caveats: This app currently needs Supabase for auth and the data API (roadmap includes an option for converting to plain postgres db). Plaid free developer tier only allows you access to 10 connections (financial instutitions). Plaid can see your transaction data, but the tradeoff is that an alternative option like Monarch or Origin cannot. There is an equivalent iOS app that is not open source yet due to setup issues.

#### d010:0 (original)

独立来源组：`d010:0`；直接反馈标记：False

作者：ashrithanumala；发表时间：2026-07-24T15:12:06.000Z；采集时间：2026-11-23T15:49:33.576Z

原始地址：https://news.ycombinator.com/item?id=49036872

> I built PocketLens because I wanted automatic bank sync without giving my transaction history to a company. Plaid recently started allowing personal developer accounts, and this provides free access to your own financial data. Existing options either require manual csv imports, or route through paid relays: Actual Budget syncs via the SimpleFIN Bridge (a third-party service between you and your data), Firefly III needs an external importer wired to an aggregator. PocketLens connects your own Plaid keys directly and transactions, balances, and brokerage holdings show up (no fee). Plaid is also the same provider Mint and YNAB used.
> Features: automatic sync and categorization, budgets, net-worth tracking, spending reports, recurring-charge detection. The app has a demo that runs on sample data so you can try everything before setting up.
> Caveats: This app currently needs Supabase for auth and the data API (roadmap includes an option for converting to plain postgres db). Plaid free developer tier only allows you access to 10 connections (financial instutitions). Plaid can see your transaction data, but the tradeoff is that an alternative option like Monarch or Origin cannot. There is an equivalent iOS app that is not open source yet due to setup issues.

#### d010:1 (original)

独立来源组：`d010:1`；直接反馈标记：False

作者：samdsgn；发表时间：2026-08-01T11:14:25.000Z；采集时间：2026-11-23T15:49:35.245Z

原始地址：https://news.ycombinator.com/item?id=49133362

> Congrats on your launch, for EU&US users, SyncBank does the same 2,600+ banks via PSD2, syncs to Actual Budget / Notion / Sheets / Airtable / CSV. One-time payment

