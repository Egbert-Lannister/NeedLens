# 共享撤权后失败审计正文阻写：同例前后回归

2026-10-15。本记录是正式 Controller、正式持久调用 journal、真实独立 SQLite 的工程回归；模型输出和来源均为合成材料。不含真实访谈、API 凭证或外部请求，不作为真实研究质量验收。

## 原因与同例时序

成功的模型响应在权限有效时已提交到调用 journal；随后共享授权撤销。业务 checkpoint 的权限检查正确拒绝提交，但旧 catch 路径仅检查执行租约，没有复查材料授权，又将内存中的模型正文写入 failed Step 的 `evaluationAudit.responses`。

测试通过包装真实 `finishPersistentModelAttempt` 的返回边界精确控制时序，不靠 sleep：

1. 正式模型调用（合成 stub）返回，独立 SQLite 确认 response journal 已提交。
2. 调用正式 `revokeMaterial` 并等待撤权事务完成。
3. 正式 Controller 继续，业务 checkpoint 因材料撤权被阻止。
4. 检查 failed Step、Run 状态、旧 Step、调用 journal 和费用行。

## 前后结果

- 修复前：`prisma/backups/verification/revoked-failure-audit-20261015.before-r4.json`，目标测试失败。失败原因是 failed Step.output 仍含合成原文 `I am a weekend vendor`。前置断言已确认实际发生 journal 提交与真实撤权，且只请求模型 stub 一次。
- 修复后：`prisma/backups/verification/revoked-failure-audit-20261015.after-r1.json`，同一个目标测试通过。Run 与 Step 均正常标记 failed；新失败审计只有固定 `research-failed-step-authorization-v1` 元数据及 `bodyPersisted:false`，没有 responseText、选择项或原文。旧 Step 没有修改，原 checkpoint 没有虚构推进。
- 此前已授权提交的 journal 与一条真实工程调用用量仍作历史保留；撤权不是永久删除，也不应伪造这次调用没发生。未来使用仍需重新检查授权。
- `before.json` 没选中目标测试；`before-r2/r3.json` 是夹具来源身份尚未更新的失败，未进入所需时序，不计作漏洞复现。有效修复前对照是 `before-r4.json`。

## 修复范围

在失败审计的同一个 `fenced` 写事务中重查本 revision 的所有已存材料权限，包括可能出现在旧 checkpoint 审计中的 excluded 材料。遇到 `MEMORY_ACCESS_REVOKED`，仅当前失败 Step 使用固定无正文拒绝记录和固定错误信息，并正常保存失败状态；不覆盖历史 Step，不放宽租约或来源授权。

测试入口：`src/lib/research/v3/bound-controller.test.ts` 的 `withholds failed-step bodies when sharing is revoked after response journal commit`；离线配置 `scripts/revoked-failure-audit-v07.config.mts`。TypeScript `--noEmit --incremental false` 通过。

完整 Controller 回归结果保存在 `prisma/backups/verification/revoked-failure-audit-20261015.controller-suite.json`；这是同一正式 Controller 测试文件的全套运行，不仅是目标漏洞单测。

## 对称边界：业务提交后、成功 Step 终结前

后续审查发现成功终结同样是一次新的正文写入，不能继承前一事务的授权。增加真实事务边界回归：先确认业务 checkpoint 与配对审计已提交、Step 仍为 running，再通过正式 `revokeMaterial` 完成撤权，最后让 Controller 继续。

- 修复前：`prisma/backups/verification/revoked-completion-audit-20261015.before.json` 的目标测试失败；Run 仍为 running，未进入拒绝路径。
- 修复：completed Step 的写事务也重查本 revision 全部材料权限（包括 excluded），拒绝后交由相同的固定无正文失败审计路径处理。已经合法提交的 checkpoint 不回写、不伪装成撤销前未发生；历史 Step 不变。
- 修复后全套结果：`prisma/backups/verification/revoked-completion-audit-20261015.controller-suite.json`，46/46 通过；TypeScript 再次通过。与前一例共同覆盖“响应已记账后撤权”和“业务 checkpoint 已提交后撤权”，不是只检查模型请求返回前的撤权。
