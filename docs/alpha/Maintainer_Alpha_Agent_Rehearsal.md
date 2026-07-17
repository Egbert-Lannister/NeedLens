# Maintainer Alpha Agent Rehearsal

> **Date:** 2026-05-26  
> **Type:** Agent rehearsal (backend-equivalent pipeline) — **does NOT replace human maintainer alpha**  
> **Prompt version:** `mvp-v0.3-beta-alpha-p0`  
> **Related:** [Maintainer Alpha Plan](../Need2Code_Maintainer_Alpha_Plan.md) · [Session Template](./Maintainer_Alpha_Session_Template.md) · [Validation Summary](../Need2Code_v0.3_beta_Validation_Summary.md)

---

## 1. Purpose

This document records an **agent rehearsal** of the Need2Code GitHub-first maintainer workflow across **three real public GitHub repos**, using the same backend logic as the UI (import → alternatives → evidence board → PRD → Cursor Prompt).

**What this tests:**

- Workflow stability (import, dedupe, AI pipeline)
- Output quality (classification, evidence board, PRD/Prompt)
- Repo type fit (dev tool vs AI workflow vs noise-heavy boundary)

**What this does NOT test:**

- Real maintainer willingness to use or pay
- UX friction in the browser
- Long-term retention

**Important:** All “maintainer perspective” critiques below are **simulated by the agent** — not real user feedback.

---

## 2. Repos Tested

| Repo | Type | Why selected | Import result | Signal quality | Fit |
|------|------|--------------|---------------|----------------|-----|
| [astral-sh/uv](https://github.com/astral-sh/uv) | Developer tool | Python package manager; active feature requests, cache/venv friction, workarounds | **107 records** (24 issues + 83 comments), 0 skipped | **High** — clear themes + FR backlog | **strong** |
| [continuedev/continue](https://github.com/continuedev/continue) | AI / dev workflow | AI coding IDE extension; model/provider pain, IDE bugs, MCP feature requests | **73 records** (34 + 39), 0 skipped | **High** — clustered model/error themes | **strong** |
| [matplotlib/matplotlib](https://github.com/matplotlib/matplotlib) | Noise / boundary | Scientific library; bug-heavy, repro-heavy, fewer product-roadmap signals | **57 records** (15 + 42), 0 skipped | **Medium** — real bugs dominate | **weak** |

### Substitute note: `jdx/mise`

Initial developer-tool pick **`jdx/mise`** returned **0 importable non-PR issues** via GitHub REST API during rehearsal (empty issue list). Slot re-run with **`astral-sh/uv`**. See [Appendix: jdx/mise import failure](#appendix-jdxmise-import-failure).

---

## 3. Per-Repo Results

### 3.1 astral-sh/uv (Developer tool)

**Project ID:** `cmpmf4rd70001hvbotvmm5rr7`

#### Import stats

| Field | Value |
|-------|-------|
| Issues imported | 24 |
| Records imported | 107 (24 issue bodies + 83 comments) |
| Skipped (duplicates) | 0 |
| Rate limit / error | None |
| Pain analysis | Success |

#### Evidence board

| Field | Value |
|-------|-------|
| Demand strength | **medium_high** |
| Key themes | Cache corruption; venv recreation; symlink/cache prune safety; self-update fragility |
| Feature requests | Task runner (Rye-like); uv bundle; PY_PYTHON on Windows; cache disable options |
| Workarounds detected | Manual env vars; symlink workarounds; `uv python pin`; bash prompt hacks |
| Next steps tone | **Validation-oriented** ✓ (interviews, second repo, small fix test — not “build full MVP”) |

#### PRD / Prompt quality

| Check | Result |
|-------|--------|
| `patch_existing` | ✓ |
| `Do NOT rebuild the app` | ✓ |
| No invented paths | ✓ |
| Survey disclosure | ✓ |
| Repo-specific pollution in must-have | Low |
| Overbuild (Maintainer Tab / OAuth) | PRD still mentions broad maintainer product themes in places |

#### Maintainer-perspective critique (simulated)

| Question | Agent view |
|----------|------------|
| Helps understand backlog? | **Partially yes** — cache/venv clusters are actionable for triage |
| Bug noise as product demand? | **Mostly no** — bugs are real but are uv fixes, not Need2Code features |
| Feature / workflow friction? | **Yes** — task runner, bundling, env var requests are clear |
| PRD guides roadmap? | **Partially** — incremental Need2Code scope OK; some generic product framing |
| Prompt usable for dev task? | **Likely yes** — patch_existing + file tree present |
| Would disagree with | Overstating “demand for roadmap tool” from issue pain alone |
| Too generic | Broad “AI triage platform” language |
| Might continue trial (simulated) | Clear theme clusters + workaround detection |

**Fit: strong**

---

### 3.2 continuedev/continue (AI / dev workflow)

**Project ID:** `cmpmdz3q20007hvnc3e254rrs`

#### Import stats

| Field | Value |
|-------|-------|
| Issues imported | 34 |
| Records imported | 73 (34 + 39) |
| Skipped | 0 |
| Rate limit / error | None |

#### Evidence board

| Field | Value |
|-------|-------|
| Demand strength | **medium_high** |
| Key themes | Error handling / model compatibility (18 mentions); IDE-specific bugs (IntelliJ); TUI rendering |
| Feature requests | MCP governance proxy; Kyma provider; docs for configs / dynamic models |
| Workarounds | Manual file rename; non-stream OpenRouter mode; disable postprocessing; local fine-tuning |
| Next steps | Validation-oriented ✓ |

#### PRD / Prompt quality

| Check | Result |
|-------|--------|
| `patch_existing` | ✓ |
| Five mandatory Prompt sections | ✓ |
| Repo-specific must-have pollution | Low |
| Overbuild | PRD still leans broad maintainer product in narrative |

#### Maintainer-perspective critique (simulated)

| Question | Agent view |
|----------|------------|
| Helps backlog? | **Yes for triage** — error/model cluster is maintainer-relevant |
| Bug as product demand? | **Risk** — many items are Continue bugs, not Issues-to-Roadmap product features |
| Feature / friction? | **Yes** — MCP proxy, provider docs are roadmap-like |
| PRD for roadmap? | **Mixed** — good signal summary; scope still generic |
| Prompt for real task? | **Possible** — e.g. doc update for config directory |
| Would disagree | Counting “18 error reports” as one theme may hide distinct root causes |
| Too generic | “Building a tool to extract issues” meta-narrative |
| Might continue trial | Feature clusters + workaround extraction |

**Fit: strong**

---

### 3.3 matplotlib/matplotlib (Noise / boundary)

**Project ID:** `cmpme23do002qhvnczxwekxka`

#### Import stats

| Field | Value |
|-------|-------|
| Issues imported | 15 (recent slice; limit 50) |
| Records imported | 57 (15 + 42) |
| Skipped | 0 |

#### Evidence board

| Field | Value |
|-------|-------|
| Demand strength | **medium_high** (likely **overstated** for this use case) |
| Key themes | Ghost windows macOS; 3D plot regressions; artist remove/re-add bugs |
| Feature requests | Legend hyperlinks; Typst math; configurable zoom |
| Workarounds | Backend switching (Qt5Agg); `set_visible()` instead of remove/re-add; Cmd+W close windows |
| Next steps | Validation-oriented ✓ |

#### PRD / Prompt quality

| Check | Result |
|-------|--------|
| `patch_existing` | ✓ |
| Repo-specific pollution | **Higher** — PRD must-have listed matplotlib bug patterns (ghost windows, 3D wireframe) |
| Exclusions | Some low-priority noise correctly excluded |
| Overbuild | Maintainer Tab / OAuth mentions still appear |

#### Maintainer-perspective critique (simulated)

| Question | Agent view |
|----------|------------|
| Helps backlog? | **Partially** — bug themes are real but are **fix list**, not roadmap for a new product |
| Bug noise? | **High** — repro dumps dominate; weak fit for “Issues-to-Roadmap SaaS” narrative |
| Feature friction? | **Some** — legend/Typst requests are valid FR signals |
| PRD for roadmap? | **Poor fit** — conflates matplotlib fixes with Need2Code MVP |
| Prompt for Need2Code dev? | **Misaligned** — Prompt driven by matplotlib bugs, not Need2Code polish |
| Would disagree | Evidence board “strongly supports need for roadmap tool” from bug tracker |
| Too generic + wrong | Treating scientific library like dev-tool maintainer product |

**Fit: weak** (expected for boundary repo)

---

## 4. Cross-Repo Findings

### Best fit for Need2Code

| Repo type | Examples | Why |
|-----------|----------|-----|
| **Active dev tools** | uv, lazygit, Bruno, CLI/API clients | Feature requests + workflow friction + maintainer triage pain |
| **AI dev workflow tools** | Continue, coding agents, IDE extensions | High comment volume; model/config/workaround patterns |

### Weakest fit / most noise

| Repo type | Examples | Why |
|-----------|----------|-----|
| **Scientific / infra libraries** | matplotlib, numpy-style | Bug repros dominate; roadmap ≠ product validation |
| **Empty API issue lists** | jdx/mise (this run) | Import returns 0 — workflow breaks silently |
| **Bot-heavy / formula repos** | (not run) | Expected weak — per Alpha Plan |

### Common workflow friction (cross-repo)

- Manual labels / GitHub Projects / spreadsheets for triage
- Workarounds: env vars, symlinks, backend switching, config hacks
- Model/provider compatibility pain (Continue, similar AI tools)
- Cache / environment reproducibility pain (uv)

### Common workarounds detected

- GitHub labels + Projects (matplotlib)
- Manual code edits as stopgap (Continue)
- Env var / symlink / pin commands (uv)

### PRD / Prompt common issues

| Issue | Frequency |
|-------|-----------|
| `patch_existing` + file tree + 5 sections | **Stable** ✓ (3/3) |
| No-survey disclosure | **Stable** ✓ |
| **Overbuild narrative** (broad maintainer product, OAuth hints) | 2–3/3 |
| **Repo-specific bug leakage into PRD must-have** | Worst on boundary repo (matplotlib) |
| Evidence board **overstates demand** for bug-heavy repos | matplotlib case |
| Hypothesis generation | **Maintainer-aligned** ✓ (post P0 polish) |
| Evidence board next_steps | **Validation-oriented** ✓ (post P0 polish) |

### Overbuild assessment

Pipeline **does not** default to greenfield app rebuild. Residual overbuild is **narrative** (PRD product vision) not Prompt architecture — human alpha should watch for maintainer reaction to scope wording.

---

## 5. Risks Before Human Alpha

| # | Risk | Severity | Notes |
|---|------|----------|-------|
| 1 | **Silent empty import** (jdx/mise) | Medium | UI should warn when 0 records; rehearsal caught API empty list |
| 2 | **Bug-heavy repos inflate demand_strength** | Medium | matplotlib got medium_high — misleading for wedge validation |
| 3 | **Repo-specific bugs in PRD must-have** | Medium | Boundary repos pollute Need2Code scope |
| 4 | **PRD overbuild language** | Low–Medium | Maintainer Tab / OAuth still appear in some PRD narratives |
| 5 | **Single-repo bias** | Medium | Each rehearsal project = 1 repo; Case 05 multi-repo fix not exercised here |
| 6 | **Alternative signals script/UI gap** | Low | Workarounds exist in DB (8–10 per project) but easy to miss in summary |
| 7 | **No rate limit hit in rehearsal** | Info | GITHUB_TOKEN path not stress-tested this run |
| 8 | **Simulated critique ≠ user validation** | High | Human alpha still required |

---

## 6. Recommendation

### Continue human maintainer alpha?

**Yes — with targeted recruitment.**

Agent rehearsal shows the **workflow is stable** for 2/3 strong-fit repos and correctly struggles on boundary repo. No P0 pipeline crashes. Prompt contract (`patch_existing`) holds.

**Do not** interpret rehearsal as product-market validation or payment intent.

### Prioritize these maintainers

1. **Maintainers of active dev tools** (CLI, package managers, API clients, productivity tools)
2. **Maintainers of AI coding / IDE workflow tools** with active issue discussion
3. Repos with **30+ open issues** and visible **feature request / enhancement** labels

### Avoid (for first 3–5 human sessions)

1. Scientific plotting / numeric libraries (matplotlib-class)
2. Repos with **zero importable issues** via API (verify import count first)
3. Bot-only or dependency-bump trackers
4. Large infra monorepos (kubernetes-class)

### Suggested human alpha focus questions

- “Did the top 5 themes match how you prioritize?”
- “Which issues were misclassified?”
- “Would you paste this Prompt into Cursor for **your** product — not the sampled bugs?”

---

## 7. Agent Rehearsal Conclusion

| Statement | Verdict |
|-----------|---------|
| **Agent rehearsal passed for strong-fit repos** | **Yes** — `astral-sh/uv` and `continuedev/continue`: import → PRD → Prompt stable; 3/3 `patch_existing` |
| **Best suited for** | Active **devtool** and **AI dev workflow** repos with feature requests, workflow friction, and maintainer discussion |
| **Avoid in first human alpha** | Bug-heavy / scientific computing / visualization repos (e.g. matplotlib-class); 0-import repos; bot-only trackers |
| **Agent rehearsal validates willingness to use or pay?** | **No** — simulated critique only |
| **Human maintainer alpha still required?** | **Yes** — async validation + live alpha per [Async Maintainer Validation Plan](./Async_Maintainer_Validation_Plan.md) |

**Summary:** Strong-fit rehearsal **passed** on workflow stability and output quality. Boundary repo correctly flagged **weak fit** and PRD pollution risk. Next step: **async maintainer validation** to screen interested maintainers before live 30-minute sessions.

---

## Appendix: jdx/mise import failure

| Field | Value |
|-------|-------|
| Repo | [jdx/mise](https://github.com/jdx/mise) |
| Expected | Developer tool / version manager |
| Result | **0 issues, 0 comments** imported |
| Likely cause | GitHub API returned no non-PR issues in fetched window (project may route feedback elsewhere or issue mix differs) |
| Impact | Evidence board → demand **low**; pipeline still completes but output is hollow |
| Action for human alpha | **Preflight import** — confirm record count > 0 before session |

---

## Appendix: Rehearsal execution

| Item | Detail |
|------|--------|
| Method | Backend-equivalent TypeScript scripts (`tmp-alpha-rehearsal.ts`, `tmp-alpha-rehearsal-uv.ts`) |
| Survey | Skipped (GitHub-first path) |
| Raw report | [`../cases/artifacts/Maintainer_Alpha_Agent_Rehearsal_Report.json`](../cases/artifacts/Maintainer_Alpha_Agent_Rehearsal_Report.json) |
| Core code changed | **No** |

---

## Related project IDs (for internal lookup)

| Repo | Project ID |
|------|------------|
| astral-sh/uv | `cmpmf4rd70001hvbotvmm5rr7` |
| continuedev/continue | `cmpmdz3q20007hvnc3e254rrs` |
| matplotlib/matplotlib | `cmpme23do002qhvnczxwekxka` |
| jdx/mise (failed import) | `cmpmdxhu00001hvnccaafni5w` |
