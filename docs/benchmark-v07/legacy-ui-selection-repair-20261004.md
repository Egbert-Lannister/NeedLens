# Legacy 新研究选择错误：修复与离线回归

日期：2026-10-04。本记录区分根任务真实 UI 发现与本 agent 的离线工程回归；不代表 r3 浏览器验收通过。

## 实际失败

根任务在 `verification-v07-ui-engine-rollback-20261004-r2`、legacy 默认引擎下，选择 v1 历史后点击 New research，浏览器出现读取 `steps.length` 的 client exception。正式 `LegacyValidationAgentPanel` 原先用 `engine_version !== 2` 过滤历史，错误纳入 v3；新建状态没有 selected ID 时又回退到最新记录。最新 v3 没有 legacy steps，因而崩溃。

r2 数据库、已记录 v2／v3 后置检查和失败 UI 保留，不改写为通过。r2 合成旧记录还有 completedAt 早于默认 createdAt 的时间问题，这是夹具缺陷，r3 显式改为 createdAt < startedAt < completedAt，未回填 r2。

## 生产修复范围

仅 `LegacyValidationAgentPanel.tsx`、`ValidationAgentPanel.tsx` 与纯客户端 helper `legacy-panel-state.ts`：

- legacy 明确只接收 engine_version=1；仅对旧 API 缺少版本字段保留 v1 兼容。显式 v2／v3／未知版本拒绝。
- 无 selected ID 代表新研究空白表单，不请求后自动选择 latest；指定 ID 缺失、版本不符或结构不合法时清空并提示，不回退其他记录，也不把此状态伪装成新建表单。
- 所有创建、推进、审批响应经 legacy／预期 ID 校验；错误引擎响应不能进入 legacy advance。历史 steps 缺省安全视为无进度，不能将 v3 当成缺 steps 的 legacy。
- 选择 epoch、读请求序号及卸载失效防止迟到请求覆盖；发布新推进结果会作废旧轮询读，但不撤销当前操作本身。卸载停止新的前台推进请求，不修改服务器队列行为。
- 创建／进度结果通过 RunSummary 回调同步父级历史和选中项。父级 legacy key 使用显式界面切换计数，创建后选中 ID 更新不会无意重挂载并中断该前台流程。
- 未修改 API、鉴权、服务端引擎、后台队列或来源调用规则。

## 离线验证

`legacy-panel-state.test.ts`、既有 `v3/dispatch.test.ts`、`research-panel-utils.test.ts`：**32/32 通过**。涵盖混合历史、New research、指定 ID 缺失、错误版本、缺省旧版本、非法 steps、旧读／卸载／重开竞态、新建父级 history 更新及去重。

`tsc --noEmit` 通过；两面板和 helper／测试的定向 eslint 通过，无剩余 warning。

r3 夹具 helper **6/6 通过**，含真实本机 Node 预加载与在传输前拒绝外连；未 prepare／serve，r3 数据库未创建。根任务仍需新 build 后真实浏览器重走 v3→v2→legacy 链；不能把纯状态 helper 回归写作 React DOM 或浏览器通过。
