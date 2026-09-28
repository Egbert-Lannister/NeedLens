/** Conservative script/word detector; identifies content language, never country. */
export function contentLanguage(text: string, hint: string): { language: string; verified: boolean; method: string } {
  const sample = text.replace(/```[\s\S]*?```/g, " ").replace(/https?:\/\/\S+/g, " ").slice(0, 8000);
  const han = (sample.match(/\p{Script=Han}/gu) || []).length;
  const latin = (sample.match(/[A-Za-z]/g) || []).length;
  const words = sample.match(/\b[A-Za-z]{2,}\b/g) || [];
  const commonEnglish = (sample.toLowerCase().match(/\b(the|and|this|that|with|for|from|have|was|are|not|you|can|but|your|when|would|using|because)\b/g) || []).length;
  if (han >= 12 && han / Math.max(han + latin, 1) >= 0.25) return { language: "zh", verified: true, method: "content_script_heuristic" };
  if (han < 3 && words.length >= 12 && commonEnglish >= 3) return { language: "en", verified: true, method: "content_word_heuristic" };
  return { language: hint.toLowerCase().split(/[-_]/)[0], verified: false, method: "request_hint_unverified" };
}
