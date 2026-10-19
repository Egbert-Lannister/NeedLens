# 完整修复批次 r4：来源限制只读诊断

批次：`repair-v3-20260929-r4`。核对时间：2026-09-29 13:16:18 UTC。这是运行中快照，不是最终来源验收。

使用隔离库 `DatabaseSync` 的只读模式与单库读事务；未修改数据库、源码或冻结文件，未联网、未读取 `.env` 值。以下任务数属于这一时间点，不能与更早的进度数量混用。

| 案例/来源 | 观察 | 可以说明什么 |
|---|---|---|
| Consumer / 知乎 | 2 个 discover 任务 `rate_limited`，各 3 次尝试 | 记录为上游限流/配额类；错误已脱敏，无法进一步证明具体 HTTP/业务码或提供者 |
| Consumer / 小红书 | 27 个 extract 任务 `needs_configuration`，各 1 次尝试 | 隔离测量环境缺少本地浏览器 Sidecar URL/匹配令牌前置配置；未进入目标页面，不能说已验证登录、登录失效或平台拒绝 |
| Consumer / HN、V2EX | HN discover 1 项、V2EX extract 1 项为空结果 | 任务完成但为空，与失败不同，不能证明不存在需求 |
| Developer / V2EX | 1 个 extract 任务 `unsupported`，1 次尝试 | 发现链接不是 `/t/<id>` 话题路径，被话题 ID 校验拒绝；不是权限或登录失败 |
| Developer / HN、Stack Overflow | 各 1 个 discover 任务为空结果 | 完成/空结果，不算失败或无需求证明 |

Consumer 当时 50 个采集任务为 21 completed / 29 failed，研究进入 evaluating。60 条原始记录为 44 search_snippet + 16 discussion（HN 正文 1、V2EX 正文 15）。小红书 27 条全部只是搜索摘要，不是正文或评论。HN/V2EX 的部分回复范围仍为 partial，不冒称评论完整。

Developer 当时 99 个采集任务为 58 completed / 1 failed / 1 running / 39 pending；尚未终止。未在该快照中发现其他 URL 或实现异常型失败。

这是现有访问资格下的真实受限测量，不在运行途中补凭证、复制业务用户会话或改变源配置以帮助某个引擎通过。后续补配置须另外记录新条件；本次缺配置的能力不能计入成功。
