# Need2Code v0.2-beta QA Checklist

This checklist verifies that v0.1-alpha survey flow and v0.2-lite signal flow work together without breaking the original product loop.

## Preflight

- Run `npx.cmd prisma generate`.
- Run `npx.cmd next build`.
- Start the app with `npm.cmd run dev`.
- Sign up or log in with a test account.
- Create a fresh project for each scenario below.
- Configure `AI_PROVIDER=mock` for deterministic smoke tests, or configure DeepSeek/OpenAI for real AI output checks.

## 1. Pure Survey Flow

Goal: verify v0.1-alpha still works with no public-comment data.

- Create a project with a clear product idea and target users.
- Generate hypotheses.
- Generate a survey.
- Publish H5 or import survey responses.
- Generate analysis.
- Generate PRD.
- Generate Cursor or Claude Code Prompt.

Expected:

- No public signal is required.
- PRD generation does not fail when no `ValidationInsight` exists.
- Coding Prompt generation does not fail when no public signal exists.
- Evidence board shows survey signal and a clear empty state for missing public signals.

## 2. Public Comments Only, No Survey Flow

Goal: verify public comment analysis works before survey responses exist.

- Create a project.
- Open Public pains.
- Import `docs/test-data/public_comments_positive.csv`.
- Confirm mapping:
  - `content` -> `content`
  - `author` -> `author`
  - `rating` -> `rating`
  - `url` -> `url`
  - `publishedAt` -> `publishedAt`
  - `competitorName` -> `competitorName`
- Run AI pain analysis.
- Open Evidence board.
- Generate overall judgment.

Expected:

- Import preview appears before data is saved.
- Confirm import saves 20+ comments.
- Public pain analysis is saved as `public_comment_analysis`.
- Evidence board shows survey evidence count as 0 and public comments evidence count as 20+.
- Overall judgment does not claim certainty and references public comment confidence.

## 3. Survey And Public Comments Agree

Goal: verify PRD and Prompt use consistent survey + public signal evidence.

- Complete the pure survey flow with responses that indicate recurring pain.
- Import `docs/test-data/public_comments_positive.csv`.
- Run AI public pain analysis.
- Generate evidence board summary.
- Generate PRD.
- Generate Cursor or Claude Code Prompt.

Expected:

- PRD includes both survey feedback and public pain evidence.
- PRD references main pain points and MVP opportunities.
- Prompt explains why the selected MVP features should be built.
- Low-priority noise is not included in MVP scope.

## 4. Survey And Public Comments Conflict

Goal: verify conflict handling is visible instead of silently averaging signals.

- Complete survey analysis with weak or mixed demand.
- Import `docs/test-data/public_comments_conflict.csv`.
- Run AI public pain analysis.
- Generate evidence board summary.
- Generate PRD.
- Generate Cursor or Claude Code Prompt.

Expected:

- Evidence board summary contains conflicts or risks.
- PRD explicitly calls out the conflict between survey and public comments.
- Prompt preserves the conflict as a product risk.
- Recommended MVP remains narrow.

## 5. Low-Priority Noise Filtering

Goal: verify noisy feature wishes do not inflate MVP scope.

- Create a project.
- Import `docs/test-data/public_comments_noise.csv`.
- Run AI public pain analysis.
- Generate evidence board summary.
- Generate PRD after survey analysis exists, or inspect public signal output directly.
- Generate Cursor or Claude Code Prompt after PRD exists.

Expected:

- AI analysis separates `low_priority_noise` from real pain.
- PRD does not move cosmetic or vague wishlist comments into MVP.
- Prompt includes a do-not-build section explaining why low-evidence items are excluded.

## Regression Checks

- Public survey H5 page still loads and submits.
- Existing CSV / Excel survey response import still works.
- Existing PRD and Coding Prompt tabs still render prior outputs.
- All new APIs return 401 when unauthenticated.
- All new APIs return 404 for projects owned by another user.
- Empty public comment import returns a helpful error.
- AI provider failure stores or displays fallback content instead of crashing the page.
