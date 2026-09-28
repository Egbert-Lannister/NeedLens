import type { MarketScope } from "./types";

/** Intake hints are visible/editable at plan approval; language never implies a country. */
export function initialMarkets(objective: string): MarketScope[] {
  const chinese = /(?:中文|华语|Chinese[- ]language|Chinese-speaking)\s*(?:市场|用户|market|audience)?/i;
  const english = /(?:英文|英语|English[- ]language|English-speaking)\s*(?:市场|用户|market|audience)?/i;
  const only = /(?:只(?:要|看|研究|调查|针对)?|仅(?:限|研究|调查)?|专注|only|exclusively)[^。.!?\n]{0,24}/i;
  const zh = chinese.test(objective), en = english.test(objective);
  const exclusiveZh = new RegExp(only.source + chinese.source, "i").test(objective) || /Chinese[- ]language market only|中文市场即可/i.test(objective);
  const exclusiveEn = new RegExp(only.source + english.source, "i").test(objective) || /English[- ]language market only|英文市场即可/i.test(objective);
  if (exclusiveZh && !en) return [{ language: "zh", priority: 1 }];
  if (exclusiveEn && !zh) return [{ language: "en", priority: 1 }];
  const zhPriority = (zh && !en) || /(?:优先|重点|先调查|prioriti[sz]e)[^。.!?\n]{0,16}(?:中文|华语|Chinese)/i.test(objective);
  const enPriority = (en && !zh) || /(?:优先|重点|先调查|prioriti[sz]e)[^。.!?\n]{0,16}(?:英文|英语|English)/i.test(objective);
  return [{ language: "zh", priority: zhPriority && !enPriority ? 2 : 1 }, { language: "en", priority: enPriority && !zhPriority ? 2 : 1 }];
}
