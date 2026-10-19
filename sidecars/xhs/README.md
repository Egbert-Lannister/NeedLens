# Xiaohongshu sidecar（外挂，勿进 Next 主仓）

Need2Code 主应用只通过 HTTP 调这个服务，**不** vendoring [MediaCrawler](https://github.com/NanmiCoder/MediaCrawler)。

## 快速启动（Playwright + Cookie + 代理）

```bash
cd sidecars/xhs
npm install

# 浏览器登录小红书后，从 DevTools 复制整段 Cookie
set XHS_COOKIE=...
set BROWSER_PROXY=http://127.0.0.1:7890
npm start
```

Default port: `8766`

安全更新：只监听 `127.0.0.1`，必须设置至少24字符的 `XHS_SIDECAR_TOKEN`（或共用 `BROWSER_SIDECAR_TOKEN`）。所有请求包含 `Authorization: Bearer <token>`。更推荐新的 `browser-scrape` 独立持久profile手动登录流程，无需复制Cookie。

账户边界：旧服务同样要求本地 `BROWSER_COOKIE_OWNER_ID`，并只接受该 Need2Code 账户的服务端认证上下文。读取根 `.env.local` 后再读 `.env`，已有进程环境优先；与主应用、新浏览器侧车保持相同绑定。只有机器端可以设定绑定，前端请求不能传 Cookie 或覆盖身份。缺 owner、不同 owner 或旧的仅 URL 请求在调用提取器之前返回 403。主应用对未绑定用户只尝试无凭证公开 HTML，不自动使用全局 Cookie／旧侧车。新环境配置不代表 Cookie 有效。

Cookie 仅写入 `.xiaohongshu.com` 域的浏览器 Cookie 容器，不使用全局 `Cookie` 请求头；容器写入失败即失败，避免把登录信息发送给第三方资源。请求及重定向禁止本地网络目标，禁用下载、Service Worker 和 WebSocket。外部提取命令单次最多 90 秒、输出最多 3 MB，超限终止，不作为后台任务继续运行。

只接受指定笔记的完整HTTPS URL；缺少 `xsec_token` 时不会换抓其他推荐笔记。外部命令输出必须包含与请求一致的 `note_id`；未验证身份、登录受限、风控均作为失败记录，不当作成功评论。

### Need2Code `.env`

```env
XHS_SIDECAR_URL=http://127.0.0.1:8766
XHS_COOKIE=   # optional if only sidecar holds the cookie
BROWSER_PROXY=http://127.0.0.1:7890
```

## 接 `XHS_EXTRACT_CMD`（已内置：`extract_one.py`）

仓库内脚本：`sidecars/xhs/extract_one.py`  
协议：stdin `{"url":"..."}` → stdout `{"ok":true,"title":"...","texts":[...]}`

默认用 **ReaJason/xhs**（MediaCrawler 文档也引用的客户端），读 `.env` 里的 `XHS_COOKIE` + `BROWSER_PROXY`。

```bash
cd sidecars/xhs
python -m venv .venv
.\.venv\Scripts\pip install -r requirements-extract.txt

# 仓库根 .env：
# XHS_SIDECAR_URL=http://127.0.0.1:8766
# XHS_COOKIE=浏览器登录后整段 Cookie
# BROWSER_PROXY=http://127.0.0.1:7890
# XHS_EXTRACT_CMD=WORKSPACE\Need2Code\sidecars\xhs\.venv\Scripts\python.exe WORKSPACE\Need2Code\sidecars\xhs\extract_one.py

npm start
```

可选：设 `MEDIACRAWLER_ROOT=D:\path\MediaCrawler`，并在该仓放 `tools/need2code_xhs_one.py`，则会优先走 MediaCrawler。

`XHS_EXTRACT_CMD` 优先于 sidecar 内建 Playwright Cookie 模式。

## API

- `GET /health`
- `POST /extract` `{ "url": "https://www.xiaohongshu.com/explore/...", "userId": "<authenticated-Need2Code-account-id>" }`；身份必须由可信主应用提供且匹配本地绑定，不接受其他字段。

安全回归使用 `scripts/xhs-offline-no-env-v07.cjs` 测试专用 preload 并以净化环境执行 `sidecars/xhs/security.test.mjs`、`owner-policy.test.mjs`、`load-env-isolation.test.mjs`：只启动随机本机端口的合成测试服务，禁止读取真实 `.env*` 和外部网络，不打开浏览器或使用真实登录 Cookie。`scripts/xhs-legacy-owner-v07.config.ts` 单独运行主应用 owner 传播、并发隔离与 Cookie 重定向 mock 测试。
