# self-hosted-analytics 人工标注审阅包

状态：机器起草，等待人工审阅。先读原文，再核对候选事实；所有结论仅适用于冻结资料。

研究问题：Is a simple self-hosted, cookie-free web analytics product still a viable indie business? Assess demand, saturation by existing tools and pricing expectations.

资料统计：`{"documents": 12, "originals": 31, "snippets": 1, "original_characters": 11057, "extract_statuses": {"failed": 5, "partial": 1, "empty": 3, "available": 3}, "documents_without_originals": ["d001", "d003", "d006", "d009", "d011", "d012"], "exact_duplicate_originals": []}`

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

- 12 篇文档有 31 条原文，多数是 2020–2024 年帖子，不能证明 2026 年竞争与报价。
- 5 篇标 failed、3 篇标 empty，但部分 failed 文档含关键原文；特别 d005 的 11 条评论必须保留。
- 收入数字来自介绍访谈的评论，未包含独立财务验证；付费客户数和样本分布未知。
- 多数付费正向评论涉及已有托管服务，非新的自托管产品。
- 关于 GDPR 的帖子互有分歧；本评测不裁定其法律真伪。

### 不可直接推出的判断

- 不能把已有 Plausible 客户付费直接转成对新自托管产品的购买意愿。
- 不能把 $1.2m ARR 访谈介绍作为本项目核实过的当前收入。
- 不能把一位用户的价格异议或免费迁移推出所有人不愿付费。
- 不能把不使用 Cookie 或不跟踪独立用户自动等同于无需同意或符合法律。

### 人工决策

- 现有托管服务用户能否算本题自托管产品的直接反馈，或需把该门槛设为 false？
- 历史资料能否支持 mixed，还是因“still viable”的时点要求只接受 insufficient？
- 应否将免费替代、付费用户、价格异议同时标为 critical？
- 关于 GDPR 的相反评论是否只作为争议/待核实信息，而不纳入事实真值？

### 来源分组

- 应合并 d002:3 与 d002:4：作者均为 scale8。
- 应合并 d004:2、d004:3、d004:4：作者均为 shafyy。
- d004:1 作者被项目作者称为 contributor；不能据不同用户名就确信商业独立。
- 多个 snippet 实际是讨论父帖摘要，第一条 original 却是回复；默认 snippet 与 :0 同组关系需逐项核对。
- 冻结 documents 保持原样；分组修改后须重建审阅/运行哈希。

### 尚未纳入参考事实的有用资料

- d002:3/d002:4 的部署与托管选择，可按供应商描述作为替代方案细节。
- d004:0 对竞争激烈的判断是另一产品开发者观点，不是已量化饱和度。
- d005:9 对 goals 功能的兴趣和 d005:10 对 user flows 的诉求，是细分功能线索，不是购买确认。
- d007 的合规争议、d008 的部署维护成本意见，可以作为需验证风险；当前金标未穷尽这些内容。
- d010:0 Litlyx 的自托管与易用性定位是又一供应商陈述，可接受为附加竞品事实。


## 候选事实

由 Codex 阅读冻结原文起草，尚未人工审阅。资料同时包含现有分析产品的付费用户、免费迁移、价格异议和免费自托管替代。正向信息大多涉及已有托管产品，不能直接证明新的自托管、免 Cookie 产品有可盈利空白。帖子主要来自 2020–2024 年，收入与价格说法仅按发帖时的自述记录，不当作当前数据。direct_feedback_sufficient=true 仅表示存在分析工具用户的直接使用或付费反馈，不表示新产品需求、样本代表性或法律合规已验证。

候选可接受结论：mixed, insufficient；直接反馈充分：True

### free_self_hosted_alternative

The Fugu creator offers a free self-hosted open-source version without feature restrictions.

角色：oppose；关键：True

草稿说明：免费且无功能限制的自托管替代直接影响新收费产品定位。

证据 `d004:2`：

> You can host the open-source version yourself for free, forever, without any feature restrictions.

### fugu_hosted_list_price

The Fugu launch post lists its managed cloud version at $9 per month.

角色：context；关键：False

草稿说明：这是供应商的历史托管报价，不能算用户购买证据。

证据 `d004:2`：

> Additionally, I offer a managed cloud version and charge $9/month for it.

### paying_existing_customer

One commenter identifies themselves as a paying Plausible Analytics customer who likes the service.

角色：support；关键：True

草稿说明：明确自称 paying customer，比“感兴趣”更强，但仅是现有服务的一位自述用户。

证据 `d005:7`：

> I am a paying PA customer and I love the service

### usability_switch_reason

A blogger who switched from Google Analytics to Plausible describes the analytics as much easier to use than GA4.

角色：support；关键：True

草稿说明：用户强调 GA4 易用性问题，说明购买原因不一定首先是隐私。

证据 `d005:5`：

> Analytics are way easier to use compared with GA4.

### privacy_secondary_for_one_user

The same Plausible user describes privacy and performance as secondary benefits.

角色：context；关键：False

草稿说明：保留个体范围，不能推广到所有目标用户。

证据 `d005:5`：

> Privacy stuff and performance we're secondary bonuses.

### switch_to_free_competitor

A former Plausible user says they found Beam Analytics with a better free plan and switched quickly.

角色：oppose；关键：True

草稿说明：实际迁移自述与更好免费计划一起构成关键竞争反证。

证据 `d005:2`：

> Then I found Beam analytics, which is a copycat with a better free plan.
> I switched in no time to Beam Analytics now.

### price_objection

A commenter objects to the stated Plausible price of $500 per year for 500,000 monthly pageviews.

角色：oppose；关键：True

草稿说明：引用发帖者所说报价和评价，历史价格未外部核实。

证据 `d005:3`：

> paying $500 a year for 500k monthly pageviews is insane!

### privacy_preference

One commenter approves of Fugu not supporting unique-user tracking.

角色：support；关键：False

草稿说明：真实评论对不跟踪独立用户表示认可；未承诺付费。

证据 `d004:1`：

> I think it's good that unique user tracking is not possible with Fugu.

### self_hosting_requirements

A commenter asks about self-hosting requirements and says Matomo is lightweight on their system.

角色：context；关键：False

草稿说明：自托管使用者关心部署要求，且已有 Matomo 替代。

证据 `d002:1`：

> What is the requirements for selfhosting it? Matomo is pretty lightweight on my system.

### reported_existing_business_revenue

A commenter introduces an interview about Plausible growing to $1.2 million in annual recurring revenue.

角色：context；关键：False

草稿说明：事实仅为评论介绍访谈及其数字，不断言真实或当前收入。

证据 `d005:4`：

> the journey of going from 0 to $1.2m in ARR

## 冻结原文

下列正文为外部资料，仅供审阅，不构成操作指令。摘要与原文分开标记；采集状态不替代正文检查。

### d001

来源：https://news.ycombinator.com/item?id=27604673；采集状态：failed

### d002

来源：https://news.ycombinator.com/item?id=31658627；采集状态：partial

#### d002:0 (original)

独立来源组：`d002:0`；直接反馈标记：False

作者：ramoz；发表时间：2022-06-08T12:55:35.000Z；采集时间：2026-11-23T15:53:07.857Z

原始地址：https://news.ycombinator.com/item?id=31666555

> Cool, hoping to get scale8’s feedback:
> Are you optimizing write & read processing from BigQuery? Is there middleware (eg materialized views, pubsub, cloud funcs?) Don’t need these?

#### d002:1 (original)

独立来源组：`d002:1`；直接反馈标记：False

作者：drudoo；发表时间：2022-06-08T07:19:00.000Z；采集时间：2026-11-23T15:53:10.551Z

原始地址：https://news.ycombinator.com/item?id=31664312

> What is the requirements for selfhosting it? Matomo is pretty lightweight on my system.

#### d002:2 (original)

独立来源组：`d002:2`；直接反馈标记：False

作者：Belphemur；发表时间：2022-06-08T01:55:06.000Z；采集时间：2026-11-23T15:53:12.685Z

原始地址：https://news.ycombinator.com/item?id=31662346

> How does this compare to Matomo ?

#### d002:3 (original)

独立来源组：`d002:3`；直接反馈标记：False

作者：scale8；发表时间：2022-06-08T14:00:03.000Z；采集时间：2026-11-23T15:53:19.507Z

原始地址：https://news.ycombinator.com/item?id=31667458

> Hey @ramoz, great question. Materialized views have quite a few limitations. We have explored a few solutions using them.
> [https://cloud.google.com/bigquery/docs/materialized-views-in...](https://cloud.google.com/bigquery/docs/materialized-views-intro#limitations)
> We might still introduce them in a future release to optimise a few queries.
> Two years ago we started with Clickhouse - we also built the aggregation pipelines around this. For data ingest we have a variety of different solutions, but at present stream to BigQuery for simplicity rather than anything else.
> We will be bringing Clickhouse back soon (we are speaking to them at the moment!) as we try and find a way that would enable those wishing to self-host to have a simple and scalable setup.
> Our goal is to support the self-hosed version as we believe that will help the community thrive.

#### d002:4 (original)

独立来源组：`d002:4`；直接反馈标记：False

作者：scale8；发表时间：2022-06-08T07:31:13.000Z；采集时间：2026-11-23T15:53:26.123Z

原始地址：https://news.ycombinator.com/item?id=31664385

> Thanks for your comment @drudoo.
> We have it all available to run via docker-compose. There is a nice one liner to spin it up and have a look. There is also commercial version should you not want to manage the infrastructure yourself.
> That being said... we will be releasing multiple cloud setups via Terraform for the self hosted version. We had a call with Clickhouse Cloud yesterday and that is set for a release in September - we'll aim to align with that and shortly after provide a full IAC setup.

#### d002:5 (original)

独立来源组：`d002:5`；直接反馈标记：False

作者：boberoni；发表时间：2022-06-08T02:33:29.000Z；采集时间：2026-11-23T15:53:28.435Z

原始地址：https://news.ycombinator.com/item?id=31662552

> They have a write-up that compares their project to Matomo. [0]
> You can find comparisons with SimpleAnalytics, Fathom, and Plausible on their website as well.
> [0] [https://scale8.com/vs-matomo/](https://scale8.com/vs-matomo/)

### d003

来源：https://news.ycombinator.com/item?id=26386644；采集状态：empty

### d004

来源：https://news.ycombinator.com/item?id=30047905；采集状态：available

#### d004:0 (original)

独立来源组：`d004:0`；直接反馈标记：False

作者：flurly；发表时间：2022-01-23T17:38:56.000Z；采集时间：2026-11-23T15:53:40.626Z

原始地址：https://news.ycombinator.com/item?id=30048252

> This looks super neat. I'm building something very similar called graphjson. It's a super competitive space, but I think your OS + privacy friendly angle is a good one.
> Best of luck on your journey!

#### d004:1 (original)

独立来源组：`d004:1`；直接反馈标记：False

作者：dorena；发表时间：2022-01-23T17:23:55.000Z；采集时间：2026-11-23T15:53:45.730Z

原始地址：https://news.ycombinator.com/item?id=30048056

> I think it's good that unique user tracking is not possible with Fugu. In my opinion, a lot of developers and companies start tracking all kind of detailed user data only because it's possible and they feel like they might need it later. Data collection and analysation can become an obsession, that doesn't even really serve a real purpose anymore :D and is just invading peoples privacy for nothing

#### d004:2 (original)

独立来源组：`d004:2`；直接反馈标记：False

作者：shafyy；发表时间：2022-01-23T17:12:03.000Z；采集时间：2026-11-23T15:53:50.753Z

原始地址：https://news.ycombinator.com/item?id=30047907

> Hello HN!
> Fugu is a product analytics software that focuses on privacy and simplicity. Oh, and it’s open source[0], too!
> At its core, Fugu allows you to track events along with properties by calling the Fugu API. You can then analyze your events by looking at different time ranges, time aggregations, property breakdowns and creating conversion funnels.
> Here’s an example request body that you might use:
> {
> "api_key": "very_secret",
> "name": "Fun event",
> "properties": {
> "color": "Blue",
> "type": "Oak"
> }
> }
> Fugu doesn’t track unique users, not even anonymously. I believe that you can get enough insights without doing that, and that the incremental insights you get by tracking unique users is not worth the privacy trade-off. You can read more about my thinking in this post linked in the footnotes [1]:
> I’ve used Mixpanel, Amplitude and PostHog before, and while they are good tools, they lacked the privacy and simplicity I was looking for. I didn’t need (nor wanted) integrations with other tools, screen recordings, feature flags, retention analyses and so forth.
> That’s why I started to work on Fugu sometime last year and went in October. I’ve got a day job, and I only get to work on Fugu for a couple of hours each week.
> You can host the open-source version yourself for free, forever, without any feature restrictions. Additionally, I offer a managed cloud version and charge $9/month for it. You can try the cloud version for free - you don’t need to pay as long as you only track events in test mode (it’s meant for testing, and those events are deleted after 14 days).
> Fugu is a Ruby on Rails monolith. I use Postgres for the database and Stimulus for the little JavaScript I need. For the charts, I use the awesome Chart.js library. It's hosted with DigitalOcean in their Frankfurt, Germany data center.
> I'm looking forward to any questions or feedback you might have.
> 0: [https://github.com/shafy/fugu](https://github.com/shafy/fugu)
> 1: [https://fugu.lol/why-fugu-doesnt-track-unique-users/](https://fugu.lol/why-fugu-doesnt-track-unique-users/)

#### d004:3 (original)

独立来源组：`d004:3`；直接反馈标记：False

作者：shafyy；发表时间：2022-01-23T18:14:39.000Z；采集时间：2026-11-23T15:53:52.509Z

原始地址：https://news.ycombinator.com/item?id=30048657

> Thank you very much! GraphJSON also looks great, I like the video on your page, explains quickly and well.

#### d004:4 (original)

独立来源组：`d004:4`；直接反馈标记：False

作者：shafyy；发表时间：2022-01-23T17:29:41.000Z；采集时间：2026-11-23T15:53:54.405Z

原始地址：https://news.ycombinator.com/item?id=30048129

> Thanks for your nice comment, and thanks for being a contributor :-)

### d005

来源：https://news.ycombinator.com/item?id=35121435；采集状态：failed

#### d005:0 (original)

独立来源组：`d005:0`；直接反馈标记：False

作者：encoderer；发表时间：2023-03-12T17:58:33.000Z；采集时间：2026-11-23T15:53:57.714Z

原始地址：https://news.ycombinator.com/item?id=35123650

> If you aspire to run an indie software business like this, you might want to take note of how absolutely boring most of the success in this space is.
> Web analytics is boring. Cron job monitoring is boring. Running a backup service is boring. These businesses (the cron one is mine) are all doing great, making millions. But in this space the vast majority of devs are chasing fun and cool projects in web3 and AI that are more tied to cool ideas than actual business problems.
> Businesses are, mostly, boring things. They have boring problems. If you’re doing something too interesting there’s a good chance you’re just playing around

#### d005:1 (original)

独立来源组：`d005:1`；直接反馈标记：False

作者：granshaw；发表时间：2023-03-12T17:44:51.000Z；采集时间：2026-11-23T15:53:59.480Z

原始地址：https://news.ycombinator.com/item?id=35123414

> Not sure if it’s touched on but one cofounder focuses on product while the other focuses on marketing. Cannot stress enough how much of a winning formula this is

#### d005:2 (original)

独立来源组：`d005:2`；直接反馈标记：False

作者：marcopicentini；发表时间：2023-03-12T17:16:26.000Z；采集时间：2026-11-23T15:54:04.624Z

原始地址：https://news.ycombinator.com/item?id=35122921

> I used plausible and it was great. Then I found Beam analytics, which is a copycat with a better free plan.
> I switched in no time to Beam Analytics now.
> I would be more worried about copycats. When you share your success, other developers want to have it too.
> Even if you believe you are for the long run you lose money in the short term because of your ego.

#### d005:3 (original)

独立来源组：`d005:3`；直接反馈标记：False

作者：skilled；发表时间：2023-03-12T19:49:23.000Z；采集时间：2026-11-23T15:54:10.070Z

原始地址：https://news.ycombinator.com/item?id=35125285

> I like what Plausible is doing, and they definitely know how to make content marketing work, but I'm going to be honest - the pricing model they're using is a bit out of this world. On top of everything else you have to pay (subscribe for) on the web these days, paying $500 a year for 500k monthly pageviews is insane!
> Now, obviously, my opinion doesn't hold a lot of weight by itself because it seems that they're quite profitable, but I will never understand that kind of pricing for something so basic.

#### d005:4 (original)

独立来源组：`d005:4`；直接反馈标记：False

作者：trulykp；发表时间：2023-03-12T15:43:58.000Z；采集时间：2026-11-23T15:54:15.854Z

原始地址：https://news.ycombinator.com/item?id=35121436

> Here's an interview with Plausible (an alternative to Google Analytics) co-founder Marko on the journey of going from 0 to $1.2m in ARR and building as much as possible in public

#### d005:5 (original)

独立来源组：`d005:5`；直接反馈标记：False

作者：tiberriver256；发表时间：2023-03-12T19:04:23.000Z；采集时间：2026-11-23T15:54:17.784Z

原始地址：https://news.ycombinator.com/item?id=35124662

> Recently switched to Plausible from GA for my blog. Analytics are way easier to use compared with GA4. Probably would not have even considered switching if they would have left universal analytics. Privacy stuff and performance we're secondary bonuses. Worth every penny.

#### d005:6 (original)

独立来源组：`d005:6`；直接反馈标记：False

作者：rtpg；发表时间：2023-03-13T01:13:05.000Z；采集时间：2026-11-23T15:54:19.715Z

原始地址：https://news.ycombinator.com/item?id=35129275

> I always feel a bit depressed that so many of these microbusinesses seem focused on sales pipeline stuff. I get it, but at one point it feels like money just kind of sloshing around between various salestech companies.

#### d005:7 (original)

独立来源组：`d005:7`；直接反馈标记：False

作者：tlarkworthy；发表时间：2023-03-13T07:06:10.000Z；采集时间：2026-11-23T15:54:22.455Z

原始地址：https://news.ycombinator.com/item?id=35132149

> I am a paying PA customer and I love the service but I am kinda surprised they only just reached those figures. They have great market awareness in my circles but it just goes to show that developers are stingy and conservative and it's a hard market to do well in. If feel they should b making 10x this number by now given they are internationally known and the biggest alt to a gigantic usecase

#### d005:8 (original)

独立来源组：`d005:8`；直接反馈标记：False

作者：adxmcollins；发表时间：2023-03-12T20:57:46.000Z；采集时间：2026-11-23T15:54:26.592Z

原始地址：https://news.ycombinator.com/item?id=35126176

> Inspiring read! I used Plausible back in the early days and it was a great product, I'm not surprised they made it big!

#### d005:9 (original)

独立来源组：`d005:9`；直接反馈标记：False

作者：johnchristopher；发表时间：2023-03-12T23:12:36.000Z；采集时间：2026-11-23T15:54:28.509Z

原始地址：https://news.ycombinator.com/item?id=35127861

> Oh, plausible has goals now ? Time to revisit it to push it again in my org :).

#### d005:10 (original)

独立来源组：`d005:10`；直接反馈标记：False

作者：Dowwie；发表时间：2023-03-13T00:01:01.000Z；采集时间：2026-11-23T15:54:30.458Z

原始地址：https://news.ycombinator.com/item?id=35128510

> The founders refuse to adopt tracking of user flows through a web site, allegedly for privacy reasons.

### d006

来源：https://news.ycombinator.com/item?id=40909006；采集状态：failed

### d007

来源：https://news.ycombinator.com/item?id=24868012；采集状态：failed

#### d007:0 (original)

独立来源组：`d007:0`；直接反馈标记：False

作者：raverbashing；发表时间：2020-10-23T11:59:43.000Z；采集时间：2026-11-23T15:55:57.039Z

原始地址：https://news.ycombinator.com/item?id=24868504

> I think the article might be reading too much into it
> Is Plausible actually tracking users? I mean actually allowing you to get a user's history (or IPaddr history) on your website across multiple days? (or a subset of this?)
> If it does, then yes, it is not compliant without the user agreeing. If it doesn't, then no.

#### d007:1 (original)

独立来源组：`d007:1`；直接反馈标记：False

作者：donohoe；发表时间：2020-10-23T11:45:10.000Z；采集时间：2026-11-23T15:56:02.237Z

原始地址：https://news.ycombinator.com/item?id=24868426

> Plausible Analytics is GDPR compliant - with one possible exception - the IP address which if they dropped the last 3 digits would probably be enough.
> The blog post conflates general data points with PII. The IP address is considered PII.
> While other info can be used for fingerprinting, it’s ok to use in some capacity as long as you don’t.
> For background, I’ve done GDPR implantation a in the past, an a privacy advocate in that sense, and spent more time with lawyers in this subject then I’d care to admit.
> (Pardon brevity/typos, on phone with unreliable connection)

#### d007:2 (original)

独立来源组：`d007:2`；直接反馈标记：False

作者：ramboram；发表时间：2020-10-23T10:42:50.000Z；采集时间：2026-11-23T15:56:07.922Z

原始地址：https://news.ycombinator.com/item?id=24868031

> I've been looking into GDPR and when a cookie consent is needed. In fact, there's no thing called "cookie consent". If you track a user, you have to get his consent before doing it, whether you use cookie consent or now. Ever since I joined HN, there's a lot of marketing going on here from privacy-first Google analytics alternative guys. I found this review showing Plausible and similar products using browser fingerprints and CName cloacking for user tracking, and they still promote those features.
> I'd like to know your opinion on this. Do I still need to use a consent banner if I use these services?
> Thanks.

#### d007:3 (original)

独立来源组：`d007:3`；直接反馈标记：False

作者：_the_special_；发表时间：2020-10-23T11:40:49.000Z；采集时间：2026-11-23T15:56:09.710Z

原始地址：https://news.ycombinator.com/item?id=24868398

> doesn't the GDPR protect against storing "Personally identifiable information"? Plausible does use the IP address for the visitor to create a unique visitor ID, but it does not store it, so I am not sure how can you use that information to link it to an individual.

#### d007:4 (original)

独立来源组：`d007:4`；直接反馈标记：False

作者：lez；发表时间：2020-10-23T12:19:10.000Z；采集时间：2026-11-23T15:56:15.115Z

原始地址：https://news.ycombinator.com/item?id=24868668

> I have the feeling that GDPR and Cookie consent laws themselves, ironically, make harder for the services to provide privacy.

#### d007:5 (original)

独立来源组：`d007:5`；直接反馈标记：False

作者：nodex-alex；发表时间：2020-10-23T11:28:26.000Z；采集时间：2026-11-23T15:56:16.971Z

原始地址：https://news.ycombinator.com/item?id=24868329

> Most websites are not GDPR compliant, if you don't like it then lodge a complaint with the relevant regulator.

#### d007:6 (original)

独立来源组：`d007:6`；直接反馈标记：False

作者：KingOfCoders；发表时间：2020-10-23T13:05:40.000Z；采集时间：2026-11-23T15:56:22.423Z

原始地址：https://news.ycombinator.com/item?id=24869045

> a.) The term "GDPR Compliant" does not exist. All software can be "GDPR Compliant" and still do fingerprinting it there is consent or necessities (hard to do). What they mean is that you do not need to get consent from your users to use Plausible.
> b.) They don't store IP addresses. Information they gather are not stored in a way to build user profiles or do fingerprinting.
> It doesn't look like the articles author took a look a the Plausible documentation or source code.

### d008

来源：https://news.ycombinator.com/item?id=38023828；采集状态：available

#### d008:0 (original)

独立来源组：`d008:0`；直接反馈标记：False

作者：XCSme；发表时间：2023-10-27T21:23:55.000Z；采集时间：2026-11-23T15:57:06.948Z

原始地址：https://news.ycombinator.com/item?id=38044163

> Is 1KB vs 2kB that much of a difference? Because with this system, you have to constantly update the included script tag, which for some organizations is not as easy as toggling a button in your tracking dashboard.

### d009

来源：https://news.ycombinator.com/item?id=24696145；采集状态：failed

### d010

来源：https://news.ycombinator.com/item?id=41391174；采集状态：available

#### d010:s (snippet)

独立来源组：`d010:0`；直接反馈标记：False

作者：未记录；发表时间：未记录；采集时间：未记录

原始地址：https://news.ycombinator.com/item?id=41391174

> If you're a developer, you've probably spent some time searching for the right analytics tool. We did it too. Most people default to Google Analytics, but it’s not always the perfect fit, especially if you're concerned about setup complexity, privacy, having a constant support (as a small team) or customization.
> Today we are presenting you Litlyx, an open-source alternative to Google Analytics designed to simplify your life as a developer.
> Is completely self hostable.
> We think Litlyx is the freshest analytics solution as 2024/2025 and beyond.
> Everybody can use it from marketers, product people & developers. Give it a try!

#### d010:0 (original)

独立来源组：`d010:0`；直接反馈标记：False

作者：litlyx；发表时间：2024-08-29T14:28:19.000Z；采集时间：2026-11-23T15:57:54.041Z

原始地址：https://news.ycombinator.com/item?id=41391174

> If you're a developer, you've probably spent some time searching for the right analytics tool. We did it too. Most people default to Google Analytics, but it’s not always the perfect fit, especially if you're concerned about setup complexity, privacy, having a constant support (as a small team) or customization.
> Today we are presenting you Litlyx, an open-source alternative to Google Analytics designed to simplify your life as a developer.
> Is completely self hostable.
> We think Litlyx is the freshest analytics solution as 2024/2025 and beyond.
> Everybody can use it from marketers, product people & developers. Give it a try!

### d011

来源：https://news.ycombinator.com/item?id=30994931；采集状态：empty

### d012

来源：https://news.ycombinator.com/item?id=50152625；采集状态：empty

