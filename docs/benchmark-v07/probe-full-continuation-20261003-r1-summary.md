# Passed-probe continuation: probe-full-continuation-20261003-r1

Completion is not semantic acceptance. This is mixed model/provider history, not a same-configuration fair benchmark. Frozen source and shared root dependencies are verified, not independently installed.

Frozen source: `9a3dbe66622d2f7649990a4d8fa81858719318f8afec2e6b53eede68a528e4e6`. Per-call timeout: 300000 ms. Target model label: `openai/gpt-5.5` (gateway declaration, not independently verified identity).

| Case | Outcome / stage | New calls / tokens | Report saved | Child exit |
|---|---|---:|---|---:|
| consumer | failed_not_accepted / evaluating | 40 / 501899 | no | 1 |
| specific | failed_not_accepted / evaluating | 212 / 2364516 | no | 1 |
| sparse | completed_pending_semantic_review / complete | 97 / 1119024 | yes; needs quality review | 0 |

| Usage layer | Calls | Tokens | Cost |
|---|---:|---:|---|
| preProbeHistorical | 566 | 4002374 | unknown, not zero |
| passedProbeAdditional | 3 | 17636 | unknown, not zero |
| historicalCopiedTotal | 569 | 4020010 | unknown, not zero |
| continuationAdditional | 349 | 3985439 | unknown, not zero |

The successful probe's real call is retained once in passedProbeAdditional. Its historical audit import makes **0 new API calls**; copying/importing usage rows is not new consumption. historicalCopiedTotal is the subtotal of preProbeHistorical + passedProbeAdditional, not another spend layer. New continuation usage is partitioned by immutable usage row IDs, not by model labels.

Gateway prices remain unknown. Observable token counts, including zero tokens on a failed call, do not establish zero cost. Previous DeepSeek, gateway flash, versioned repair and probe history remain retained; prior failed attempts are not discarded or relabelled as successful.

Every final database/checkpoint, source parent, pinned manifest/runtime/harness, usage-ID partition, audit closure/archive, probe bridge and import/live provenance was checked. The report packet, when present, matches the saved database snapshot. These are engineering integrity checks, not a review of whether conclusions or citation interpretations are correct.

Independent semantic review and user acceptance remain required. No output mock, HTTP success, probe process exit or this accounting report is a quality pass. Report-only confirmation was performed by the isolated test operator, not by the user. This summary contains no raw source text, prompts, credentials or model response bodies.
