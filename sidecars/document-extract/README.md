# Python / FastAPI 文档提取

这是主应用的正式可选处理路径。`WEB_SCRAPE_PROVIDER=python` 启用：

- 手动 Discovery 的通用网页提取，保存 provider=`python`。
- 研究 Agent 的通用公开 HTML 提取，method 带 `:python:document-extract-v1`。

平台原生 API、结构化站点适配器仍走原路径。主应用负责获取 HTML、鉴权和业务落库；本服务只做 HTML → 标题/Markdown，不访问页面 URL、不读取数据库、不持有模型 Key。服务失败显式返回错误，不静默改用 TS。

## 安装与启动

需要 Python 3.11+；仓库根目录下（Windows PowerShell）：

```powershell
python -m venv sidecars/document-extract/.venv
sidecars/document-extract/.venv/Scripts/python -m pip install -r sidecars/document-extract/requirements-test.txt
```

根 `.env` 配置：

```dotenv
WEB_SCRAPE_PROVIDER="python"
DOCUMENT_EXTRACT_URL="http://127.0.0.1:8767"
DOCUMENT_EXTRACT_PORT="8767"
DOCUMENT_EXTRACT_TOKEN="替换为至少24位无空白ASCII随机令牌"
```

可以用 `python -c "import secrets; print(secrets.token_urlsafe(32))"` 生成令牌。它只保存在本地 `.env`，不要提交。

```powershell
npm run sidecar:extract
```

启动器加载根 `.env`，优先使用本目录 `.venv`，否则使用 PATH 中已有 Python。关闭终端中的服务用 Ctrl+C。更改 `.env` 后需要重启主应用及服务。

Python 子进程使用环境变量白名单：仅保留解释器运行所需的系统路径、用户目录、临时目录、语言配置，以及提取服务的 TOKEN/PORT。主应用的模型 Key、数据库地址、加密密钥、浏览器令牌和任意其他变量不会传入。`PYTHONPATH` 等导入路径覆盖也不继承。

## 接口与边界

`GET /health` 和 `POST /extract` 均要求 `Authorization: Bearer <token>`。POST 使用 `application/json`，且只接受 `{"html":"..."}`。返回 `{"protocol":"document-extract-v1","title":"...","content":"..."}`。

- 仅监听 127.0.0.1；客户端仅接受数字 loopback HTTP origin，禁止重定向。
- 请求体最多 4 MB，解码 HTML 最多 2 MB；输出最多 4 MB；深度上限 128、节点上限 100,000。
- 读取请求体限时 10 秒；客户端调用限时 15 秒，并继承研究取消信号。
- 每个服务进程同时处理一个提取请求，忙时返回 503，不建立无界队列。
- CPU 处理在线程中执行；客户端取消不会强杀已开始的解析线程，完成前服务保持忙状态。无后台研究调度。
- 服务保留相对链接；来源 URL 由主应用继续保存。主应用原有内容截断规则仍适用。
- 正文候选和回退标题继承祖先排除状态：template/nav/footer、导航角色、明确导航类以及 hidden/aria-hidden 容器内的后代不能成为正文；正常 head 内的 title/OG 元数据仍可使用。这不是浏览器 CSS 可见性计算。

## 验证

```powershell
python -m unittest discover -s sidecars/document-extract -p test_server.py -v
npx vitest run src/lib/discovery/python-extract.test.ts
```

Python 测试需 requirements-test.txt；Node 集成测试从 PATH 启动临时 Python 服务，测试后关闭，因此运行测试时请激活对应虚拟环境或确保 PATH 的 Python 已安装依赖。固定真实材料经 HTTP 复验；外部网页传输在链路测试中替换为固定响应，不访问外部站点、不调用模型、不写业务数据。

回退：将 `WEB_SCRAPE_PROVIDER` 改为 `builtin` 并重启主应用。停止本服务不会删除任何业务数据。
