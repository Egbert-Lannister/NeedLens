# Need2Code Repo Analysis Preview

> **Usage:** Copy this template per repo; send to maintainer with async outreach + feedback form link.  
> **Do not** paste full PRD/Prompt — keep to bullets below.  
> **Form:** [Async Maintainer Feedback Form](./Async_Maintainer_Feedback_Form.md)

---

## Repo

| Field | Value |
|-------|-------|
| **Repo** | e.g. `https://github.com/astral-sh/uv` |
| **Date** | YYYY-MM-DD |
| **Data used** | e.g. 107 public GitHub records (24 issue bodies + 83 comments), latest ~50 issues sampled |
| **Note** | Public GitHub Issues/comments only — no private access, no write permissions |

---

## What Need2Code Found

*Below is an AI-generated preview for feedback purposes. It may be wrong or incomplete.*

### Possible Pain Points

1. 
2. 
3. 
4. *(optional)*
5. *(optional)*

### Feature Requests / Roadmap Signals

1. 
2. 
3. 

### Workarounds / Alternatives

1. 
2. 
3. 

### Possible Noise / Uncertain Signals

*(Items that may be one-off bugs, support questions, or misclassified themes)*

1. 
2. 

---

## Draft Roadmap / PRD Direction

*3–5 bullets — incremental scope for a GitHub Issues → triage → evidence → PRD tool, **not** a full product pitch*

- 
- 
- 
- 
- 

---

## Cursor / Claude Code Prompt Direction

*Briefly: what a `patch_existing` coding prompt would target in an existing codebase — do not paste the full prompt*

- 
- 
- 

---

## Questions For Maintainer

Please reply via the feedback form or short email — **5–10 minutes**:

1. Which findings are **accurate**?
2. Which findings are **wrong or misleading**?
3. What **important issues** did we miss?
4. Would this help your **issue triage or roadmap planning**?
5. Would you try this on **your repo** in a **30-minute** live session?

---

## Example (astral-sh/uv — rehearsal data, for internal reference)

> Remove this section before sending to maintainers; use as fill guide only.

**Pain points:** Cache corruption silent failures; `uv run` ignores active venv; cache prune symlink safety; self-update interruption.

**Feature requests:** Built-in task runner; uv bundle / standalone executables; PY_PYTHON on Windows.

**Workarounds:** Manual env vars; symlink hacks; `uv python pin`.

**Noise:** Single-platform edge cases may be over-weighted in one import batch.

**PRD direction (bullets):** Multi-repo GitHub aggregation; issue classification; evidence board; narrow PRD/Prompt — not a new Maintainer SaaS tab.

**Prompt direction:** Patch existing Need2Code import/evidence routes; no greenfield rebuild.
