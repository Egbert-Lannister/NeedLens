import type { ExperimentCard } from "@/lib/research/v3/experiment-schema";

/** Observations and exports must refer to the same persisted card shown to the user. */
export function experimentEditorState(input: {
  savedCard: ExperimentCard;
  savedStatus: string;
  card: ExperimentCard;
  raw: string;
  thresholdsConfirmed: boolean;
}) {
  const unappliedJson = input.raw !== JSON.stringify(input.card, null, 2);
  const dirty = unappliedJson || JSON.stringify(input.card) !== JSON.stringify(input.savedCard)
    || input.thresholdsConfirmed !== (input.savedStatus === "ready");
  return { dirty, unappliedJson, canExport: !dirty, canSubmitResults: !dirty && input.savedStatus === "ready" && input.thresholdsConfirmed };
}
