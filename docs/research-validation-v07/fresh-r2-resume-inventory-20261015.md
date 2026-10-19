# Fresh R2 v3：2026-10-15 只读续跑盘点

本记录核对本地 `fresh-comparison-20261004-r2` 四个 v3 arm 的真实终态。未调用模型或来源、未恢复/终止进程、未修改数据库或冻结 helper。时间均为原回执 UTC；本次盘点日期使用用户所在日期 2026-10-15。

## 四例均已自然失败，不是仍在运行

| 案例 | 自然关闭 UTC | 最后原生工作 | 保存材料 / 论断 | 请求 / 模型请求 / 实收 usage |
|---|---|---|---|---|
| consumer | 2026-10-05 03:30:11.539 | 论断语义复核 | 77 / 425 | 187 / 155 / 150 |
| developer | 2026-10-05 04:28:10.819 | 原文原子论断抽取 | 145 / 641 | 446 / 218 / 212 |
| specific | 2026-10-05 03:29:52.779 | 论断语义复核 | 79 / 344 | 282 / 168 / 164 |
| sparse | 2026-10-05 04:27:53.034 | 论断语义复核 | 93 / 287 | 311 / 270 / 259 |

四例均为自然 `exitCode:1, signal:null`，原生 `failed/analyzing`、revision 1、round 1、`Connection error.`。没有最终 evaluation、snapshot 或产物；不能开展最终报告语义验收，更不能宣称三方效果对照已通过。材料/论断计数不是有效证据量或准确率。

末三次模型请求：consumer #185–187、developer #444–446、specific #280–282 均约 10.6 秒后 `PUBLIC_TRANSPORT_FAILED` 且没有响应；sparse #309 先约 120.4 秒，#310–311 约 10.6 秒后同类失败。原生有界重试已实际发生。通用去敏回执不能证明更细的 DNS/TLS/网关/余额原因，也不是 schema 或引用失败。

只读 terminal reader 重新核对请求/响应哈希与自然关闭成功。四例新 execution 中均无“started 后没有 finished 或 failed”的请求；分别有 5、14、6、12 个 failed receipts。未知费用、失败请求未收 usage 均不能计零。

实收 token 小计依次为 1,433,790、2,404,177、1,639,685、2,227,098，不含无 usage 回执请求，不证明完整费用。

## 固定标识

所有原源码 SHA：`cd84a3daf4b4d6fe5b1529745c10cca7a8bbc3c2ddca2def3f6c4a989ec3bd18`。

| 案例 | arm SHA | terminal inventory SHA |
|---|---|---|
| consumer | `1f7fa3369ec20d9dc18c5370df9e89d9fef8b602779d8b3c5bd80507428e5f05` | `f5865b7c14758da4e0915dd2ff5fb8c2f07bdb547e74c60b0bc594dfe86d329f` |
| developer | `33f6cc4d5b752b2fd0a3e00ea6a81bbbce16fb5d0bd9a0c8e43919a763284d7e` | `45e52c96bfc3eb3688d310c44d7e108f4dbcc85834ce3df9ebe429e76aa35b58` |
| specific | `e40db50832d2b84fed488595f2c8626facfad3a62a90985dcbc98b3ba3dd56cc` | `c5ff4810fba9f0222043b8f3535b8d82f15223390a815663d79b55812b4b3bc6` |
| sparse | `d8eff6b5522e5f7886f1ef7b1346583254f0708de1beee01578cd1efa8cc3709` | `f0593b2e10de054eff5adbe1a4868fdf0ec28f71c5ff64e88631a4ce5e092dd2` |

consumer 终态 execution 为 `resume-interruption-2026-10-05T01-46-39-609Z-763cf559`；其余为 `execution`。consumer 最初 execution 的一个未知模型请求仍独立保留，不能被后来的失败续跑抵消。

登记父/子 PID：consumer 11860/19836、developer 32472/37028、specific 39252/42492、sparse 39796/40688，及 consumer 首次中断 46060/29728，本次均不存在。因此没有当前实际创建时间可对照；未推断进程身份、未停止任何 PID。四个数据库均已释放租约（token/until 均 null），不是要清理的失效活动锁。

## 正确的后续入口

`fresh-matrix-interruption-v07.mjs` 仅处理既定的 consumer 初次进程中断，不能用于以上自然失败。也不能借计划确认重置失败、删除旧回执或重新建空库后仍称同一次研究。

新独立失败续跑 helper 正在实现，需显式绑定原 execution、arm、terminal、DB 及备份，并经 root 审阅后单独启动。生产实际接口是 `controlResearch(runId, "resume", {})`，通过正式 revision/幂等命令入口恢复同一分析检查点。不用 `retry_failed:true`，因为冻结实现会同时重开失败来源任务、切回 executing；这四例本次只恢复模型传输失败，已完成和已失败来源状态均保留。

旧代码定位：`scripts/baseline-public-fetch-v07.mjs:125` 去敏为通用传输错误；冻结 `src/lib/research/model.ts:366–405` 执行原生有界重试；冻结 `src/lib/research/v3/controller.ts:256–263` 保存失败；冻结 runner 第 75 行因真实失败退出。没有用此盘点改变这些行为。

## 06:25 UTC：独立失败续跑入口已实现，开发者/稀缺仅离线准备

新文件 `scripts/fresh-matrix-failure-resume-v07.mjs`、同名测试和说明文档提供明确的 inspect、prepare、resume 三阶段。main SHA 为 `ad138cc8ab104493ff531a3b8bf9ed87eb6a282bbf3ca8aae2db7d64e9b51fd8`。新 9 项加复用子进程/恢复 9 项离线测试共 18/18，通过作者、root 及独立代码审阅者复跑；不是来源/模型或语义验收。

完整真实只读检查已通过四例 arm、terminal、冻结 runtime/dependencies 和 DB。检查点 SHA：

| 案例 | checkpoint SHA |
|---|---|
| developer | `b0e7eda7637afbc9ad9e251efadad1d0589c62826bf48fd4cb9005ccd818da27` |
| sparse | `4c54d93d1a0c6e8cd9ef632c37fea9dfb30bf4ce3e38a67cfa1f61e7a95b5c3d` |
| consumer | `3b0ae8e6556f1610a042ba489f67a2000fb72f5535fe59c85fcfcd4296183d17` |
| specific | `cfa0e79baea558cd4deb9009b76dff4e0f7f35f0395c8a04e7037dfe1a377705` |

只按 root 指定准备 developer/sparse：

| 案例 | arm 内 review 路径 | review SHA |
|---|---|---|
| developer | `failure-reviews/recovery-2026-10-15T06-25-07-014Z-7db83c9f/review.json` | `3b653274087a599eb46eee951c23da84561f21f4eac9018c45c06d6a02d72f6b` |
| sparse | `failure-reviews/recovery-2026-10-15T06-25-23-602Z-875e17dc/review.json` | `59553858cabcf94c5f42b4529e9167712e65c3f607da83afa0cda088c500b94e` |

两者均已重新校验 17 文件 harness、与原 closed DB 字节相同的备份、全部旧执行文件及 terminal 祖先链。派生 worker SHA 均为 `111a4de272995a546afe09f0ac383aeb9eba0d898397e678fa3c14e3f8b707e3`，TypeScript 转译诊断为空；仅 11 项计量/恢复护栏替换，原生 while loop 除增加 harness 核查外逐字相同。

此处记录到的动作没有读取凭证或发起模型/来源请求，没有修改研究数据库。root 后续单独执行不由这些准备回执证明。新的 `resume-failure-*` 命名还需要明确支持失败续跑 ancestry 的终态/语义读取增量，不允许通过弱化旧 reader 的自然终态门禁来读入。

`resume {}` 仅保证恢复瞬间不重置既有来源任务；之后原生缺口评估/重新规划仍可能新增授权内采集。这不是整次续跑只调用模型的承诺，也不会自动升级原先被冻结的知乎 API 或浏览器权限。

## 06:29 UTC：消费/迁移两例追加离线准备

root 明确要求后，以同一个未修改的 helper 完成 consumer/specific 的只读复检与 prepare。两份 17 文件 harness、原 DB 的独立备份、原执行/祖先链再次校验通过，派生 worker hash 与上表相同，转译零诊断。此动作仍未启动研究、未读取凭证或改写研究 DB。

| 案例 | arm 内 review 路径 | review SHA |
|---|---|---|
| consumer | `failure-reviews/recovery-2026-10-15T06-28-58-937Z-34e31927/review.json` | `eab82510d8d011a745de22db6910abe9367df0122cb001d36b4637944aaea9ce` |
| specific | `failure-reviews/recovery-2026-10-15T06-29-18-330Z-c44e3807/review.json` | `746975252c37fb61195e528791af20eb0acf6b866939b2b7910ab4e8a3b42cdf` |

## 新终态读取的最小接入点（仅设计核对，尚未修改）

当前没有新的自然终态可验收。保持旧 reader 对未知命名的拒绝，不把新名字改成 `execution` 或 `resume-plan`。

1. `fresh-matrix-terminal-summary-v07.mjs` 第 21 行 `executionName`、第 66–74 行 mode/protocol 约束及第 110 行 inventory 是终态身份边界。新增独立 failure reader 应验证新 execution 的自然关闭/释放锁/父子 PID/manifest，严格核对 failure-review SHA、claim 文件和 17 个 harness hashes，再通过旧 reader 核验被固定的原失败终态；consumer 还要保留原中断链。不要删去原 mode、自然终态或来源配置校验。新的 terminal hash 必须覆盖新回执与完整原历史，旧未知请求仍单列。
2. `fresh-matrix-semantic-review-v07.mjs` 第 51–95 行只处理 interruption provenance，不能将 failure continuation 中继承的真实材料误当本轮新采集。需增加明确的 failure provenance 路径，按 `(receiptExecution, request number)` 关联原真实响应，复核派生 worker/runtime，保留未知和失败；不把有材料但本轮只有模型请求判成伪来源。GitHub 匿名公开资格仍由真实原响应证明。
3. 语义 runner 第 64–69 行和 inspector 第 98/105 行目前直接调用旧 terminal reader。用显式 failure adapter（或严格路由）读新协议后，继续复用 `nativePacket`、全文 appendix 分块、所有引文/输出规则；不能跳过 `completed` 或 `exit 0` 门禁。原 helper/hash 闭包不热改。
4. `experiment-result-fresh-parent-v07.mjs` 第 15、28、41 行只接受 `execution/resume-plan`。未来稀缺案例自然完成后，应建立单独的 failure-continuation parent 合同，绑定原失败及新终态、DB、runtime/seal、revision/snapshot。保留现有私有材料授权、无活动租约、批准快照、整库/终态一致性和受限外发检查；不得只放宽正则。

上述增量等真实终态出现后再实现/验证。准备回执不能替代新执行的自然关闭，也不能作为实验 parent。

## 06:32 UTC：消费/迁移在 root 核验与明确授权后实际恢复

root 已独立验证两份 review、备份和历史后，明确授权执行现有固定命令。以下来自新 execution、注册锁及实际第二个 step，不以准备成功代替启动成功：

| 案例 | 新 execution | 子任务 terminal session | 登记父/子 PID | 正式 resume 后 |
|---|---|---|---|---|
| consumer | `resume-failure-2026-10-15T06-31-53-787Z-92d6c756` | 86948 | 42236 / 41408 | running/analyzing；revision 1；77 材料；32 completed + 21 failed 来源任务 |
| specific | `resume-failure-2026-10-15T06-31-58-273Z-e3156862` | 86609 | 38628 / 40204 | running/analyzing；revision 1；79 材料；46 completed 来源任务 |

父进程实际创建于 06:31:44.054 / 06:31:45.962 UTC，子进程于 06:31:53.796 / 06:31:58.286 UTC；与本次登记吻合。`step-000002` 明确记录 `resumed_by_formal_native_control_without_source_reset`，不是数据库直改状态或重置来源失败。首次观察各有一个真实模型请求开始、尚待回执；无自然终态、未作内容验收。

developer/sparse 由 root 持有终端并执行；本子任务不重复启动它们。新的调用仍限已授权四例公开材料、原 sytokens.cn / gpt-6-luna 与冻结公开访问配置，不含新增浏览器会话、私有材料或自动外联。

## 06:50 UTC：终态适配离线通过；迁移例再次自然传输失败

root 后续明确授权在运行期间补严格终态/语义入口。新增 `fresh-matrix-failure-lineage-v07.mjs`，修改未冻结的 terminal reader、semantic inspector 及合成测试；不改已运行的 harness、冻结来源或 `fresh-matrix-failure-resume-v07.mjs`。适配绑定原自然失败、完整祖先文件树、准备 review/claim/释放锁、派生 helper 和原/新 run 身份。来源公开性合并原执行回执，以 execution 与请求号联合关联。原始未知费用不置零，数据库/备份不重读，completed/exit 0/全文附录/public-only 语义门禁未放宽。

作者离线合成回归 54/54，另补跨项目、run id、revision 拒绝断言后 terminal 16/16；三个 runtime 文件语法检查通过。已交独立审阅，尚未实际调用新终态或语义入口；离线通过不代表四例真实研究或来源通过。

specific 的新执行 `resume-failure-2026-10-15T06-31-58-273Z-e3156862` 已于 06:47:28.206 UTC 自然 exit 1、signal null；原失败文件 unchanged，活动锁释放。状态仍为 failed/analyzing、`Connection error.`、revision 1、79 条材料，无 evaluation 或 snapshot。20 次模型请求中有 15 个 finished 与 5 个 failed；第 2/5 次约 120 秒传输失败，第 18/19/20 次为原生最终连续三次约 5 秒传输失败。没有人为终止、改配置或额外手动重试。当前 helper 只允许从原先核对的失败恢复一次，不支持把此次再次失败冒充原失败后继续启动。

consumer 此时仍运行中。所有进度和 HTTP 成功仅证明执行活动，不是语义验收结果。

## 第一层四例已自然闭合：真实终态与独立复核

first-link 终态 adapter 经独立审阅及 54/54 离线回归后，四例真实只读 terminal 核验通过；这里的“通过”仅指记录完整、自然终态和哈希一致，不代表研究完成。四例均 failed/analyzing、`Connection error.`、revision 1，无 evaluation/snapshot。新执行没有未决 started；consumer 最初中断的一个未知请求仍保留。

| 案例 | 新 execution | 关闭 UTC | 模型调用／finished／failed | 已收 token 小计 | 新 terminal inventory SHA |
|---|---|---|---|---|---|
| consumer | `resume-failure-2026-10-15T06-31-53-787Z-92d6c756` | 06:49:09.592 | 15 / 12 / 3 | 67,365 | `2b1fcf898787cb070d3a7a228947d5e2893e8b4fa0f37217bf3930336634fe39` |
| developer | `resume-failure-2026-10-15T06-28-20-802Z-75910dc4` | 06:48:53.442 | 20 / 18 / 2 | 111,564 | `71012e79328b255285c6ec04cb24c474f145c51fb8fd17bcd9de4b460ef68b7d` |
| specific | `resume-failure-2026-10-15T06-31-58-273Z-e3156862` | 06:47:28.206 | 20 / 15 / 5 | 77,334 | `8823e03ba469e29bcd13ad0c31607f2118e6fca22d3aed5159f694c7a51d0571` |
| sparse | `resume-failure-2026-10-15T06-28-30-594Z-0b17c630` | 06:47:28.965 | 27 / 24 / 3 | 121,282 | `2f7e312b752f69150fab80ed2ce1973c105cdad4dbe019d68cec8942e1857716` |

材料仍为 77 / 145 / 79 / 93，没有新来源调用。新终态 inventory 分别 852 / 1543 / 1061 / 1351 项，绑定原失败和祖先回执。旧与新用量不合并，未知费用不计零。consumer 同 pin 重读成功；其余由显式 inspect 获得 pin，后续续跑仍需再次同 pin 核对。

developer 最后三次并非“三次无响应”：第 18 次 HTTP 200 于 163184ms 后到达，7045 token 已收到但原生 failed usage 保留；第 19/20 次才是无响应传输失败。三次请求体 SHA 相同 `384018df986c748d87fee9785b9dda7d09bebb5800b3f97d649f78b8435c2561`。冻结 model 的 120000ms deadline 在 schema 之前抛超时，且环境过滤不允许超时覆盖。原生三行 failed usage 为 163188ms/7045 token、5023ms、5022ms；该特殊序列已经另一审阅者只读独立确认。不得用 HTTP 200 自身推定模型内容失败，也不得删除迟到响应的已知 usage。

root 授权开发独立显式第二层 helper，暂未授权真实 prepare/launch。新协议只允许第一层为父、不循环、不接受第三层；第二层会有新备份、review、claim 和完整依赖闭包。精确迟到响应合同仅用于上述 developer 已审案例，其余仍要求原末三次无响应传输失败。网关健康异常时不继续追加研究调用。第一层 helper `ad138cc8…` 与所有已运行 harness 未更改。

## 07:09 UTC：第二层真实只读资格检查完成，未 prepare/启动

root 和独立审阅者分别完整审查，六套离线回归 64/64。第一层的四个 terminal pin 均使用最新 reader 同 pin 重读成功。随后按 root 明确授权，使用真实进程存活判断、原 runtime/dependencies 校验和只读 SQLite 完成四例 inspect；没有用 `alive:()=>false` 绕过，没有读取凭证、研究数据库写入或网络请求。

完整机器记录在 R2 目录下 `second-failure-inspection-2026-10-15T07-09-13-637Z-e4d139f0/{consumer,developer,specific,sparse}.json`，由独立的 `fresh-matrix-failure-chain-audit-v07.mjs --inspect-only` 生成；该记录器固定四个输入 pin 和五个已审 helper hash，拒绝漂移，只写新的审计文件，不提供 prepare/执行能力。

| 案例 | 第二层 checkpoint SHA | 审计记录 SHA | 任务／材料／论断 |
|---|---|---|---|
| consumer | `561600eadeefe15b57d813eaf79f92368fe18bef866f698ae08f76b1ded12002` | `1b8c48e42e62c2a4baa25d4f66ae6eed9f2de0af66edf8c57f67bbee46618bc9` | 53 / 77 / 425 |
| developer | `2e64d6acc3eca5ac015783f752542dc5814e398ef887b1ee70d16aecccb85efe` | `9e52e016149e91a5598a4b46d4d95d9a54ec02704849474707e8a7cff0a35558` | 77 / 145 / 693 |
| specific | `cb6914137447001f1f182026488a3b20b717bc53c701f03ec8dcd14e988f6144` | `2b40e037b4ae2b2259735cd9b3521414954beeded869e3ac3107b204b639f59c` | 46 / 79 / 344 |
| sparse | `a078e9063b012ca5a18eb3a2e2b5c325c73a1023bf6ea06f3747f8fe483232c9` | `fc16ddd50ea79ed56236d724119288744a227ddef126cd13865d5708a6cf14d8` | 61 / 93 / 287 |

developer 的迟到响应证明从实际 closed DB 三行 failed usage 得到并包含在 checkpoint。第一层产生的论断 641→693 已持久化，续跑不应重建空研究。所有材料数、来源任务保持可追溯；论断数不是通过语义审核的证据数量。

当前 second helper SHA `a15050a48aec66cf8e0c5c8a84e258f0ff126d660570d98516924151764d6374`；late 合同 `63d48cb85e05080a10e876c113c1d164bf544065320760f8756e51f02c0c4aba`；lineage `527b9f6ad13fd0b5c9c0a751b3bbb2b0ba63b5a5776b0bd20b348aa96ef49817`；terminal `ff58e606b9ec30161f92805db51bba5ac2aa3f87838c25a2fb45f7519938b6fb`。新增两个分支拒绝覆盖后相关测试 22/22，通过且未改变这些 runtime hash：lineage 缺失/篡改原生 failed usage 证明、first-parent-only 明确拒绝第二层父执行。

上述记录只是恢复资格与完整性审计，不是备份准备、外发、研究完成或语义验收。第二层研究还没有启动。

## 07:12–07:16 UTC：root 授权第二层 prepare，四份已固定

root 确认网关只读健康检查恢复后，明确授权仅 prepare。按上表的精确 checkpoint 逐例创建独占备份、20 文件 harness 与新 review；未启动研究、未读取凭证、未写研究库。随后独立复核每份备份、全部 helper hash、相对 import 闭包、完整历史树和派生 worker，全部一致。worker SHA `38e16f4149c527076f4e93df9584d12ad150ead0e2ac791142537a4879eaeb2b`；13 项机械替换；TypeScript 转译诊断 0。

| 案例 | arm 内新 review 路径 | review SHA |
|---|---|---|
| consumer | `failure-reviews/recovery-2026-10-15T07-12-44-185Z-f763aa94/review.json` | `ef569e2327091dbb44cc56c905a9f985c6f03d9629576f0c61cae8e1993c1f48` |
| developer | `failure-reviews/recovery-2026-10-15T07-13-24-708Z-cc59bbbd/review.json` | `9748b3bf557036e66dcb60e2d8c6a527f851f083a5492d34b92aae4eab416a60` |
| specific | `failure-reviews/recovery-2026-10-15T07-14-41-011Z-75844242/review.json` | `bab717480c69e4fbf576f0f8aef45be3ef55c87d0589f7ff299d0b52ca7fbc47` |
| sparse | `failure-reviews/recovery-2026-10-15T07-15-35-879Z-e110647c/review.json` | `0b104fe30bb3ace933015345621165b71486e3852d7d45b9e4899eab52d36b24` |

两个额外拒绝分支仅改测试，六套完整回归已 65/65。所有已审 runtime hash 不变，第一层 `ad138cc8…` 不变。第二层的实际启动须在 root 核验这些 review 后另行明确授权；不能用 prepare 成功声称研究开始或验收完成。
