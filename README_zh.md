# NeedLens

[English](README.md) · **简体中文**　|　[在线体验](https://need2code.egbert-lannister.com/) · [项目文章](https://egbert-lannister.com/techblog/projects/needlens-an-evidence-driven-autonomous-research-ag/) · [快速开始](#快速开始)

**NeedLens 是一个帮助产品团队验证需求的研究智能体。** 给它一个产品问题，选好允许使用的资料，它会回到原文核对判断，主动寻找反例，并指出哪些假设还需要做实验才能验证。

<p align="center">
  <a href="https://need2code.egbert-lannister.com/"><img src="docs/images/needlens/needlens-particles.gif" alt="NeedLens 开发前的需求研究与验证，点击在线体验" width="760"></a>
</p>

## 读者会为「每周回顾」付费吗？

一款阅读应用打算每周从收藏夹里精选三篇文章。看着越积越多的未读收藏，团队很容易想到做个提醒。可如果有人收藏文章只是为了以后查资料呢？

在[「稍后读」案例](benchmarks/research-pilot-v1/questions.json#L82-L85)中，三条线索让智能体逐步改变了调查方向。

| 读者的反馈 | 接下来要查什么 |
| --- | --- |
| 有些文章存着是为了日后查阅。 | 哪些文章是读者原本就打算读完的？ |
| 已经用日历提醒自己阅读。 | 收到提醒后，还有什么让读者迟迟没有开始？ |
| 打开收藏夹，却挑不出第一篇。 | 缩小选择范围，能让读者更快开始阅读吗？ |

<p align="center">
  <a href="https://egbert-lannister.com/techblog/projects/needlens-an-evidence-driven-autonomous-research-ag/"><img src="docs/images/needlens/research-canvas.gif" width="460" alt="研究画布动图，展示智能体寻找反例、调查已有提醒方式，最后暂停并请求阅读记录的过程"></a>
</p>

**先做一次小范围对照实验。** 两组读者在同一时间收到提醒，其中一组额外收到三篇精选。连续几周记录他们花了多久才开始读、之后是否还会回来。至于愿不愿意付费，还要给出具体价格，观察实际购买选择。

这个示例和本页配图来自项目文章 [*NeedLens: An Evidence-Driven Autonomous Research Agent for Product Discovery*](https://egbert-lannister.com/techblog/projects/needlens-an-evidence-driven-autonomous-research-ag/)。

## 第一次研究

1. **明确要做的决定。** 创建项目，粘贴用户反馈或导入评论表格，点击「配置并开始研究」。
2. **划定资料范围。** 勾选「仅用项目材料」可禁止外部检索。需要外查时，选择允许使用的来源，检查查询词和任务清单后再批准计划。
3. **回到原文核对。** 从研究画布打开一条发现，对照引用的原文。发现理解有误时，可以纠正解读，也可以补充材料。
4. **决定下一步。** 查看报告中已有证据和未解决的问题。确认结论后，可以设计验证实验、生成产品需求文档（PRD）或开发提示词。

「仅用项目材料」仍会调用已配置的模型。处理敏感材料前，请确认模型服务商的数据处理方式和计费规则。

## 快速开始

需要 **Python 3.12** 和 [uv](https://docs.astral.sh/uv/getting-started/installation/)。Linux 还需要系统 ICU 库（`libicu`）。

```sh
git clone https://github.com/Egbert-Lannister/NeedLens.git
cd NeedLens
uv sync --frozen
```

首次安装时，把 [`.env.example`](.env.example) 复制为 `.env.python`。运行以下命令生成两个独立的随机值。

```sh
uv run python -c "import secrets; print(secrets.token_hex(32)); print(secrets.token_hex(32))"
```

在 `.env.python` 中，将第一行填入 `NEED2CODE_SECRET_KEY`，第二行填入 `CREDENTIALS_ENCRYPTION_KEY`。请妥善保管配置文件，升级时保留原密钥。如需全站共用模型，可在该文件中填写 OpenAI、DeepSeek 或自定义模型服务的参数。也可以在登录后通过「设置」配置个人模型。

```sh
uv run --env-file .env.python need2code init-db
uv run --env-file .env.python need2code check
uv run --env-file .env.python need2code collect-static
uv run --env-file .env.python need2code serve
```

打开[本地应用](http://127.0.0.1:8000/)并注册账号。前台研究只在页面可见时发起新步骤。若要在关页后继续研究，请选择后台执行，并在项目目录另开一个终端启动 worker。

```sh
uv run --env-file .env.python python manage.py run_agent_worker
```

## 研究如何运行

Uvicorn 托管 Django 应用，网页与后台 worker 共用研究引擎和 SQLite 数据库。画布从数据库读取已保存的进度，重新打开页面就能查看上次的研究记录。

<p align="center">
  <img src="docs/images/needlens/needlens-architecture.png" width="620" alt="网页和后台 worker 通过同一研究引擎读写 SQLite，研究画布读取已保存的进度">
</p>

- [研究引擎](need2code/research/) 选择后续问题、核对引文并记录反证。
- [智能体运行时](need2code/harness/) 在调用工具前检查权限与预算。
- [任务管理](need2code/agent_runs/) 负责任务调度和进度查询。若一次模型调用的结果未知，重试前需要用户确认。

## 测试与文档

运行 `uv run pytest` 即可执行默认测试。测试使用本地样例，无需付费模型账号。要复现 [GitHub Actions 验收](https://github.com/Egbert-Lannister/NeedLens/actions/workflows/python-acceptance.yml)，请先安装 Chromium，每次验收都指定尚不存在的输出目录。

```sh
uv run playwright install --with-deps chromium
uv run need2code verify-local --browser --output-dir data/ci-acceptance
uv run need2code verify-wheel --browser --output-dir data/wheel-acceptance
```

[公开研究资料](docs/Public_Research.md) · [智能体架构](docs/Agent_Architecture.md) · [使用与维护指南](docs/Guide_zh.md) · [文档导航](docs/README.md) · [MIT 许可证](LICENSE)
