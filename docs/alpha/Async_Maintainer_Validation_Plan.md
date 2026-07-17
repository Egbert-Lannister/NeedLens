# Async Maintainer Validation Plan

> **Purpose:** Low-friction validation before live maintainer alpha  
> **Related:** [Agent Rehearsal](./Maintainer_Alpha_Agent_Rehearsal.md) · [Maintainer Alpha Plan](../Need2Code_Maintainer_Alpha_Plan.md) · [Repo Share Template](./Repo_Analysis_Share_Template.md) · [Feedback Form](./Async_Maintainer_Feedback_Form.md) · [Outreach](./Maintainer_Alpha_Outreach.md) · [Candidate List](./Maintainer_Alpha_Candidate_List.md)

---

## 1. Purpose

**Async Maintainer Validation** is a **low-friction step before live maintainer alpha**.

Instead of asking a maintainer for 30 minutes immediately, we:

1. Run Need2Code on their **public GitHub repo** (or a repo they maintain)
2. Send a **short analysis preview** (pain points, workarounds, evidence board summary, PRD/Prompt direction)
3. Ask for **5–10 minutes** of written feedback via a short form

**Goals:**

- Check whether AI-extracted themes match how maintainers think about their backlog
- Learn what is wrong, missing, or misleading **before** a live session
- Identify maintainers willing to go deeper (live alpha on their own repo)

**What this is NOT:**

| Not | Why |
|-----|-----|
| A replacement for **live alpha** | Async feedback cannot test full workflow UX or real Prompt-in-Cursor usage |
| Proof of **payment intent** | A 5-minute form does not validate willingness to pay |
| Product validation success | Only filters maintainers worth a deeper conversation |

**What this IS:**

- A **screening layer** after agent rehearsal, before recruiting 3–5 live sessions
- A way to avoid wasting maintainer time on repos/types we already know fit poorly (e.g. matplotlib-class)

---

## 2. Target Repos

### Priority (send analysis preview)

| Repo | Type | Rehearsal fit | Why |
|------|------|---------------|-----|
| [astral-sh/uv](https://github.com/astral-sh/uv) | Developer tool | **strong** | Cache/venv/workaround + feature requests; 107 records in rehearsal |
| [continuedev/continue](https://github.com/continuedev/continue) | AI / dev workflow | **strong** | Model/config pain, IDE friction, MCP FRs; 73 records |
| Another **small–mid active devtool** | Dev tool / CLI / API client | TBD | Preflight import > 0; 30+ open issues; feature discussion |

### De-prioritize (do not use for first async batch)

| Type | Example | Why |
|------|---------|-----|
| Bug-heavy / scientific | `matplotlib/matplotlib` | Weak fit; PRD pollution; rehearsal **weak** |
| Zero import via API | `jdx/mise` (rehearsal) | Hollow output — **preflight import count first** |
| Pure dependency bump | — | No roadmap signal |
| Large infra monorepo | — | Triage pattern differs from devtool wedge |

---

## 3. What To Send

For each target repo / maintainer, send **one message** with:

| # | Content | Source |
|---|---------|--------|
| 1 | **Short intro** — public Issues only, not a sales pitch | [Outreach — Async](./Maintainer_Alpha_Outreach.md#async-validation-outreach) |
| 2 | **3–5 pain points** (AI-extracted) | Rehearsal / fresh Need2Code run → [Share Template](./Repo_Analysis_Share_Template.md) |
| 3 | **2–3 workarounds / alternatives** | Alternative signal extraction |
| 4 | **Evidence board summary** (2–3 sentences + demand strength) | Evidence board summarize |
| 5 | **PRD / Prompt direction** (3–5 bullets each — **not** full documents) | PRD/Prompt generation → trim in template |
| 6 | **Feedback form link** (5–10 min) | [Async Maintainer Feedback Form](./Async_Maintainer_Feedback_Form.md) |

**Do not send:**

- Full multi-page PRD or Prompt unless maintainer asks
- Claims like “we validated your product” or “users want this”
- Private repo access requests

---

## 4. What To Ask

Core questions (see full form for EN/中文):

| Theme | Question |
|-------|----------|
| **Accuracy** | Are these pain points real? Which are wrong? |
| **Coverage** | What important issues did we miss? |
| **Usefulness** | Would roadmap / PRD direction help your triage? |
| **Prompt** | Could the Cursor / Claude Code direction be useful? |
| **Current workflow** | How do you triage issues today? |
| **Deeper trial** | Would you run this on **your** repo in a 30-min session? |
| **Live alpha** | Would you join a 30-minute live alpha? |
| **Future use / pay** | If stable, might you use or pay? (optional, no pressure) |

---

## 5. Success Criteria

| # | Criterion | Target |
|---|-----------|--------|
| 1 | Async outreach sent | **5–8** messages |
| 2 | Feedback forms returned | **2–3** |
| 3 | Willing to live session | **1–2** people |
| 4 | PRD/Prompt “could use for real dev” | **≥ 1** person |
| 5 | Strong negative (“completely wrong about my repo”) | **0** in priority repos |

**Partial success:** Accurate pain themes but no live interest → polish classification; retry with different devtool repos.

**Fail:** Multiple “completely wrong” responses on strong-fit repos → pause human alpha; revisit evidence board / PRD prompts.

---

## 6. Follow-up

### If feedback is positive (accurate themes + interest in live session)

1. Schedule **live maintainer alpha** ([Maintainer Alpha Plan](../Need2Code_Maintainer_Alpha_Plan.md))
2. Use **participant’s own repo** (preflight import count > 0)
3. Record with [Session Template](./Maintainer_Alpha_Session_Template.md)

### If feedback is mixed or negative

1. **Narrow repo type** — devtool / AI workflow only
2. Polish **issue classification**, evidence board wording, PRD scope
3. Do **not** expand to bug-heavy or scientific repos

### Workflow diagram

```text
Agent Rehearsal (done)
  ↓
Async Validation (5–8 outreach, 2–3 feedback)
  ↓
Live Alpha (3–5 sessions on maintainer repos)
  ↓
Decision Gate → productionization assessment (or polish)
```

---

## Operational checklist

- [ ] Preflight: import count > 0 for target repo
- [ ] Fill [Repo Analysis Share Template](./Repo_Analysis_Share_Template.md) from Need2Code output
- [ ] Send async outreach + form link
- [ ] Log in [Candidate List](./Maintainer_Alpha_Candidate_List.md)
- [ ] Follow up within 7 days if no response
- [ ] Invite live session only after positive async feedback
