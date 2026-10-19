# 隔离引擎回退 UI 夹具

用途仅是生产界面的默认引擎切换／旧记录读取兼容验证，不是模型、来源或研究效果验收。

- 固定新目录：`prisma/backups/verification-v07-ui-engine-rollback-20261004-r3/`，仅其中 `ui.db`。
- 端口 `3068`，只监听 `127.0.0.1`；不占用 memory-move 的 `3067`，不停止别的进程。
- 使用现有 `seed-v07-ui.mjs` 建合成 owner，然后另建项目 `ui-engine-rollback-project` 与 v1／v2／v3 三份 completed 合成历史。旧记录无证据、无调用、无密钥，带 Synthetic 标记，不能当作自然完成研究。
- 环境白名单仅继承必要 Windows 系统变量，显式清空已知 provider／source secrets 和代理，覆盖本地数据库及认证地址。`NODE_OPTIONS` 使用夹具专用 loopback guard，拒绝常用 HTTP、fetch、socket、DNS 外连。这是测试进程内诊断防线，不是操作系统网络沙箱，不允许借此增加真实来源采集。
- 新 v3／v2 没有模型 Key；创建后的推进应提示配置或失败，不应得到 mock 正式研究。legacy 自带的本地 fallback 可能继续到固定工作流阶段；只记录引擎路由，不能将其合成输出计为效果通过。不启动 cron／worker／调度。
- `prepare` 记录 `.next/BUILD_ID` 的值／文件哈希、完整 `src` 路径＋内容哈希摘要，以及 `.next/build-manifest.json`、`.next/server/app-paths-manifest.json` 的哈希；种子前后复核一致。每次 `serve` 和 `verify` 重查全部身份，**源码改变即拒绝继续使用旧构建或写验收通过记录**，不因 BUILD_ID 相同放行。`verify` 输出也保存该身份；`status` 可继续只读查看旧库。不会 hash `.next` 动态缓存。根任务必须先完成并核对当前源码 build：记录同一时刻源码／构建身份不自行证明构建的来源链。

## 操作（由根任务审阅后执行）

本 helper 的作者**未执行 prepare／serve，也未创建这个数据库**。代码与纯离线测试完成后，等最终源码 build 再由根任务启动。

2026-10-04 根任务的 r1 prepare 在子进程 Node 预加载阶段失败：双引号内 Windows 反斜杠被 NODE_OPTIONS 解析器移除，报 `Cannot find module D:Python_ScriptNeed2Codescriptsfixture-loopback-only-v07.cjs`。已只读核对 r1 是空目录、没有 `ui.db`；保留原样，不复用。r2 将预加载绝对路径转为正斜杠，并用真实本机 Node 离线子进程验证加载与阻断外连（不启动服务／数据库）。

r2 实际 UI 暴露正式 legacy 面板错误：legacy 默认下从 v1 历史点 New research，旧过滤条件把最新 v3 纳入 legacy，读取缺失的 `steps.length` 导致 client exception。r2 失败数据库／页面记录保留，不能重写成通过。r2 合成历史 completedAt 早于默认 createdAt，出现负 elapsed 是夹具时序缺陷；r3 显式登记 createdAt < startedAt < completedAt，**不修改 r2 行**。r3 需先完成生产面板修复与新 build，再重走相同 UI 链。

```powershell
node scripts/ui-engine-rollback-acceptance-v07.mjs prepare
node scripts/ui-engine-rollback-acceptance-v07.mjs verify initial
node scripts/ui-engine-rollback-acceptance-v07.mjs serve v3
```

登录为 `v07-ui@example.invalid`，密码沿用 `seed-v07-ui.mjs` 中明确的合成测试密码，不使用真实账号或 Key。打开 `http://localhost:3068/projects/ui-engine-rollback-project`。

每个模式按以下 UI 链执行，禁止用直接写数据库或替代 POST 冒充浏览器验收：

1. 刷新页面，从历史下拉框分别打开 `ui-rollback-old-v3`、`ui-rollback-old-v2`、`ui-rollback-old-v1` 对应三条历史。记录实际 UI 面板类型和 Synthetic 内容；默认引擎不应重写已有版本。
2. 点击新研究，仅创建一条新 Run。输入必须与下面对应目标完全相同。v3／v2 的“未配置模型”是预期限制，不执行登录、配置来源或抓取；legacy 如自动推进，记录其本地 fallback 限制。
3. 打开项目现有手动流程入口（如问卷、证据、PRD 页面／标签）；仅看页面可访问与旧功能入口，不发外部调用，不生成研究。
4. 用 `verify <mode>` 做只读后置断言；它仅证明数据库结果，不代替第 1–3 步 UI 证据。
5. 只停止本 helper 启动的服务，切换 `serve v2`／`serve legacy`，刷新后重复。用同一隔离 DB，不重做 prepare。

目标原文：

```text
[Synthetic rollback new v3] UI routing only; do not configure keys or collect sources.
[Synthetic rollback new v2] UI routing only; do not configure keys or collect sources.
[Synthetic rollback new legacy] UI routing only; do not configure keys or collect sources.
```

可用只读检查：

```powershell
node scripts/ui-engine-rollback-acceptance-v07.mjs status
node scripts/ui-engine-rollback-acceptance-v07.mjs verify v3
node scripts/ui-engine-rollback-acceptance-v07.mjs verify v2
node scripts/ui-engine-rollback-acceptance-v07.mjs verify legacy
node scripts/ui-engine-rollback-acceptance-v07.mjs verify all
```

verify 用 SQLite read-only 事务读取，向本夹具目录独占写新的审计 JSON。检查所有历史行哈希未变、新 Run 引擎对应、v3／v2 serverAdvance=false、没有新原文／采集任务／成功用量。每个模式验证文件只写一次；失败记录／目录保留，不删除或原地重用。`prepare` 只允许全新目录；若 Prisma 启动受阻，先审查并换新显式批次，不再次执行同一批次 prepare。

源码或构建任一绑定值改变时，不手改已有 manifest 恢复服务；保留该批记录，完成新 build 后由根任务显式登记新批次。三个模式应在同一稳定源码／构建上完成；运行中也不要并行改源码或 rebuild。

最终结果应分别记录：默认路由、三版读取、手动页面入口、数据库后置断言及限制。浏览器未实际执行前不得记 UI pass；没有真实模型及来源配置的本夹具永远不计研究效果通过。

## 离线 helper 检查

```powershell
node --check scripts/ui-engine-rollback-acceptance-v07.mjs
node --check scripts/fixture-loopback-only-v07.cjs
node --test --test-isolation=none scripts/ui-engine-rollback-acceptance-v07.test.mjs
```

这些检查不启动服务、不创建数据库，也不删除任何文件。其中一项真实启动本机 Node 子进程加载 guard，并断言外部 fetch／HTTP／DNS／socket 在实际传输前被拒绝；不会发出网络请求。
