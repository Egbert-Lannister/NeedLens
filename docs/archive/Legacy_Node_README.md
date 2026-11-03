# Need2Code (问需 Code)

> Archived Node-version guide. Use the [current project README](../../README.md) for the Python application.

[中文阅读](Legacy_Node_README_zh.md)

**Validate demand before you Vibe Code.**

Need2Code is a local research workspace for product ideas and concrete demand questions. It combines public sources, user-provided materials and surveys into traceable conclusions, validation actions, and optional PRDs / coding prompts.

## Current version

**`0.7.0-alpha.0` — traceable research, corrections, validation experiments and scoped memory.**

This release implements the six-module upgrade on the fixed `1008d3a` v0.6 baseline. Implementation, fixture regression, live source checks and human semantic acceptance are separate evidence levels; **the release is not an all-source or completed real-outcome acceptance claim**. See the [v0.7 implementation and acceptance record](Need2Code_v0.7_Implementation_Record.md) for verified checks and outstanding user/credential-dependent work.

```text
Idea or question → clarification → editable plan → your approval
→ multi-source research → evaluate evidence gaps → targeted follow-up research ↺
→ report and frozen evidence snapshot → your approval → chosen artifacts
```

The new engine uses **LangGraph.js** for execution and **Prisma / SQLite as its single durable checkpoint**. It reuses existing model settings and collection services. There is no separate LangGraph checkpoint store, LangSmith service, Worker, Redis or research scheduler.

New v3 runs now use `bound-statements-v1`: bind each factual statement to its original evidence, independently review it, then derive the report and development handoff from those reviewed objects. Historical unmarked runs retain their original path. See the [system-remediation acceptance ledger](research-validation-v07/system-remediation-20261015.md) for the preserved failures, engineering checks and ongoing real-case validation; this is not a release-wide acceptance claim.

Research defaults to separate Chinese- and English-language investigation; explicit user scope takes priority. Language is not assumed to establish geography. Research has no fixed whole-run cost, time or round cap, but each call has bounded execution and retries. The Agent stops when questions are answered, useful collection is exhausted, two rounds add no useful evidence, or only first-hand materials can close the remaining gaps.

Closing or hiding the page stops new advance requests; an already running request may finish and persist. Reopen to continue. Legacy cron does not advance new runs. The Agent does not execute generated code, send outreach, publish questionnaires, or decide your investment for you.

## Capabilities

| Area | Available workflow |
|---|---|
| Research Agent | Clarification, editable/versioned plan, gap-directed collection, evidence evaluation, two approval checkpoints |
| Research controls | Pause, continue, cancel, failed-task retry, persisted progress and revision history |
| Research artifacts | Report and validation actions by default; MVP materials when sufficiently supported; explicit **unvalidated experiment** PRD / prompt when chosen |
| Evidence | Source URLs/IDs, original excerpts, content type, collection time/method, language/market, duplicates, support and counterevidence |
| Surveys — manual workflow retained | AI hypotheses, survey generation, editing/publishing, mobile `/s/{publicId}` forms and saved responses |
| Manual material import | Paste comments, CSV / Excel with column mapping; imported evidence and survey results can inform research |
| Manual Discovery | AI keywords, built-in web search, URL extraction, site adapters, search-demand and alternatives analysis |
| GitHub manual import | Public repository Issues/comments; batch repository input and deduplication retained |
| Evidence Board / documents | Existing multi-signal board, bias warnings, manual PRD and coding-prompt generation retained |
| Bring your own keys | User LLM / optional GitHub key in Settings; optional source keys and local-browser sessions |
| v3 research depth | Gap-linked challenge tasks, paged collection checkpoints, immutable content versions and claim-level information gain |
| Corrections and experiments | Traceable conclusion cards, draft corrections followed by a new revision, editable experiment cards and self-reported/observed results |
| Scoped research memory | Explicit project groups, per-item private sharing, authorization-first Chinese/English FTS retrieval, inspect/edit/revoke preferences and deletion impact preview |

Evidence sufficiency and opportunity judgment are separate. A blocked source or empty result is not a “do not build” verdict. Product descriptions and search snippets are not customer reviews; public statements alone do not prove willingness to pay. Existing Worth Score is not the new engine's sole stopping or document-generation rule.

## Source coverage: capability is not verified access

The catalog includes 27 connectors, including generic web. The Agent chooses relevant sources rather than forcing every study through GitHub or every platform.

| Group | Collection paths and limits |
|---|---|
| GitHub, Stack Exchange, Hacker News | Native/API discovery and bounded discussion extraction; HN discovery uses Algolia |
| App Store, Google Play, Product Hunt | Store/API or existing structured adapters; access, storefront and credentials matter; descriptions remain separate from reviews |
| YouTube | Data API search, video description and bounded comments; requires `YOUTUBE_API_KEY`; no transcript claim |
| V2EX, public Discourse, RSS/Atom | Topic APIs, supplied public forum/feed URLs; RSS entries are articles, not comments |
| Zhihu | Official search when configured, otherwise site-restricted search; exact-URL extraction is verified separately |
| Xiaohongshu, Bilibili, Weibo, Douban, Tieba | Site discovery and reachable public text / optional isolated local-browser session; no promised structured replies |
| Juejin, CSDN, public WeChat articles | Site discovery and publicly accessible article text; no paywall bypass |
| Reddit, X, LinkedIn, Indie Hackers | Restricted public access paths; login is not API permission; Reddit Data API eligibility is separate |
| G2, Capterra, Chrome Web Store | Public HTML / optional browser fallback; v2 does not claim page descriptions are verified reviews |
| Generic web / supplied links | Competitor sites, pricing, help centers and communities; retained provenance and completeness |

Discovery, detail, replies and credentials/readiness are reported independently. `needs_configuration`, `needs_login`, `access_denied`, `rate_limited`, `blocked`, `partial`, `empty` and failure are preserved. A connector's presence or a successful discovery call does not certify full platform access.

Live observations: [source-probes](source-probes/). Reports are dated, reproducible observations, not an all-platform pass. Some providers remain key-, login-, permission- or network-dependent. The new run never substitutes mock model research for missing configuration.

Optional local sidecars use loopback-only HTTP and a bearer token, with isolated per-user/per-source browser profiles for manual login. See [SIDECARS.md](SIDECARS.md). They serve requests on demand, not background research jobs.

## Quick start (local)

Use Node.js **20.18.1+** (Node 22 recommended) and npm.

```bash
npm install
```

Copy `.env.example` to `.env` (PowerShell: `Copy-Item .env.example .env`) and set a strong `NEXTAUTH_SECRET`. Never commit keys, cookies, browser profiles or local databases.

```bash
node scripts/migrate-research.mjs
npx prisma generate
npm run dev
```

Open [http://localhost:3000](http://localhost:3000), register a local account and configure a real model in **Settings**. The new engine refuses mock output. Existing compatible model settings are retained.

For an existing database, stop the dev server / Prisma Studio before migration. The script backs up SQLite into `prisma/backups/`, reconciles only fully verified historical schema entries, then applies incremental migrations. It also handles a fresh database. Do not replace this upgrade with `prisma db push` or reset your database. Windows `query_engine-windows.dll.node` EPERM usually requires stopping a process holding Prisma's engine before retrying generation.

### Main configuration

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | SQLite URL, default `file:./dev.db` |
| `NEXTAUTH_URL` / `NEXTAUTH_SECRET` | Local app address and authentication secret |
| `CREDENTIALS_ENCRYPTION_KEY` | Encrypt stored user BYOK secrets; keep stable and backed up securely |
| `AI_PROVIDER`, `DEEPSEEK_*`, `OPENAI_*` | Optional local fallback; user model settings remain preferred |
| `WEB_SEARCH_PROVIDER` | `auto`, `duckduckgo`, `searxng`, or `tavily` |
| `SEARXNG_URL` / `TAVILY_API_KEY` | Optional alternate search backend; choose the corresponding provider |
| `WEB_SCRAPE_PROVIDER`, `CRAWL4AI_URL`, `FIRECRAWL_API_KEY` | Existing manual discovery scrape configuration |
| `GITHUB_TOKEN`, `STACKEXCHANGE_KEY`, `PRODUCTHUNT_TOKEN` | Optional source credentials |
| `ZHIHU_ACCESS_SECRET`, `YOUTUBE_API_KEY`, `V2EX_TOKEN` | Optional platform access; YouTube native tools need a key |
| `DISCOURSE_BASE_URL` | Optional public forum base for discovery |
| `BROWSER_SIDECAR_URL` / `BROWSER_SIDECAR_TOKEN` | Local isolated-browser helper and shared random token (24+ characters) |
| `RESEARCH_MODEL_PRICES_JSON` | Optional per-million-token input/output rates; unknown prices stay unknown |
| `RESEARCH_MODEL_TIMEOUT_MS` | Whole model-call timeout including response-body reading; integer 1,000–600,000 ms, default 120,000. Invalid configuration is rejected; no whole-research time cap. |
| `RESEARCH_AGENT_ENGINE` | `v3` by default; `v2` or `legacy` only changes newly created runs |

The `.env.example` lists additional legacy adapter options. No new source keys should be pasted into research text or published reports.

### Typical use

1. Create a project with an idea **or** a question. Add known details; leave unknowns explicit.
2. Answer essential clarifications, then review/edit targets, market scope, assumptions, sources and initial tasks.
3. Confirm the plan and keep the research view open. Inspect progress, reasons for follow-up tasks and source failures.
4. Review the cited report and frozen evidence snapshot. Choose report/actions, supported MVP materials or an explicitly unvalidated experiment.
5. Add materials later to create a new research revision; prior approved snapshots and artifacts remain available.

You can still use the manual flow: hypotheses/survey → responses or comment/file/GitHub import → Discovery/analysis → Evidence Board → PRD → coding prompt. Copy a generated prompt into your coding tool only when you decide to proceed; Need2Code does not execute it.

Header **EN / 中文** toggles the interface language independently of research market scope.

## Architecture and compatibility

```text
src/lib/research/        # LangGraph nodes, controller, planner, evaluator, artifacts, connectors
src/lib/agent/           # Legacy v1 fixed workflow, leases and legacy-only cron queue
src/lib/discovery/       # Existing search, extraction, adapters and GitHub services
src/components/agent/   # v3 insights/memory, v2 + preserved legacy panels
prisma/                 # Business data, durable run state and incremental migrations
sidecars/               # Optional request-driven browser helpers, no scheduler
```

Stack: Next.js 15 / React 19, TypeScript, Tailwind CSS 4, NextAuth, Prisma / SQLite, existing OpenAI-compatible model client, LangGraph.js. LangChain components are used only as needed. LangSmith is not enabled as a service.

Set `RESEARCH_AGENT_ENGINE=v2` or `legacy` and restart to select the engine for new runs. Existing runs retain their original engine version; rollback never deletes new evidence. The old optional cron endpoint only advances engine v1.

Nine sources receive deeper collection in v3: Zhihu, Xiaohongshu, Reddit, App Store, Google Play, GitHub, V2EX, Stack Exchange and Hacker News. Pagination or a visible-page reader is not proof of complete platform access. [Dated v0.7 probes](source-probes-v07/latest.json) retain configuration, qualification, session, detail and replies outcomes separately.

Research memory stays within the current project unless you explicitly join a project group. Public materials are shared after joining; interviews, surveys and private imports require per-item authorization. Revocation stops new reuse; permanent purge invalidates dependent application records. Deleting a project previews impact and retains already shared public materials by default. Independently exported files, backups and external provider copies are outside application deletion.

## Verification and historical results

Run regression tests and database-contract checks:

```bash
npm test
node scripts/verify-research-db.mjs
node scripts/verify-v07-db.mjs
node --test sidecars/browser-scrape/security.test.mjs
npm run build
```

Live source probes are opt-in and may consume configured provider quotas; instructions and result interpretation are in [SIDECARS.md](SIDECARS.md). A completed probe suite is not equivalent to every source passing.

Case 01 and Case 05 remain historical **v0.3-beta** validation records: Case 01 reported a 4.0 vs 1.7 comparison score; Case 05 collected 147 GitHub records across lazygit and Bruno. These are not claims about v2 performance or a completed new-engine real-case comparison. See the [baseline validation summary](Need2Code_v0.3_beta_Validation_Summary.md).

## Documentation and commands

| Document / command | Purpose |
|---|---|
| [Validation Agent Spec](Need2Code_Validation_Agent_Spec.md) | Current architecture, API, evidence rules and legacy history |
| [Research Decisions](Need2Code_Research_Decisions.md) | Confirmed requirements, migration record and acceptance status |
| [v0.7 implementation record](Need2Code_v0.7_Implementation_Record.md) | Six-module scope, compatibility, actual checks and pending real acceptance |
| [v0.6 validation archive](research-validation/README.md) | Historical regression and live-model/source checks; not v0.7 acceptance |
| [v0.7 live comparison](benchmark-v07/README.md) | Historical failures retained; gateway continuations and semantic-quality retests remain in progress, not yet accepted |
| [SIDECARS.md](SIDECARS.md) | Local login, credentials, probes and access limitations |
| [v0.3-beta User Guide](Need2Code_v0.3_beta_User_Guide.md) | Retained manual workflow |
| [Product Development Doc](Need2Code_Product_Development_Doc.md) | Historical product/data/API design |
| [Public Trial Deploy Guide](DEPLOY_PUBLIC_TRIAL.md) | Existing optional hosting guide, not this release's local-first scope |
| `npm run dev` / `npm run build` / `npm start` | Development, build and local production server |
| `npm test` / `npm run test:watch` / `npm run lint` | Tests and lint |
| `npm run db:migrate:research` | Backup-aware incremental database upgrade |
| `npm run db:studio` | Inspect local data |

This release does not deploy, add billing or production quotas, or certify public multi-tenant readiness. Existing hosting documentation remains available for separate work. Research outputs are decision support, not proof of market demand.

## License

See [LICENSE](../../LICENSE).
