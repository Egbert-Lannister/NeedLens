import { researchTaskKey, validateExtractionUrls } from "../planner";
import { profileEvidenceMaterial } from "../source-material-profile";
import type { EvidenceRecord, ResearchPlan, ResearchTaskSpec } from "../types";
import { isExcluded } from "./types";
const region = (value?: string) => (value || "").normalize("NFKC").trim().toLowerCase();

/** The caller must authorize records first. A linked URL is a lead, never a quote
 * or proof that a linked page exists. No URL is synthesized from an issue number. */
export function upstreamDiscoveryWindow(input: {
  evidence: EvidenceRecord[]; plan: ResearchPlan; completedTaskKeys: string[];
  limit?: number;
}) {
  const limit = input.limit ?? 24;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 96) throw Error("Invalid discovery-call window");
  const done = new Set(input.completedTaskKeys), seen = new Set<string>();
  const groups = input.evidence.filter(e => !isExcluded(e) && input.plan.sourceIds.includes(e.sourceId)).flatMap(record => {
    const profile = profileEvidenceMaterial(record);
    if (!profile.discoveryOnly || record.metadata?.languageVerified === false) return [];
    const market = input.plan.markets.find(m => m.language === record.language && m.region && record.metadata?.marketVerified === true && region(m.region) === region(record.market))
      || input.plan.markets.find(m => m.language === record.language && !m.region);
    if (!market) return [];
    return [profile.upstreamLeads.flatMap(lead => {
      if (!input.plan.sourceIds.includes(lead.sourceId)) return [];
      const taskKey = researchTaskKey({ id: "discovery-only", kind: "extract", sourceId: lead.sourceId, url: lead.url,
        language: market.language, region: market.region, hypothesisIds: [], rationale: "Collect the original before interpretation" });
      if (done.has(taskKey) || seen.has(taskKey)) return [];
      seen.add(taskKey);
      return [{ sourceEvidenceId: record.id, sourceTitle: record.title, sourceId: lead.sourceId, url: lead.url,
        language: market.language, region: market.region, context: lead.context.text, verified: false as const,
        warning: "Unverified linked original. Aggregate context is not primary feedback or verdict evidence." }];
    })];
  });
  const total = groups.reduce((sum, group) => sum + group.length, 0);
  const selected: typeof groups[number] = [];
  // Fair by saved discovery record, not an independence/authority assertion.
  while (selected.length < limit && groups.some(group => group.length)) {
    for (const group of groups) {
      if (selected.length === limit) break;
      const lead = group.shift(); if (lead) selected.push(lead);
    }
  }
  return { policy: "unattempted-original-links-record-round-robin-v1", selected, totalUnattempted: total,
    omittedFromThisCall: total - selected.length, windowLimit: limit,
    scope: "Bounded planner-call context only; not a total research cap. All original links remain saved. Attempted tasks are omitted; an uncollected link is not a negative finding." };
}

export function knownReplanningUrls(evidence: EvidenceRecord[], plan: ResearchPlan): string[] {
  return [...new Set([
    ...evidence.filter(e => !isExcluded(e) && plan.sourceIds.includes(e.sourceId) && !profileEvidenceMaterial(e).discoveryOnly).map(e => e.url),
    ...plan.tasks.flatMap(t => plan.sourceIds.includes(t.sourceId) ? [t.url, ...(t.urls || [])].filter((url): url is string => !!url) : []),
  ])];
}

/** Do not recursively scan source prose, arbitrary metadata or lead context for
 * URL authorization. A model only chooses actual target fields supplied to it. */
export function validateReplanningTargets(tasks: ResearchTaskSpec[], knownUrls: string[], window: ReturnType<typeof upstreamDiscoveryWindow>) {
  validateExtractionUrls(tasks, { knownUrls, upstreamUrls: window.selected.map(l => l.url) });
  const canonical = (raw: string) => { const url = new URL(raw); url.hash = ""; return url.toString().replace(/\/$/, ""); };
  const known = new Set(knownUrls.map(canonical));
  for (const task of tasks) {
    for (const url of [task.url, ...(task.urls || [])].filter((value): value is string => !!value)) {
      if (known.has(canonical(url))) continue;
      if (!window.selected.some(lead => canonical(lead.url) === canonical(url) && lead.sourceId === task.sourceId && lead.language === task.language && region(lead.region) === region(task.region)))
        throw Error("A linked discovery target is outside its registered source/language/region window");
    }
  }
}
