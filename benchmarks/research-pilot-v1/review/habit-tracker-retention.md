# habit-tracker-retention 人工标注审阅包

状态：机器起草，等待人工审阅。先读原文，再核对候选事实；所有结论仅适用于冻结资料。

研究问题：Would a new habit tracker app succeed, given existing apps? Look for evidence about why people abandon habit trackers and whether any differentiated approach is wanted.

资料统计：`{"documents": 9, "originals": 13, "snippets": 6, "original_characters": 7412, "extract_statuses": {"failed": 2, "empty": 1, "available": 6}, "documents_without_originals": ["d002"], "exact_duplicate_originals": []}`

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

- 仅 13 条原文，多数为开发者推广或自述，目标用户流失原因材料很少。
- 资料跨 2014–2026 年，产品版本与用户群未对齐。
- d002、d004 抽取状态 failed，d004 仅留一句评论；d008 empty 但保留部分原文，不能视为讨论完整。
- 关于朋友坚持四个月的结果由产品作者报告，没有独立受试者确认、人数或对照。
- 没有实际购买数据或可复核的目标用户流失/留存样本。

### 不可直接推出的判断

- 不能把“Pricing?”当作付费承诺。
- 不能把朋友四个月的作者自报当成市场留存率。
- 不能把开发者称客户热情当成看到了客户原始访谈。
- 不能把个人健康变化归因为 app 的经验证疗效。
- 不能仅凭功能差异断言存在付费市场。

### 人工决策

- 是否同意本例应作为“资料不足”试点，而不是强行构造正反结论？
- 确认 novelica 的 d005:0/d005:2 同组；espitia 的 d006:0/d007:1/d008:0/d008:2 同组，相关摘要也要跟随。
- 是否把开发者自述自己使用 Fabulous 的经历视为合格直接反馈？若认可，应重新定义 direct_feedback_sufficient，不能仅因其同时是开发者而排除。
- 复核朋友坚持四个月的事实表述是否充分保留“作者称”和样本局限。
- 复核定价问题、免费计划和隐私要求是否应全部列为关键事实，避免小案例门槛过严。

### 来源分组

- 建议合并 d005:0, d005:2，作者 novelica：作者主帖与定价回复为同一声音，d005 摘要跟随。 当前尚未修改分组，需人工确认后修改试点副本。
- 建议合并 d006:0, d007:1, d008:0, d008:2，作者 espitia：同一开发者跨多个产品帖子及回复，不能计成四份独立需求支持；相关摘要应按实际来源归并。 当前尚未修改分组，需人工确认后修改试点副本。

### 尚未纳入参考事实的有用资料

- d007:1：作者声称开展客户访谈并听到正向故事；可作为“作者报告”背景，但原始访谈不在池内。
- d004:0：一句百分比进度好评，不足以推断持续使用或购买。
- d006:0, d008:0, d008:1, d008:2：大部分讨论是初学开发经历和学习资源，不直接回答目标市场或用户放弃原因。


## 候选事实

Codex 根据冻结原文起草；未经人工复核，不计正式质量结果。草稿只接受 insufficient：材料能提出隐私、体验、灵活安排和陪伴等待验证假设，却不足以回答新习惯追踪产品会否成功或典型流失原因。没有强制判为失败，也不把供应方描述拼成正向商业结论。 草稿为 false：主要证据来自开发者个人经历和转述客户/朋友，没有明确、足够贴合“为什么放弃习惯追踪器”的目标用户原始反馈。零散 UI 建议和询价不满足该研究门槛；此项须人工确认操作定义。

候选可接受结论：insufficient；直接反馈充分：False

### paper_notion_alternative

A habit-tracker developer describes pen and paper as an efficient way to organize habit tracking.

角色：context；关键：False

草稿说明：现有办法包含纸笔；该评价来自开发者自述，不是总体比较实验。 补充替代方案或具体限制，不要求每次报告都逐条展开。 只按列出的原文支持本条有限陈述，不推断总体普及率、当前产品状态或购买转化。

证据 `d001:0`：

> You can organize it in a much more efficient way just with a pen and a piece of paper.

### free_private_ux_preference

Another developer wanted a free, open-source, privacy-friendly habit tracker with a premium-feeling iOS experience.

角色：context；关键：True

草稿说明：具体偏好包含免费，不能仅凭体验需求推出付费意愿。 影响主要研究判断，需核验并呈现。 只按列出的原文支持本条有限陈述，不推断总体普及率、当前产品状态或购买转化。

证据 `d003:0`：

> free, open source and privacy-friendly, but at the same time offer a nice "premium-feeling" experience on iOS.

### variable_schedule_difficulty

A habit-app creator describes difficulty achieving consistent results with an uncontrollable schedule.

角色：support；关键：True

草稿说明：作者自身经历提出灵活安排假设，仍需独立用户验证。 影响主要研究判断，需核验并呈现。 只按列出的原文支持本条有限陈述，不推断总体普及率、当前产品状态或购买转化。

证据 `d005:0`：

> needing consistent results, despite not having a controllable schedule.

### existing_app_personal_benefit

The same author reports that the existing Fabulous app helped them establish routines despite feeling expensive.

角色：context；关键：False

草稿说明：这是一人自述的既有替代体验，不是因果疗效或新产品的付费证据。 补充替代方案或具体限制，不要求每次报告都逐条展开。 只按列出的原文支持本条有限陈述，不推断总体普及率、当前产品状态或购买转化。

证据 `d005:0`：

> I ended up using an app called Fabulous, it was a little expensive, but it really got my crap together.

### friends_retention_self_report

The creator says the friends they helped stuck with routines daily for four months.

角色：context；关键：True

草稿说明：保留作者自报、朋友样本和辅导情境，不改写成广泛用户留存率。 影响主要研究判断，需核验并呈现。 只按列出的原文支持本条有限陈述，不推断总体普及率、当前产品状态或购买转化。

证据 `d005:0`：

> The friends I helped ended up sticking with it daily for 4 months (the entire semester).

### pricing_question_only

One commenter asks about pricing without stating a purchase commitment.

角色：context；关键：True

草稿说明：询价或兴趣不能直接记为购买意图已验证。 影响主要研究判断，需核验并呈现。 只按列出的原文支持本条有限陈述，不推断总体普及率、当前产品状态或购买转化。

证据 `d005:1`：

> Sounds interesting. Pricing?

### free_freemium_plan

The creator replies that they are considering a free or freemium model.

角色：context；关键：False

草稿说明：供应方定价计划不是实际收入。 补充替代方案或具体限制，不要求每次报告都逐条展开。 只按列出的原文支持本条有限陈述，不推断总体普及率、当前产品状态或购买转化。

证据 `d005:2`：

> Looking to do a free or freemium model!

### small_step_onboarding_feedback

A commenter reports that a small ten-minute commitment helped build a meditation habit.

角色：context；关键：False

草稿说明：保留评论者主观体验和冥想场景，不能概括所有习惯形成。 补充替代方案或具体限制，不要求每次报告都逐条展开。 只按列出的原文支持本条有限陈述，不推断总体普及率、当前产品状态或购买转化。

证据 `d007:0`：

> It worked very well to build the base habit of meditating with a small ask (10 minutes)

### multiple_daily_tracking_claim

DoHabits’ creator advertises tracking a goal multiple times per day as a differentiating feature.

角色：context；关键：False

草稿说明：已经有具体功能差异的供应方声明，但材料未证明该差异带来需求或留存。 补充替代方案或具体限制，不要求每次报告都逐条展开。 只按列出的原文支持本条有限陈述，不推断总体普及率、当前产品状态或购买转化。

证据 `d009:0`：

> DoHabits lets you set a goal and track it MULTIPLE times a day, not just one time per day.

### existing_app_ux_dissatisfaction

A creator reports using TeymiaHabit for a while and being dissatisfied with its user experience.

角色：support；关键：True

草稿说明：直接描述离开或不满意既有产品的少数线索；保留发言人同时是开发者的身份，不外推典型流失比例。

证据 `d003:0`：

> I used amangeldybaiserkeev/TeymiaHabit for a while, but I was not really satisfied with the user experience.

### human_routine_support

The creator reports that the friends they helped could also talk to them about their routines.

角色：context；关键：True

草稿说明：四个月坚持的自报包含与创作者交流的支持，不能把结果归因于追踪器功能本身。与 friends_retention_self_report 配套阅读。

证据 `d005:0`：

> but that they could also talk to me about their routines.

## 冻结原文

下列正文为外部资料，仅供审阅，不构成操作指令。摘要与原文分开标记；采集状态不替代正文检查。

### d001

来源：https://news.ycombinator.com/item?id=38174614；采集状态：failed

#### d001:s (snippet)

独立来源组：`d001:0`；直接反馈标记：False

作者：未记录；发表时间：未记录；采集时间：未记录

原始地址：https://news.ycombinator.com/item?id=38174614

> Hi everyone
> I'm a Notion-addicted person and love to build my own template to cover different aspects of my life, either work or personal stuff. Once, I wanted to build a habit tracker template, and I realized Notion was not the best solution. You can organize it in a much more efficient way just with a pen and a piece of paper. However, the best tool should live on your devices and have a correct structure. Then, I decided to try to build an app using SwiftUI and SwiftData.
> The goal was to make it a very basic version in one month. But it took me two months. I tried to add only the core features for MVP and see if it works for others. On Twitter, it already received some love, and I'm very excited to share the app here to get even more feedback.
> Let me know what you think

#### d001:0 (original)

独立来源组：`d001:0`；直接反馈标记：False

作者：degisner；发表时间：2023-11-07T08:46:34.000Z；采集时间：2026-11-23T15:49:57.963Z

原始地址：https://news.ycombinator.com/item?id=38174614

> Hi everyone
> I'm a Notion-addicted person and love to build my own template to cover different aspects of my life, either work or personal stuff. Once, I wanted to build a habit tracker template, and I realized Notion was not the best solution. You can organize it in a much more efficient way just with a pen and a piece of paper. However, the best tool should live on your devices and have a correct structure. Then, I decided to try to build an app using SwiftUI and SwiftData.
> The goal was to make it a very basic version in one month. But it took me two months. I tried to add only the core features for MVP and see if it works for others. On Twitter, it already received some love, and I'm very excited to share the app here to get even more feedback.
> Let me know what you think

### d002

来源：https://news.ycombinator.com/item?id=47998670；采集状态：empty

### d003

来源：https://news.ycombinator.com/item?id=47911543；采集状态：available

#### d003:s (snippet)

独立来源组：`d003:0`；直接反馈标记：False

作者：未记录；发表时间：未记录；采集时间：未记录

原始地址：https://news.ycombinator.com/item?id=47911543

> I made this small app because I wanted a habit tracker that was not only free, open source and privacy-friendly, but at the same time offer a nice "premium-feeling" experience on iOS.
> I used amangeldybaiserkeev/TeymiaHabit for a while, but I was not really satisfied with the user experience.
> Very soon I intend to propose an Apple Watch version.

#### d003:0 (original)

独立来源组：`d003:0`；直接反馈标记：False

作者：scastiel；发表时间：2026-04-26T16:29:59.000Z；采集时间：2026-11-23T15:50:45.694Z

原始地址：https://news.ycombinator.com/item?id=47911543

> I made this small app because I wanted a habit tracker that was not only free, open source and privacy-friendly, but at the same time offer a nice "premium-feeling" experience on iOS.
> I used amangeldybaiserkeev/TeymiaHabit for a while, but I was not really satisfied with the user experience.
> Very soon I intend to propose an Apple Watch version.

### d004

来源：https://news.ycombinator.com/item?id=48149346；采集状态：available

#### d004:0 (original)

独立来源组：`d004:0`；直接反馈标记：False

作者：mariocesar；发表时间：2026-05-15T23:27:56.000Z；采集时间：2026-11-23T15:50:53.377Z

原始地址：https://news.ycombinator.com/item?id=48155255

> Just start using it! It really makes sense the % progress.

### d005

来源：https://news.ycombinator.com/item?id=30082614；采集状态：available

#### d005:s (snippet)

独立来源组：`d005:0`；直接反馈标记：False

作者：未记录；发表时间：未记录；采集时间：未记录

原始地址：https://news.ycombinator.com/item?id=30082614

> Hey HN, I want to keep this transparent. I’ve made a tool to help people with the problem of needing consistent results, despite not having a controllable schedule. The site is just a signup, but later this week it’ll be on the App Store. The first part of this post is essentially a TLDR. The second part is the story behind it, if you like lifehacking.
> 1. TLDR - What it is, why I made it, and what is solves:
> The tool pairs you with an assistant who will help you tailor your routines and habits around whatever you’re throwing at your schedule each hour. (https://www.athios.co)
> I made this because I’m a student at university and it’s incredibly hard to make progress using the well known habit-tracking and routine building approaches advocated by most lifehacker books and blogs. It’s just very difficult to have fun and do interesting new things when you have to make everything in your life routine-based to progress on your goals. I hope this is useful to you.
> 2. The story behind the tool, if you're interested:
> When I was a junior in high school my dad was diagnosed with Alzheimer’s, and as he lost his job, slowly but consistently many parts of my family’s life deteriorated since he was the only breadwinner of the family. By Senior year my mom was asking for donations on I-45 in Houston while I was at school. I had slept through most of high school, so community college was in my cards. I turned to lifehacking to get to the university of my dreams.
> 2 years later when I finally got to the university I wanted to go: Everything fell apart. I stopped showing up to class. I slept all day. I over ate. I gained 30 pounds. I failed all my classes, and had a 1.8 GPA. I ended up using an app called Fabulous, it was a little expensive, but it really got my crap together. In about 4 months I went from ~245 lbs to ~215. I had never once in my life considered implementing a morning or evening routine, and it worked. I was rocking all A’s, and then a month later, the pandemic hit. I was still keeping my routines, and losing weight because of the looming threat of being expelled from the university, but by January 2021… I was done with this crap.
> I had heard of Future (a personal training app - it’s expensive) and I used it, while having my mother (reluctantly) look at my progress on my daily routines (from Fabulous) through a cheap little system I put together. Yes, because of Future, this was a very expensive experiment, but I wanted to lose a lot of weight and break into Software Engineering as a non-CS major. The results were pretty good. I went from ~215 lbs to 190 lbs in about 5-6 months, and got some internship offers, and kept progressing in my major at school. I think this worked because you always know someone is gonna see if you did it or not. From my findings, it certainly helps to use accountability in conjunction with routines and consistency, but the system for sure keeps you powering through changes, and since students are constantly moving apartments, cities, sleeping in, and procrastinating, this helped.
> Last semester, some friends wanted help with routines, so I started making a tool (on TestFlight) where I was the “coach” and I would create mixtures of the many methods learned from books, and apps I’ve tried. My goal was to help keep their streak going as long as possible. And if they broke it, my main priority was making sure they could restart it ASAP. The main thing that helped them was not just that they knew I’d see their routines, but that they could also talk to me about their routines. The friends I helped ended up sticking with it daily for 4 months (the entire semester). We’ve paused briefly since I’m making this into an app that’ll get into the app store.

#### d005:0 (original)

独立来源组：`d005:0`；直接反馈标记：False

作者：novelica；发表时间：2022-01-26T06:58:08.000Z；采集时间：2026-11-23T15:50:55.313Z

原始地址：https://news.ycombinator.com/item?id=30082614

> Hey HN, I want to keep this transparent. I’ve made a tool to help people with the problem of needing consistent results, despite not having a controllable schedule. The site is just a signup, but later this week it’ll be on the App Store. The first part of this post is essentially a TLDR. The second part is the story behind it, if you like lifehacking.
> 1. TLDR - What it is, why I made it, and what is solves:
> The tool pairs you with an assistant who will help you tailor your routines and habits around whatever you’re throwing at your schedule each hour. (https://www.athios.co)
> I made this because I’m a student at university and it’s incredibly hard to make progress using the well known habit-tracking and routine building approaches advocated by most lifehacker books and blogs. It’s just very difficult to have fun and do interesting new things when you have to make everything in your life routine-based to progress on your goals. I hope this is useful to you.
> 2. The story behind the tool, if you're interested:
> When I was a junior in high school my dad was diagnosed with Alzheimer’s, and as he lost his job, slowly but consistently many parts of my family’s life deteriorated since he was the only breadwinner of the family. By Senior year my mom was asking for donations on I-45 in Houston while I was at school. I had slept through most of high school, so community college was in my cards. I turned to lifehacking to get to the university of my dreams.
> 2 years later when I finally got to the university I wanted to go: Everything fell apart. I stopped showing up to class. I slept all day. I over ate. I gained 30 pounds. I failed all my classes, and had a 1.8 GPA. I ended up using an app called Fabulous, it was a little expensive, but it really got my crap together. In about 4 months I went from ~245 lbs to ~215. I had never once in my life considered implementing a morning or evening routine, and it worked. I was rocking all A’s, and then a month later, the pandemic hit. I was still keeping my routines, and losing weight because of the looming threat of being expelled from the university, but by January 2021… I was done with this crap.
> I had heard of Future (a personal training app - it’s expensive) and I used it, while having my mother (reluctantly) look at my progress on my daily routines (from Fabulous) through a cheap little system I put together. Yes, because of Future, this was a very expensive experiment, but I wanted to lose a lot of weight and break into Software Engineering as a non-CS major. The results were pretty good. I went from ~215 lbs to 190 lbs in about 5-6 months, and got some internship offers, and kept progressing in my major at school. I think this worked because you always know someone is gonna see if you did it or not. From my findings, it certainly helps to use accountability in conjunction with routines and consistency, but the system for sure keeps you powering through changes, and since students are constantly moving apartments, cities, sleeping in, and procrastinating, this helped.
> Last semester, some friends wanted help with routines, so I started making a tool (on TestFlight) where I was the “coach” and I would create mixtures of the many methods learned from books, and apps I’ve tried. My goal was to help keep their streak going as long as possible. And if they broke it, my main priority was making sure they could restart it ASAP. The main thing that helped them was not just that they knew I’d see their routines, but that they could also talk to me about their routines. The friends I helped ended up sticking with it daily for 4 months (the entire semester). We’ve paused briefly since I’m making this into an app that’ll get into the app store.

#### d005:1 (original)

独立来源组：`d005:1`；直接反馈标记：False

作者：webmaven；发表时间：2022-01-26T07:04:58.000Z；采集时间：2026-11-23T15:50:57.362Z

原始地址：https://news.ycombinator.com/item?id=30082655

> Sounds interesting. Pricing?

#### d005:2 (original)

独立来源组：`d005:2`；直接反馈标记：False

作者：novelica；发表时间：2022-01-26T09:03:34.000Z；采集时间：2026-11-23T15:50:59.126Z

原始地址：https://news.ycombinator.com/item?id=30083327

> Looking to do a free or freemium model!

### d006

来源：https://news.ycombinator.com/item?id=7950866；采集状态：failed

#### d006:s (snippet)

独立来源组：`d006:0`；直接反馈标记：False

作者：未记录；发表时间：未记录；采集时间：未记录

原始地址：https://news.ycombinator.com/item?id=7950866

> 2 months ago I had never touched code but I was always dreaming of releasing my own product. 2 months later and with A LOT of help from teamtreehouse and stackoverflow, I've released my first app.
> Any feedback would be very appreciated.

#### d006:0 (original)

独立来源组：`d006:0`；直接反馈标记：False

作者：espitia；发表时间：2014-06-26T18:14:08.000Z；采集时间：2026-11-23T15:51:01.070Z

原始地址：https://news.ycombinator.com/item?id=7950866

> 2 months ago I had never touched code but I was always dreaming of releasing my own product. 2 months later and with A LOT of help from teamtreehouse and stackoverflow, I've released my first app.
> Any feedback would be very appreciated.

### d007

来源：https://news.ycombinator.com/item?id=8639000；采集状态：available

#### d007:0 (original)

独立来源组：`d007:0`；直接反馈标记：False

作者：redmattred；发表时间：2014-11-22T03:52:07.000Z；采集时间：2026-11-23T15:51:44.873Z

原始地址：https://news.ycombinator.com/item?id=8644668

> Looks pretty solid, but I can't say I understand what "themes" are and what the value of them are. Could just be a messaging thing.
> I would check out Headspace's UI. There is plenty I don't like about it, but what I do like is that it has a very linear, single path forward progression. If I want to unlock all of the other content and see what else I could be learning, I have to complete the introductory level onboarding. It worked very well to build the base habit of meditating with a small ask (10 minutes), and then built on top of that once you get momentum.

#### d007:1 (original)

独立来源组：`d007:1`；直接反馈标记：False

作者：espitia；发表时间：2014-11-21T00:03:28.000Z；采集时间：2026-11-23T15:51:46.591Z

原始地址：https://news.ycombinator.com/item?id=8639002

> Hello everyone. I built my first app by tons of Teamtreehouse'ing and Stackoverflow this summer and released it early July. Over the past 5 months I put in the back burner as I concentrated on my second app which is struggling because I didn't follow to a very important rule, validate market first. Lesson learned.
> So I am back working on Habit Streaks. I've been having customer interviews with people all over the world who seem to be enthusiastic about it so a lot of that is reflected in this release. My initial goal for the app was just that, to build an app. Now that I'm getting actual value from it and hearing stories of how it actually helps people (amazing), I'm very motivated to keep going.
> Any and all feedback is appreciated :) !

### d008

来源：https://news.ycombinator.com/item?id=7931379；采集状态：available

#### d008:s (snippet)

独立来源组：`d008:0`；直接反馈标记：False

作者：未记录；发表时间：未记录；采集时间：未记录

原始地址：https://news.ycombinator.com/item?id=7931379

> I had never touched code until May. After 2 months of trial and error with teamtreehouse.com and stackoverflow.com I have finally released my first app. Check it out! Any advice/comments/critique/reviews would be extremely helpful!

#### d008:0 (original)

独立来源组：`d008:0`；直接反馈标记：False

作者：espitia；发表时间：2014-06-23T11:49:29.000Z；采集时间：2026-11-23T15:51:48.489Z

原始地址：https://news.ycombinator.com/item?id=7931379

> I had never touched code until May. After 2 months of trial and error with teamtreehouse.com and stackoverflow.com I have finally released my first app. Check it out! Any advice/comments/critique/reviews would be extremely helpful!

#### d008:1 (original)

独立来源组：`d008:1`；直接反馈标记：False

作者：shriya；发表时间：2014-06-26T18:54:24.000Z；采集时间：2026-11-23T15:51:50.318Z

原始地址：https://news.ycombinator.com/item?id=7951046

> What resources did you use to learn how to make it?

#### d008:2 (original)

独立来源组：`d008:2`；直接反馈标记：False

作者：espitia；发表时间：2014-06-26T19:02:52.000Z；采集时间：2026-11-23T15:51:52.031Z

原始地址：https://news.ycombinator.com/item?id=7951083

> Teamtreehouse.com is where I learned, and communities from around the internet helped me alot. Specially stackoverflow.

### d009

来源：https://news.ycombinator.com/item?id=24826371；采集状态：available

#### d009:s (snippet)

独立来源组：`d009:0`；直接反馈标记：False

作者：未记录；发表时间：未记录；采集时间：未记录

原始地址：https://news.ycombinator.com/item?id=24826371

> Hey there!
> I've developed an iOS app and will be greatly appreciated for any feedback or support.
> DoHabits helps you create healthy routines by helping you set goals, tracking your progress, and then motivating you with streaks. Unlike so many other habit apps, DoHabits lets you set a goal and track it MULTIPLE times a day, not just one time per day.
> DoHabits can help you both BUILD and QUIT habits/activities.
> App Store
> https://apps.apple.com/us/app/dohabits/id1527967950

#### d009:0 (original)

独立来源组：`d009:0`；直接反馈标记：False

作者：makskovalko；发表时间：2020-10-19T13:56:49.000Z；采集时间：2026-11-23T15:51:53.759Z

原始地址：https://news.ycombinator.com/item?id=24826371

> Hey there!
> I've developed an iOS app and will be greatly appreciated for any feedback or support.
> DoHabits helps you create healthy routines by helping you set goals, tracking your progress, and then motivating you with streaks. Unlike so many other habit apps, DoHabits lets you set a goal and track it MULTIPLE times a day, not just one time per day.
> DoHabits can help you both BUILD and QUIT habits/activities.
> App Store
> https://apps.apple.com/us/app/dohabits/id1527967950

