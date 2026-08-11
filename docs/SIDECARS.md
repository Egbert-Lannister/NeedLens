# Sidecars：浏览器 + 代理 / 小红书专业爬虫

Need2Code 主进程保持轻量；难站用旁路服务，不把 MediaCrawler 打进 Next.js。

## 1. Browser scrape（G2 / Capterra / Chrome Web Store）

| 项 | 值 |
|----|-----|
| 目录 | `sidecars/browser-scrape` |
| 默认端口 | `8765` |
| 主应用 env | `BROWSER_SIDECAR_URL=http://127.0.0.1:8765` |
| 代理 | `BROWSER_PROXY`（或 `GOOGLE_PLAY_PROXY` / `HTTPS_PROXY`） |

适配器路径：`fetchHtmlSmart` → 普通 `fetch` 被挡或网络失败时 → `POST /fetch`（Playwright）。

```bash
npm run sidecar:install
# 终端 1
set BROWSER_PROXY=http://127.0.0.1:7890   # Windows PowerShell: $env:BROWSER_PROXY=...
npm run sidecar:browser
# 主应用 .env 增加 BROWSER_SIDECAR_URL + BROWSER_PROXY
```

可选：不启 sidecar 时设 `BROWSER_SCRAPE_INPROCESS=1`（需本机已装 playwright）。

本机观察：Chrome Web Store 经 sidecar 可出数；**G2 / Capterra** 在 Clash `127.0.0.1:7890` 下仍常 **403 Cloudflare**（需更高质量代理或手动粘贴）。

## 2. 小红书 sidecar（专业工具旁路）

| 项 | 值 |
|----|-----|
| 目录 | `sidecars/xhs` |
| 默认端口 | `8766` |
| 主应用 env | `XHS_SIDECAR_URL=http://127.0.0.1:8766` |

优先级：

1. **`XHS_EXTRACT_CMD`** → 仓库内 `sidecars/xhs/extract_one.py`（[ReaJason/xhs](https://github.com/ReaJason/xhs) + cookie；可选 `MEDIACRAWLER_ROOT`）
2. 失败则 sidecar 内 **Playwright + `XHS_COOKIE`**（`waitUntil=commit`，可从信息流补 `xsec_token`）
3. 主应用再回退到进程内 HTML（通常失败）

```bash
cd sidecars/xhs
python -m venv .venv
.\.venv\Scripts\pip install -r requirements-extract.txt

# 仓库根 .env 示例：
# XHS_SIDECAR_URL=http://127.0.0.1:8766
# XHS_COOKIE=...   # 浏览器登录后整段 Cookie；不要带首尾引号
# XHS_DIRECT=1     # 推荐：小红书直连（Clash 7890 对本站常超时）
# XHS_EXTRACT_CMD=D:\...\sidecars\xhs\.venv\Scripts\python.exe D:\...\sidecars\xhs\extract_one.py

npm run sidecar:xhs
```

主应用：`POST /extract` `{ "url": "https://www.xiaohongshu.com/explore/...?xsec_token=..." }`。

本机（2026-08-06）：Cookie 修正 + `XHS_DIRECT=1` 后，Playwright 可从信息流笔记抽出正文。

## 3. 知乎官方 OpenAPI（非 sidecar）

优先于 Cookie 爬取。在 [developer.zhihu.com/personal](https://developer.zhihu.com/personal) 创建 Access Secret：

```env
ZHIHU_ACCESS_SECRET=你的密钥
```

文档：[zhihu_search](https://developer.zhihu.com/docs?key=zhihu_search)  
实现：`src/lib/discovery/zhihu-openapi.ts` → `importZhihu` 优先调用。

```bash
node scripts/probe-zhihu-openapi.mjs "需求验证"
```

## 4. 探针

```bash
node scripts/probe-sidecars-live.mjs   # G2/Capterra/CWS + XHS health
node scripts/probe-xhs-once.mjs <noteUrl>
npm run smoke:scraper-matrix           # 实验源矩阵 → docs/artifacts/scraper-matrix-latest.json
```

## 5. 合规与边界

- 仅用户触发的单链导入；不要定时批量爬。
- Cookie / 签名方案短命且有封号风险；专业爬虫放在 sidecar，便于独立升级与隔离。
- 公网试用默认不依赖这些 sidecar。
