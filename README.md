# Need2Code (问需 Code)

[中文阅读](README_zh.md)

**Validate demand before you Vibe Code.**

Need2Code is an AI-powered **multi-signal demand validation workspace** for indie developers, Vibe Coding builders, and product side-hustlers. Turn a product idea into testable hypotheses, surveys, market signals, an evidence board, MVP priorities, a PRD, and copy-paste prompts for Cursor / Claude Code.

## Current Version

**Need2Code v0.4-agent-alpha**

The v0.3-beta multi-signal workflow remains stable. v0.4-agent-alpha adds a bounded,
resumable Validation Agent that automates discovery, extraction, evidence synthesis,
and—after an explicit approval checkpoint—PRD and coding-prompt generation.

Questionnaire validation, manual public-signal import, automated market discovery, URL extraction, GitHub issues, alternative-signal detection, evidence board, and multi-signal PRD / coding prompts are implemented and suitable for **real-case testing and small-scale demos**.

### Supported capabilities

| Category | Capability |
|----------|------------|
| **Questionnaire validation** | AI hypotheses, survey generation, edit & publish |
| **H5 survey collection** | Public link `/s/{publicId}`, mobile-friendly, auto store responses |
| **Public / competitor comments** | Paste import, CSV / Excel import with column mapping preview |
| **AI public pain analysis** | Cluster pains from imported comments; auto-run after URL extract / GitHub import |
| **Market signal discovery** | AI keyword generation + Tavily search + candidate source list |
| **Search demand analysis** | Automatic search-intent / demand-strength analysis from selected sources |
| **URL content extraction** | Firecrawl page body extract → public comment → auto pain analysis |
| **GitHub Issues / Comments** | Import public repo issues & comments as developer feedback signals |
| **Alternative signal detection** | Extract existing workarounds from extracted pages, GitHub, public comments |
| **Evidence board** | Multi-signal cards, AI overall judgment, quality hints per signal type |
| **Multi-signal PRD** | PRD generation informed by survey + public pains + discovery signals |
| **Multi-signal Cursor / Claude Code prompt** | Coding prompt generation from combined evidence |
| **Validation Agent (alpha)** | Bounded orchestration, persistent steps, retry/resume, automatic source selection, Evidence Board approval checkpoint |

Need2Code is **not** a generic form builder. The outcome is a **build / don’t-build decision** and an **executable dev brief**, not just charts or exports.

## Current Validation Status

The validated product baseline is **v0.3-beta stable**. **v0.3-beta validation is complete**
(Case 01 + Case 05); the Validation Agent is an **alpha orchestration layer** on top of
that baseline and is not yet production validated.

| Case | Status | Conclusion |
|------|--------|------------|
| **Case 01: Meta Validation** | Complete | H4 partially validated — Need2Code **4.0** vs Direct AI **1.7** |
| **Case 05: Developer / Maintainer Tool** | Complete | Partially passed — **147 GitHub records** across lazygit + Bruno; multi-repo aggregation fixed |

**Strongest wedge:** GitHub Issues → AI triage → Evidence Board → Roadmap / PRD → `patch_existing` Cursor Prompt

**Next step:** **Limited maintainer alpha** (target 3–5 participants), including
comparison of the manual workflow against the new bounded Validation Agent.

Alpha materials: [Maintainer Alpha Plan](docs/Need2Code_Maintainer_Alpha_Plan.md) · [Session Template](docs/alpha/Maintainer_Alpha_Session_Template.md) · [Outreach](docs/alpha/Maintainer_Alpha_Outreach.md)

Full summary: [Need2Code_v0.3_beta_Validation_Summary.md](docs/Need2Code_v0.3_beta_Validation_Summary.md) · Alpha checklist: [Need2Code_v0.3_beta_Alpha_Readiness_Checklist.md](docs/Need2Code_v0.3_beta_Alpha_Readiness_Checklist.md)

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

**Conclusion (中文):**

> Case 01 元验证显示，Need2Code 在证据引用、风险披露、相关性控制和基于现有代码库的 Cursor Prompt 可执行性方面明显优于直接问 AI。H4 部分成立；速度和外部信号完整性仍需继续验证。

**Conclusion (English):**

> Case 01 meta validation showed that Need2Code’s multi-signal PRD / Cursor Prompt outperformed Direct AI on evidence citation, risk disclosure, relevance control, and patch_existing execution quality. H4 is partially validated; speed and external signal completeness remain open issues.

Full record: [Case_01_Need2Code_Meta_Validation.md](docs/cases/Case_01_Need2Code_Meta_Validation.md)

### Case 05 results (Developer / Maintainer Tool)

| Field | Result |
|-------|--------|
| Repos | `jesseduffield/lazygit` (70 records) + `usebruno/bruno` (77 records) |
| Total | **147 GitHub records across 2 repos** |
| Evidence board | demand_strength: **high** |
| H4 | Need2Code **4.0** vs Direct AI **1.9** |
| Tavily / Firecrawl | Supplemental corroboration; SEO / 403 noise remains |
| Conclusion | **Partially passed** — GitHub-first path validated; real maintainer validation remains open |

Full record: [Case_05_Developer_Maintainer_Tool.md](docs/cases/Case_05_Developer_Maintainer_Tool.md)

**Next recommended step:** **Limited maintainer alpha** — recruit **3–5 maintainers** using [Maintainer Alpha Plan](docs/Need2Code_Maintainer_Alpha_Plan.md) and [Outreach templates](docs/alpha/Maintainer_Alpha_Outreach.md). Productionization assessment only after real maintainer validation.

**Do not start yet:** v0.3-full, v0.4, landing page, payment, production deployment, or WeChat mini program.

## What it does

```text
Idea → Hypotheses → Survey → Responses
  ↓
Market discovery (search / URL / GitHub / alternatives)
  ↓
Evidence board → Analysis → MVP scope → PRD → Coding prompt
```

## Tech stack

- **Framework:** Next.js 15 (App Router)
- **UI:** Tailwind CSS 4
- **Database:** SQLite via Prisma (swap to PostgreSQL / Supabase for production)
- **Auth:** NextAuth.js (email + password)
- **AI:** DeepSeek / OpenAI (optional — mock outputs when no key is set)
- **Discovery:** Tavily, Firecrawl, GitHub REST API
- **Import:** PapaParse (CSV), SheetJS (Excel)

## Quick start

### Prerequisites

- Node.js 18+
- npm

### 1. Install

```bash
npm install
```

### AI provider (DeepSeek)

Set `AI_PROVIDER=deepseek` and `DEEPSEEK_API_KEY` in `.env`. With `AI_PROVIDER=auto`, DeepSeek is used when `DEEPSEEK_API_KEY` is set, otherwise OpenAI, otherwise mock data.

**Never commit API keys.** Keep secrets only in `.env` (gitignored).

### 2. Environment

Copy the example env file and adjust as needed:

```bash
cp .env.example .env
```

| Variable | Description |
|----------|-------------|
| `DATABASE_URL` | Prisma URL, default `file:./dev.db` |
| `NEXTAUTH_URL` | App URL, e.g. `http://localhost:3000` |
| `NEXTAUTH_SECRET` | Random secret (32+ chars) |
| `AI_PROVIDER` | `auto` (default), `deepseek`, `openai`, or `mock` |
| `DEEPSEEK_API_KEY` | DeepSeek API key (OpenAI-compatible) |
| `DEEPSEEK_MODEL` | Default `deepseek-chat` |
| `OPENAI_API_KEY` | Optional OpenAI fallback |
| `OPENAI_MODEL` | Default `gpt-4o-mini` |
| `NEXT_PUBLIC_APP_URL` | Used for H5 survey public links |
| `TAVILY_API_KEY` | Market signal search (v0.3-lite) |
| `FIRECRAWL_API_KEY` | URL content extraction (v0.3-beta) |
| `GITHUB_TOKEN` | GitHub Issues import; optional but recommended for rate limits |

### 3. Database

```bash
npx prisma migrate deploy
# or for local dev without migrations history:
npx prisma db push
```

**Windows note:** If `npx prisma generate` fails with `EPERM` on `query_engine-windows.dll.node`, another process (dev server, Prisma Studio, or a running script) is locking the file. Stop those processes and retry.

### 4. Run

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

### UI language

Use the **EN / 中文** toggle in the top navigation. Your choice is saved in `localStorage` (`n2c_locale`).

### 5. Typical flow (v0.3-beta)

1. **Sign up** at `/signup` → **Create a project**
2. Fill **Overview** (idea, target users, problem statement)
3. **Hypotheses** → generate & edit validation assumptions
4. **Survey** → generate → **Publish H5 link** or import responses
5. **Market discovery** → keywords → Tavily search → search demand analysis → URL extract → GitHub import → alternatives
6. **Public pains** → paste / import comments (optional manual path)
7. **Evidence board** → review signals → **Generate overall judgment**
8. **PRD** → **Prompt** → copy into Cursor / Claude Code

## Project structure

```text
src/
├── app/api/              # REST API routes
├── components/
│   ├── discovery/        # Market signal discovery panel
│   └── signals/          # Public pains, evidence board
├── lib/
│   ├── ai/               # Prompts + AI client
│   └── discovery/        # Tavily, Firecrawl, GitHub providers
prisma/schema.prisma
docs/                     # Version guides, QA, case templates
```

## Documentation

| Document | Purpose |
|----------|---------|
| [Need2Code_v0.3_beta_User_Guide.md](docs/Need2Code_v0.3_beta_User_Guide.md) | End-user guide for v0.3-beta stable |
| [Need2Code_v0.3_beta_QA_Checklist.md](docs/Need2Code_v0.3_beta_QA_Checklist.md) | Manual QA flows |
| [Need2Code_v0.3_beta_Case_Test_Template.md](docs/Need2Code_v0.3_beta_Case_Test_Template.md) | Real-case test record template |
| [Need2Code_v0.3_beta_Demo_Cases.md](docs/Need2Code_v0.3_beta_Demo_Cases.md) | Five preset demo cases to run |
| [Need2Code_v0.3_beta_Validation_Summary.md](docs/Need2Code_v0.3_beta_Validation_Summary.md) | v0.3-beta validation summary (Case 01 + Case 05) |
| [Need2Code_v0.3_beta_Alpha_Readiness_Checklist.md](docs/Need2Code_v0.3_beta_Alpha_Readiness_Checklist.md) | Alpha readiness checklist |
| [Need2Code_Maintainer_Alpha_Plan.md](docs/Need2Code_Maintainer_Alpha_Plan.md) | Limited maintainer alpha plan (3–5 participants) |
| [alpha/Maintainer_Alpha_Session_Template.md](docs/alpha/Maintainer_Alpha_Session_Template.md) | Per-session alpha trial record template |
| [alpha/Maintainer_Alpha_Outreach.md](docs/alpha/Maintainer_Alpha_Outreach.md) | Alpha recruitment outreach (中文 / English) |
| [cases/Case_01_Need2Code_Meta_Validation.md](docs/cases/Case_01_Need2Code_Meta_Validation.md) | Case 01 meta validation + H4 comparison (complete) |
| [cases/Case_05_Developer_Maintainer_Tool.md](docs/cases/Case_05_Developer_Maintainer_Tool.md) | Case 05 developer / maintainer tool validation (complete) |
| [Need2Code_Version_Upgrade_Full_Roadmap.md](docs/Need2Code_Version_Upgrade_Full_Roadmap.md) | Full version roadmap |
| [Need2Code_Validation_Agent_Spec.md](docs/Need2Code_Validation_Agent_Spec.md) | Validation Agent architecture, state machine, budgets, and approval rules |
| [Need2Code_Product_Development_Doc.md](docs/Need2Code_Product_Development_Doc.md) | PRD, data model, API |
| [Need2Code_Product_Guide.md](docs/Need2Code_Product_Guide.md) | Product guide (Chinese) |

## Production notes

- Replace SQLite with **PostgreSQL** for production.
- Set strong `NEXTAUTH_SECRET` and HTTPS `NEXTAUTH_URL`.
- AI and discovery outputs are **decision support only** — verify with real users before building.
- Payment / quotas are **not** implemented.

## Scripts

| Command | Description |
|---------|-------------|
| `npm run dev` | Development server |
| `npm run build` | Production build |
| `npm test` | Run automated regression tests |
| `npm run test:watch` | Run tests in watch mode |
| `npm run lint` | Run ESLint against source files |
| `npm start` | Start production server |
| `npm run db:push` | Sync Prisma schema to DB |
| `npm run db:studio` | Prisma Studio |

## License

See [LICENSE](LICENSE).
