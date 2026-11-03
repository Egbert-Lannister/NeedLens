# v0.7 系统整改：四案例 × 三引擎真实验收盘点

盘点时间：2026-10-15 11:40 UTC。盘点者：Codex 独立工程审阅代理。只读既有 Markdown、manifest、metrics、run、process-result 和最后保存的进度 JSON；未读取凭证，未联网、调用模型或打开/写入研究数据库。唯一新增文件为本盘点。

**结论：目前没有四例三引擎全部完成并通过内容复核的矩阵。** 最新 fresh 三引擎 R2 的 12 格均没有已完成报告；历史确有 3 份 legacy 报告和消费/稀缺案例的若干 v3 报告，但复核未通过或尚未完成，不能补进新的矩阵。当前系统整改协议也尚无通过完整内容验收的自然完成报告。

## 1. 口径与不得混合的执行轨道

| 轨道 | 代表批次 | 回答的问题 | 不可冒称 |
| --- | --- | --- | --- |
| 历史 DeepSeek 三引擎调查 | `acceptance-tavily-20260928-r1`、`resume-*20260929-r1` | 旧版本在当时材料/访问条件下的真实结果 | 当前模型、当前源码或同时间公平对照 |
| fresh 三引擎对照 | `fresh-comparison-20261004-r2` | 相同固定题目/公开资格/网关配置，从独立空库运行三种原生引擎 | 将 current-production 或历史已选语料填入缺失格 |
| 当前产品代码实跑/修复续跑 | `current-production-*` R1–R14 | 正式 Agent、失败恢复及修复后行为 | 所有批次均 fresh；manifest 的旧 kind 字样不能消除 R6–R13 的继承来源 |
| 同材料系统整改 | `same-material-bound-20261015-r1-sparse` | 新评价协议处理 R13 已有材料/论断能否改善 | 从零完整研究、完整四例或三引擎公平对照 |
| 定点 probe、失败回放、展示稿 | `semantic-fidelity-*`、`source-projection-*`、R11/R12/R13 回放等 | 特定风险的机制/内容检查 | 最终报告完成、真实纠错闭环或全部效果通过 |

这里“有自然完成报告”要求实际研究完成及产物保存，不是只存在一个名为 report 的失败草稿；“内容复核”另外记录。无完成报告时最终报告语义准确率为 **N/A**，不是 0% 或 100%。模型独立复核、工程检查、用户人工抽查不是同一层验收。进度文件中的 `running` 仅为最后保存状态，本盘点没有借文件状态推断进程仍存活。

## 2. 最新 fresh 三引擎矩阵：R2

固定根：`prisma/backups/verification/bench-v07/fresh-comparison-20261004-r2/`。

- legacy/1 和 0.6/2：Git `1008d3af2a14a1338d3f3d3520b52d7cf21f951f`，实际基线源码树 `9dde6c65508ee7a9d09189146e2096656a54a5f59be5029f883cc76cf8b64046`。
- 0.7/3：源码 `cd84a3daf4b4d6fe5b1529745c10cca7a8bbc3c2ddca2def3f6c4a989ec3bd18`，独立 runtime manifest `00621886829ea4c2d7cc1e75c0838fc468f8b6fa9fbc8eacc8e9f1f64c72f6e1`，验证 seal `df8a43c843e97cbcdc0b883fdd56b9978dd1396f0c768d2a3c30675db0ac339d`。
- 共同模型配置：`https://sytokens.cn/v1` / `gpt-6-luna`；底层模型身份是网关声明，不是独立认证。固定公开来源配置不包含新加入的用户浏览器会话。
- 后来的失败续跑继承同一研究检查点，未自动把冻结 v3 升级为新 bound/locator 协议。旧失败/中断、未知调用及恢复额外耗时不能从比较中删除。

### 2.1 逐格状态

下表 execution 相对于 `<案例>-engine<引擎>/`；所有格最终内容复核均未完成。失败候选的结构/引用诊断已经审阅，不等于最终报告内容验收。

| 案例 | 引擎 | 自然完成报告 | 最新执行/封存状态与直接原因 | 最终内容复核 |
| --- | --- | --- | --- | --- |
| 消费产品 | legacy/1 | 无 | `resume-interruption-2026-10-05T01-46-27-985Z-0e9459a8`；自然 exit 1，failed/search_market，`PUBLIC_TRANSPORT_FAILED` | N/A；无报告 |
| 消费产品 | 0.6/2 | 无 | `execution`；自然 exit 1，failed/reporting，120 秒报告请求超时。已有不足/不确定 evaluation 不是已交付报告 | N/A；已有评价未独立背书 |
| 消费产品 | 0.7/3 | 无 | `resume-failure-2026-10-15T08-37-29-083Z-8cc31e20`；08:53:08.426 自然 exit 1，failed/analyzing，`Request timed out.` | N/A；无评价/报告 |
| 开发者工具 | legacy/1 | 无 | `execution`；自然 exit 1，failed/search_market，Tavily 无响应传输失败 | N/A |
| 开发者工具 | 0.6/2 | 无 | `execution`；自然 exit 1，failed/evaluating；一次修复后仍把未关联 h4 的证据用于 h4 | N/A；被拒绝候选已工程核对 |
| 开发者工具 | 0.7/3 | 无 | 新执行 `resume-failure-2026-10-15T08-42-14-637Z-e4975283` 无 metrics/process-result；`step-000406.json` 于 11:38:50 保存 running/analyzing，r1/round1。上个封存执行 `07-18-54-044Z-fa72e246` 为 Connection error 失败 | 尚无终态，不能开始最终报告复核 |
| 工具迁移 | legacy/1 | 无 | `execution`；自然 exit 1，failed/search_market，Tavily 无响应传输失败 | N/A |
| 工具迁移 | 0.6/2 | 无 | `execution`；计划中的 `region:null` 不符旧 schema；唯一修复请求超时，failed/planning | N/A；不能只记为首请求超时 |
| 工具迁移 | 0.7/3 | 无 | `resume-failure-2026-10-15T08-52-40-583Z-7d56337b`；10:13:26.013 自然 exit 1，failed/analyzing，`Request timed out.` | N/A |
| 稀缺证据 | legacy/1 | 无 | `execution`；自然 exit 1，failed/search_market，Tavily 无响应传输失败 | N/A |
| 稀缺证据 | 0.6/2 | 无 | `execution`；自然 exit 1，failed/evaluating；原候选未知 evidence ID，修复后 quote 不在对应原文 | N/A；被拒绝候选已工程核对 |
| 稀缺证据 | 0.7/3 | 无 | `resume-failure-2026-10-15T08-37-12-639Z-f2726163`；08:52:57.264 自然 exit 1，failed/analyzing，`Request timed out.` | N/A |

因此，这组可以比较真实失败原因、原生恢复行为、已收材料和实际消耗，但**不能测出“新版最终报告语义更好”**。source/network 超时与原生校验拒绝要分开；记录更多材料不自动构成效果改善。

依据：[R2 固定身份与安装](fresh-comparison-r2-setup-20261004.md)、[七个基线自然失败复核](../benchmark-v07/fresh-r2-closed-baseline-failure-review-20261005.md)、[消费中断恢复](fresh-comparison-r2-recovery-20261005.md)、[四个 v3 失败与续跑](fresh-r2-resume-inventory-20261015.md)、[超时续跑边界](explicit-timeout-continuation-20261015.md)。上述文档某些“仍运行”文字属于较早观察，最新逐格结论以本次实际保存文件为准。

### 2.2 本次实际读取的封存 run 指纹

这些是上述各格最近**已自然封存**执行的 `run.json` SHA，不是重新审核整条祖先链或数据库的证明。developer/3 的此行是更早失败，不能覆盖新执行。

| Arm | run.json SHA-256 |
| --- | --- |
| consumer/1 | `5515052a5832fc83a827bdba1752f5d3571d5eab5dd3ab5b3c538096dae51c07` |
| consumer/2 | `809a493a9f22673cb044bd52e9494332b989465ea9481fa2c367c2315dc820aa` |
| consumer/3 | `b1f58edac9eb0454fd6179bc219f71abe4ebba0c2636b513285c8097a36175dc` |
| developer/1 | `743b1c7ecee46b642136e27ad37fbb6d37ff31663c858012c6b4c2a9060bedc6` |
| developer/2 | `8478df87017ff6725f19b2c260e7a9bd508e2102cc38558da9d425c407220463` |
| developer/3，07:18 封存父执行 | `2493eb6db331dc69406db02ce65785c2dc89f99457c49299c4f6c753b49fb210` |
| specific/1 | `c172997c3a3799013bc972784761a356475799cdaedc38218a8185a3d1c67543` |
| specific/2 | `464965ac7ad19e21c7fc5627f84a5b65abbd0cfbbbf130eecd8f4a0c25c6c07a` |
| specific/3 | `bec9d84c88aa3df142eb6d6e896c9c2765e9ec7a27fb6c784983bacc7911e356` |
| sparse/1 | `519c2fdc04c6809c565565a3f6864078e367dfc80a1a1ffe9662a4916f4508a3` |
| sparse/2 | `875c249f9c1322ac75314894151f69d462dec208c80ea38f97c1adb77b5d6306` |
| sparse/3 | `6c6ab43133180481c7a0d62a73690d98a1b084144c5b53179eaff6bee3cb9a4a` |

R1 `fresh-comparison-20261004-r1` 不是成功矩阵：consumer/1、consumer/2 在环境资格构造前置门禁被拒绝，尚未创建研究 execution/DB；其独立安装/测试成功不等于研究完成。见 [R1 前置拒绝](../benchmark-v07/fresh-comparison-r1-preflight-20261004.md)。

## 3. 历史已完成报告：不能抹去，也不能填到 Fresh R2

### 3.1 2026-09-28/29 DeepSeek 矩阵

| 案例 | 固定工作流/1 | 0.6/2 | 当时 0.7/3 |
| --- | --- | --- | --- |
| 消费产品 | 有报告：`acceptance-tavily-20260928-r1/consumer-engine1`；盲审 `7fcc38bf6b3e` 为 **needs_major_revision** | `resume-consumer-v2-20260929-r1` 失败，无完成报告 | `resume-v3-20260929-r1` 失败；另批 `repair-v3-20260929-r4` 仍失败 |
| 开发者工具 | 有报告：`resume-baselines-20260929-r1/developer-engine1`；盲审 `8c3b31df52d4` 为 **needs_major_revision** | 同 batch engine2 失败，无完成报告 | 原版与 repair-r4 均失败，无报告 |
| 工具迁移 | 有报告：`resume-baselines-20260929-r1/specific-engine1`；盲审 `58016b2f7dab` 为 **needs_major_revision** | 同 batch engine2 失败，无完成报告 | 原版与 repair-r4 均失败，无报告 |
| 稀缺证据 | `resume-baselines-20260929-r1/sparse-engine1` 来源失败，无报告；单独重测未填成成功 | 同 batch engine2 引用失败，无完成报告 | 原版与 repair-r4 均失败，无报告 |

legacy/0.6 固定提交仍为 `1008d3af2a14a1338d3f3d3520b52d7cf21f951f`。原 v3 r3 冻结为 `6d3b2d69e2690d0a1c8453b8740e058c897e6729b4ea3c31f0454f0513d41644`；独立 repair-r4 源码为 `52fed00035b4e18849eb96fc1088f7a6583343cb230ed64bd252886578ee718d`。这些批次不是后来 sytokens/gpt-6-luna 同配置结果，不能合并排名。

实际汇总：[原版 12 格](../benchmark-v07/resume-20260929-summary.json)、[修复后另批 12 格](../benchmark-v07/repair-final-20260929-summary.json)。三份盲审分别指出消费材料严重不相关、开发者 clone/copy 与去重混淆、迁移报告偏离问题和主体归因问题；不是人类批准。

### 3.2 网关切换与政策续跑的 v3 完成产物

| 案例/轨道 | 自然完成报告 | 已有内容复核 | 版本及不可混用边界 |
| --- | --- | --- | --- |
| consumer：`policy-transition-continuation-20261003-r1` | 有，exit 0；报告 SHA `83b2ba43830984d47933f90901b39c6ba49cb351143563cceb8eddeb4f486628` | [report-855955…](../benchmark-v07/reviews-20261003/report-855955d503d312700b0feb7f.md)：**needs_revision**；核心 H2/H4 覆盖、条件语气、作者关联、反证与日期问题 | runtime source `4074a762b7f368136d6d9c20933023f7720c40abab1d27ddfc5e906c73627105`，source-fidelity-v4；混合历史来源/模型延续，不是最新完整 Agent |
| sparse：`probe-full-continuation-20261003-r1/sparse-engine3` | 有，exit 0；报告 SHA `62b33036253e359d6adcb14e4fc3b4d58d7349daa0da132b8d827c99cddcab54` | [report-538a6c…](../benchmark-v07/reviews-20261003/report-538a6cbc31e74d19dbd4461c.md)：**needs_revision**；需保留更相关待核线索/竞品背景，仍保持需求和支付未知 | 公共 runtime `9a3dbe66622d2f7649990a4d8fa81858719318f8afec2e6b53eede68a528e4e6`；该 arm 原生产源 digest `5c71f42c331e29be91a5e221740325287792395f9ffe44d151e8f9b5295f45f4`。两种摘要口径不互换 |
| developer：`developer-model-continuation-20261003-r1` | 无；第二轮 analyzing HTTP 403 | 无最终报告可复核 | runtime `9a3dbe…`；已完成审核单元保留，不等于报告 |
| specific：`probe-full-continuation-20261003-r1/specific-engine3` | 无；evaluating 协议失败 | 无最终报告可复核 | arm digest `d154866c044007599c3c80521a9611b055680758de3d5e3dc88bd307c048cef1`；旧材料与失败保留 |

另有 `provider-continuation-20260929-r1…r5`、`provider-repair-*`、`provider-versioned-repair-*`、consumer 的 `selection-protocol-*` / `field-repair-*` 均保留失败，不能当作完成报告。固定 consumer 六分片复核、汇总和本地展示稿已在 [gateway-luna-effects](../benchmark-v07/gateway-luna-effects-20261004.md)登记；那是报告审阅/展示，不是正式 Agent 应用纠错后新 revision 的质量通过。

## 4. Current-production R1–R14：正式代码实跑与修复链

这里 batch 根均位于 `prisma/backups/verification/bench-v07/`。R1–R11 前缀为 `current-production-20261004-`，R12–R14 为 `current-production-20261015-`。**所有当前生产轨道均仅 engine3；它们没有提供对应的两个旧引擎 arm。**

| 批次/案例 | 源码 SHA-256 | 已封存结果/最近保存状态 | 完成报告与内容验收 |
| --- | --- | --- | --- |
| R1，四例登记 | `e3e9d24bcb5d29b5a056393cdaf4905d5b1ed153c9cde0dfe68ec3f044260e2b` | 未发现自然执行终态；准备/入口记录不能算研究完成 | 无完成报告 |
| R2，四例 | 同 R1 | 四例 `stopped_by_operator`，修复前正式暂停 | 无完成报告 |
| R3，四例 | `47542c277ab3403f9e5bd4f54453621b7353a8341768c94e3b2fda89a7b399ab` | 四例正式停止，发现来源/论断适用性问题 | 无完成报告 |
| R4，四例 | `5d14bc41e2f22754431ad26eece6fcb76b11d5877fb1a28c9dd34346a59bf0e3` | 四例正式停止；后续新 batch，不热修 | 无完成报告 |
| R5，四例 | `5d1e942f667aad0a2821fe365dc4cdd66669adf7aaf737c25d3abbbe0ea0c903` | consumer/specific/sparse 自然失败；developer 后来按 superseded 暂停。多次中断的未知请求仍保留 | 无完成报告；真实中间语义审计发现的问题不算已纠正终态 |
| R6，sparse | `3229614c9023a7f4aa47c5281027db1ea1aede303783cd24939893bdf1d7a49b` | `2026-10-04T15-27-36-725Z-7da77901` 自然失败；市场 q7/q33 未被 findings 选择 | 无评价/报告 |
| R7，sparse | `2b89f8c1c9df6a1eaae09ed7f5b09a4fc85ab3bd2ed5933cd22b1942e91cc6d7` | `2026-10-04T17-14-35-267Z-e01a9f8a` 自然失败；quote-fidelity schema 拒绝 | 无评价/报告 |
| R8，sparse | `d93fd2470d9133b9473763e2136576e46d7ebbfcaf8e6ebcb45900ddf5a498c9` | `2026-10-04T17-38-21-321Z-dec20e33` 自然失败；字段错层、修复漏原句 and，属于技术失败 | 无评价/报告；不能算语义反证 |
| R9，specific | `cd84a3daf4b4d6fe5b1529745c10cca7a8bbc3c2ddca2def3f6c4a989ec3bd18` | 最后封存 `07-12-38-975Z-5e26be95` 连接失败；新执行 `2026-10-15T08-17-04-594Z-4567adea` 无自然终态 | 无完成报告；11:39 的 `checkpoints/000263.json` 为 analyzing |
| R10，consumer | 同 R9 | 最后封存 `07-12-31-229Z-034aa965` 连接失败；新执行 `2026-10-15T08-17-17-313Z-8a07c899` 无自然终态 | 无完成报告；11:37 的 `checkpoints/000208.json` 为 analyzing |
| R11，sparse | 同 R9 | `2026-10-15T07-12-51-936Z-436c1176` 08:01:58 自然失败；行动长度修复仍超上限，另有市场引用问题 | 无完成报告；SHA 绑定原响应已做工程回放 |
| R12，sparse | `db485730bd2d3e66edef468b6bd9c551f83533691137a9bedf337a344a4b0931` | `2026-10-15T08-52-09-880Z-6ec7f0ef` 08:55:09 自然失败；q41 未被假设采用、修复 decline | 无完成报告 |
| R13，sparse | `92994945184a7f93dc7ab8163e375ebcb0ecd1794b0b22e1da1477a7c29c6af7` | `2026-10-15T09-19-13-554Z-79b9c208` 自然 exit 0，09:22:59 完成；insufficient/uncertain | **有报告但未验收**；已发现无引用的库存/提醒/CSV/条码能力事实。完整独立语义尚未完成 |
| R14，四例新空库 | `c9de550268cedff262335ea2af938ebe6f2414579ac455c1d285f346d89461bb` | 四例最后保存 analyzing、无 metrics/process-result；使用 bound-statements-v1/旧 bound review 策略，不含后来 locator-v2 | 无完成报告；配置可复现性缺陷已登记，不能作为新隔离 runtime 通过 |

R14 精确执行及本次读取的最后保存记录：

| 案例 | execution | 最后保存 checkpoint / UTC |
| --- | --- | --- |
| consumer | `2026-10-15T10-36-13-856Z-6d7d5dcb` | `000132.json` / 11:38:45.619 |
| developer | `2026-10-15T10-36-12-860Z-9f491c7a` | `000178.json` / 11:39:02.252 |
| specific | `2026-10-15T10-36-14-001Z-be895679` | `000118.json` / 11:38:42.467 |
| sparse | `2026-10-15T10-36-14-445Z-a6a3dde5` | `000147.json` / 11:37:30.527 |

R14 的实际来源读取发现生成 Prisma 客户端隐式加载根 `.env`，存在官方知乎材料。因此，不能用旧白名单证明官方接口未使用，亦不能把之后的新环境隔离修复追溯套给 R14。本盘点没有因配置缺陷擅自删除材料或判定私有泄露；具体范围见 [系统整改账本](system-remediation-20261015.md)。

R13 报告 SHA 为 `160602ee2371c37d9c5ab5d4d5f833d65e6e000d3c91fb6c0c3ffb0fd0b6b8cd`，run SHA 为 `40c251d009dddaa04f685eda181db4ca648419fab40aa3141d8876a18138fb57`。R13 实际触发的是 envelope relocate，不是新增 market-pair repair；不能用它证明 R12 q41 修复分支真实模型通过。见 [实际前后记录](r13-actual-before-after-20261015.md)。

## 5. 同材料新协议与新 runtime：尚未替代任何一格

`same-material-bound-20261015-r1-sparse/executions/2026-10-15T10-58-34-211Z-2c76dd07` 自然关闭 `content_blocked`，exit 1，3 个真实物理请求、4 个逻辑步骤、无正式评价/报告。源码 `c9de550…`，输入 SHA `a90b8f4e8916be36b0750cfe6404f7ff2a2dd4992e7891cd481756aab631d411`。

它保留 R13 的 78 份原材料、311 条原论断、190 个可选引文、76 个技术失败；没有历史缺口表，因此另用正式函数初始化开放缺口，不是所有输入完全一样。失败是审核重抄 `the` 为 `The`、修复仅返回 1/6 项；不是语义通过，也不是网络故障。[实际证据](system-remediation-r1-actual-20261015.md)和原响应 SHA 回放保留。后续 locator-v2 离线通过不能倒填本批为成功。

截至本盘点，bench 根没有 `acceptance-runtime-*` 真实批次。新版 runtime 的 [准备层、HTTP 原Response 和 dotenv 隔离测试](versioned-acceptance-runtime-20261015.md)已完成，但没有可用于内容比较的新终态。真实启动后必须单独记录其源码/manifest/来源资格与自然终态；不能只因新 runner 工程通过就将四例标绿。

## 6. 主代理后续验收清单

1. **终态闭合**：R2 的 v3 待恢复项、未封存 developer；current R9/R10/R14 的未封存执行分别处理。先查真实 PID、lease、未闭合请求和完整祖先，再决定合法恢复/停止；本盘点不授权重复启动或重放未知请求。
2. **同材料修复实证**：新 locator/policy 对同一已固定案例实际运行；对照原 R1/R13，而非只拿另一份随机完成答案。保留负面审核和技术失败，检查是否确实产出可溯源报告。
3. **新运行环境四例**：从新空库使用显式来源登记与禁止隐式 dotenv 的 runtime；源码、依赖、模型及访问资格固定。新环境改变了访问配置时明确披露，不能冒充与旧 R2 完全同条件。
4. **最终内容核对**：对自然完成报告逐条核对事实—原句—人群—市场—支持/反对角色；复核全量材料处理窗口及决定性反证。无引用事实、公开意愿当支付、技术失败当反证、中文/英文互补覆盖均不得通过。报告不足证据可以正常交付，但需诚实回答未知和未采范围。
5. **纠错/实验反馈闭环**：已有展示稿、真实局部 probe、合成 SQLite/UI 和真实模型局部记录不能替代新正式报告上的纠错草稿→应用新 revision→重评→新确认；实验观察须保留合成/自述/实测属性。当前没有材料证明四例新协议均已完成这些质量闭环。
6. **公平效果结论**：保留旧引擎自然失败，不为其补造能力；如果要声称严格新版三方提升，需给同题、同模型、同权限的新 v3 可比结果和旧原生失败范围，说明实时网页/并发/时间差。无报告格不计算伪准确率，来源条数不是有效信息量。
7. **人工层**：模型独立复核与工程检查实名区分；尚无这四例新终态全部通过用户关键引用抽查的记录。未知费用、迟到响应及未决调用费用不计零。

本盘点不修改任何历史通过/失败标签，也不重新执行旧 terminal verifier 的完整祖先/数据库审计。后续新执行出现后应追加新观察，不能把本页的 11:40 UTC 快照当作持续实时状态。

## 7. 追加只读观察：2026-10-15 15:27–15:30 UTC

本节保留上方 **11:40 历史表不变**。仅定向读取下列执行的 `process-result.json`、`metrics.json`、`terminal.json`（存在时）、最后一份进度及 `run.json` 的状态／错误字段；不扫描历史全部正文。未联网、读取密钥、查询或写入数据库，也没有暂停、恢复、重试或结束进程。新 runtime R5 与同材料 R4 不在此观察范围。

本节路径前缀均为 `prisma/backups/verification/bench-v07/`：`F` = `fresh-comparison-20261004-r2`；`C9` = `current-production-20261004-r9`；`C10` = `current-production-20261004-r10`；`C14` = `current-production-20261015-r14`；`T3` = `acceptance-runtime-20261015-r3`。表中执行位于 `<前缀>/<案例>-engine3/<execution>/`。

| 执行 | 本次状态／UTC | 直接依据及范围 |
|---|---|---|
| F/developer · `resume-failure-2026-10-15T08-42-14-637Z-e4975283` | **仍运行**，非完成 | 登记进程链存活；最后 `step-000899.json` 为 15:24:08 的 running/analyzing，revision 1 / round 1。未有 metrics/process-result/报告终态。 |
| C9/specific · `2026-10-15T08-17-04-594Z-4567adea` | **自然失败**，13:13:48.659，exit 1 | evaluating；市场 `MARKET_SELECTED` 与冲突引用范围失败，有界修复仍未通过。metrics：本执行 371 物理请求、108 证据、2 项用量未知；无报告。 |
| C10/consumer · `2026-10-15T08-17-17-313Z-8a07c899` | **自然失败**，15:06:48.972，exit 1 | analyzing，round 2，`Connection error.`；本执行 748 请求、148 证据、7 项用量未知；无报告。 |
| C14/consumer · `2026-10-15T10-36-13-856Z-6d7d5dcb` | **仍运行**，非完成 | 登记进程链存活；`checkpoints/000862.json` 为 15:28:54 running/analyzing。未有自然终态。 |
| C14/developer · `2026-10-15T10-36-12-860Z-9f491c7a` | **自然失败**，13:22:46.629，exit 1 | analyzing；两次 `claims[0].limitations[0]` 超过旧 120 字符限制；326 请求、227 证据，用量未知项 0；无报告。 |
| C14/specific · `2026-10-15T10-36-14-001Z-be895679` | **自然失败**，13:45:49.923，exit 1 | analyzing；原响应和修复均 `duplicate_keys`；428 请求、87 证据，用量未知项 0；无报告。 |
| C14/sparse · `2026-10-15T10-36-14-445Z-a6a3dde5` | **自然失败**，15:06:39.247，exit 1 | analyzing，`Connection error.`；718 请求、108 证据、3 项用量未知；无报告。 |
| T3/consumer · `2026-10-15T13-26-58-720Z-b0cc67d4` | **仍运行**，非完成 | owner／child／worker 均存活并与登记吻合；`checkpoints/000508.json` 为 15:28:29 running/analyzing。未有自然终态。 |
| T3/developer · `2026-10-15T13-27-11-300Z-fac1a357` | **自然失败**，14:01:06.591，exit 1 | analyzing；两次 `claims[1].limitations[0]` 超过旧 120 字符限制；67 请求、138 证据。terminal 为 `natural_closed`、分类 `schema`、`completed:null`；无报告。 |
| T3/specific · `2026-10-15T13-27-11-449Z-b6f27560` | **仍运行**，非完成 | owner／child／worker 均存活并与登记吻合；`checkpoints/000562.json` 为 15:27:50 running/analyzing。未有自然终态。 |
| T3/sparse · `2026-10-15T13-22-22-029Z-f5f52fa6` | **自然失败**，14:30:13.575，exit 1 | evaluating，bound 判断未通过核验，草稿／已完成工作保留；275 请求、70 证据。terminal 为 `natural_closed`、分类仍为 `unknown`、`completed:null`，不擅自重标可恢复；无报告。 |

**PID 归属是本次实查，不是旧文件推断。** 15:28:58 UTC 的定向 Windows 进程查询确认以下 owner→child→worker 链；命令只输出创建时间、父 PID、名称及与批次／Vitest 路径的匹配布尔值，不输出完整命令行：

- F/developer：`35228→13652→20576`；创建时间分别 08:40:47、08:42:14、08:42:16，child／worker 父关系和批次路径吻合。
- C14/consumer：`35652→29320→26048`；创建时间分别 10:36:11、10:36:13、10:36:14，owner 批次、Vitest 父子链吻合。
- T3/consumer：`26184→2232→44316`；创建时间分别 13:25:49、13:29:33、13:29:34，和 `.active-execution/{owner,child,worker}.json` 的登记关系吻合。
- T3/specific：`36676→26644→42000`；创建时间分别 13:25:56、13:29:51、13:29:52，和对应三份锁记录吻合。

普通沙箱首次进程查询被拒绝访问，随后仅获准执行上述定向只读查询；没有把首次失败算作进程不存在。已关闭行依据自然 `process-result` 加 metrics／run／terminal，活动锁已移除；本节没有重新执行整个祖先链验证，也不从“锁不存在”推断任何可能孤立进程都不存在。

**本次合计：4 项真实仍运行，7 项自然失败，0 项新增自然完成报告。** 已关闭记录的费用仍未知；“用量未知项 0”不等于费用为零。运行中的物理请求账本仍变化，未将 started/finished 文件数差直接标成永久未知或重试许可。以上状态不代表新整改代码或新 R5／同材料 R4 的验收结论。

## 8. 追加自然终态：2026-10-15 16:14 UTC 状态更新

本节针对 16:14 UTC 收到的新终态通知，于 16:16–16:18 UTC 只读核对原回执、封存 Run 和登记 PID；不覆盖 11:40 或 15:27–15:30 的历史观察。不读数据库、不联网、不续跑，不改原批次文件。

**旧 fresh 三引擎 R2 的 12 格现均已自然失败，0 格自然完成报告。** 本次逐格重读第 2.1 节所列执行的 `process-result.json` 与 `run.json`：全部 exit 1、Run `failed`；除 developer/3 的新终态外，其余 11 格 Run SHA 与第 2.2 节一致。最终报告内容复核仍为 N/A，不能把新整改轨道的结果补入这 12 格。

新终态根目录 `D` = `prisma/backups/verification/bench-v07/fresh-comparison-20261004-r2/developer-engine3/resume-failure-2026-10-15T08-42-14-637Z-e4975283/`：

- `process-result.json`：15:56:19.922 UTC 自然 exit 1、signal null。Run 为 `failed/analyzing`，revision 1 / round 1，错误原句 **`Request timed out.`**；145 份证据，未生成 evaluation 或 artifacts。`step-000907.json` 于 15:56:13.389 保存相同失败。
- 本执行 metrics：950 个模型/物理请求，17 项 `unknownOutcomeRequests`，`costUsd:null`。此为该次续跑消耗，不是整条祖先累计；用量未知不能计为零。
- 最后请求是对 GitHub `https://github.com/realmcu/HoneyDesigner/issues/23` 的中文原文做 quote-fidelity 核验，所属 h2 问题为维护者是否已有可重复的去重／分诊流程。原文包含“**来源：PR #20 评审 Advisory（issue #21）——非阻塞、择机。**”和“**各抽一个 helper 收敛。**”；候选已明确保留“**它没有涉及 GitHub issue 的重复检测、triage 工作流或工作量变化，也未明确团队规模。**”这一限制。这里引用仅用于识别失败请求，不作为本次重新判定需求的证据。
- `calls/000948`、`000949`、`000950` 的请求正文 SHA 均为 `9e31f5f21075d0bdb3d8ca19dedaf025aff12b59b5b20d4d82816d94e393d140`。三次各耗时 120382、120420、120380 ms，回执均为 `receivedResponse:false`、`PUBLIC_TRANSPORT_FAILED`；最后一次 15:54:12.817 发起、15:56:13.197 失败，**没有响应正文或 HTTP 状态可供内容审核**。最后成功的 `000947` 是前一个英文引用请求，HTTP 200，15:50:01.289 完成，不是 948–950 的迟到结果。
- 登记旧 owner `35228`、child `13652`，以及上一观察已核对归属的 worker `20576`，本次定向进程查询均不存在。原执行锁已归档。本次没有重新运行完整 terminal/祖先链验证；该执行目录尚无 `terminal.json`，不虚构新的 verifier 封存通过。

| 原始文件（相对 D） | SHA-256 |
|---|---|
| `process-result.json` | `f31cd1fa1cc8a005736c9db508014e1c115e8ccd7bd2fc669fbc9f6fbdc6d703` |
| `metrics.json` | `2f86cee807cd5d1d239d6c0c9488b8dd268216318b69b84b852442fe73f0e557` |
| `run.json` | `9c545a803656050da1b2f5d8807f40d34a2b4c84b9675afdc0f21d488efe6ec2` |
| `step-000907.json` | `0ec1578d759024a9360e7002caa7574f948a511c3d9cc24a4ad39a9cce4ffaa2` |
| `calls/000948.failed.json` | `b83861a276ba8f859502be90aba14341b1b64cf30f014329806536f5c3267f43` |
| `calls/000949.failed.json` | `d59e18303bab2036c84d60bbf6d83d1639434c80ad2f30b6c3ea1bc3780084c9` |
| `calls/000950.started.json` | `3a06f0f755328cd0a14fdf2c9a95bed1e9aa46d0d6a3b916c64d9047dfd0b767` |
| `calls/000950.failed.json` | `52a18d912ee70e9b3cd1185c70c67d6d3cd4152b88536d032aa5d9562c606c8f` |
| `calls/000947.finished.json` | `1ff6932ab10b3a61626e668d460a89071efa07ed75d603f7e97d31a70f3ac88c` |

**归类与整改覆盖：**这是旧冻结源码 `cd84a3…` 的模型传输超时，不是超长字段、`duplicate_keys`、locator 覆盖失败或内容反证。当前 c340 源码的 `src/lib/research/model.test.ts:323`、`:418` 已有真实 SDK 错误类型／有界三次调用／完整响应体超时的离线工程回归；`src/lib/research/v3/semantic-review-failure.test.ts:59` 明确禁止把传输超时伪装成可隔离的语义失败。本次仅核对这些既有测试及代码，没有重新跑测试；也没有这条新请求的固定 SHA 历史回放或新模型成功重测。它证明通用失败处理有测试，不证明 c340 能消除外部网关超时，更不能倒填旧 R2 为通过。
