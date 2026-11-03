# R9 / R10 pinned failure continuations

Engineering execution record, not model-quality or human acceptance. These arms are continuations of R5, **not fresh three-engine comparison runs**. No original R5 database, raw response, frozen source, error or failed step was rewritten. Each destination database was byte-copied only after the production failed-to-paused operation and its audit were independently verified.

## Shared contract

- Source-only SHA-256: `cd84a3daf4b4d6fe5b1529745c10cca7a8bbc3c2ddca2def3f6c4a989ec3bd18`.
- Parent: `current-production-20261004-r5`; source `5d1e942f667aad0a2821fe365dc4cdd66669adf7aaf737c25d3abbbe0ea0c903`; manifest `e67d7d1808f56a1dbbf97f6bbbc8f106df4d5a34c94dd1f700e16ddc9ce65efe`.
- Gateway/model: `https://sytokens.cn/v1`, `gpt-6-luna`; gateway-declared model identity is not independently certified.
- Existing public-case authorization and existing bounded production retries only; no new source, market, outreach or code-execution authority.
- Root reported full regression `1403 passed / 51 skipped` and production build exit 0 before release; source digest unchanged after build. Separately reran prepare/runner offline contracts: `19 / 19` passed.
- Each child `verifyPrepared` passed after preparation: frozen source, separate package/configuration hashes, migrations, installed dependency fingerprints and unchanged harness. These continuation runners intentionally retain the pinned root dependency runtime; no dependency installation or root configuration change was made.
- All historical registered owner/child PIDs are checked dead by preparation, and each original latest execution is a natural exit 1 with `RESEARCH_STAGE_FAILED`. Old interrupted execution outcomes remain unknown.

## Exact prepared identities

| | R9 specific | R10 consumer |
|---|---|---|
| Batch | `current-production-20261004-r9` | `current-production-20261004-r10` |
| Run | `cmutnfwuj0003hvy0uo8ibigv` | `cmutnfupz0003hvyclu3ffb82` |
| Parent failed execution | `2026-10-04T16-15-27-394Z-bd12b562` | `2026-10-04T16-15-28-406Z-fe0cd076` |
| Paused stage | evaluating | analyzing |
| Evidence at resume | 108 | 100 |
| Manifest SHA | `39856a8ed43333f509061fd76ef2934a42e373ecfaa2f60c095342e52fc11a79` | `c8f7d92b0e6a818d6098b56a98c2f516a0909cec0538c1062669dc65a0c8559d` |
| Parent/child DB SHA at prepare | `8c61a2e9addb42cb917624533c6b6f93683334798ec76e5a9f3f0630d7a350bc` | `be419f040c6e6ad896561ef06690f002acdff616e0a19ed24976352e599dbf38` |
| Identity SHA | `69bf625b56d70db60db183d1255493b8ca6c75d3f7fed08d5577c9f015287407` | `31646b6cfdb55a6cb9675df1259bb276cce50b1046ca8a547496f141a21ea0b3` |
| Continuation checkpoint SHA | `54895abbed65e582aad2c9f7ea0f93d190f6e31274094db6370b6b0d34e8d565` | `2b987b7d3f37c902c2abc584b2b1a0fddc49f475c4fd6478122efc43b723b32a` |
| Formal pause audit SHA | `d57adc3b3f7ee183f5499e5f80f9ca0791684199125fb2f8d197b742f608dfc2` | `f6a0131be4e6f4d8bad11572fc8d0e0ef54f93846a09e14bff625ddc212ad7cd` |

Specific reuses the recorded 17/17 anonymous GitHub repository-public metadata audit, covering its 60 GitHub evidence records: `current-production-20261004-r5/operator-audits/specific-public-visibility-20261004-r1/audit.json`, SHA `2bd290adcff6bd7a0c196fd589018197560a8e0dfcbc2455661ec6006fef9fa8`. Preparation rechecked the original response bytes/identities and inventory without repeating network requests. This is a point-in-time public-access audit, not semantic acceptance. Consumer has no GitHub evidence, so no such audit was required.

## Actual launch

Both executions started only after root released the successful full regression/build gate. The existing runner loads credentials locally without printing them and records actual model requests/responses and usage. No review prompt was substituted for production research.

```text
node scripts/current-agent-acceptance-v07.mjs --resume --execute-authorized --batch=current-production-20261004-r9 --cases=specific
node scripts/current-agent-acceptance-v07.mjs --resume --execute-authorized --batch=current-production-20261004-r10 --cases=consumer
```

- R9 execution: `2026-10-04T18-22-18-229Z-e7e40150`; parent PID `39464`, child PID `43232`; terminal session `56738`.
- R10 execution: `2026-10-04T18-22-34-233Z-19e92077`; parent PID `34492`, child PID `13568`; terminal session `88241`.
- Execution directory format: `prisma/backups/verification/bench-v07/{batch}/{case}-engine3/{execution}/`.
- R9 naturally returned from evaluating to analyzing to complete the new current-policy phase-2 checks; no old successful cache was re-signed by the harness. R10 continued its analyzing checkpoint.

This file records launch, not final status. Consult the pinned execution's append-only checkpoints and terminal `metrics.json` / `process-result.json` when present. HTTP success, process success and exact quote matching are not semantic or full-v0.7 acceptance. New technical quote-check failures remain explicit failures, never AI `uncertain`/`passed`, and cannot support facts or information gain. Token usage from inherited R5 history is separate from these executions' new physical calls; unknown costs remain unknown.
