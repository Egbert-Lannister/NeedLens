# R11 sparse → R12：原失败库只读的新代码续跑合同

此入口只检查或准备，不调用模型、不读取密钥、不改原研究数据库、不进行迁移、不自动推进。准备入口尚未在真实数据上运行。

## 为什么需要新入口

- `prepare-current-agent-continuation-v07.mjs` 要求父库已正式 paused，且父执行均是 stopped_by_operator。
- `prepare-failed-current-agent-continuation-v07.mjs` 固定 R5；R6、R7、R8 helper 也各自绑定旧父批次、执行及源代码。
- R11 的最新执行在 `2026-10-15T08:01:58.843Z` 自然失败于 `evaluating`，不能冒充上述暂停合同。
- 稳定 `current-agent-acceptance-v07` worker 已支持 failed/paused 的正式 `resume`，使用项目所有者、expectedRevision、expectedUpdatedAt、幂等键。因此可先将自然关闭的 failed 库字节复制到新批次，后续只在新副本中 resume；没有必要改原 R11 状态。

新协议 `explicit_failed_r11_sparse_byte_exact_continuation_v1` 只允许：

`current-production-20261004-r11/sparse-engine3` → `current-production-20261015-r12/sparse-engine3`

源固定为 `cd84a3daf4b4d6fe5b1529745c10cca7a8bbc3c2ddca2def3f6c4a989ec3bd18`，新源哈希在根代理审阅代码稳定后显式传入，不能等于旧源。不把混合历史续跑标成从零研究或公平三引擎对照。

## 原记录与备份

- 父 manifest：`1b09bd0522448d98737e511248ab84f101bbce93853307655f91708a017150be`。
- 原 closed DB：`3613775659ac7d277a821a692029beca7c5f434cd550903b2d0a4dc50465f06c`，failed/evaluating/revision 1/round 2，没有 run 租约。
- 独立在线备份：`prisma/backups/verification/current-pre-resume-20261015-0817/sparse.db`，SHA `a952da9863b874d42e69550b9f41e2635ec319c57669148dda2fd08bda4578c4`。
- `node:sqlite backup()` 可能改变 SQLite 页头，不要求两文件字节一致。两库实际 schema、迁移、每张应用/FTS 表的排序行摘要均匹配；全表内容摘要为 `b491d99440032cb8f8e1f0929db9950ce2eb250b575b4fff8d8252fc922b376f`。新 R12 DB 则必须与**原 closed DB** 字节一致。
- 18 张研究／步骤表摘要、7 个 failed steps、4 个本批次历史执行、R8 及其 R7→R3 sparse 祖先记录、实际释放/恢复注册 PID 均重新核对。首个 R11 执行保留 `unknown_interrupted`。

另有一条真实历史遗留 running step：sequence 283、id `cmuu5szi6000zhvaos8sax7ca`，started `2026-10-04T18:33:35.933Z`。首执行 command 8 与 quote-fidelity call 8 在时间上相邻，无对应完成 checkpoint/response。合同只允许这条**精确行哈希** `0a36f3d38fd603d2415b9bc07c9541aa6147d1b0660dfa8e558b6cbd67a52c29`，保留未知状态、结果和费用，不补造完成，不视作当前活执行。任何新增/变化的 running step、活 PID、run 租约或 DB sidecar 都拒绝。

## 运行方式（尚未真实 prepare）

只读检查：

```powershell
node scripts/prepare-failed-r11-sparse-continuation-v07.mjs --inspect
```

代码冻结条件完成后，独立显式准备：

```powershell
node scripts/prepare-failed-r11-sparse-continuation-v07.mjs --prepare --prepare-authorized --parent=current-production-20261004-r11 --batch=current-production-20261015-r12 --case=sparse --execution=2026-10-15T07-12-51-936Z-436c1176 --expected-source-sha256=REVIEWED_NEW_SOURCE_SHA256 --backup=prisma/backups/verification/current-pre-resume-20261015-0817/sparse.db
```

准备完成后还须独立审阅新 manifest、源和 DB pin，再使用已有入口；这段命令不是本 helper 自动执行的行为：

```powershell
node scripts/current-agent-acceptance-v07.mjs --check --batch=current-production-20261015-r12 --cases=sparse
node scripts/current-agent-acceptance-v07.mjs --resume --batch=current-production-20261015-r12 --cases=sparse --execute-authorized
```

不修改稳定 runner 或旧 preparation helper。依赖、迁移、schema、来源配置必须仍与父批次匹配；新源码及配置在复制前后均验哈希；目标必须不存在，`COPYFILE_EXCL` 禁止覆盖；失败的半准备目录保留而不自动删除。最后才写 manifest 完成标记。

## 检查结果及局限

2026-10-15：实际只读检查通过，networkCalls=0、databaseWrites=0。原库与独立备份逻辑内容完全一致；4 个本批次执行及祖先均保持原样，原 PID 已死。

离线测试 **10/10 通过**：固定 CLI/父合同、作用域、PID/自然退出、失败状态、精确历史孤儿、授权拒绝、合成 SQLite 排他字节复制、WAL/sidecar/旧哈希/现有目标拒绝。测试只创建明确合成的临时库，不准备真实 R12；这不是整条真实 prepare 已通过的声称，更不是研究语义验收。真实 prepare、真实模型重测及独立内容复核仍由根代理分别执行与记录。
