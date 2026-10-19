# 假设适用性修复：工程验证检查点

2026-10-04 16:54 UTC。源码 SHA-256：`31a1524d39bb9a8cc03ca202030c17934ada655a5247ef94136050ae772c33c1`。本记录不是真实研究质量或 v0.7 整体验收完成声明。

## 改动与边界

独立检查引用是否忠于原文，以及是否适用于当前假设和目标人群。文本通过不自动取得支持／反对权限；服务端只允许保留原角色或降为背景／无关，不能把背景升级为事实、翻转支持与反对。明确要求直接用户反馈的假设不能被模型的 `not_required` 豁免。

评估候选、事实信息增量及旧结论复用统一读取当前有效角色。旧 phase-one、不同策略的 phase-two、旧 revision 和确认快照不被覆写。被扣留的反证仍会保守限制结论，包含误提取噪音也可能保持未知；这不是无限研究，后续仍按停止规则交付未知和人工纠错入口。详见 [独立工程审查](../benchmark-v07/applicability-independent-review-20261004.md)。

## 实际工程结果

| 检查 | 结果与限制 |
| --- | --- |
| 默认全 src 回归 | 88 文件通过、12 文件跳过；**1233 passed / 51 skipped**。真实模型／来源探针开关与凭证从子环境清除；跳过不计通过。 |
| v3 定向套件 | 675 passed / 3 skipped；已包含在默认套件范围内，不与 1233 相加。 |
| TypeScript、改动文件 ESLint | 通过。 |
| 独立适用性回归 | 8/8 合成协议测试通过；模拟模型，不是实际语义正确率。 |
| 四单元真实 probe 的终态核对器 | 新增 8/8 合成测试通过；实际 probe 尚在运行，不能提前填写终态。 |
| Next 15.5.26 生产构建 | 重跑退出 0；23 个静态页面完成，保留既有 7 项 ESLint 警告和 browser-sidecar 动态 import 警告。 |

构建第一次使用无凭证安全环境时，操作者把 `NEXTAUTH_URL` 留空，导致 `/_not-found` 预渲染 `ERR_INVALID_URL`（退出 1）。第二次仅修正构建子环境：`NEXTAUTH_URL` 和 `NEXT_PUBLIC_APP_URL` 使用 `http://localhost:3067`，合成认证 secret、独立占位 SQLite URL，再次构建成功。没有为解决该环境错误修改产品源码；第一次失败没有改成成功。

未执行依赖安装、Prisma 重新生成或正式库迁移。构建后 `prisma/backups/build-only-no-business.db` 不存在。构建只是本地 `.next` 产物，不是部署。

根依赖保持原冻结身份：

- package：`073573a7ad1763c2af188bdffcc84fc38e90235b1fef3f7865bba0fb6cca8fc4`
- lock：`199c84ee215f407402faf78a44d825ffc935476de33ae5d970537ce48f8f58bf`
- installed lock：`a80c7bab3ddb986922df850726e855658aff21c97d91274f6bd9bc7c6426b796`

安全修复仍在独立副本验证阶段，不能由此次构建推断根依赖已清零告警。

## 真实重测进行中

`quote-applicability-probe-20261004-r1` 已离线冻结并核对，随后按既有公开案例授权发送至 `sytokens.cn` 的 `gpt-6-luna`。四个固定单位为 Cubox、Apicat、Bookmarks 和 V2EX 工具发现自述。原文／原解释不改写，不覆盖 R5；无私有访谈、问卷或密钥正文，单独记录真实用量与未知费用。

独立审查者先保存输入判断，再读输出；这是已知风险样本核对，不宣称完全盲化或泛化质量通过。终态、结构修复次数、原始返回一致性、有效角色和独立语义判断另行记录。

## 四单元终态追加（2026-10-04 17:10 UTC）

实际 worker 已自然退出 0，独立只读核对器验证原始返回与保存结果一致、原 phase-one 未改写、片段定位、角色降级规则及请求／用量闭合。共 6 个 HTTP 200，43,720 输入、17,488 输出、61,208 总 token，费用未知；Cubox 与 Bookmarks 各有一次结构修复，不是语义结果重试。

Cubox、Apicat 的旧解释存在未获原文支持的断言而被文本门禁扣留；Bookmarks 和 V2EX 的文本复核通过，但均仅可作为背景。**Bookmarks 的人群标签仍错误地把“未确认是否属于目标人群”判为 mismatch，而不是 uncertain**，因此不能将四个返回统称语义通过。独立判断及细节见 [先验与输出分离的复核](../benchmark-v07/applicability-probe-independent-review-20261004.md)。

针对该真实失败，生产策略最小升至 quote applicability v3 / evaluation input v4：只有原文中的肯定不兼容依据才能标 mismatch；缺少年龄、职业、身份或直接反馈仅是 uncertain。旧结果不改写。单独登记一次固定 Bookmarks 单元重测（`quote-audience-probe-20261004-r1`），保留相同原文、原解释和计划；截至本追加尚未 prepare 或调用，不预填通过，不以预期标签触发无限重试。此前 1233 项／构建只绑定 31a152 检查点，不能直接算作后续改动的完整回归。
