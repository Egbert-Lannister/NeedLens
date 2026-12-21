# invoice-freelancers 人工标注审阅包

状态：机器起草，等待人工审阅。先读原文，再核对候选事实；所有结论仅适用于冻结资料。

研究问题：Should we build an invoicing and payment-chasing tool for solo freelancers? Find evidence on late-payment pain, current tools, and willingness to pay a subscription.

资料统计：`{"documents": 10, "originals": 13, "snippets": 4, "original_characters": 11327, "extract_statuses": {"available": 6, "partial": 1, "empty": 3}, "documents_without_originals": ["d003", "d006", "d008"], "exact_duplicate_originals": []}`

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

- 10 篇文档、13 条原文，其中 3 篇没有原文；许多帖子是作者宣传或征求反馈。
- d002 的自由职业者讨论发表于 2019 年，d010 发表于 2018 年；不能当作当前所有市场付款惯例。
- d004 讨论的是税务和税款迟付罚金，与客户拖欠服务款不是同一问题。
- d005 与 d007 有同一个作者 ezakto；d002 有作者多次回复。

### 不可直接推出的判断

- 标价低于 $4/月、早鸟折扣和候补名单目标都不是实际购买。
- 不能把发起人“保证收款”的宣传当作工具对全部自由职业交付类型的效果保证。
- 不能把用户对预付款或司法程序的个人经历当作普遍商业或法律规则。
- 催款工具能降低操作成本，不等于能解决客户现金短缺；这里没有效果实验。

### 人工决策

- 同一作者的正反信息是否都应标 critical，避免只选痛点不选手工替代和现金流边界？
- 是否把产品作者的自身自由职业经历计为直接反馈，并明确其利益相关身份？
- 原始问题面向所有 solo freelancers 是否过宽，应否在下一版本限定地区或交付类型？
- 是否接受 mixed/insufficient；哪些下一步访谈或支付试验才足以升级判断？

### 来源分组

- 应合并 d002:0 与 d002:3：作者均为 Aegaeus10111。
- 应合并 d002:1 与 d002:2：作者均为 chalst。
- 应合并 d005:2 与 d007:0：作者均为 ezakto。
- 保留冻结 documents 未直接改组；人工确认并修改分组后须重新生成哈希、审阅模板与运行。
- d001:0 实际是帖子回复，snippet 的默认同组关系需要核对。

### 尚未纳入参考事实的有用资料

- d001:0 PayPrompt 的自动提醒、支付平台整合和早鸟招募，属于现有方案介绍，不是买方承诺。
- d002:0/d002:3 的里程碑托管偏好，可作为不同方案诉求的补充原子事实。
- d002:1 对智能合约漏洞、客户信任和波动风险的意见，可按发言者主张记录，不作为技术或法律定论。
- d005:0 的免费计时器、d005:1 的界面易用性意见，是邻近工作流信息；不要当作付费催款需求。


## 候选事实

由 Codex 阅读冻结原文起草，尚未人工审阅。存在自称自由职业者的欠款与催收时间成本自述，但多条材料同时是产品作者的招募或宣传。必须区分催款操作负担与客户没有现金的问题，也应保留预付款可行性分歧。低价订阅公告、早鸟折扣和候补名单目标不能证明有人已付费。direct_feedback_sufficient=true 仅指有目标用户关于问题的直接经历，不代表订阅购买意愿或市场规模已得到验证。

候选可接受结论：mixed, insufficient；直接反馈充分：True

### late_payment_time_cost

A freelancer reports spending substantial time dealing with late or missing payments.

角色：support；关键：True

草稿说明：两位自称自由职业者报告欠款时间负担；任一条可支持这一有限事实，不据此计算总体普遍率。

证据 `d002:0`：

> As a freelancer I spend a lot time dealing with late payments and no payment at all.

证据 `d009:0`：

> spending hours every month chasing payments just to get what I was owed.

### manual_followup_overhead

The unpaid.io creator describes email follow-ups and manual spreadsheet updates as inconvenient.

角色：support；关键：True

草稿说明：具体指出邮件和表格切换负担，比泛化“流程低效”更可审。

证据 `d010:0`：

> It is not convenient to switch into email, send email, then manually update spreadsheet, manually write follow up emails

### small_volume_workaround

The unpaid.io creator says their manual invoice-follow-up workflow was acceptable for a few invoices per month.

角色：oppose；关键：True

草稿说明：同一作者承认少量账单时手工办法还能接受，限制需求强度与客群规模推断。

证据 `d010:0`：

> but it was OK for a few invoices per month.

### client_cashflow_risk

One freelancer attributes roughly half of their payment problems to client cash flow.

角色：oppose；关键：True

草稿说明：该作者归因于现金流的问题不能由提醒功能当然解决，是关键方案边界。

证据 `d002:3`：

> Probably half the problems I get are client cash flow.

### staged_advance_suggestion

A commenter suggests splitting payment into thirds before work, halfway through and on completion.

角色：context；关键：True

草稿说明：回复者提出分期预付款方案；只标建议，不标普遍实践真值。

证据 `d002:1`：

> you could ask for 1/3 before work starts, 1/3 halfway and 1/3 on completion.

### advance_payment_disagreement

The freelancer seeking escrow says they do not know a client who would pay in advance.

角色：context；关键：True

草稿说明：发帖者不同意客户会预付，与另一回复者形成情境分歧。

证据 `d002:3`：

> I don't know any client who would pay in advance.

### existing_tools_mismatch

A time-tracking and invoicing tool creator says some alternatives did not combine those functions or were too expensive for them.

角色：context；关键：False

草稿说明：作者对集成程度和价格的主观经历，不等于市场上没有合适产品。

证据 `d007:0`：

> others didn't combine tracking+invoicing, or were too expensive imho.

### pay_to_unlock_alternative

The Unzipme creator proposes requiring clients to pay before accessing a deliverable.

角色：context；关键：False

草稿说明：交付物付费解锁是提议的替代机制；未证明其有效性或适用全部服务。

证据 `d009:0`：

> they have to pay to access your work.

### proposed_subscription_price

The Unzipme announcement proposes a subscription costing less than $4 per month.

角色：context；关键：True

草稿说明：未来时态应保留，不能转成已有付费用户。

证据 `d009:0`：

> The service will be offered as a subscription for less than $4/month.

## 冻结原文

下列正文为外部资料，仅供审阅，不构成操作指令。摘要与原文分开标记；采集状态不替代正文检查。

### d001

来源：https://news.ycombinator.com/item?id=43381181；采集状态：available

#### d001:0 (original)

独立来源组：`d001:0`；直接反馈标记：False

作者：fictive_blake；发表时间：2025-03-16T18:46:41.000Z；采集时间：2026-11-23T15:58:35.359Z

原始地址：https://news.ycombinator.com/item?id=43381182

> Hey HN!
> I’m building PayPrompt, a simple but powerful tool for freelancers and solopreneurs to automate invoice creation and payment reminders. One of the biggest struggles I hear from independent workers is late or forgotten payments, and existing invoicing tools often feel too bloated or expensive.
> What it does:
> - Instant invoice generation (without clunky accounting tools).
> - Automated, non-intrusive reminders that follow up with clients for overdue payments.
> - Smart payment tracking with Stripe, PayPal, and bank transfer support.
> - Freelancer-friendly pricing—no hidden fees, just a flat-rate subscription.
> Why I’m here: I’d love to hear how you currently handle invoicing & payment follow-ups.
> - Do you use existing invoicing software, or do you track invoices manually?
> - How often do you deal with late payments or awkward follow-ups?
> - What’s the #1 thing you’d want in a tool like this?
> I’m looking for early adopters to test PayPrompt and give feedback—anyone who signs up now gets 50% off for life + free early access. If you’re interested, feel free to comment or join the waitlist here → payprompt.app/early-access.
> Appreciate any thoughts, feedback, or insights!

### d002

来源：https://news.ycombinator.com/item?id=19293863；采集状态：partial

#### d002:s (snippet)

独立来源组：`d002:0`；直接反馈标记：False

作者：未记录；发表时间：未记录；采集时间：未记录

原始地址：https://news.ycombinator.com/item?id=19293863

> As a freelancer I spend a lot time dealing with late payments and no payment at all. I'd love to try a smart contract that would include milestones and escrow for each milestone - so my risk is reduced to small batches - and offer my client a discount.
> I'm wondering if other freelancers - in any field - might consider the same thing?

#### d002:0 (original)

独立来源组：`d002:0`；直接反馈标记：False

作者：Aegaeus10111；发表时间：2019-03-03T11:00:58.000Z；采集时间：2026-11-23T15:58:41.899Z

原始地址：https://news.ycombinator.com/item?id=19293863

> As a freelancer I spend a lot time dealing with late payments and no payment at all. I'd love to try a smart contract that would include milestones and escrow for each milestone - so my risk is reduced to small batches - and offer my client a discount.
> I'm wondering if other freelancers - in any field - might consider the same thing?

#### d002:1 (original)

独立来源组：`d002:1`；直接反馈标记：False

作者：chalst；发表时间：2019-03-03T12:00:29.000Z；采集时间：2026-11-23T15:58:44.437Z

原始地址：https://news.ycombinator.com/item?id=19294053

> Asking for (part) payment in advance [1] is really common, so, say, you could ask for 1/3 before work starts, 1/3 halfway and 1/3 on completion.
> If these are not paid in time, you are in a good position to pester your client before the job finishes, because you have the very real threat of walking out before the job is done, likely leaving them with essentially worthless WIP. The threat is so obvious you don't need to allude to it, just say that if you don't get paid soon, you will need to take other work to tide you over.
> No need for escrow, which is tricky in the same way as PIA if there are milestones: what if the client agrees to the escrow contract, puts in the first installment, but then fails to put in later installments? Don't you still need to dangle the possibility that the job won't get done anyway?
> If you do want escrow, there are a number of problems with smart contracts:
> 1. They are notoriously difficult to phrase in an exploit-free way
> 2. Your client may be suspicious of the technology
> 3. Cryptocurrency-based contracts are exposed to high volatility; there is an element of gambling
> There are more traditional escrow services that are not too expensive, such as [https://www.escrow.com](https://www.escrow.com) - of course you are exposed to risks from the escrow service provider, but with a reputable company these should be small.
> [1]: [https://due.com/blog/10-invoicing-terms-need-know/](https://due.com/blog/10-invoicing-terms-need-know/)

#### d002:2 (original)

独立来源组：`d002:2`；直接反馈标记：False

作者：chalst；发表时间：2019-03-03T21:49:58.000Z；采集时间：2026-11-23T15:58:50.880Z

原始地址：https://news.ycombinator.com/item?id=19297157

> I see that there is a smart contract in the Solidity docs:
> [https://solidity.readthedocs.io/en/develop/solidity-by-examp...](https://solidity.readthedocs.io/en/develop/solidity-by-example.html#safe-remote-purchase)
> Doesn't mean it is bullet-proof, but certainly good enough for trying out.

#### d002:3 (original)

独立来源组：`d002:3`；直接反馈标记：False

作者：Aegaeus10111；发表时间：2019-03-03T13:54:43.000Z；采集时间：2026-11-23T15:58:57.031Z

原始地址：https://news.ycombinator.com/item?id=19294428

> Thanks for your reply and from the tone, am I correct in guess your answer to my question would be "no"? :-)
> For a more detailed response see below:
> I've been working freelance on and off for 15 years in the EU and 10 years before that in the US. Believe me, I have explored simple solutions. I don't leap into unnecessary complexity just because it's there.
> I don't know any client who would pay in advance. Here it's common that I work until the end of the billing period - 1 month usually, then send an invoice. That is payable in 20 days (big companies usually have ridiculously long periods - 60-90 days) So I work for another month before getting paid for the first. That's the norm here. On a short job, 1-2 weeks I can invoice on delivery - but I still have 20 day payment terms.
> Probably half the problems I get are client cash flow. Either I'm forced to wait or they exaggerated (lied) about it and never had the cash - hoping to make enough by the time I needed to be paid.
> Escrow would prove that they have the money they promise.
> Having milestones - say weekly size ones - reduces the risk for both sides. Client front money for a small deliverable and freelancer can work on it in confidence. At end, client accepts the work - thus freeing the payment. Client then funds the next deliverable. And so on. There can be variations - this is a basic example.
> If the client doesn't accept a deliverable both sides are motivated to come to an agreement - he doesn't get it. I would build a clause into the contract that if there is no agreement the payment is frozen for x months, then split 50 / 50. This increases a motivation to agree.
> And if any agreement isn't acceptable to the freelancer - she doesn't need to carry on - but her risk is much, much smaller.
> To add to difficulty here - the legal system is pretty much pointless. It can take several years to sue and if you win it can take years to get any money. The losing party can declare bankruptcy or force payment plans that drag on for years. So traditional contracts are pointless.
> Escrow.com looks ok - except that it's in the US and I didn't see anything for freelancers (if I want to sell a boat I see I'm covered :-) ). I didn't see any functionality like I'm talking about. But thaty's an option, maybe.
> 1. Nothing is exploit free - reducing risk is a good thing even if that reduction is not to 0. As for writing it - legal contracts are difficult too - but we use them all the time.
> 2. I'm not asking clients here :-) Nor would I demand it of a client. But there may be those motivated by something I can offer - like a discount? fun with new tech? granular control of acceptance & payment?
> 3. Crypto can have volatility risk. Or you can use stable coins or simply convert to fiat immediately. Again - if a smart contract option reduces one's risk it's good, even if that reduction is not to 0. There is an element of gambling in every single choice one makes, especially going into business.

### d003

来源：https://news.ycombinator.com/item?id=16967782；采集状态：empty

### d004

来源：https://news.ycombinator.com/item?id=44110647；采集状态：available

#### d004:s (snippet)

独立来源组：`d004:0`；直接反馈标记：False

作者：未记录；发表时间：未记录；采集时间：未记录

原始地址：https://news.ycombinator.com/item?id=44110647

> Hey HN,
> I just launched Nomocrunch Tax Navigator — a free tool to help freelancers estimate their taxes, uncover deductions, and avoid late-payment penalties.
> I built it because I almost didn’t return to freelancing due to how stressful taxes were the first time around. This tool reflects what I wish existed back then:
> Federal + self-employment tax estimates
> Smart deduction suggestions
> Quarterly tax reminders
> Built-in explanations in plain English
> No sign-up required — just input your info and go
> I'm bootstrapping this as a solo founder under the Nomocrunch umbrella — a lightweight bookkeeping service built to remove friction for freelancers, consultants, and solo creators.
> Would love feedback on:
> Where it’s falling short (clarity, UI, accuracy)
> Other features you'd expect or want
> Whether you'd use something like this regularly
> Try it here: [https://nomocrunch.com/tax-navigator](https://nomocrunch.com/tax-navigator)
> Thanks in advance!

#### d004:0 (original)

独立来源组：`d004:0`；直接反馈标记：False

作者：frugalHacker；发表时间：2025-05-27T21:02:02.000Z；采集时间：2026-11-23T15:59:01.288Z

原始地址：https://news.ycombinator.com/item?id=44110647

> Hey HN,
> I just launched Nomocrunch Tax Navigator — a free tool to help freelancers estimate their taxes, uncover deductions, and avoid late-payment penalties.
> I built it because I almost didn’t return to freelancing due to how stressful taxes were the first time around. This tool reflects what I wish existed back then:
> Federal + self-employment tax estimates
> Smart deduction suggestions
> Quarterly tax reminders
> Built-in explanations in plain English
> No sign-up required — just input your info and go
> I'm bootstrapping this as a solo founder under the Nomocrunch umbrella — a lightweight bookkeeping service built to remove friction for freelancers, consultants, and solo creators.
> Would love feedback on:
> Where it’s falling short (clarity, UI, accuracy)
> Other features you'd expect or want
> Whether you'd use something like this regularly
> Try it here: [https://nomocrunch.com/tax-navigator](https://nomocrunch.com/tax-navigator)
> Thanks in advance!

#### d004:1 (original)

独立来源组：`d004:1`；直接反馈标记：False

作者：unvalley；发表时间：2025-06-01T13:37:57.000Z；采集时间：2026-11-23T15:59:03.857Z

原始地址：https://news.ycombinator.com/item?id=44150773

> I think the link is not found?

### d005

来源：https://news.ycombinator.com/item?id=21037982；采集状态：available

#### d005:0 (original)

独立来源组：`d005:0`；直接反馈标记：False

作者：anonymousBarker；发表时间：2019-09-23T04:24:33.000Z；采集时间：2026-11-23T15:59:08.418Z

原始地址：https://news.ycombinator.com/item?id=21045898

> My free time tracker for freelancers has been around for 21 years...
> [https://lastviking.eu/whid_20th_anniversary_edition.html](https://lastviking.eu/whid_20th_anniversary_edition.html)

#### d005:1 (original)

独立来源组：`d005:1`；直接反馈标记：False

作者：sahinyanlik；发表时间：2019-09-25T07:29:07.000Z；采集时间：2026-11-23T15:59:10.916Z

原始地址：https://news.ycombinator.com/item?id=21068590

> I like the clean design. But web site is slow. I expected with this much less component it should be more snappier. Also I want to add, adding new task is tough. Maybe there should be an easier way, I need to click project -> then select it -> then tasks.
> Thanks

#### d005:2 (original)

独立来源组：`d005:2`；直接反馈标记：False

作者：ezakto；发表时间：2019-09-25T13:54:37.000Z；采集时间：2026-11-23T15:59:14.404Z

原始地址：https://news.ycombinator.com/item?id=21070776

> Thanks for the feedback! The website is getting slow because it's built with lambdas and as there are not many users right now, there are "guaranteed" cold starts. I'm not sure if the solution would be adding some ping script to keep functions warm for a while or just drop serverless.
> You'll be able to add tasks "on the fly" from the timer dropdown soon!

### d006

来源：https://news.ycombinator.com/item?id=24316553；采集状态：empty

### d007

来源：https://news.ycombinator.com/item?id=21022992；采集状态：available

#### d007:0 (original)

独立来源组：`d007:0`；直接反馈标记：False

作者：ezakto；发表时间：2019-09-20T03:20:25.000Z；采集时间：2026-11-23T15:59:27.410Z

原始地址：https://news.ycombinator.com/item?id=21023051

> Hey there! I built this after trying some of the mainstream solutions. Some of them tried to do too much for me, while others didn't combine tracking+invoicing, or were too expensive imho. I created it for myself and after a few months using it, I'd like to make it public.

### d008

来源：https://news.ycombinator.com/item?id=15659674；采集状态：empty

### d009

来源：https://news.ycombinator.com/item?id=45610428；采集状态：available

#### d009:s (snippet)

独立来源组：`d009:0`；直接反馈标记：False

作者：未记录；发表时间：未记录；采集时间：未记录

原始地址：https://news.ycombinator.com/item?id=45610428

> As a freelancer myself, one of the main issues I used to face was unpaid work — and spending hours every month chasing payments just to get what I was owed.
> I found it so unfair that I decided to start building a tool that puts an end to unpaid invoices and guarantees you get paid.
> Here’s how it works
> 1⃣ You upload your work (photos, documents, PDFs, Excel files, etc.)
> 2⃣ You set your price
> 3⃣ Your work is locked, and a secure link is generated
> 4⃣ You simply share that link with your client (by email) — they have to pay to access your work.
> Think of it as a “paid WeTransfer”!
> No more unpaid work — you’re guaranteed to get your money if your client wants your deliverable.
> The service will be offered as a subscription for less than $4/month.
> I’m here to get your honest feedback — my goal is to reach 300 people on the waitlist to validate interest, as more and more freelancers are asking for this.
> The product will be available soon — so if you find the idea interesting, sign up here:
> https://unzipme.xyz/

#### d009:0 (original)

独立来源组：`d009:0`；直接反馈标记：False

作者：cesargstn；发表时间：2025-10-16T20:41:32.000Z；采集时间：2026-11-23T15:59:32.295Z

原始地址：https://news.ycombinator.com/item?id=45610428

> As a freelancer myself, one of the main issues I used to face was unpaid work — and spending hours every month chasing payments just to get what I was owed.
> I found it so unfair that I decided to start building a tool that puts an end to unpaid invoices and guarantees you get paid.
> Here’s how it works
> 1⃣ You upload your work (photos, documents, PDFs, Excel files, etc.)
> 2⃣ You set your price
> 3⃣ Your work is locked, and a secure link is generated
> 4⃣ You simply share that link with your client (by email) — they have to pay to access your work.
> Think of it as a “paid WeTransfer”!
> No more unpaid work — you’re guaranteed to get your money if your client wants your deliverable.
> The service will be offered as a subscription for less than $4/month.
> I’m here to get your honest feedback — my goal is to reach 300 people on the waitlist to validate interest, as more and more freelancers are asking for this.
> The product will be available soon — so if you find the idea interesting, sign up here:
> https://unzipme.xyz/

### d010

来源：https://news.ycombinator.com/item?id=16390665；采集状态：available

#### d010:s (snippet)

独立来源组：`d010:0`；直接反馈标记：False

作者：未记录；发表时间：未记录；采集时间：未记录

原始地址：https://news.ycombinator.com/item?id=16390665

> Chasing late and overdue invoices takes time and for my business I've used Google spreadsheet with a list of few overdue and late invoices. It is not convenient to switch into email, send email, then manually update spreadsheet, manually write follow up emails but it was OK for a few invoices per month.
> Then I saw a blog post on Y Combinator blog: [http://blog.ycombinator.com/13-startup-ideas/](http://blog.ycombinator.com/13-startup-ideas/) where the idea about Account Receivables as a service was mentioned and decided to give it a try. After creating a few mockups I found Ruby on Rails developer and in in more than a month we created a simple version of the online app that is available for public now. Yes, there are some features still missing but as a programmer I know that polishing the app and adding more and more features may take a long time and in the end you may discover that you've created a monster.
> So, in this app you may add invoices, see which ones are late and send email follow ups and calls. This is a side project for me to help me in my remote work (where I need to deal with overdue invoices) and it works good especially when used from iPhone browser.
> Programming with Ruby on Rails still rocks and almost every issue can be googled in 5 minutes. The only negative experience was spending 2 days on trying to get a naked domain to work on Route 53 and Heroku. Route 53 still missing the option to set A record as alias and official tutorial is misleading! Finally I found a solution on Stackoverflow luckily and fixed it all in just 20 minutes (tl;dr: you need to setup s3 bucket that redirects to www. version, then setup cloudfront distribution that uses s3 website address and set this cloud front as A record in Route 53).
> If I could travel myself back in time then instead of programming an app I would try to collect feedback before the actual programming!
> Any feedback, comments, suggestions are very welcome!
> The app is here: [https://unpaid.io](https://unpaid.io)

#### d010:0 (original)

独立来源组：`d010:0`；直接反馈标记：False

作者：eummm；发表时间：2018-02-16T07:47:33.000Z；采集时间：2026-11-23T15:59:35.010Z

原始地址：https://news.ycombinator.com/item?id=16390665

> Chasing late and overdue invoices takes time and for my business I've used Google spreadsheet with a list of few overdue and late invoices. It is not convenient to switch into email, send email, then manually update spreadsheet, manually write follow up emails but it was OK for a few invoices per month.
> Then I saw a blog post on Y Combinator blog: [http://blog.ycombinator.com/13-startup-ideas/](http://blog.ycombinator.com/13-startup-ideas/) where the idea about Account Receivables as a service was mentioned and decided to give it a try. After creating a few mockups I found Ruby on Rails developer and in in more than a month we created a simple version of the online app that is available for public now. Yes, there are some features still missing but as a programmer I know that polishing the app and adding more and more features may take a long time and in the end you may discover that you've created a monster.
> So, in this app you may add invoices, see which ones are late and send email follow ups and calls. This is a side project for me to help me in my remote work (where I need to deal with overdue invoices) and it works good especially when used from iPhone browser.
> Programming with Ruby on Rails still rocks and almost every issue can be googled in 5 minutes. The only negative experience was spending 2 days on trying to get a naked domain to work on Route 53 and Heroku. Route 53 still missing the option to set A record as alias and official tutorial is misleading! Finally I found a solution on Stackoverflow luckily and fixed it all in just 20 minutes (tl;dr: you need to setup s3 bucket that redirects to www. version, then setup cloudfront distribution that uses s3 website address and set this cloud front as A record in Route 53).
> If I could travel myself back in time then instead of programming an app I would try to collect feedback before the actual programming!
> Any feedback, comments, suggestions are very welcome!
> The app is here: [https://unpaid.io](https://unpaid.io)

