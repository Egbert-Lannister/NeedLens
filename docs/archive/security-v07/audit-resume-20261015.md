# 2026-10-15：在线安全审计刷新（根依赖未修改）

本次使用现有根依赖，Node v24.15.0，向官方 `https://registry.npmjs.org` 执行 `npm audit --omit=dev --json --offline=false`。环境隔离屏蔽真实模型、来源和 npm 凭证；仅 npm registry 网络被允许。没有安装、更新、迁移数据库、部署或提交。

原始 stdout、stderr、解析结果、命令、起止时间和隔离环境诊断保存在：

`prisma/backups/verification/root-audit-20261015-1792045142335/audit.raw.json`

响应 `auditReportVersion: 2`，无 registry error，为有效在线审计。npm 退出 1 表示发现漏洞，不是审计失败。结果为 **6 high、1 moderate、0 critical，合计 7 个受影响包节点**；传递依赖节点不能当作 7 个互不相同的漏洞。

| 包 | 本次严重性 | npm 本次报告的修复范围 |
|---|---|---|
| prisma / @prisma/config / deepmerge-ts | high（同一传递链） | deepmerge-ts >= 8；此前的 Prisma 6 定点 override 候选仍需重新验收 |
| undici | high | >= 7.29.1 |
| next | moderate | 本次提供兼容补丁 15.5.28；受影响范围包含当前 15.5.26 |
| sharp | high | >= 0.35.5；当前 override 为 0.35.4 |
| source-map-js | high | >= 1.2.2 |

新增风险分别记录在 [Next 官方公告](https://github.com/vercel/next.js/security/advisories/GHSA-4jqv-mc3x-m676)、[Sharp 官方公告](https://github.com/lovell/sharp/security/advisories/GHSA-wq5f-xc86-pv6w)及 [source-map-js 公告](https://github.com/advisories/GHSA-68fv-2mgg-jv7q)。Next 公告描述 Pages Router 的 SSG/ISR 场景；本项目使用 App Router，这项包级告警不等于已证实本应用可被利用，但仍需更新兼容补丁。

## 不沿用过期通过结论

10 月 4 日独立候选的 0 告警仅描述当时版本和 registry 数据。它未整合到根依赖，也不能作为 10 月 15 日的安全通过证明。现有修复候选需要增加 Next/Sharp/source-map-js 的兼容处理，并重新在线审计、回归和构建。不得默认迁移 Next 16 或 Prisma 大版本。

当前 R9/R10/R11 真实研究仍绑定根 installed-lock。暂不热替换根 package、lock 或 node_modules；待这些执行安全结束或另有经审阅的隔离迁移后，开启独占依赖整合窗口。记录这一限制不代表漏洞已解决，也不授权部署当前版本。

## R1 独立候选的实际结果

`prisma/backups/verification/security-candidate-20261015-r1` 已封存：Next / eslint-config-next 15.5.28、undici 7.29.1、Sharp 0.35.5、source-map-js 1.2.2，以及仅限 Prisma config 的 deepmerge-ts 8.0.2 override。未升级 Next / Prisma 主版本，保留 next-auth 4.24.15 和官方 SheetJS 0.20.3。

实际安装、Prisma generate、Sharp / Prisma 冒烟、类型检查、完整回归和构建均通过。回归为 1418 passed / 0 failed / 57 skipped；额外 6 个跳过来自未复制的历史备份夹具，不是测试失败被改成跳过。构建 73 份 NFT / 6729 条引用，未包含本地秘密、SQLite、会话或备份，未发现越界或缺失。生产依赖两次有效在线审计均无告警。

但包含开发依赖的在线审计仍报告 **7 high / 2 moderate，9 个受影响包节点**，涉及 Vitest / mocker、brace-expansion、js-yaml，以及 braces → micromatch → fast-glob → Next lint 插件链。因此候选仅标记 `productionPatchEngineeringVerified: true`，**`overallSecurityAccepted: false`**，不能据此宣布整体安全通过。封存 `candidate-result.json` SHA256：`a917d9bda1be6fde0c86bacbc29c656fff922370cca475ca88fff8a9068e17ff`。

R2 正在独立验证 Vitest 4.1.11、brace-expansion 同 major 修复和 js-yaml 4.3.2。braces 尚无发布的修复版本；保留告警并说明使用面，不执行 npm 建议的 eslint-config-next 跨 major 降级。R1 原始记录不改写，根 package / lock / installed-lock 仍不变。当前研究已自然失败关闭但尚需续跑，失败关闭本身不能成为丢弃旧运行时的理由。

## R2 独立候选封存（07:14:49 UTC）

R2 完成上述兼容开发依赖补丁，并保留原 Vite / Rolldown / OXC / Chai / tinyrainbow。相对 R1 共 12 个包条目变化、无新增或删除：11 项安全修复与 1 项明确审阅的 tinyglobby/picomatch 4.0.4→4.0.5 联动；后者不冒称直接安全修复。未接受的锁文件扩张提案仍留档。

独立安装、Prisma 引擎和生成、Sharp / Prisma 冒烟、类型检查、完整回归及构建均通过。回归 **1418 passed / 57 skipped / 0 failed**，1475 条断言与 R1 逐项相同。实际构建 73 NFT / 6729 引用，没有秘密／数据、越界、缺失或 braces / micromatch / fast-glob 的生产追踪引用。

官方在线生产审计 **0 告警**；官方在线完整审计仍有 **5 high / 0 moderate，来自 1 条未修复 braces advisory 的 5 个开发依赖包节点**。该链未进入本次生产追踪，不等于上游漏洞已修复。保留全量审计非零退出及 `overallSecurityAccepted: false`；不使用跨 major 降级或隐藏告警清零。

封存：[R2 结果](../../../prisma/backups/verification/security-candidate-20261015-r2/candidate-result.json)，SHA256 `0d09be003c8ddec1ce568462dfcf4d43aa5463fae7a578a39fb53062bf1f1a1a`；[残余风险](../../../prisma/backups/verification/security-candidate-20261015-r2/DEVELOPMENT_SECURITY.md)。根依赖和 R1 均未修改；07:12 UTC 原研究已恢复，根安装窗口仍未开放。
