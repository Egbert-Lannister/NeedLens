# Need2Code (问需 Code)

[中文阅读](README_zh.md)

**Validate demand before you Vibe Code.**

Need2Code is an AI-powered **multi-signal demand validation workspace** for indie developers, Vibe Coding builders, and product side-hustlers. Turn a product idea into testable hypotheses, surveys, market signals, an evidence board, MVP priorities, a PRD, and copy-paste prompts for Cursor / Claude Code.

## Current Version

**Need2Code v0.4-agent-alpha**

The v0.3-beta multi-signal workflow remains stable. v0.4-agent-alpha adds a bounded,
resumable **Validation Agent** that automates discovery, extraction, multi-repo GitHub
import (including demand-based repo search), evidence synthesis, and—after an explicit
approval checkpoint—PRD and coding-prompt generation.

Suitable for **local use**, **public free-trial hosting**, and small demos. Not a fully
unattended “build the product for you” agent yet (coding stays at `patch_existing` Prompt).

### Supported capabilities

| Category | Capability |
|----------|------------|
| **Questionnaire validation** | AI hypotheses, survey generation, edit & publish |
| **H5 survey collection** | Public link `/s/{publicId}`, mobile-friendly, auto store responses |
| **Public / competitor comments** | Paste import, CSV / Excel import with column mapping preview |
| **AI public pain analysis** | Cluster pains from imported comments; auto-run after URL extract / GitHub import |
| **Market signal discovery** | AI keywords + **built-in search** (DuckDuckGo / optional SearXNG) + candidate sources |
| **Search demand analysis** | Automatic search-intent / demand-strength analysis from selected sources |
| **URL content extraction** | **Built-in HTML scrape** (optional Crawl4AI); **site adapters** when URL matches |
| **Site adapters** | SO / PH / App Store / Play / HN / Reddit / X / LinkedIn + low-freq fallbacks (Zhihu, Xiaohongshu, G2, Capterra, Chrome Web Store, Indie Hackers); hard sites can use optional **browser / XHS sidecars** |
| **GitHub Issues / Comments** | Import **1–3** public repos (batch URLs); Agent can also **search GitHub** from demand keywords |
| **Alternative signal detection** | Extract existing workarounds from extracted pages, GitHub, public comments |
| **Evidence board** | Multi-signal cards, AI overall judgment, single- vs multi-repo bias hints |
| **Multi-signal PRD** | PRD generation informed by survey + public pains + discovery signals |
| **Multi-signal Cursor / Claude Code prompt** | `patch_existing` coding prompt from combined evidence |
| **Validation Agent (alpha)** | Bounded orchestration, persistent steps, retry/resume, auto source selection, GitHub repo search, Evidence Board approval checkpoint |
| **Bring your own keys** | Per-user **LLM** key (required) + optional GitHub token in **Settings**; search/scrape are built-in |

### Data sources (ingestion)

| Source | How | Status |
|--------|-----|--------|
| Survey / H5 / CSV·paste comments | Built-in product | ✅ |
| Market search | DuckDuckGo (optional SearXNG) | ✅ default |
| Generic page extract | builtin HTML (optional Crawl4AI) | ✅ default |
| GitHub Issues / repo search | Official REST + Search API | ✅ |
| Stack Overflow | Stack Exchange API (`STACKEXCHANGE_KEY` optional) | ✅ |
| Product Hunt | GraphQL (`PRODUCTHUNT_TOKEN`) | ✅ needs token |
| App Store reviews | iTunes RSS | ✅ |
| Hacker News | Official Firebase API (no key) | ✅ |
| Google Play reviews | `@mradex77/google-play-scraper` + optional `GOOGLE_PLAY_PROXY` | ⚠️ needs Google reachability |
| Indie Hackers | HTML parse | ⚠️ low–medium fallback |
| Zhihu | official OpenAPI `zhihu_search` (`ZHIHU_ACCESS_SECRET`) → answers API / `ZHIHU_COOKIE` | ✅ with Access Secret |
| Chrome Web Store | HTML → optional `BROWSER_SIDECAR_URL` + proxy | ⚠️ medium; browser sidecar helps |
| Xiaohongshu | `XHS_SIDECAR_URL` (Playwright + `XHS_COOKIE` / `XHS_EXTRACT_CMD`) | ⚠️ needs cookie + sidecar; prefer `XHS_DIRECT=1` |
| X / Twitter | syndication / fxtwitter / cookies | ⚠️ high-risk fallback |
| Reddit | public `.json` / pending Data API | ❌ often unreachable locally |
| G2 / Capterra | HTML → browser sidecar + proxy | ❌ Clash often still Cloudflare-blocked |
| LinkedIn | public page / cookies | ❌ experimental, not a default |

**Optional sidecars** (local only; not required for free-trial defaults):

- Browser scrape `sidecars/browser-scrape` → `BROWSER_SIDECAR_URL` (port **8765**) for G2 / Capterra / Chrome Web Store when plain `fetch` fails  
- Xiaohongshu `sidecars/xhs` → `XHS_SIDECAR_URL` (port **8766**) + `XHS_COOKIE`; use note URLs with `xsec_token`  
- Setup: [docs/SIDECARS.md](docs/SIDECARS.md) · `npm run sidecar:install` / `sidecar:browser` / `sidecar:xhs`

Work log + smoke artifacts: [docs/WORKLOG_DATA_SOURCES.md](docs/WORKLOG_DATA_SOURCES.md)

Need2Code is **not** a generic form builder. The outcome is a **build / don’t-build decision** and an **executable dev brief**, not just charts or exports.

## Current product direction

**Public free trial** (not paid alpha first):

1. Deploy a public instance — [DEPLOY_PUBLIC_TRIAL.md](docs/DEPLOY_PUBLIC_TRIAL.md)
2. Users sign up → add **their own LLM key** in Settings → run Discovery / Validation Agent
3. Prefer **2 comparable GitHub repos** (manual batch or Agent auto-search) to reduce single-repo bias

Hosted free-trial servers should **leave** LLM env keys empty (users bring their own). Market search / URL extract use built-in providers; optionally set `SEARXNG_URL` / `CRAWL4AI_URL`.

## Current Validation Status

The validated product baseline is **v0.3-beta stable** (Case 01 + Case 05). The Validation Agent is an **alpha orchestration layer** on top of that baseline.

| Case | Status | Conclusion |
|------|--------|------------|
| **Case 01: Meta Validation** | Complete | H4 partially validated — Need2Code **4.0** vs Direct AI **1.7** |
| **Case 05: Developer / Maintainer Tool** | Complete | Partially passed — **147 GitHub records** across lazygit + Bruno; multi-repo aggregation fixed |

**Strongest wedge:** GitHub Issues → AI triage → Evidence Board → Roadmap / PRD → `patch_existing` Cursor Prompt

Full summary: [Need2Code_v0.3_beta_Validation_Summary.md](docs/Need2Code_v0.3_beta_Validation_Summary.md)

### H4 comparison results (Case 01)

| Dimension | Need2Code | Direct AI |
|-----------|----------:|----------:|
| Evidence citation | 4 | 1 |
| Risk disclosure | 5 | 1 |
| MVP scope control | 3 | 2 |
| Relevance control | 4 | 1 |
| Dev executability | 4 | 2 |
| Hallucination control | 4 | 2 |
| Cursor friendliness | 4 | 3 |
| **Average** | **4.0** | **1.7** |

Full record: [Case_01_Need2Code_Meta_Validation.md](docs/cases/Case_01_Need2Code_Meta_Validation.md)

### Case 05 results (Developer / Maintainer Tool)

| Field | Result |
|-------|--------|
| Repos | `jesseduffield/lazygit` + `usebruno/bruno` |
| Total | **147 GitHub records across 2 repos** |
| Evidence board | demand_strength: **high** |
| H4 | Need2Code **4.0** vs Direct AI **1.9** |
| Conclusion | **Partially passed** — GitHub-first path validated |

Full record: [Case_05_Developer_Maintainer_Tool.md](docs/cases/Case_05_Developer_Maintainer_Tool.md)

## What it does

```text
Idea → Hypotheses → Survey → Responses
  ↓
Market discovery (built-in search / scrape or site adapters / multi-repo GitHub API / alternatives)
  ↓
Evidence board → (optional Validation Agent) → approval → PRD → Coding prompt
```

**Validation Agent (alpha)** — browser-driven step loop (`advance` one stage per call):

```text
Keywords → built-in search → select → extract or SO/PH/store adapters → GitHub API search + import
→ search demand / alternatives → Evidence Board → human approval → PRD → Prompt
```

Closing the tab pauses at the last finished stage; reopen to continue. No background worker yet.

## Tech stack

- **Framework:** Next.js 15 (App Router)
- **UI:** Tailwind CSS 4
- **Database:** SQLite via Prisma (PostgreSQL later if needed)
- **Auth:** NextAuth.js (email + password)
- **AI:** DeepSeek / OpenAI — prefer **per-user Settings**; env vars are optional local fallback
- **Discovery:** DuckDuckGo / SearXNG; builtin / Crawl4AI; site adapters; optional `sidecars/browser-scrape` + `sidecars/xhs`; GitHub REST + Search API
- **Import:** PapaParse (CSV), SheetJS (Excel)
- **Deploy:** Docker + persistent SQLite volume — see [DEPLOY_PUBLIC_TRIAL.md](docs/DEPLOY_PUBLIC_TRIAL.md)

## Quick start

### Prerequisites

- Node.js 18+
- npm

### 1. Install

```bash
npm install
```

### 2. Environment

```bash
cp .env.example .env
```

| Variable | Description |
|----------|-------------|
| `DATABASE_URL` | Prisma URL, default `file:./dev.db` |
| `NEXTAUTH_URL` | App URL, e.g. `http://localhost:3000` |
| `NEXTAUTH_SECRET` | Random secret (32+ chars) |
| `NEXT_PUBLIC_APP_URL` | H5 survey public link prefix |
| `AI_PROVIDER` | `auto` / `deepseek` / `openai` / `mock` (optional server fallback) |
| `DEEPSEEK_*` / `OPENAI_*` | Optional server fallback keys |
| `WEB_SEARCH_PROVIDER` | `auto` (DuckDuckGo; prefers `SEARXNG_URL` when set) |
| `SEARXNG_URL` / `CRAWL4AI_URL` | Optional self-hosted search / scrape |
| `STACKEXCHANGE_KEY` | Optional; higher SO quota — [register](https://stackapps.com/apps/oauth/register) |
| `PRODUCTHUNT_TOKEN` | PH GraphQL developer token — [dashboard](https://api.producthunt.com/v2/oauth/applications) |
| `GITHUB_TOKEN` | Optional; also settable in `/settings` |

For day-to-day use after signup: open **Settings** and paste your LLM key (GitHub token optional). Host may also set SO / PH keys.

**Never commit API keys.**

### 3. Database

```bash
npx prisma db push
```

**Windows note:** If `npx prisma generate` fails with `EPERM` on `query_engine-windows.dll.node`, stop the dev server / Prisma Studio and retry.

### 4. Run

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

### UI language

**EN / 中文** toggle in the header (`localStorage` key `n2c_locale`).

### 5. Typical flow

1. **Sign up** → **Settings** → add your API keys  
2. **Create a project** (idea, users, problem)  
3. Either:
   - **Manual:** Discovery → import **2** GitHub repos → Evidence Board → PRD → Prompt  
   - **Agent:** Validation Agent → leave GitHub blank to auto-search, or paste 2 URLs → approve Evidence Board → PRD / Prompt  
4. Copy the `patch_existing` prompt into Cursor / Claude Code  

## Project structure

```text
src/
├── app/
│   ├── api/              # REST API routes
│   ├── settings/         # BYOK API key settings
│   └── projects/         # Project workspace
├── components/
│   ├── agent/            # Validation Agent panel
│   ├── discovery/        # Market signal discovery
│   └── signals/          # Public pains, evidence board
├── lib/
│   ├── agent/            # Validation Agent orchestrator + policy
│   ├── ai/               # Prompts + AI client
│   ├── discovery/        # Built-in search/scrape + site-adapters/ + GitHub
│   └── user-credentials.ts
prisma/schema.prisma
docker/                   # Public-trial container entrypoint
docs/                     # Specs, cases, deploy guide
```

## Documentation

| Document | Purpose |
|----------|---------|
| [DEPLOY_PUBLIC_TRIAL.md](docs/DEPLOY_PUBLIC_TRIAL.md) | Public free-trial Docker / Railway deploy |
| [Need2Code_Validation_Agent_Spec.md](docs/Need2Code_Validation_Agent_Spec.md) | Validation Agent state machine & budgets |
| [Need2Code_v0.3_beta_User_Guide.md](docs/Need2Code_v0.3_beta_User_Guide.md) | End-user guide (v0.3-beta baseline) |
| [Need2Code_v0.3_beta_Validation_Summary.md](docs/Need2Code_v0.3_beta_Validation_Summary.md) | Case 01 + Case 05 summary |
| [Need2Code_Maintainer_Alpha_Plan.md](docs/Need2Code_Maintainer_Alpha_Plan.md) | Optional later human alpha |
| [Need2Code_Product_Development_Doc.md](docs/Need2Code_Product_Development_Doc.md) | PRD, data model, API |
| [Need2Code_Product_Guide.md](docs/Need2Code_Product_Guide.md) | Product guide (Chinese) |

## Production / free-trial notes

- Free trial: Docker + volume SQLite is enough; migrate to PostgreSQL when scaling.
- Set strong `NEXTAUTH_SECRET` and HTTPS `NEXTAUTH_URL`.
- AI and discovery outputs are **decision support only**.
- Payment / quotas are **not** implemented; users bring their own API keys.
- Agent does **not** execute coding prompts or open PRs yet.

## Scripts

| Command | Description |
|---------|-------------|
| `npm run dev` | Development server |
| `npm run build` | Production build |
| `npm test` | Automated regression tests |
| `npm run test:watch` | Tests in watch mode |
| `npm run lint` | ESLint |
| `npm start` | Production server |
| `npm run db:push` | Sync Prisma schema |
| `npm run db:studio` | Prisma Studio |

## License

See [LICENSE](LICENSE).
