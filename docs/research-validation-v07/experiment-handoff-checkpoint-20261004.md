# 实验交接与地域声明：工程检查点

记录于 2026-10-04 17:14 UTC。源码 `2b89f8c1c9df6a1eaae09ed7f5b09a4fc85ab3bd2ed5933cd22b1942e91cc6d7`；不是整体发布验收声明。

## 已实施

实验模式的 PRD／Prompt 不再调用第二个自由文本模型生成器。上游模型仍可设计用户可编辑的实验卡；交接时严格校验完整卡片、假设存在性与同卡功能关联，并确定性渲染功能、任务、观测指标、材料、风险和限制。全部标注 UNVALIDATED；内容指纹按 `experimentSchema` 的字段顺序 JSON 计算 SHA-256，排序号不冒称数据库 ID。正常 MVP 路径及充分度／机会门禁保留。

用户主动提交的明确地域，只有位于原批准范围内才可参与对应市场分析。地域归属、自述／观察、独立验证和支付是不同概念。报告和模型上下文保留有限的 user_attested／unknown 及未独立验证标记，不传用户身份／时间审计。仅相关语义缓存失效，普通公开材料的指纹格式保持不变。详见 [地域回填和导出](../benchmark-v07/experiment-region-export-regression-20261004.md)、[下游投影](experiment-market-projection-20261004.md)。

## 实际结果

- 全量默认 src 回归：**1259 passed / 51 skipped**（91 文件通过、12 跳过），30.31 秒。跳过包含需要明确真实调用开关的测试，不计为通过。
- TypeScript `--noEmit`：退出 0。
- Next 15.5.26 生产构建：退出 0，23 个静态页面；保留既有 browser-sidecar 动态 import 和 7 项 ESLint 警告。
- 实验交接独立定向 9/9 通过；它们已经包含在全量结果内，不叠加。最初一个测试失败源于 `beforeEach` 返回 mock 函数被 Vitest 当作清理钩子调用；改为无返回的 block 后正式路径无额外模型调用。该测试问题与真实模型失败分开记录。
- 模块 E 四文件中途定向 40/40，通过的是随后合并进完整回归的本地逻辑；不表示用户已经实施任何真实实验。
- `src/scripts/docs` 781 个候选文本检查未发现本次网关密钥字面值；忽略的环境凭证文件不发布、不打印。

构建子环境清空配置中的凭证，使用本机合成认证地址及独立占位 SQLite URL。构建后 `prisma/backups/build-only-no-business.db` 不存在。没有重新生成共享 Prisma、安装根依赖、迁移正式库、部署或提交／push。

根 package／lock／installed-lock 仍分别为 `073573a7ad1763c2af188bdffcc84fc38e90235b1fef3f7865bba0fb6cca8fc4`、`199c84ee215f407402faf78a44d825ffc935476de33ae5d970537ce48f8f58bf`、`a80c7bab3ddb986922df850726e855658aff21c97d91274f6bd9bc7c6426b796`。已测试安全依赖候选尚未整合到根安装，不能据构建通过声称根安全审计清零。

## 同源码的已知人群标签回归

`quote-audience-probe-20261004-r1` 在 17:10:30.588–17:11:39.616 UTC 自然退出 0。冻结 manifest `fe99f10b9fc0f33526858629c896a6e7796defac80a731d956f22e7e9770980b`。一次实际 HTTP 200，7,505 输入 + 1,193 输出 = 8,698 reported tokens；无传输或结构重试，费用未知。

生产原始输出为文本 passed、audienceFit uncertain、hypothesisFit contextual、effectiveRole context；没有事实支持权限。独立机械核对确认输入和原 phase-one 不变、原始输出与保存结果一致、精确定位、用量闭合。Root 阅读原文后认可该单元符合先验：产品介绍证明其所宣传的提醒能力，不证明目标人群的反复痛点或行为／付费。独立语义复核另记；一个已知回归样本不等于完整研究或泛化正确率。
