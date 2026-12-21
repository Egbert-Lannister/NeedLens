# meeting-notes-action-items 人工标注审阅包

状态：机器起草，等待人工审阅。先读原文，再核对候选事实；所有结论仅适用于冻结资料。

研究问题：Should we build an AI meeting-notes tool focused only on extracting and tracking action items for small teams? Assess pain, existing alternatives, trust concerns and willingness to pay.

资料统计：`{"documents": 9, "originals": 8, "snippets": 7, "original_characters": 10912, "extract_statuses": {"available": 5, "empty": 2, "failed": 2}, "documents_without_originals": ["d002"], "exact_duplicate_originals": []}`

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

- 9 篇文档仅有 8 条原文，多数为产品作者帖子；没有足够独立小团队购买反馈。
- d002 无原文；d003:0 只有对所用模型的提问。
- d006/d007 的 extract_status=failed、d008=empty，但仍含原文；这些状态不能当作内容为空。
- d007 的 Hypercontext 帖子发表于 2021 年；不能把历史功能或报价当作当前状态。
- 原文包含第三方政策、法律适用性和隐私保证的宣传说法，本试点未外部核实。

### 不可直接推出的判断

- 不能从 $40/月或 $49 一次性报价推出成交或小团队愿付费。
- 不能把开放源码和本地处理自动认定为满足某项法律或企业合规要求。
- 不能因为有多款产品就推断市场已饱和，也不能因存在痛点就推断行动项单功能产品有差异化。

### 人工决策

- 是否将创作者自身工作经历计为目标用户直接反馈，还是仅保留为草稿痛点依据？
- Harku 的行动项提取是否足以构成拟议“提取并追踪”的关键竞争反证？资料未说明持续追踪能力。
- 是否接受 mixed 和 insufficient 两种结论，且要求写出各自保留条件？
- 哪些事实必须 critical，哪些只作为可接受但不强求发现的上下文？

### 来源分组

- 8 条原文作者不同，不因域名相同就合并成一个来源；也不能直接假定作者彼此商业独立。
- d003:0 是回复而非帖子正文，当前 snippet 与 d003:0 默认同组；应检查摘要实际对应的是父帖还是该回复。

### 尚未纳入参考事实的有用资料

- d001:0 中 threadfork 作者关于专业服务客户与去标识化难点的说法，属于作者转述，未标成已验证用户证据。
- d007:0 中创建者用 Google Sheets/Docs/Forms 补管理工具缺口的经历，可作为附加事实候选。
- d009:0 关于会议机器人可见性和部署技术的描述，可按原文归属为供应商声称；不是法律事实。


## 候选事实

由 Codex 阅读冻结原文起草，尚未人工审阅。资料主要是会议工具作者的产品介绍；作者的自身经历可以支持有限痛点判断，不能当作独立小团队用户的购买验证。候选结论应同时交代已有行动项提取、免费本地方案、集成工作流及敏感数据约束。历史帖子中的报价与第三方隐私政策说法均未独立核实。

候选可接受结论：mixed, insufficient；直接反馈充分：False

### creator_cleanup_pain

The Harku creator reports having struggled with post-meeting note cleanup.

角色：support；关键：True

草稿说明：Harku 作者的自身经历，可支持单个作者痛点；不能升级为普遍小团队需求。

证据 `d005:0`：

> Built this after drowning in post-meeting note cleanup.

### existing_action_extraction

Harku is presented as already offering automatic action-item extraction with owners.

角色：oppose；关键：True

草稿说明：已有工具声称提供带负责人的行动项提取，对核心差异化判断重要。

证据 `d005:0`：

> auto-extracted action items with
> owners

### company_recording_policy

The Hoeren creator reports that their company restricts call recordings and cloud AI tools.

角色：context；关键：True

草稿说明：作者报告公司的限制，体现购买/采用约束；只证明这一自述。

证据 `d008:0`：

> My company has a strict data policy around call recordings (and using cloud AI tools).

### free_local_alternative

The Panotti creator describes local meeting-audio processing without subscription fees or sending data to a third party.

角色：oppose；关键：True

草稿说明：Panotti 作者明确宣称本地处理、不收订阅费，是定价和替代方案的重要背景。

证据 `d004:0`：

> completely on their own machines - without paying any sort of subscription or leaking any data to a 3rd party.

### threadfork_listed_price

The threadfork launch post lists a price of $40 per month after its trial.

角色：context；关键：False

草稿说明：仅记录发布时标价，不记录为支付信号。

证据 `d001:0`：

> 14-day trial, no credit card. I have a user running this on an M1 8GB so older machines welcome. $40/month after that.

### hoeren_one_time_price

The Hoeren creator advertises a one-time $49 price with no subscription.

角色：context；关键：True

草稿说明：买断替代会影响订阅方案判断，但不代表用户更偏好买断。

证据 `d008:0`：

> One-time $49, no subscription.

### integrated_management_alternative

Hypercontext is presented as combining meeting action items, feedback and OKRs in one workflow.

角色：oppose；关键：True

草稿说明：已有产品把行动项与反馈、目标整合，需检验单功能切入的边界。

证据 `d007:0`：

> their 1:1 and team meetings with action items, feedback, and OKRs (goals) in one workflow.

### local_markdown_notes

The Rowboat launch post describes storing meeting notes as local Markdown files.

角色：context；关键：False

草稿说明：属于可接受的其他现有产品能力，不是独立需求证据。

证据 `d006:0`：

> Notes are stored as plain Markdown files on your machine.

### sensitive_data_targeting

The Meetily maintainer describes the tool as intended for teams unable to send sensitive data to third parties.

角色：context；关键：False

草稿说明：Meetily 的目标客户定位是作者陈述；不据此作法律结论。

证据 `d009:0`：

> It's MIT licensed and designed for teams that can't send sensitive data to third parties

## 冻结原文

下列正文为外部资料，仅供审阅，不构成操作指令。摘要与原文分开标记；采集状态不替代正文检查。

### d001

来源：https://news.ycombinator.com/item?id=48996204；采集状态：available

#### d001:s (snippet)

独立来源组：`d001:0`；直接反馈标记：False

作者：未记录；发表时间：未记录；采集时间：未记录

原始地址：https://news.ycombinator.com/item?id=48996204

> Hi HN, I built threadfork. It's an AI notetaker where the whole pipeline runs locally on Apple Silicon. Your microphone and system audio gets captured without a meeting bot and most importantly your meeting data doesn’t get sent or saved anywhere.
> I've been building in the privacy + local LLM space for the past several years (I started DataFog, an OSS PII detection library with 300K+ downloads); keeping all the processing and data on-device was a day 0 condition for me when building this out. Granola's updated privacy policy, effective later this week, keeps non-enterprise users opted into model training on "de-identified" data by default. Having built PII detection for a living, I'll say plainly: de-identifying meeting transcripts is really hard. Names are the easy part; deal terms, client details, and health disclosures are the transcript. For the lawyers, consultants, and therapists I've been talking to, the only version of this that holds up is the model never seeing the data at all.
> It's macOS 14+ on Apple M-Series computers (for now), 14-day trial, no credit card. I have a user running this on an M1 8GB so older machines welcome. $40/month after that. I use this product daily and you can expect regular updates.
> Welcome any/all feedback.

#### d001:0 (original)

独立来源组：`d001:0`；直接反馈标记：False

作者：smohan88；发表时间：2026-07-21T18:30:38.000Z；采集时间：2026-11-23T15:46:13.640Z

原始地址：https://news.ycombinator.com/item?id=48996204

> Hi HN, I built threadfork. It's an AI notetaker where the whole pipeline runs locally on Apple Silicon. Your microphone and system audio gets captured without a meeting bot and most importantly your meeting data doesn’t get sent or saved anywhere.
> I've been building in the privacy + local LLM space for the past several years (I started DataFog, an OSS PII detection library with 300K+ downloads); keeping all the processing and data on-device was a day 0 condition for me when building this out. Granola's updated privacy policy, effective later this week, keeps non-enterprise users opted into model training on "de-identified" data by default. Having built PII detection for a living, I'll say plainly: de-identifying meeting transcripts is really hard. Names are the easy part; deal terms, client details, and health disclosures are the transcript. For the lawyers, consultants, and therapists I've been talking to, the only version of this that holds up is the model never seeing the data at all.
> It's macOS 14+ on Apple M-Series computers (for now), 14-day trial, no credit card. I have a user running this on an M1 8GB so older machines welcome. $40/month after that. I use this product daily and you can expect regular updates.
> Welcome any/all feedback.

### d002

来源：https://news.ycombinator.com/item?id=45803003；采集状态：empty

### d003

来源：https://news.ycombinator.com/item?id=47667108；采集状态：available

#### d003:0 (original)

独立来源组：`d003:0`；直接反馈标记：False

作者：imadch；发表时间：2026-04-06T21:14:04.000Z；采集时间：2026-11-23T15:46:23.683Z

原始地址：https://news.ycombinator.com/item?id=47667215

> Very interesting, i think the next few years we will see more local AI apps, I'm wondering what LLM are you using in Talat ? Thank you

### d004

来源：https://news.ycombinator.com/item?id=43252210；采集状态：available

#### d004:s (snippet)

独立来源组：`d004:0`；直接反馈标记：False

作者：未记录；发表时间：未记录；采集时间：未记录

原始地址：https://news.ycombinator.com/item?id=43252210

> I wrote Panotti so that businesses and individuals can process their audio, online meetings, completely on their own machines - without paying any sort of subscription or leaking any data to a 3rd party.
> The backend server is Open Source, which allows anybody to contribute their own plugins to create a workflow that works for their needs, without a gatekeeper or ongoing fees.
> Works with all online meeting software - Zoom, MS Teams, Google Meet, Slack, Skype.
> Introduction and Setup video: [https://youtu.be/bcetfsCMd98](https://youtu.be/bcetfsCMd98)

#### d004:0 (original)

独立来源组：`d004:0`；直接反馈标记：False

作者：pr0j3c7t0dd；发表时间：2025-03-04T09:04:39.000Z；采集时间：2026-11-23T15:46:25.481Z

原始地址：https://news.ycombinator.com/item?id=43252210

> I wrote Panotti so that businesses and individuals can process their audio, online meetings, completely on their own machines - without paying any sort of subscription or leaking any data to a 3rd party.
> The backend server is Open Source, which allows anybody to contribute their own plugins to create a workflow that works for their needs, without a gatekeeper or ongoing fees.
> Works with all online meeting software - Zoom, MS Teams, Google Meet, Slack, Skype.
> Introduction and Setup video: [https://youtu.be/bcetfsCMd98](https://youtu.be/bcetfsCMd98)

### d005

来源：https://news.ycombinator.com/item?id=45606835；采集状态：available

#### d005:s (snippet)

独立来源组：`d005:0`；直接反馈标记：False

作者：未记录；发表时间：未记录；采集时间：未记录

原始地址：https://news.ycombinator.com/item?id=45606835

> Built this after drowning in post-meeting note cleanup. Upload Zoom/Teams/Meet
> recordings → get speaker-diarized transcripts, auto-extracted action items with
> owners, and exportable minutes.
> Free 5-min preview (no signup). Real-time progress tracking during processing.
> Tech: Deepgram/Replicate for transcription + LLM pipeline for summarization.
> Open to feedback on the action-item extraction logic.
> Try it: [https://harku.io/tools/meeting-transcription](https://harku.io/tools/meeting-transcription)

#### d005:0 (original)

独立来源组：`d005:0`；直接反馈标记：False

作者：howardV；发表时间：2025-10-16T15:46:19.000Z；采集时间：2026-11-23T15:46:32.309Z

原始地址：https://news.ycombinator.com/item?id=45606835

> Built this after drowning in post-meeting note cleanup. Upload Zoom/Teams/Meet
> recordings → get speaker-diarized transcripts, auto-extracted action items with
> owners, and exportable minutes.
> Free 5-min preview (no signup). Real-time progress tracking during processing.
> Tech: Deepgram/Replicate for transcription + LLM pipeline for summarization.
> Open to feedback on the action-item extraction logic.
> Try it: [https://harku.io/tools/meeting-transcription](https://harku.io/tools/meeting-transcription)

### d006

来源：https://news.ycombinator.com/item?id=48819808；采集状态：failed

#### d006:s (snippet)

独立来源组：`d006:0`；直接反馈标记：False

作者：未记录；发表时间：未记录；采集时间：未记录

原始地址：https://news.ycombinator.com/item?id=48819808

> Claude’s desktop app is brilliant, but for our own daily work we kept wanting it to be less like a chat app and more like a full-fledged work app. Rowboat is our attempt at that, including the ability to build your own work surfaces inside Rowboat (more below).
> Our repo is [https://github.com/rowboatlabs/rowboat](https://github.com/rowboatlabs/rowboat), and there’s a demo video here: [https://www.youtube.com/watch?v=et5yQABJ3xI](https://www.youtube.com/watch?v=et5yQABJ3xI)
> In a previous startup, we built a deep-learning product for enterprise support reps, including teams supporting P&G brands. Models took live notes, suggested replies, and recommended actions while support reps were on calls or handling emails. One lesson stuck with us: it's not enough for the AI to be right, the help has to show up where the work is happening.
> So we added what we came to call “work surfaces”: dedicated areas for email, meetings, notes, browser, and parallel coding, where the assistant can help inside the workflow itself rather than only through chat:
> - Email client: Rowboat has a simple email client that sorts incoming emails into important vs. everything else, and pre-creates drafts for important emails. As you edit and send emails, it takes notes on your style, so future drafts get closer to your voice.
> - Meeting notes: We built a Granola-style local meeting notetaker. Notes are stored as plain Markdown files on your machine. After a meeting, Rowboat feeds the notes back into the knowledge graph and updates the relevant people, project, and topic notes.
> - Browser: We added a built-in browser, isolated from your main one, where you can log in only to the accounts you want the assistant to help with. The assistant uses browser-use skills to navigate websites.
> - Parallel coding: The code-mode inside Rowboat lets you spin multiple instances of Claude Code or Codex and either work with them directly or let Rowboat use your work context to orchestrate them. We built an ACP (Agent Client Protocol) client in Rowboat for this.
> - Notes: Rowboat has an Obsidian-style local note-taking system. It comes with graph view, bases view, and voice notes. You can also sync Google Docs files and edit them inside Rowboat.
> You can also build your own work surfaces inside Rowboat (web apps). Each app gets its own UI and a background agent, and can use all of Rowboat's tools, product integrations, and your work memory. For instance: an app to manage GitHub activity, project tracking, or ads campaign management. There are a few community apps at launch you can search and install, and you can publish your own by creating a GitHub repo for it and registering it.
> Rowboat also indexes your work into a knowledge graph that all of the above surfaces use to have better context. We did a Show HN a few months back on this: [https://news.ycombinator.com/item?id=46962641](https://news.ycombinator.com/item?id=46962641).
> As an example that ties some of these together: you can create an app inside Rowboat that collects feature requests from your email, meetings, and Slack and ranks them, then uses Claude Code to draft a first version of the top-ranked feature, pulling prior context about it from your knowledge graph.
> Rowboat is local-first: data is stored as plain Markdown files you can read, edit, or delete anytime. It is Apache-2.0 and works with any LLM, including local models through Ollama or LM Studio.
> We’d love to hear your thoughts, and contributions are welcome!

#### d006:0 (original)

独立来源组：`d006:0`；直接反馈标记：False

作者：segmenta；发表时间：2026-07-07T16:10:44.000Z；采集时间：2026-11-23T15:46:34.160Z

原始地址：https://news.ycombinator.com/item?id=48819808

> Claude’s desktop app is brilliant, but for our own daily work we kept wanting it to be less like a chat app and more like a full-fledged work app. Rowboat is our attempt at that, including the ability to build your own work surfaces inside Rowboat (more below).
> Our repo is [https://github.com/rowboatlabs/rowboat](https://github.com/rowboatlabs/rowboat), and there’s a demo video here: [https://www.youtube.com/watch?v=et5yQABJ3xI](https://www.youtube.com/watch?v=et5yQABJ3xI)
> In a previous startup, we built a deep-learning product for enterprise support reps, including teams supporting P&G brands. Models took live notes, suggested replies, and recommended actions while support reps were on calls or handling emails. One lesson stuck with us: it's not enough for the AI to be right, the help has to show up where the work is happening.
> So we added what we came to call “work surfaces”: dedicated areas for email, meetings, notes, browser, and parallel coding, where the assistant can help inside the workflow itself rather than only through chat:
> - Email client: Rowboat has a simple email client that sorts incoming emails into important vs. everything else, and pre-creates drafts for important emails. As you edit and send emails, it takes notes on your style, so future drafts get closer to your voice.
> - Meeting notes: We built a Granola-style local meeting notetaker. Notes are stored as plain Markdown files on your machine. After a meeting, Rowboat feeds the notes back into the knowledge graph and updates the relevant people, project, and topic notes.
> - Browser: We added a built-in browser, isolated from your main one, where you can log in only to the accounts you want the assistant to help with. The assistant uses browser-use skills to navigate websites.
> - Parallel coding: The code-mode inside Rowboat lets you spin multiple instances of Claude Code or Codex and either work with them directly or let Rowboat use your work context to orchestrate them. We built an ACP (Agent Client Protocol) client in Rowboat for this.
> - Notes: Rowboat has an Obsidian-style local note-taking system. It comes with graph view, bases view, and voice notes. You can also sync Google Docs files and edit them inside Rowboat.
> You can also build your own work surfaces inside Rowboat (web apps). Each app gets its own UI and a background agent, and can use all of Rowboat's tools, product integrations, and your work memory. For instance: an app to manage GitHub activity, project tracking, or ads campaign management. There are a few community apps at launch you can search and install, and you can publish your own by creating a GitHub repo for it and registering it.
> Rowboat also indexes your work into a knowledge graph that all of the above surfaces use to have better context. We did a Show HN a few months back on this: [https://news.ycombinator.com/item?id=46962641](https://news.ycombinator.com/item?id=46962641).
> As an example that ties some of these together: you can create an app inside Rowboat that collects feature requests from your email, meetings, and Slack and ranks them, then uses Claude Code to draft a first version of the top-ranked feature, pulling prior context about it from your knowledge graph.
> Rowboat is local-first: data is stored as plain Markdown files you can read, edit, or delete anytime. It is Apache-2.0 and works with any LLM, including local models through Ollama or LM Studio.
> We’d love to hear your thoughts, and contributions are welcome!

### d007

来源：https://news.ycombinator.com/item?id=27882350；采集状态：failed

#### d007:s (snippet)

独立来源组：`d007:0`；直接反馈标记：False

作者：未记录；发表时间：未记录；采集时间：未记录

原始地址：https://news.ycombinator.com/item?id=27882350

> Hi HN, we’re Brennan and Graham, founders of Hypercontext ([https://hypercontext.com](https://hypercontext.com)). We make an app that helps managers run their 1:1 and team meetings with action items, feedback, and OKRs (goals) in one workflow.
> Most managers get promoted into their role with no training. “Oh you’re a good engineer? Great! Now manage a team of engineers and stop coding”. They’re largely leading with trial-and-error tactics. The good ones are reflective and learn, and many eventually read books on best practices and frameworks that can help them. Our insight is that it’s possible to build some of these good frameworks into a workflow so every manager can get them by default, similarly to how a good software framework lets you not have to hand-roll all the boilerplate code, so you can focus on the business logic. We think it’s time managers stop winging it (worst case) or hand rolling their management frameworks (best case) in Google Docs and Moleskin notebooks and start importing frameworks that solve the basics for them.
> Previously, Graham and I have been co-founders for 10 years together. Our last startup grew to ~40 employees. When we became full-time managers we were shocked at the lack of tooling that existed for general management work. This was where the idea for Hypercontext came from. We started building tools and systems to help us fill the gaps (mainly in Google Sheets/Docs/Forms). We shared them with friends and they were loved.
> Personally, I stumbled through management in my first startup. I didn’t talk about goals. I didn’t share candid feedback. I wasn’t clear or consistent. I thought I knew how to do other people’s jobs. I learned the hard way every single time. And so did all of my peers. The only way to save a fellow manager from that pain was by sharing personal tips or recommending books. We thought there must be a better way.
> Hypercontext starts before the meeting: connecting to your existing meetings and helping you and your team build a collaborative agenda and show up prepared. During the meeting, often overlayed on a Google Meet: we help you take notes and action items, and email them out automatically for you. After: ML runs over your notes and generates insights about management blindspots. We then suggest questions/conversation starters for your next meeting to help to resolve them.
> Finally, we’ve built a powerful goaling tool, complete with the largest library of goal/OKR examples on the internet (free here, broken up by role: [https://hypercontext.com/goal-examples](https://hypercontext.com/goal-examples)), that helps you collaborate, document, and discuss long-term goals every meeting before the urgent agenda topic.
> Founders, CEOs, execs use our app all week to manage their job—mainly through their 1:1 and team meetings. We’re specifically helpful for folks who are doing a lot of context switching throughout their day and need to offload the “remember to talk to people about this” part of their brain.

#### d007:0 (original)

独立来源组：`d007:0`；直接反馈标记：False

作者：brennanm；发表时间：2021-07-19T13:21:31.000Z；采集时间：2026-11-23T15:47:16.277Z

原始地址：https://news.ycombinator.com/item?id=27882350

> Hi HN, we’re Brennan and Graham, founders of Hypercontext ([https://hypercontext.com](https://hypercontext.com)). We make an app that helps managers run their 1:1 and team meetings with action items, feedback, and OKRs (goals) in one workflow.
> Most managers get promoted into their role with no training. “Oh you’re a good engineer? Great! Now manage a team of engineers and stop coding”. They’re largely leading with trial-and-error tactics. The good ones are reflective and learn, and many eventually read books on best practices and frameworks that can help them. Our insight is that it’s possible to build some of these good frameworks into a workflow so every manager can get them by default, similarly to how a good software framework lets you not have to hand-roll all the boilerplate code, so you can focus on the business logic. We think it’s time managers stop winging it (worst case) or hand rolling their management frameworks (best case) in Google Docs and Moleskin notebooks and start importing frameworks that solve the basics for them.
> Previously, Graham and I have been co-founders for 10 years together. Our last startup grew to ~40 employees. When we became full-time managers we were shocked at the lack of tooling that existed for general management work. This was where the idea for Hypercontext came from. We started building tools and systems to help us fill the gaps (mainly in Google Sheets/Docs/Forms). We shared them with friends and they were loved.
> Personally, I stumbled through management in my first startup. I didn’t talk about goals. I didn’t share candid feedback. I wasn’t clear or consistent. I thought I knew how to do other people’s jobs. I learned the hard way every single time. And so did all of my peers. The only way to save a fellow manager from that pain was by sharing personal tips or recommending books. We thought there must be a better way.
> Hypercontext starts before the meeting: connecting to your existing meetings and helping you and your team build a collaborative agenda and show up prepared. During the meeting, often overlayed on a Google Meet: we help you take notes and action items, and email them out automatically for you. After: ML runs over your notes and generates insights about management blindspots. We then suggest questions/conversation starters for your next meeting to help to resolve them.
> Finally, we’ve built a powerful goaling tool, complete with the largest library of goal/OKR examples on the internet (free here, broken up by role: [https://hypercontext.com/goal-examples](https://hypercontext.com/goal-examples)), that helps you collaborate, document, and discuss long-term goals every meeting before the urgent agenda topic.
> Founders, CEOs, execs use our app all week to manage their job—mainly through their 1:1 and team meetings. We’re specifically helpful for folks who are doing a lot of context switching throughout their day and need to offload the “remember to talk to people about this” part of their brain.

### d008

来源：https://news.ycombinator.com/item?id=47690846；采集状态：empty

#### d008:s (snippet)

独立来源组：`d008:0`；直接反馈标记：False

作者：未记录；发表时间：未记录；采集时间：未记录

原始地址：https://news.ycombinator.com/item?id=47690846

> My company has a strict data policy around call recordings (and using cloud AI tools). I got tired of working around it every time I needed to transcribe something, so I built Hoeren - a macOS app that keeps everything on-device. No account, no internet, no subscription. Granola, Otter, Fireflies all do. This doesn't.
> Two things it does well:
> - Meeting transcription and summaries with action items
> - Voice dictation with optional AI prompting - you speak roughly, it turns that into something better (I use it to improve my English in Slack)
> Apple Silicon only, Whisper&Qwen under the hood. One-time $49, no subscription.
> HN50 gets you 50% off - [https://hoeren.app](https://hoeren.app)

#### d008:0 (original)

独立来源组：`d008:0`；直接反馈标记：False

作者：dimaberlin；发表时间：2026-04-08T14:37:24.000Z；采集时间：2026-11-23T15:47:58.114Z

原始地址：https://news.ycombinator.com/item?id=47690846

> My company has a strict data policy around call recordings (and using cloud AI tools). I got tired of working around it every time I needed to transcribe something, so I built Hoeren - a macOS app that keeps everything on-device. No account, no internet, no subscription. Granola, Otter, Fireflies all do. This doesn't.
> Two things it does well:
> - Meeting transcription and summaries with action items
> - Voice dictation with optional AI prompting - you speak roughly, it turns that into something better (I use it to improve my English in Slack)
> Apple Silicon only, Whisper&Qwen under the hood. One-time $49, no subscription.
> HN50 gets you 50% off - [https://hoeren.app](https://hoeren.app)

### d009

来源：https://news.ycombinator.com/item?id=45810161；采集状态：available

#### d009:s (snippet)

独立来源组：`d009:0`；直接反馈标记：False

作者：未记录；发表时间：未记录；采集时间：未记录

原始地址：https://news.ycombinator.com/item?id=45810161

> Hey HN! I'm a maintainer of Meetily, an open-source meeting assistant that runs entirely on your machine.
> The Problem: Current AI meeting tools (Otter.ai, Fireflies) require visible bots joining your calls and send all audio to their servers. This is awkward for client calls and impossible for GDPR/HIPAA environments.
> How Meetily Works:
> • Captures system + microphone audio locally (no visible bot in meetings)
> • Runs Parakeet / Whisper.cpp for live transcription (GPU-accelerated)
> • Generates summaries via local LLMs (Ollama) or API (Claude/GPT)
> • Everything stays on your hardware – zero cloud dependency
> Tech Stack:
> • Desktop: Tauri (Rust) + Next.js
> • Audio: System-level capture (no virtual cameras/bots)
> • Models: Parakeet, Whisper, Open source LLMs, OpenAi / Claude / Groq
> • Platforms: macOS, Windows, Linux (You might have to build. Build instructions available in Repo)
> It's MIT licensed and designed for teams that can't send sensitive data to third parties (Gov, legal, healthcare, finance).
> GitHub: [https://github.com/Zackriya-Solutions/meeting-minutes](https://github.com/Zackriya-Solutions/meeting-minutes)
> Website: [https://meetily.ai](https://meetily.ai)
> Would love feedback on the architecture, especially around audio capture reliability and model performance trade-offs!

#### d009:0 (original)

独立来源组：`d009:0`；直接反馈标记：False

作者：zackriya；发表时间：2025-11-04T12:31:13.000Z；采集时间：2026-11-23T15:48:06.440Z

原始地址：https://news.ycombinator.com/item?id=45810161

> Hey HN! I'm a maintainer of Meetily, an open-source meeting assistant that runs entirely on your machine.
> The Problem: Current AI meeting tools (Otter.ai, Fireflies) require visible bots joining your calls and send all audio to their servers. This is awkward for client calls and impossible for GDPR/HIPAA environments.
> How Meetily Works:
> • Captures system + microphone audio locally (no visible bot in meetings)
> • Runs Parakeet / Whisper.cpp for live transcription (GPU-accelerated)
> • Generates summaries via local LLMs (Ollama) or API (Claude/GPT)
> • Everything stays on your hardware – zero cloud dependency
> Tech Stack:
> • Desktop: Tauri (Rust) + Next.js
> • Audio: System-level capture (no virtual cameras/bots)
> • Models: Parakeet, Whisper, Open source LLMs, OpenAi / Claude / Groq
> • Platforms: macOS, Windows, Linux (You might have to build. Build instructions available in Repo)
> It's MIT licensed and designed for teams that can't send sensitive data to third parties (Gov, legal, healthcare, finance).
> GitHub: [https://github.com/Zackriya-Solutions/meeting-minutes](https://github.com/Zackriya-Solutions/meeting-minutes)
> Website: [https://meetily.ai](https://meetily.ai)
> Would love feedback on the architecture, especially around audio capture reliability and model performance trade-offs!

