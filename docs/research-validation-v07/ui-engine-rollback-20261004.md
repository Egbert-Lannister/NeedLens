# 三引擎回退：真实浏览器检查与已发现故障

2026-10-04 17:22 UTC 检查点。root 使用本机浏览器实际操作；不是用户人工验收，也不是研究质量验收。只使用合成项目、无真实模型/来源凭证，正式项目未改。

## R2 实际执行

独立库 `prisma/backups/verification-v07-ui-engine-rollback-20261004-r2/ui.db`；仅监听 `localhost:3068`。依次启动 v3、v2、legacy 默认配置，每个旧服务关闭后才启动下一配置。三个服务均已停止。

绑定生产构建 `vQHORIR6IY_MXVBKZb4I9`，主源码协议摘要 `2b89f8c1c9df6a1eaae09ed7f5b09a4fc85ab3bd2ed5933cd22b1942e91cc6d7`。UI fixture 的文件集摘要为 `7260e77b887efbccb53155f9ccb74c3bde833b25a31843d687dca2648e4fb782`；两种摘要覆盖范围不同，不可互换。

| 默认配置 | 实际浏览器操作与结果 | 数据库事后检查 |
| --- | --- | --- |
| v3 | 登录、项目 Evidence / Validation Agent，逐个打开 v1/v2/v3 历史；新建研究显示缺少真实模型 Key | `verified-v3.json`：新 Run 为 engine 3，failed/planning；旧历史逐行 hash 不变，0 AI/来源调用 |
| v2 | 刷新后访问手动 Survey 入口（未生成），打开三版本历史；新建研究显示缺少真实模型 Key | `verified-v2.json`：新 Run 为 engine 2，failed/planning；旧历史逐行 hash 不变，0 AI/来源调用 |
| legacy | v3/v2 历史可读；从 v1 历史点击 New research 后出现客户端异常 | **未通过**；未创建 legacy 新 Run，没有 `verified-legacy.json` 或全通过记录 |

v3 新 Run 为 `cmuu324li0001hvgsd57jphxw`；v2 为 `cmuu35og50001hvvsjzn44df3`。缺 Key 的停止是防 mock 正式研究门禁验证，不是研究成功。

截图：`ui-rollback-v3-keyless-20261004.jpg`、`ui-rollback-v2-keyless-20261004.jpg`、`ui-rollback-legacy-failure-20261004.jpg`，均位于本目录。

## 真实生产缺陷及修复方向

浏览器控制台：`TypeError: Cannot read properties of undefined (reading 'length')`。根因是旧面板以 `engine_version !== 2` 过滤历史，将 v3 误当作 legacy；New research 清空选择后又自动取最新记录，随后读取不存在的 `steps.length`。

修复要求：legacy 只接收版本 1 或历史缺省版本；无选中 ID 表示新建，不自动回退最新记录；失效 ID 明确提示；异步旧响应不能覆盖新选择；新建结果验证版本并同步父历史列表。修复和测试进行中，本节不将设计记为通过。

R2 另有负 elapsed 显示，是合成历史 fixture 的 createdAt 晚于 completedAt，不能据此判为生产计时错误。后续 R3 使用新库和正确时间顺序，保留 R2 原库/失败截图，不改写旧结果。此前 R1 因 Node preload 路径问题未建库，也不计入验收通过。

需完成新构建后的三默认配置浏览器回归，才能关闭本项。无部署、提交或 push。

## R3 修复后实际通过（17:38 UTC）

全新库 `verification-v07-ui-engine-rollback-20261004-r3/ui.db`，构建 `7og93-CNOLTPRp8FRF1H0`；主源码摘要 `d93fd2470d9133b9473763e2136576e46d7ebbfcaf8e6ebcb45900ddf5a498c9`，UI 文件集摘要 `9850127f8d83f8b093c0384050247d2c1e03ce54b28fd5c9d4886e1ed857fb6a`。本次顺序为 legacy → v2 → v3，均实际打开三代历史、点击新研究并提交登记的合成题目。

- legacy：从 v1 历史点击 New research 后保持空白新建表单，不再误取最新 v3；新建后历史立即选择新 v1。8 步本机无凭证流程到 `awaiting_approval`，未点击最终确认。沿用旧引擎本来的 mock/空证据行为，不记为真实研究；0 AI usage / 0 新证据。
- v2 / v3：分别创建正确版本的 Run，均在 planning 明确要求真实模型 Key，0 模型与来源调用；没有通过 mock 生成新引擎研究结论。三版本历史继续可读。
- v3 下实际打开手动 Survey 界面，Generate survey 与分享模板入口保留；未生成或发布问卷。
- `verified-legacy.json`、`verified-v2.json`、`verified-v3.json` 和 `verified-all.json` 均由只读事后检查生成；三份原始合成历史逐行 hash 不变。
- 浏览器日志中仍可见 17:21:04 的 R2 旧异常，时间和旧 chunk 身份均保留；R3 新建与切换未再出现该异常，不抹除历史日志。

实际新 Run：legacy `cmuu3m9jw0001hv3sehonacxn`，v2 `cmuu3pwrl0001hvt4sl56zoav`，v3 `cmuu3sql90001hv3k99p90ywr`。三份截图为本目录 `ui-rollback-r3-legacy-created-20261004.jpg`、`ui-rollback-r3-v2-keyless-20261004.jpg`、`ui-rollback-r3-v3-keyless-20261004.jpg`。Legacy 截图已向用户展示。

本项关闭的是**引擎默认配置、旧记录可读、新建选择及缺 Key 门禁的实际 UI 回归**，不是完整研究质量验收。所有本次 localhost:3068 服务已经按核实 PID 停止，R3 库和截图保留；正式数据库未改。
