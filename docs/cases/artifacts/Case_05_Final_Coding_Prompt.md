# Cursor — Development Prompt

development_mode: patch_existing
This is an existing codebase. Do NOT rebuild the app.

## Existing file tree (authoritative — do not invent paths)

src/app/
  page.tsx                          # landing
  layout.tsx
  login/page.tsx
  signup/page.tsx
  dashboard/page.tsx
  projects/new/page.tsx
  projects/[projectId]/page.tsx
  s/[publicId]/page.tsx             # H5 survey
  s/[publicId]/thanks/page.tsx
  api/auth/[...nextauth]/route.ts
  api/auth/signup/route.ts
  api/projects/route.ts
  api/projects/[projectId]/route.ts
  api/projects/[projectId]/evidence-board/route.ts
  api/projects/[projectId]/evidence-board/summarize/route.ts
  api/projects/[projectId]/discovery/route.ts
  api/projects/[projectId]/discovery/extract/route.ts
  api/projects/[projectId]/discovery/github/route.ts
  api/projects/[projectId]/discovery/extract-alternatives/route.ts
  api/projects/[projectId]/discovery/search/route.ts
  api/projects/[projectId]/discovery/analyze-search-demand/route.ts
  api/projects/[projectId]/discovery/generate-keywords/route.ts
  api/projects/[projectId]/discovery/sources/route.ts
  api/projects/[projectId]/discovery/sources/[sourceId]/route.ts
  api/projects/[projectId]/discovery/queries/[queryId]/route.ts
  api/projects/[projectId]/public-signals/route.ts
  api/projects/[projectId]/public-signals/analyze/route.ts
  api/ai/generate-prd/route.ts
  api/ai/generate-coding-prompt/route.ts
  api/ai/analyze-responses/route.ts
  api/ai/generate-hypotheses/route.ts
  api/ai/generate-survey/route.ts
src/components/
  project-workspace.tsx             # main workspace tabs
  discovery/MarketSignalDiscoveryPanel.tsx
  signals/EvidenceBoardPanel.tsx
  signals/PublicSignalPanel.tsx
  site-header.tsx
  locale-provider.tsx
src/lib/
  ai/prompts.ts
  ai/client.ts
  ai/codebase-context.ts
  discovery/url-extractor.ts
  discovery/github-provider.ts
  discovery/alternative-extractor.ts
  signals/context.ts
  signals/relevance.ts
  signals/prd-inputs.ts
  signals/public-analysis.ts
  db.ts
  auth-options.ts
prisma/schema.prisma

## Goal of this iteration

Extend the existing Need2Code GitHub import and evidence board to support **multi-repo GitHub evidence aggregation** and **cross-repo pattern analysis**. This is the first incremental step toward the Developer Maintainer Tool — no new tabs, no new auth, no new Prisma models yet. The focus is on modifying the existing single-repo GitHub import to accept multiple repos, tagging records with their source repo, and surfacing cross-repo patterns in the existing evidence board and discovery panels.

### Why these MVP features?

The evidence board summary shows **147 GitHub records across 2 repos** (lazygit: 70, bruno: 77) with **3 cross-repo common patterns** (feature request clustering, workflow friction/performance pain, switching/competitor comparison). Alternative signals confirm maintainers manually triage issues using labels, scripts, and copy-paste — indicating real pain that an AI-powered aggregation tool can address. This iteration directly tackles the core problem: **information overload from GitHub issues across multiple repos**.

### 1. Existing files to inspect

Before making any changes, read these files to understand the current single-repo architecture:

- `src/app/api/projects/[projectId]/discovery/github/route.ts` — current single-repo GitHub import API
- `src/lib/discovery/github-provider.ts` — GitHub data fetching logic
- `src/components/signals/EvidenceBoardPanel.tsx` — evidence board UI
- `src/components/discovery/MarketSignalDiscoveryPanel.tsx` — discovery panel UI
- `src/lib/signals/context.ts` — signal context/types
- `src/lib/signals/relevance.ts` — relevance classification
- `src/lib/signals/prd-inputs.ts` — PRD input generation
- `prisma/schema.prisma` — current EvidenceRecord model
- `src/lib/db.ts` — database client

### 2. Files to modify

1. **`src/lib/signals/context.ts`** — Add `repoName` and `repoUrl` fields to the signal/evidence record type
2. **`src/lib/signals/relevance.ts`** — Add cross-repo pattern detection logic (identify themes present in ≥2 repos)
3. **`src/lib/discovery/github-provider.ts`** — Modify to accept multiple repo URLs, import from each, tag records with source repo
4. **`src/app/api/projects/[projectId]/discovery/github/route.ts`** — Accept array of repo URLs instead of single URL
5. **`src/components/signals/EvidenceBoardPanel.tsx`** — Add repo filter dropdown, show source repo badge on each record
6. **`src/components/discovery/MarketSignalDiscoveryPanel.tsx`** — Add cross-repo pattern section showing patterns detected across repos

### 3. APIs to add/change

**Modify existing API:**
- `src/app/api/projects/[projectId]/discovery/github/route.ts` — Change POST body from `{ repoUrl: string }` to `{ repoUrls: string[] }`. Import from each repo sequentially, return aggregated results with per-repo breakdown.

**No new API routes needed for this iteration.** The existing discovery, evidence board, and PRD generation APIs will work with the enhanced data.

### 4. Acceptance criteria

| ID | Criterion | Verification |
|---|---|---|
| AC-1 | User can enter multiple GitHub repo URLs (comma-separated or array) in the GitHub import UI | Manual test with lazygit + bruno URLs |
| AC-2 | Each imported record shows its source repo name and URL | Evidence board view shows repo badge |
| AC-3 | Total count displayed as "N records across M repos" | Evidence board header updated |
| AC-4 | Cross-repo patterns detected and displayed in discovery panel | Pattern view shows ≥2 patterns (e.g., "feature request clustering" appears in both repos) |
| AC-5 | User can filter evidence board by repo | Filter dropdown works, shows only records from selected repo |
| AC-6 | Existing single-repo import still works (backward compatible) | Import lazygit alone — works as before |
| AC-7 | Import progress shown per repo (e.g., "lazygit: 70 records, bruno: 77 records") | Progress bar or status text per repo |

### 5. Regression checks

- **v0.1 questionnaire/H5 flow**: `src/app/s/[publicId]/page.tsx` and `src/app/api/projects/[projectId]/public-signals/route.ts` must still work unchanged
- **v0.2 public signals/evidence board**: `src/app/api/projects/[projectId]/evidence-board/route.ts` and `src/components/signals/EvidenceBoardPanel.tsx` must still display single-repo data correctly
- **v0.3 discovery**: `src/app/api/projects/[projectId]/discovery/search/route.ts`, `src/app/api/projects/[projectId]/discovery/extract/route.ts`, `src/app/api/projects/[projectId]/discovery/extract-alternatives/route.ts` must still work
- **PRD/prompt generation**: `src/app/api/ai/generate-prd/route.ts` and `src/app/api/ai/generate-coding-prompt/route.ts` must still accept existing evidence board data
- **Authentication**: `src/app/api/auth/[...nextauth]/route.ts` and `src/lib/auth-options.ts` unchanged

## Do-not-build / do-not-refactor

- **No new Prisma models** — this iteration uses existing `EvidenceRecord` model with added `repoName`/`repoUrl` fields (add as optional fields to existing model, not new tables)
- **No new OAuth or auth system** — reuse existing NextAuth
- **No new tabs or pages** — modify existing evidence board and discovery panels only
- **No Puppeteer, Playwright, Selenium, or web scraping** — use GitHub API only
- **No web crawling, login bypass, captcha solving, or anti-bot evasion**
- **No unrelated new dependencies** — use existing axios/fetch for GitHub API calls
- **No greenfield Maintainer Tab** — this is an incremental modification of existing components
- **No teams/collaboration features** — out of scope for MVP
- **No recurring monitoring/webhooks** — future iteration
- **No Linear/Jira integration** — future iteration
- **No repo-specific UI fixes** (lazygit keybindings, Bruno multipart) — these are adjacent signals, not core MVP
- **No single-bug reports** (Windows antivirus, CLI dependency) — weak reference noise
- **No search demand features** (SEO, landing pages) — marketing, not product
- **Do not rebuild the app** — patch existing files only
