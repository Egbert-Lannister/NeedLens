# NeedLens

**English** · [简体中文](README_zh.md)　|　[Live demo](https://need2code.egbert-lannister.com/) · [Project article](https://egbert-lannister.com/techblog/projects/needlens-an-evidence-driven-autonomous-research-ag/) · [Quick start](#quick-start)

**NeedLens is a research agent for product discovery.** Give it a product question and a set of sources. It checks claims against the original material, looks for counterexamples, and shows you which assumptions still need a test.

<p align="center">
  <a href="https://need2code.egbert-lannister.com/"><img src="docs/images/needlens/needlens-particles-en.gif" alt="NeedLens — Validate demand before you build. Open the live demo." width="760"></a>
</p>

## Would readers pay for a weekly digest?

Imagine a reading app that recommends three saved articles each week. A growing backlog looks like a reason to build the feature. But what if some readers save articles as a reference library?

The [read-later question](benchmarks/research-pilot-v1/questions.json#L82-L85) is part of the public benchmark. In the article’s example, three observations change what the team should ask next.

| What a reader reports | What to investigate |
| --- | --- |
| They save articles for future reference. | Which articles did they actually intend to read? |
| They already set calendar reminders. | What still gets in the way when a reminder arrives? |
| They open the list and struggle to pick one article. | Would a shortlist help them start reading sooner? |

<p align="center">
  <a href="https://egbert-lannister.com/techblog/projects/needlens-an-evidence-driven-autonomous-research-ag/"><img src="docs/images/needlens/research-canvas-en.gif" width="460" alt="The research canvas follows a counterexample, checks how readers use reminders, then pauses to ask for reading logs and responses to a price offer."></a>
</p>

**The next step is a small experiment.** Compare a reminder alone with the same reminder plus three picks. Track how long readers take to start and whether they come back over several weeks. Willingness to pay needs its own test with a real price.

This example and the English versions of the animations and diagram are adapted from [*NeedLens: An Evidence-Driven Autonomous Research Agent for Product Discovery*](https://egbert-lannister.com/techblog/projects/needlens-an-evidence-driven-autonomous-research-ag/).

## Run your first study

1. **Start with a decision.** Create a project, paste feedback or import a spreadsheet, then choose **Configure and start research**.
2. **Set the scope.** Select **Use project materials only** to prevent external searches, or choose the sources the agent may query. Review the proposed plan before approving it.
3. **Check the evidence.** Follow the research canvas, open a finding, and compare it with the cited passage. You can correct an interpretation or add missing material.
4. **Choose a deliverable.** Review the report and open questions. Once you approve the conclusion, you can turn it into a validation experiment, a product requirements document (PRD), or a development prompt.

Project-only mode still uses the configured model. Review your provider's data handling and pricing before sharing sensitive material.

## Quick start

You need **Python 3.12** and [uv](https://docs.astral.sh/uv/getting-started/installation/). Linux also needs the system ICU library (`libicu`).

```sh
git clone https://github.com/Egbert-Lannister/NeedLens.git
cd NeedLens
uv sync --frozen
```

For a new installation, copy [`.env.example`](.env.example) to `.env.python`. Run the following command to generate two independent values.

```sh
uv run python -c "import secrets; print(secrets.token_hex(32)); print(secrets.token_hex(32))"
```

In `.env.python`, set `NEED2CODE_SECRET_KEY` to the first value and `CREDENTIALS_ENCRYPTION_KEY` to the second. Keep this file private and retain both keys across upgrades. To use a server-wide model, fill in the OpenAI, DeepSeek, or custom provider fields in that file. You can also configure a personal model in **Settings** after signing in.

```sh
uv run --env-file .env.python need2code init-db
uv run --env-file .env.python need2code check
uv run --env-file .env.python need2code collect-static
uv run --env-file .env.python need2code serve
```

Open [127.0.0.1:8000](http://127.0.0.1:8000/) and create an account. Foreground research starts new steps only while the page is visible. To keep a study running after you close the tab, select background execution and start a worker in a second terminal from the same directory.

```sh
uv run --env-file .env.python python manage.py run_agent_worker
```

## How a run works

Django serves the web interface through Uvicorn. The web process and the optional worker share a research engine and SQLite database. The canvas reads saved progress, so you can inspect a run after reopening the page.

<p align="center">
  <img src="docs/images/needlens/needlens-architecture-en.png" width="620" alt="The Django web app and the background worker use the same research engine. SQLite stores each step and supplies the research canvas.">
</p>

- [Research engine](need2code/research/) chooses the next question, checks citations, and records counterevidence.
- [Agent runtime](need2code/harness/) checks tool permissions and budgets before execution.
- [Run management](need2code/agent_runs/) coordinates work and exposes saved status. If a model call has an unknown outcome, resuming requires your confirmation before a retry.

## Tests and documentation

Run `uv run pytest` for the default suite. It uses local fixtures and requires no paid model account. For the [CI checks](https://github.com/Egbert-Lannister/NeedLens/actions/workflows/python-acceptance.yml), install Chromium and use a fresh output directory for each run.

```sh
uv run playwright install --with-deps chromium
uv run need2code verify-local --browser --output-dir data/ci-acceptance
uv run need2code verify-wheel --browser --output-dir data/wheel-acceptance
```

[Public research materials](docs/Public_Research.md) · [Agent architecture](docs/Agent_Architecture.md) · [Operations guide (Chinese)](docs/Guide_zh.md) · [All docs](docs/README.md) · [MIT license](LICENSE)
