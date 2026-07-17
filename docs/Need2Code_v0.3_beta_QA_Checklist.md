# Need2Code v0.3-beta QA Checklist

Manual QA for v0.3-beta polish: Firecrawl extract, GitHub import, alternative signals, deduplication, auto public pain analysis, and evidence board quality hints.

**Scope:** v0.3-beta only. Do not validate v0.3-full features (Exa, Brave, multi-provider, app stores, interviews, landing pages, billing).

---

## Prerequisites (all flows)

- Local app running (`npm run dev` or production build).
- Valid project with title, idea description, and target users filled in.
- AI provider configured (OpenAI or compatible) for analysis steps.
- User logged in as project owner.

| Env variable | Required for |
|---|---|
| `TAVILY_API_KEY` | Flow 1, 2, 5 |
| `FIRECRAWL_API_KEY` | Flow 2 |
| `GITHUB_TOKEN` (recommended) | Flow 3 |
| AI API key | All analysis / PRD flows |

---

## Flow 1: Pure Tavily search demand

### Preconditions

- `TAVILY_API_KEY` configured.
- Project has a clear product idea (e.g. "AI note-taking for researchers").

### Steps

1. Open project workspace → **Market signal discovery** tab.
2. Add 2–3 keywords related to the idea.
3. Click search → wait for candidate sources.
4. Select at least one source.
5. Click **Generate search demand analysis**.
6. Open **Evidence board** tab.

### Expected results

- Search returns candidate URLs with titles/snippets.
- Analysis saves without error; success toast appears.
- Evidence board shows **Search demand** signal with summary and quality hint (early market clue, not payment proof).
- Main evidence / risks sections may populate after AI summary (optional).

### Common failures

| Symptom | Likely cause |
|---|---|
| "TAVILY_API_KEY is not configured" | Missing env var |
| No sources returned | Keywords too narrow; try broader terms |
| Analysis failed | AI quota / key / network |
| Empty evidence board signal | Analysis not saved; re-run analyze step |

---

## Flow 2: Tavily + Firecrawl URL extract (with auto pain analysis)

### Preconditions

- `TAVILY_API_KEY` and `FIRECRAWL_API_KEY` configured.
- Flow 1 completed OR manually added discovered sources.

### Steps

1. In **Market signal discovery**, ensure at least one URL source is selected.
2. Click **Extract selected URLs**.
3. Wait for completion message (extracted / skipped / failed counts + analysis status).
4. **Do not** open Public pains tab.
5. Open **Evidence board** tab.
6. Re-run extract on the **same** selected URLs once more.

### Expected results

- First extract: message shows extracted count, analysis success (or failure warning with manual fallback hint).
- Evidence board shows **Extracted URL content** signal with public comment analysis summary.
- Quality hint visible: marketing vs user feedback disclaimer.
- Second extract: `skipped` count increases; no duplicate flood of identical comments.
- If analysis failed on first run, extract still succeeds; user can analyze manually in Public pains.

### Common failures

| Symptom | Likely cause |
|---|---|
| FIRECRAWL_NOT_CONFIGURED | Missing `FIRECRAWL_API_KEY` |
| Extract OK, no evidence board signal | Auto analysis failed — check warning; run manual analysis |
| All skipped on re-extract | Expected dedup behavior |
| Firecrawl 502 | Target URL blocked, timeout, or Firecrawl outage |

---

## Flow 3: GitHub Issues import

### Preconditions

- Public GitHub repo with open issues (e.g. a popular OSS tool).
- `GITHUB_TOKEN` recommended to avoid rate limits.

### Steps

1. In **Market signal discovery** → GitHub section, paste repo URL (`https://github.com/org/repo`).
2. Click **Import GitHub Issues**.
3. Note imported / skipped counts in success message.
4. Import the **same repo URL** again without changes.
5. Open **Evidence board**.

### Expected results

- First import: new comments added; auto public pain analysis runs.
- Evidence board shows **GitHub issues** signal with quality hint (developer feedback caveat).
- Second import: `skipped` ≈ total fetched items; `comments_imported` ≈ 0; no duplicate EvidenceSource for same repo.
- Same `source_id` reused on second import.

### Common failures

| Symptom | Likely cause |
|---|---|
| INVALID_GITHUB_URL | Malformed URL |
| GITHUB_RATE_LIMIT | No token or too many requests |
| No issues found | Empty repo or only PRs |
| Import OK, analysis failed | AI error — manual analysis in Public pains |

---

## Flow 4: Alternative signal extraction

### Preconditions

- At least one of: extracted URL content, GitHub issues, or public comments with workaround mentions.
- Content mentioning spreadsheets, manual processes, competitor tools, or "workaround" helps.

### Steps

1. Complete Flow 2 and/or Flow 3 (or import public comments manually).
2. In **Market signal discovery** → **Alternative signals**, click **Extract alternatives**.
3. Open **Evidence board**.

### Expected results

- Success toast: alternatives saved to evidence board.
- Panel shows extracted workaround list (if AI finds any).
- Evidence board **Alternative signals** card with quality hint (strong evidence, verify payment intent).

### Common failures

| Symptom | Likely cause |
|---|---|
| No alternatives | Source text lacks workaround language |
| alternativesFailed | AI error or no source text |
| Low signal strength | Few or weak mentions in sources |

---

## Flow 5: Multi-signal PRD / Cursor Prompt generation

### Preconditions

- At least two signal types present on evidence board (e.g. search demand + extracted content, or GitHub + alternatives).
- Project basics complete.

### Steps

1. Confirm evidence board shows multiple signal cards.
2. Open **PRD** or **Cursor Prompt** tab (whichever exists in workspace).
3. Generate PRD and/or Cursor prompt.
4. Inspect generated content for references to search demand, extracted pages, GitHub feedback, or alternatives.

### Expected results

- Generation succeeds without error.
- Output reflects multiple evidence sources (not survey-only).
- Risks / disclaimers acknowledge preliminary nature of search or marketing content where relevant.

### Common failures

| Symptom | Likely cause |
|---|---|
| Generic PRD ignoring signals | Evidence board empty or only survey |
| Generation failed | AI quota / missing project fields |
| Stale content | Regenerate after adding new signals |

---

## Regression checks (v0.3-beta polish)

- [ ] Extract API returns `{ extracted, skipped, failed, analysis }`.
- [ ] GitHub API returns `{ comments_imported, skipped, analysis }`.
- [ ] Evidence board i18n quality hints render in EN and ZH.
- [ ] `npx.cmd prisma generate` succeeds.
- [ ] `npx.cmd next build` succeeds.
- [ ] No new Prisma migration required for dedup (application-level only).

---

## Quick smoke command

```powershell
cd WORKSPACE\Need2Code
npx.cmd prisma generate
npx.cmd next build
```

Build must pass before marking v0.3-beta polish complete.
