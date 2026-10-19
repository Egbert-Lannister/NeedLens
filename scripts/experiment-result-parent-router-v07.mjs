/** Explicit version dispatch. Legacy schemas retain their original validator and seal. */
import { validateFreshExperimentParent as validateLegacyParent, sealedFreshExperimentParent as sealLegacyParent } from "./experiment-result-fresh-parent-v07.mjs";
import { FOLLOWUP_EXPERIMENT_PARENT_KIND, validateFollowupExperimentParent, sealedFollowupExperimentParent } from "./experiment-result-followup-parent-v07.mjs";

export function validateFreshExperimentParent(value) {
  return value?.kind===FOLLOWUP_EXPERIMENT_PARENT_KIND ? validateFollowupExperimentParent(value) : validateLegacyParent(value);
}
export async function sealedFreshExperimentParent(contract,options) {
  validateFreshExperimentParent(contract);
  return contract.kind===FOLLOWUP_EXPERIMENT_PARENT_KIND ? sealedFollowupExperimentParent(contract,options) : sealLegacyParent(contract,options);
}
