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
- `POST /extract` `{ "url": "https://www.xiaohongshu.com/explore/..." }`
