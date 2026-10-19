# 固定 R12 → R13 失败续跑准备

本脚本只处理 sparse 案例的真实 R12 失败，不改原始失败、模型回复、数据库行或历史未知状态。无需密钥、零网络；不会运行模型或自动 resume。

- 父批次：`current-production-20261015-r12`。
- 父执行：`2026-10-15T08-52-09-880Z-6ec7f0ef`，自然 exit 1、signal null，结束 `2026-10-15T08:55:09.585Z`。
- 失败前材料：78 条原文、311 条 claim row；本次仅两次评估请求，原 q41 的 MARKET_SELECTED 错误和 `{action:"decline"}` 均固定原 hash。
- 独立备份：`prisma/backups/verification/current-pre-resume-20261015-r12/sparse.db`；与关闭后的原库均为 `b1f895528940a18ddda8a7e8651e5a640012ad630e15396b78342ed6f3a6c0cc`。
- 固定目标：`current-production-20261015-r13`，协议 `explicit_failed_r12_sparse_byte_exact_continuation_v1`。

inspect 检查原 manifest、源码、依赖、配置、schema/migrations、执行器死亡、无锁/sidecar/租约、两个完整真实调用及自然失败。复用原 R11 专用检查器验证更早祖先；另逐行确保 R11 的 18 类 protected 历史记录在 R12 中原样保留。历史 seq 283 仅按已经登记的精确 orphan hash 保留，绝不补造完成记录。

prepare 在上述检查后，以 `COPYFILE_EXCL` 建立独立子库并冻结新 src；目标目录必须不存在。源、祖先、备份和新源码在提交 manifest 前再验证。manifest 为最后完成标志，任何部分复制失败都不得当作可执行成功。不删除失败目录来掩盖失败；不自动迁移依赖、配置或数据库。

```text
node scripts/prepare-failed-r12-sparse-continuation-v07.mjs --inspect
node scripts/prepare-failed-r12-sparse-continuation-v07.mjs --prepare --prepare-authorized --parent=current-production-20261015-r12 --batch=current-production-20261015-r13 --case=sparse --execution=2026-10-15T08-52-09-880Z-6ec7f0ef --expected-source-sha256=92994945184a7f93dc7ab8163e375ebcb0ecd1794b0b22e1da1477a7c29c6af7 --backup=prisma/backups/verification/current-pre-resume-20261015-r12/sparse.db
```

上述源码 hash 是本次修复经 root 完整回归后的版本；root 独审后才执行真实 prepare。之后仍需原稳定 runner 的 check 与显式 resume，首次也用 resume（子库保留真实 failed 状态），不得将它作为 fresh-run 比较。

离线合同测试 `node --test --test-isolation=none scripts/prepare-failed-r12-sparse-continuation-v07.test.mjs`：7/7 通过。测试不调用真实 prepare，不写研究数据库。

正式修改与独立语义/纠错验收步骤见 `docs/research-validation-v07/r12-market-dependency-repair-20261015.md`。真实 R13 模型表现必须与 R12 回执分开记录；测试手写补丁从未写回研究。
