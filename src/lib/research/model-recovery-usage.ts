import type { PrismaClient, ResearchUsage } from "@prisma/client";
import type { ResearchRunView } from "./types";
import { MODEL_RECOVERY_PROTOCOL } from "./model-recovery";

export type ModelAttemptLedgerSummary = {
  protocol: typeof MODEL_RECOVERY_PROTOCOL;
  startedAttempts: number;
  inheritedUnknownAttempts: number;
  unsettledAttempts: number;
};

/** Read usage and outstanding attempts in one SQLite snapshot. Only aggregate
 * numbers leave SQLite: polling the progress UI never downloads model bodies.
 * Completed/discarded responses and transport failures already have usage rows;
 * inherited_retry is old accounted quota, not another new call. */
export async function readRecoveryUsage(db: PrismaClient, ownerId: string, runId: string): Promise<{
  usageRows: ResearchUsage[]; ledger: ModelAttemptLedgerSummary;
}> {
  return db.$transaction(async tx => {
    if (!await tx.validationRun.findFirst({ where: { id: runId, engineVersion: 3, project: { userId: ownerId } }, select: { id: true } })) {
      throw new Error("MODEL_RECOVERY_USAGE_OWNER");
    }
    const usageRows = await tx.researchUsage.findMany({ where: { runId } });
    const prefix = `research-model:v1:${runId}:`;
    const [counts] = await tx.$queryRaw<Array<{ started: bigint; inherited: bigint; invalid: bigint }>>`
      WITH scoped AS (
        SELECT scope, key, json_valid(result) AS valid,
          CASE WHEN json_valid(result) THEN result ELSE '{}' END AS data
        FROM ResearchMemoryOperation
        WHERE userId = ${ownerId} AND scope >= ${prefix} AND scope < ${prefix + "\uffff"}
          AND substr(scope, 1, length(${prefix})) = ${prefix}
      )
      SELECT
        COALESCE(SUM(CASE WHEN json_extract(data, '$.status') = 'started' THEN 1 ELSE 0 END), 0) AS started,
        COALESCE(SUM(CASE WHEN json_extract(data, '$.status') = 'inherited_unknown' THEN 1 ELSE 0 END), 0) AS inherited,
        COALESCE(SUM(CASE WHEN valid != 1
          OR json_extract(data, '$.protocol') IS NOT ${MODEL_RECOVERY_PROTOCOL}
          OR json_extract(data, '$.runId') IS NOT ${runId}
          OR scope IS NOT ('research-model:v1:' || json_extract(data, '$.runId') || ':' || json_extract(data, '$.revision') || ':' || json_extract(data, '$.logicalTaskKey') || ':' || json_extract(data, '$.ordinal'))
          OR key IS NOT CAST(json_extract(data, '$.physicalAttempt') AS TEXT)
          OR json_extract(data, '$.status') IS NULL
          OR json_extract(data, '$.status') NOT IN ('started', 'inherited_unknown', 'inherited_retry', 'response', 'response_discarded', 'transport_failed')
          OR (json_extract(data, '$.status') IN ('started', 'inherited_unknown') AND (
            json_extract(data, '$.unknownOutcomePossible') IS NOT 1
            OR json_type(data, '$.response') IS NOT NULL
            OR json_type(data, '$.usageId') IS NOT NULL
            OR json_type(data, '$.finishedAt') IS NOT NULL
          )) THEN 1 ELSE 0 END), 0) AS invalid
      FROM scoped
    `;
    if (!counts || Number(counts.invalid) !== 0) throw new Error("MODEL_RECOVERY_USAGE_CORRUPT_LEDGER");
    const startedAttempts = Number(counts.started), inheritedUnknownAttempts = Number(counts.inherited);
    return { usageRows, ledger: { protocol: MODEL_RECOVERY_PROTOCOL, startedAttempts, inheritedUnknownAttempts, unsettledAttempts: startedAttempts + inheritedUnknownAttempts } };
  });
}

/** Registered attempts are not proof of dispatch: a started reservation can
 * survive a crash before HTTP. Keep the confirmed lower bound explicit. Tokens,
 * duration and known price remain recorded subtotals, never imputed zeroes. */
export function recoveryUsageDisclosure(rows: readonly ResearchUsage[], ledger: ModelAttemptLedgerSummary): Partial<ResearchRunView["research"]["usage"]> {
  const recordedModelCalls = rows.filter(row => !row.model.startsWith("source/")).length;
  const unpricedCalls = rows.filter(row => row.estimatedCostUsd === null).length + ledger.unsettledAttempts;
  return {
    modelAttemptLedger: ledger,
    recordedCalls: rows.length,
    actualCallsLowerBound: rows.length,
    actualModelCallsLowerBound: recordedModelCalls,
    callCountAvailability: ledger.unsettledAttempts ? "unknown" : "recorded",
    calls: rows.length + ledger.unsettledAttempts,
    modelCalls: recordedModelCalls + ledger.unsettledAttempts,
    unknownOutcomeModelCalls: ledger.unsettledAttempts,
    unpricedCalls,
    estimatedCostUsd: unpricedCalls ? null : rows.reduce((sum, row) => sum + (row.estimatedCostUsd || 0), 0),
  };
}
