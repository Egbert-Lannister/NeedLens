# Need2Code (问需 Code)

[中文阅读](README_zh.md)

**Validate demand before you Vibe Code.**

Need2Code is an AI-powered demand validation workspace for indie developers, Vibe Coding builders, and product side-hustlers. Turn a product idea into testable hypotheses, research surveys, structured analysis, MVP priorities, a PRD, and copy-paste prompts for Cursor / Claude Code.

This repository implements **MVP v0.1** as described in `Need2Code_Product_Development_Doc.md` and `Need2Code_Product_Guide.md`.

## What it does

```text
Idea → Hypotheses → Survey → Responses → Analysis → MVP scope → PRD → Coding prompt
```

| Stage | Capability |
|--------|------------|
| Web MVP | Auth, projects, AI hypotheses & survey, edit/save, CSV/XLSX import, analysis, PRD, coding prompts |
| H5 survey | Publish public link `/s/{publicId}`, mobile-friendly form, auto-collect responses, light duplicate protection |

Need2Code is **not** a generic form builder. The outcome is a **build / don’t-build decision** and an **executable dev brief**, not just charts or exports.

## Tech stack

- **Framework:** Next.js 15 (App Router)
- **UI:** Tailwind CSS 4
- **Database:** SQLite via Prisma (swap to PostgreSQL / Supabase for production)
- **Auth:** NextAuth.js (email + password)
- **AI:** OpenAI API (optional — mock outputs when no key is set)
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

### 3. Database

```bash
npx prisma db push
```

### 4. Run

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

### UI language

Use the **EN / 中文** toggle in the top navigation to switch the interface. Your choice is saved in `localStorage` (`n2c_locale`). Chinese browsers default to Chinese on first visit.

### 5. Typical flow

1. **Sign up** at `/signup`
2. **Create a project** at `/projects/new`
3. Open the project workspace tabs:
   - **Hypotheses** → Generate & edit validation assumptions
   - **Survey** → Generate questions → **Publish H5 link** or copy/export
   - **Responses** → Upload CSV/XLSX or collect via H5
   - **Analysis** → AI research report + MVP priorities
   - **PRD** → Markdown product requirements
   - **Prompt** → Cursor / Claude Code development prompt

## Project structure

```text
src/
├── app/
│   ├── api/          # REST API routes
│   ├── dashboard/    # Project list
│   ├── projects/     # New project + workspace
│   ├── s/[publicId]/ # H5 public survey + thanks page
│   ├── login|signup/
│   └── page.tsx      # Landing
├── components/       # UI (project workspace, header)
└── lib/
    ├── ai/           # Prompts + OpenAI client (with mock fallback)
    ├── db.ts         # Prisma client
    └── auth*.ts      # NextAuth config
prisma/schema.prisma  # Data model
```

## API overview

| Method | Path | Purpose |
|--------|------|---------|
| POST | `/api/auth/signup` | Register |
| GET/POST | `/api/projects` | List / create projects |
| GET/PATCH/DELETE | `/api/projects/:id` | Project CRUD |
| POST | `/api/ai/generate-hypotheses` | AI hypotheses |
| POST | `/api/ai/generate-survey` | AI survey |
| POST | `/api/ai/analyze-responses` | Analysis + MVP features |
| POST | `/api/ai/generate-prd` | PRD |
| POST | `/api/ai/generate-coding-prompt` | Cursor / Claude prompt |
| PUT | `/api/hypotheses` | Save edited hypotheses |
| PATCH | `/api/surveys/:id` | Update survey questions |
| POST | `/api/surveys/:id/publish` | Publish H5 link |
| POST | `/api/surveys/:id/close` | Close survey |
| GET | `/api/public/surveys/:publicId` | Public survey (no auth) |
| POST | `/api/public/surveys/:publicId/responses` | Submit response |
| POST | `/api/imports/responses` | Upload CSV/XLSX |
| POST | `/api/imports/:id/confirm` | Confirm import |

## H5 survey

After publishing from the **Survey** tab, share:

```text
{NEXT_PUBLIC_APP_URL}/s/{publicId}
```

- Mobile-responsive layout
- Question types: single/multiple choice, text, rating, number
- `localStorage` duplicate guard + short IP+UA throttle
- Closed surveys show an end message

## Production notes

- Replace SQLite with **PostgreSQL** (e.g. Supabase) by changing `provider` in `prisma/schema.prisma` and `DATABASE_URL`.
- Set strong `NEXTAUTH_SECRET` and HTTPS `NEXTAUTH_URL`.
- AI outputs are **decision support only** — especially with small samples.
- Payment / quotas from the product doc are **not** implemented in this MVP.

## Scripts

| Command | Description |
|---------|-------------|
| `npm run dev` | Development server |
| `npm run build` | Production build |
| `npm start` | Start production server |
| `npm run db:push` | Sync Prisma schema to DB |
| `npm run db:studio` | Prisma Studio |

## Documentation

- `Need2Code_Product_Development_Doc.md` — PRD, data model, API, prompts, milestones
- `Need2Code_Product_Guide.md` — User-facing product guide (Chinese)

## License

See [LICENSE](LICENSE).
