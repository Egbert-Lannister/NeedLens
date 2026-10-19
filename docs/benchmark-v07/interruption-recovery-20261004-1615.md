# 2026-10-04 16:15 UTC: interrupted R5 execution recovery

This is operational recovery, not quality acceptance. The desktop turn/process interruption did not naturally complete these three executions:

| Case | Interrupted execution | Started / finished physical requests | Registered dead owner / child PIDs |
| --- | --- | --- | --- |
| Consumer | `2026-10-04T14-50-42-255Z-d4b53469` | 44 / 43 | 26412 / 42768 |
| Developer | `2026-10-04T14-50-51-721Z-566b246d` | 59 / 58 | 40044 / 12688 |
| Tool selection/migration | `2026-10-04T14-51-52-271Z-e85b54a3` | 64 / 63 | 39952 / 8636 |

Before recovery, a read-only check confirmed all six registered PIDs were no longer alive. Each database retained `running/analyzing` with an expired execution lease. No terminal metrics/process-result file was fabricated for the interrupted executions. Exactly one started-but-unfinished request per execution remains **outcome, usage and cost unknown**. Completed response/usage files and committed claims remain intact. Recorded token totals do not include any unreported provider work on those interrupted calls.

The immutable R5 source/config/dependency/harness check passed without network calls: source `5d1e942f667aad0a2821fe365dc4cdd66669adf7aaf737c25d3abbbe0ea0c903`. The existing explicit `--resume --execute-authorized` path was then used independently for the three already-authorized public cases. It archives stale executor lock directories, takes a new owner lease, and continues the persisted production state; it does not edit old model outputs, claim a successful previous call, or apply workspace patches to the frozen source.

| Case | New execution |
| --- | --- |
| Consumer | `2026-10-04T16-15-28-406Z-fe0cd076` |
| Developer | `2026-10-04T16-15-27-784Z-f588cea6` |
| Tool selection/migration | `2026-10-04T16-15-27-394Z-bd12b562` |

Provider/model remain the authorized `sytokens.cn/v1` / `gpt-6-luna`. Their underlying model identity is not independently certified. The three unknown interrupted requests must remain separately disclosed when aggregating final costs and usage. New execution metrics describe only their own physical calls, not a retroactive accounting of interrupted requests. The sparse R6 natural failure is separate and is not resumed by this operation.
