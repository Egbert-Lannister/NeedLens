# 2026-10-05：知乎官方搜索正文独立实测

结论：官方知乎搜索 API 本次可访问，并通过生产 `collectDeepPage("zhihu", kind: "discover")` 返回可追溯的部分正文。它没有验证评论、完整目标页、任意 URL 抽取、分页或研究质量。

## 实测范围与结果

| 项目 | 本次观察 |
|---|---|
| 批次 | `zhihu-official-20261005-r1`，独立 source-only manifest |
| 正常完成步骤 | `step-2026-10-05T03-09-52-467Z-317a1907`，自然退出 0 |
| 请求时间（UTC） | 2026-10-05 03:09:54.975 至 03:09:55.660 |
| 路径 | `GET https://developer.zhihu.com/api/v1/content/zhihu_search?Query=Notion&Count=10` |
| 配置与身份 | 已有本机官方 Key；只记录 presence，不记录凭证值或其哈希；不转发 Cookie |
| 真实调用 | 1 次官方 GET，公有 IPv4 固定解析，不跟随重定向；无其他来源、浏览器、模型或业务数据库调用 |
| 响应 | HTTP 200，业务 `Code: 0`，原始响应 31,034 字节 |
| 候选及正文 | 10 个返回 URL、10 条 Article 原文记录，正文共 9,337 字符；未截为 500 字摘要 |
| 原文工程核对 | 10/10 的来源 URL、原始文本和内容 ID 与实际 API 响应匹配；不重复生成同正文摘要 |
| 正文完整度 | `partial`，方法 `zhihu_openapi_search_content` |
| 评论／回复 | 0 条已采集，`unknown`；不是“确认无评论” |
| 分页 | 未验证；本次 API `HasMore: false` 不证明搜索全集或历史完整，不生成虚构游标 |
| 市场 | 固定中文查询；不把语言自动转换为中国地域 |
| 本轮没有证明 | 论断语义准确性、需求强度、真实支付、全源接入、三方效果提升、整个 v0.7 验收通过 |

生产规范化还支持官方返回的 Answer / Question 类型，其离线协议已覆盖；本次真实响应全部为 Article，不能把离线类型覆盖冒充 Answer / Question 的此次实测。

## 保留首步基础设施失败

首步 `step-2026-10-05T03-09-18-150Z-fd222a80` 在 03:09:29.989 UTC 自然退出 1。执行终端记录为沙箱阻止 Vitest 子进程的 `spawn EPERM`；该目录只有执行／子进程／进程结果和已释放锁，没有 worker 采集目录或请求启动回执。它是基础设施失败，不是知乎权限、限流或内容质量失败，也不算已发出一个请求。

随后仅为本机 Vitest 子进程获得作用域明确的执行许可，仍使用同一固定 source/helper/manifest 与既有官方 Key，再显式发起一个新 step。两个步骤和原始回执全部保留，不改写首步，不以进程成功代替来源验证。

## 版本及回执固定信息

根目录：`prisma/backups/verification/zhihu-official-v07/zhihu-official-20261005-r1/`。下列路径相对于该目录。

| 对象 | SHA-256 |
|---|---|
| 生产 source tree | `306789f80beacad7d1dd065ccc4d7df58083e04c1449a8212aad1e7d0a5a2533` |
| 9 文件 helper import closure | `dd75be3a09178d605d2cd8eb475c15f2cac972e75373b37ced1005b172938086` |
| `manifest.json` | `a661006e5a38368048ef54dc2a6c07e068ab37a24b0bd5c6fd3c8e6915127077` |
| 正常 step `process-result.json` | `52ac25702bfe96dc87cd9de992c65d1d8604e4034404d8d1065ec818a93abe29` |
| 正常 step `observation.json` | `4dce767059d282c39e72c5ff4a19e4e918ab5b04dfe9e13eaff14451a8ef23fc` |
| 正常 step `original-check.json` | `0c756d0abf0834747f7a93b9583f81618026dc4bf0dffd337bc944fd68f7f21e` |
| 正常 step `connector-result.json` | `449ed3e95faca18607aa48ae7ac6284c088ad83ab8314a0055f299b5ee3f7065` |
| 正常 step `calls/1.started.json` | `30231c765a60218fa5ff43c9169c709568569029df8ee89c0ab8797837f54341` |
| 正常 step `calls/1.finished.json` | `67d1f19c736272bf3e8974be23db25c842711a70a23fa079846cc737f5dbecab` |
| 正常 step `calls/1.response.raw.json` | `d5900c12cedd4372eff49b202da8f4ff3ee494cd53b20f3de2187c484b0d5a7d` |
| 首步 `process-result.json` | `fc18dec081f8e30322069810ef9898ce69da0f2abf85b4236274ec24a6dbea57` |

原始材料留在本机审计目录，文档不复制正文、认证头或任何密钥。每个返回原文的身份以该回执为准，不能换成调用方指定的其他链接。

## 测试与后续使用

新工具的 9/9 离线测试已通过，并由主任务独立复跑；包括官方配置别名、禁止其他 origin／隐藏 Request／Cookie、精确查询、正文匹配、子进程登记失败、闭包覆盖及 AUTH=0 真实 Vitest 加载。这些只是工程回归，不计为真实来源通过；上面的真实 GET 回执单独成立。

入口与重放边界见 `zhihu-official-probe-v07.md`（历史源码路径 `scripts/zhihu-official-probe-v07.md`；ZIP 归档已于 2026-11-03 移除）。新研究如采用此次官方 Key 配置，必须使用明确的新 source profile／manifest；旧 `SOURCE_SETTINGS`、冻结 `ACCESS_PROFILE`、R2 三方对照和历史研究均未修改。旧 `latest.json` 的限流／未采状态保留原实测日期，不作过期但全局永久的能力判断。

本次没有重跑全部研究、没有把新材料补入在途研究，也没有提交或 push。仍需分别验证真实回复、分页及完整页面路径；不能通过更宽的能力名称合并这些未完成项。
