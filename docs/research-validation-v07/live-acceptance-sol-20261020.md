# v0.7 / GPT-5.6 Sol 真实验收 — 2026-10-20

本轮已全部结束，**整体验收未通过**。使用用户指定的 `https://sytokens.cn/v1`，请求模型为 `gpt-5.6-sol`。四个全新完整案例均失败；独立同材料回归 R8 完成了评估和报告，但仍有审核质量问题，不能记为验收通过。

| 执行 | 最终结果 | 物理请求 | 已知 tokens | 用量未知请求 |
| --- | --- | ---: | ---: | ---: |
| consumer | 语义审核连续 504，失败 | 95 | 1,166,489 | 4 |
| developer | 主张分析连续 504，失败 | 59 | 786,006 | 4 |
| specific | 引用忠实度格式修复连续 504，失败 | 86 | 782,245 | 4 |
| sparse | 规划字段校验两次失败 | 2 | 22,312 | 0 |
| 同材料 R8 | 技术流程完成；证据不足、机会不确定；质量未通过 | 100 | 1,244,295 | 4 |
| 合计 | 五条执行全部自然结束 | 342 | 4,001,347 | 16 |

326 次 HTTP 200、16 次 HTTP 504。已知用量为输入 3,621,599、输出 379,748 tokens；16 次 504 的后端结果及用量未知，不能视为零消耗。两次独立兼容性探测合计 8,844 tokens，未计入上表；历史轮次也未计入。网关计费未知，不套用官方价格。请求和响应声明的模型名称一致，但未独立验证网关后端身份。

## 执行路径与阻塞位置

```mermaid
flowchart TD
  A["完整案例：生产 dispatch / Controller"] --> B["规划"]
  B --> C["公开采集"] --> D["主张分析"] --> E["语义与引用忠实度审核"]
  E --> F["bound 评估：草稿、审核、范围判断、汇总"]
  F --> G["Controller 数据库提交与报告"]
  B -.-> B1["sparse：region 校验失败"]
  D -.-> D1["developer：连续 504"]
  E -.-> E1["consumer / specific：连续 504"]
  G -.-> G1["原事务故障路径：本轮完整案例未到达"]
  H["R8：冻结的同一批历史公开材料"] --> I["独立 bound 评估驱动"]
  I --> J["19 批草稿 → 陈述审核 → 8 个范围 → 汇总"]
  J --> K["报告已生成：证据不足 / 机会不确定"]
  I -.-> L["独立 usage-only 数据库；不经过完整 Controller 提交"]
```

## 目前卡点

**三个完整案例被网关 504 中断。** consumer 最后 #93–#95、developer #57–#59、specific #84–#86，分别是同一请求的三次原生物理尝试，按现有最多两次传输重试的规则耗尽后停止。网关仅返回通用 `openai_error / bad_response_status_code`，没有足够信息判断其上游内部原因。没有重置预算或重跑整个案例。

Specific 在此之前还出现了内容错误：#83 为完整 HTTP 200 / stop，但登记的三个引用单元、16 个字段没有完整返回，且 `applicability` 层级错误。修复请求保存了正确系统约束、完整输入、无效输出及八项诊断；随后三次 504 导致没有修复内容可评估。不能把这个案例仅描述为一次内容校验失败，也不能断言修复提示导致了网关失败。

**Sparse 的可选地域字段表达不合法。** 首次四个 `tasks[i].region` 都是 `null`，修复后都变为空字符串。字段 schema 允许省略或使用非空字符串，两次输出都被拒绝。本例批准的 zh/en 市场没有地域，合法处理应省略该字段，不能随意填入非空地域。原始及修复 SYSTEM 已写 `region?`、禁止臆造地域并要求复制批准的市场，但未明确非空下限，修复诊断也只提示预期字符串；首份输出超过 6,000 字符后被修复流程整体省略。只在内存删除这些字段可通过同一 schema，但这不是实际成功回执，也不能证明语义验收通过。没有修改失败原件或数据库。

**R8 的汇总提示也遗漏了非空下限。** #99 的系统示例写 `statementIds:[]`，没有说明至少一条；服务端却要求数组长度至少为 1。模型返回 `insufficient / uncertain / []` 后被拒绝。#100 原生修复明确携带下限，返回一个已登记的候选 ID，汇总随后完成。它保留了保守结论，没有凭空补出需求或付费证据。

## 原来两个问题的复验结果

### 数据库事务超时：关键路径仍未覆盖

四个完整案例均在进入 bound evaluation 前失败，没有生成最终 evaluation / snapshot。完整日志中的事务计时无操作错误；`model.finish` 最大耗时分别为 consumer 1,682.630ms、developer 324.783ms、specific 725.990ms，均未观察到 15 秒事务超时。基础 `review.context` 在 consumer / specific 已执行，但原先昂贵 bound 输入重读与指纹提交分支没有执行。

因此，本轮只能确认已执行阶段没有再次发生该事务故障，**不能据此认定原 developer 大材料事务问题通过真实验收**。R8 使用独立 usage-only 数据库，未经过完整 Controller 和持久模型尝试账本，也不能填补此覆盖缺口。业务事务上限仍为 15 秒。

### R7 不存在的限定 ID：同输入结构障碍已跨过

R8 保持相同公开材料输入：78 份证据、311 条主张、190 个初始绑定、八个范围，输入 SHA-256 为 `a90b8f4e8916be36b0750cfe6404f7ff2a2dd4992e7891cd481756aab631d411`。

19 批草稿全部完成，共 131 条陈述。独立重算核对了 176 个可选限定选择、268 个程序加入的必需限定，共 444 个持久限定记录；canonical ID、recordHash、陈述 ID/哈希及正文一致。19 个草稿请求均首次 HTTP 200 / stop，通过结构校验，没有触发限定选择修复。

历史 R7 失败的 `h2/en`、`b50–b61` 批次在 R8 第 20 次调用完成。两轮完整绑定、目标、假设、市场及 48 个合法限定登记项相同；本次五条陈述、20 个限定全部可独立复算。新稿没有选用旧错误对应的 `b51`，所以证明的是同输入批次可继续执行，不是旧句已被修好，也不证明实际修复分支已走通。

## R8 完成范围与质量边界

R8 在 12:10:35 UTC 自然关闭，子进程退出 0，terminal 为 `completed`；耗时约 2 小时 22 分钟。最终 109 个任务全部完成：19 个草稿、73 个审核任务、八个范围评估、八个缺口审核、一个汇总。

生产陈述审核为 90 pass、39 needs_revision、2 failed；八个范围均为 `insufficient`。两条 failed 属于同一个 `h3/en` 审核任务，两次内容 schema 校验失败后按规则隔离；原稿留在 checkpoint/evaluation，正文没有进入报告。56 个缺口全部未解决，其中 48 open、8 user_required。最终报告为 `insufficient / uncertain`，仍需目标用户的一手材料和公开证据。流程完成、报告生成与质量验收是不同结论。

独立内容审计覆盖 `h1/en` 的全部 28 条陈述、50 个绑定及 20 份选中完整原文，不代表已独立审阅全 R8 每条陈述。生产结果中的 21 个通过和五个拒绝基本合理，另有两项异议：

- `b40` Sortly 被判 pass，但 supplies/business-items 的细节只在上下文或未选 `b39` 中，所选引文不覆盖；这是审核误放行，且该陈述实际进入报告第 117 行，内部成因仍未知。
- `b24` Nest Egg 被拒绝，直接原因是公司名 `Inc.` 被切成独立片段而没有引文锚点；产品能力正文有选段支持，应区分归属片段检查问题与能力捏造。该整句没有进入最终报告。

这一范围结论“证据不足”、缺口未解决是合理的，但不能照单接受生产审核标签。虽然限定被判 warranted，明确正文越界仍有被拒绝的实例，不能据此把误放行归因于“加限定就放行”。

## 执行边界与完整性

四个完整案例使用全新隔离数据库，运行真实生产 dispatch/controller、公开采集和模型链路。公开来源配置沿用登记的 Tavily、Firecrawl、GitHub、Stack Exchange 与知乎公开 API。Consumer 的部分知乎、小红书正文提取缺 sidecar，specific 有 GitHub 连接重置及正常空搜索结果；这些来源缺口均保留，没有补写材料或推导为没有用户需求。

生产源码摘要固定为 `fa2953344c98b34b5b10b5867d164210166f6c8342b167dc21394ed6c3de2aa9`。本轮模型切换只涉及验收配置及只读历史校验；各执行登记的生产源码、运行 harness 与输入快照保持不变。四个完整案例启动后、R8 准备前修改的历史校验脚本不属于这四个执行的冻结文件集合，随后纳入 R8 登记。

- 完整批次：`acceptance-runtime-20261020-sol-r1`，manifest SHA-256 `a1c7787afbc5f26d05971071c6ca2a6c671f5bafef244a29a263294e9ded9261`。
- R8 批次：`same-material-bound-20261020-r8-sol-sparse`，manifest SHA-256 `128790aea3a6bfdc1324a90818e6280e3158d4be22edd1baffa698d6d9b192a6`。
- 执行配置：`sol-transaction-timing-v1`；完整案例为 `research-execution-v4`，R8 为 `efficiency-qualification-v4`；均启用 `bound-qualification-choice-v1`。
- 为切换模型增加的离线验收检查：runtime 55 通过 / 2 opt-in 跳过；same-material 40 通过 / 1 跳过；历史 harness 边界 62 通过 / 1 跳过。这些不替代本轮真实结果。
- 历史输入采用明确登记的只读 R7 harness 文件校验回退，仍核对 R13 原始文件哈希、R7 manifest 和实际字节；没有取消历史约束或使用旧执行结果替代新响应。

四个完整案例的独立账本审计均完成：每个物理调用与 response / transport_failed、ResearchUsage 对应，失败任务没有误标完成，未知用量保留。外层命令退出 0 不覆盖业务 `failed_not_accepted`。独立审计的通过计数只证明账本/封存一致，不是业务通过。

总账核对五个执行均只有一个注册 execution，所有 started / finished 成对，原始 request / response 哈希一致。登记的七份历史报告、manifest 和旧数据库哈希全部未变。旧轮未知调用没有迁移、补写或解除。

R8 的 626 个 execution artifact pins 两遍核对一致，100 次请求和 109 个步骤全部有完成记录；闭合后 usage-only 数据库文件哈希前后不变。源码 439 项、迁移 14 项、配置四项、harness 21 项和依赖元数据七项均匹配冻结登记。此处依赖核验范围是登记的元数据与运行环境，不扩称全量安装依赖；数据库哈希是独立追加的闭合后核验，不冒充原 executionInventory 已封存数据库。

R8 最终账本确认 100 个调用、100 条 responseAudit、100 条持久用量逐项对应。四次未知调用为 #35、#58、#59、#62；重试链分别为 #35→#36、#58→#59→#60、#62→#63，均未超过三次。内容格式修复为 #21→#22 成功、#42→#43 两次无效后隔离、#99→#100 汇总修复成功。R8 的四次已知正 tokens 内容失败与四次未知传输失败分开保留。

## 证据入口

- [五条执行最终总账](WORKSPACE/Need2Code/prisma/backups/verification/higher-model-acceptance-20261020-r1/final-execution-summary.json)
- [本轮登记及历史文件摘要](WORKSPACE/Need2Code/prisma/backups/verification/higher-model-acceptance-20261020-r1/run-registration.json)
- [Consumer 完整审计](WORKSPACE/Need2Code/prisma/backups/verification/higher-model-acceptance-20261020-r1/consumer-result-audit.json)
- [Developer 完整审计](WORKSPACE/Need2Code/prisma/backups/verification/higher-model-acceptance-20261020-r1/developer-result-audit.json)
- [Specific 完整审计](WORKSPACE/Need2Code/prisma/backups/verification/higher-model-acceptance-20261020-r1/specific-result-audit.json)
- [Sparse 失败复核](WORKSPACE/Need2Code/prisma/backups/verification/higher-model-acceptance-20261020-r1/sparse-result-audit.json)
- [R8 最终账本审计](WORKSPACE/Need2Code/prisma/backups/verification/higher-model-acceptance-20261020-r1/r8-result-audit.json)
- [R8 最终限定与报告检查](WORKSPACE/Need2Code/prisma/backups/verification/higher-model-acceptance-20261020-r1/r8-final-contract-audit.json)
- [R7 原失败位置复算](WORKSPACE/Need2Code/prisma/backups/verification/higher-model-acceptance-20261020-r1/r8-historical-failure-point-audit.json)
- [h1/en 完整独立语义审计](WORKSPACE/Need2Code/prisma/backups/verification/higher-model-acceptance-20261020-r1/r8-h1-en-complete-semantic-audit.json)
- [R8 实际生成的报告](WORKSPACE/Need2Code/prisma/backups/verification/bench-v07/same-material-bound-20261020-r8-sol-sparse/executions/2026-10-20T09-48-33-928Z-abde359e/report.md)

后续修复优先级是：请求字段约束与服务端 schema 保持一致；调查网关连续 504 并保证恢复时未知用量边界；修正审核的引文覆盖及公司缩写切分问题；最后补齐完整 Controller 大材料评估提交路径的真实验证。本轮没有在失败后修改代码并重开一轮。
