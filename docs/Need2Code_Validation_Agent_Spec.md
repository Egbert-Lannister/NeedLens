# Need2Code Validation Agent Spec

> Version: v0.6-agent-alpha  
> Status: implementation spec  
> Scope: single bounded orchestration agent; no multi-agent system  
> Product principle: automate evidence collection and synthesis, but keep consequential build decisions user-controlled.  
> Providers: default market search = DuckDuckGo / SearXNG; default extract = builtin HTML / Crawl4AI. Tavily and Firecrawl are optional host overrides only.  
> Queue: optional cron tick (`/api/cron/agent-advance` + `CRON_SECRET`) keeps `serverAdvance` runs moving without an open browser tab.

## 1. Objective

The Validation Agent turns the existing collection and analysis APIs into one resumable validation run.

Minimum user input:

- Product idea and target users from the existing project.
- Optional GitHub repository URL.
- Optional run limits.

Target flow:

```text
Understand project
→ generate discovery keywords
→ search and rank sources
→ automatically select bounded high-quality sources
→ extract selected pages
→ discover/import bounded GitHub repositories
→ analyze search demand, pains, and alternatives
→ synthesize the Evidence Board
→ pause for user approval
→ generate PRD
→ generate patch_existing coding prompt
```

## 2. Design constraints

The Agent is not a free-form chat loop. It is a deterministic state machine whose individual tools may use AI.

- Every tool call is persisted before and after execution.
- Every run has source, GitHub, tool-call, and retry limits.
- The Agent never performs infinite search.
- Failed steps are resumable and auditable.
- Existing imported evidence is deduplicated.
- Search snippets and marketing pages cannot be promoted to paid-demand proof.
- Single-repository evidence must carry an explicit bias warning.
- PRD and coding-prompt generation require user approval of the evidence checkpoint.
- The Agent does not publish surveys, contact users, modify GitHub repositories, execute coding prompts, or spend money.

## 3. State machine

| Stage | Tool | Result |
|---|---|---|
| `planning` | `generate_keywords` | Keyword groups saved in the step output |
| `search_market` | `search_market` | Built-in web search (DuckDuckGo / optional SearXNG; Tavily only if `WEB_SEARCH_PROVIDER=tavily`) and ranked candidate sources |
| `select_sources` | `select_sources` | Bounded high-confidence sources selected |
| `extract_urls` | `extract_urls` | Built-in HTML scrape / Crawl4AI (Firecrawl only if `WEB_SCRAPE_PROVIDER=firecrawl`) plus pain analysis |
| `import_github` | `search_discover_and_import_github` | Explicit seeds + GitHub Search (from demand keywords) + web-discovered roots → bounded import; empty imports are flagged and must not inflate demand |
| `analyze_search` | `analyze_search_demand` | Structured search-demand signals |
| `extract_alternatives` | `extract_alternatives` | Workaround and alternative signals |
| `summarize_evidence` | `summarize_evidence` | Evidence Board judgment, worth-building score, and decision; thin evidence clamps overconfident `demand_strength` |
| `awaiting_approval` | Human checkpoint | Approve or reject continuing; choose `development_mode` (`greenfield` default, `patch_existing` for maintainer scenarios) |
| `generate_action_plan` | `generate_action_plan` | Deterministic `plan.md` action plan from worth grade (always) |
| `generate_prd` | `generate_prd` | Narrow MVP PRD — only for `WEAK_GO` / `STRONG_GO` (blocked for `WAIT` / `NO_GO`) |
| `generate_prompt` | `generate_coding_prompt` | Coding prompt using chosen `development_mode` — auto only for `STRONG_GO` |
| `complete` | — | Terminal successful state |

After approval, branching is grade-driven:

| Worth grade | After `generate_action_plan` |
|---|---|
| `NO_GO` / `WAIT` (incl. `COLLECT_MORE_EVIDENCE`) | → `complete` (action plan only) |
| `WEAK_GO` | → `generate_prd` → `complete` (no auto prompt) |
| `STRONG_GO` | → `generate_prd` → `generate_prompt` → `complete` |

Failed tools set the run to `failed` without deleting completed outputs. Retrying continues from `currentStage`.

## 4. Persistent model

### ValidationRun

Stores the current state, bounded configuration, aggregate result, approval status, and terminal error.

### AgentStep

Stores one tool invocation:

- stage and tool
- redacted/structured input
- structured output
- status and error
- retry count and timing

### AgentDecision

Stores a decision and its rationale:

- `BUILD`
- `WAIT`
- `DO_NOT_BUILD`
- `COLLECT_MORE_EVIDENCE`
- `APPROVED`
- `REJECTED`

Decisions reference evidence identifiers where available and record whether user approval is required.

## 5. Default budgets

| Limit | Default | Hard maximum |
|---|---:|---:|
| Candidate search results | 20 | 40 |
| Automatically selected URLs | 6 | 10 |
| GitHub repositories | 2 | 3 |
| Tool calls | 12 | 20 |
| Retries per stage | 2 | 3 |
| Minimum source relevance | 0.55 | user configurable, 0.35–0.9 |

Budget exhaustion stops the run with an auditable decision. It does not silently increase limits.

## 6. Automatic source policy

The Agent automatically selects a source when:

- relevance is above the configured threshold;
- the URL is valid;
- it is not a duplicate;
- the source is not obvious low-value marketing/SEO noise.

Preference order:

1. discussions, issues, and review pages;
2. relevant articles with concrete user/workflow evidence;
3. competitor pages;
4. landing pages only as contextual evidence.

Blocked or failed pages are recorded but never counted as extracted evidence.

## 7. GitHub policy

Repository candidates come from:

1. the user-provided repository URL;
2. GitHub URLs found in ranked market-search results.

Issue and comment records retain per-repository attribution and stable deduplication keys. Cross-repository patterns require support from at least two repositories. One repository is explicitly labeled repository-specific evidence.

## 8. Evidence checkpoint

The Agent always pauses after Evidence Board synthesis.

The user reviews:

- main evidence;
- risks and conflicts;
- single-repository or adjacent-signal bias;
- empty / thin evidence warnings (including empty GitHub imports);
- demand-strength judgment (server may clamp overconfident highs);
- existing workarounds (shown even when none detected);
- proposed MVP implications.

Approval continues to PRD and prompt generation. Rejection keeps collected evidence and records the reason. Approving while the recommendation is `COLLECT_MORE_EVIDENCE` is an explicit “continue with weak evidence” choice.

## 9. API

```text
POST /api/projects/{projectId}/agent/runs
GET  /api/projects/{projectId}/agent/runs
GET  /api/projects/{projectId}/agent/runs/{runId}
POST /api/projects/{projectId}/agent/runs/{runId}/advance
POST /api/projects/{projectId}/agent/runs/{runId}/approve
GET|POST /api/cron/agent-advance   # Bearer CRON_SECRET; server queue tick
```

`advance` executes at most one state-machine stage. The browser may call it repeatedly for an automatic run. When `CRON_SECRET` is set, `GET|POST /api/cron/agent-advance` also ticks a small batch of `serverAdvance` runs so closing the browser does not strand a run. Soft leases prevent client and cron from advancing the same stage twice.

## 10. Alpha acceptance criteria

- A run can start from an existing project.
- Progress and completed tool outputs survive refreshes.
- The Agent can resume after a failed stage.
- Source and repository budgets are enforced.
- GitHub import remains deduplicated.
- Evidence synthesis pauses for approval.
- PRD cannot be generated before approval.
- Approved runs generate a PRD and `patch_existing` prompt.
- Each important decision and tool result is auditable.

## 11. Deferred

- Full background worker / Redis queue and scheduled monitoring (beyond the minimal cron tick).
- Automatic survey publishing or outreach.
- Automatic maintainer contact.
- GitHub write operations.
- Executing the generated coding prompt.
- Multi-agent delegation.
- Unbounded autonomous browsing.
- Production billing and per-tenant quotas.
