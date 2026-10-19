const wordsOf = (text: string) => text.toLowerCase().replaceAll("’", "'").match(/\p{L}+(?:'\p{L}+)*/gu) || [];
const lexicon = (text: string) => new Set(text.split(" "));
const ENGLISH = lexicon("the and this that these those with for from have has had was were are is am it its not you your we our they their them can could would should will when where which what why how because but although into while without between through about does did be been being to in of on as at by a an or than then also if so after before only my me i do don't doesn't isn't aren't cannot i'm it's we're they're you're i've we've they've couldn't wouldn't shouldn't");
const ENGLISH_ANCHORS = lexicon("the and this that these those with from have has had was were are is am not you your we our they their them my me i could would should when where which why because although without between through does doesn't isn't aren't cannot i'm it's we're they're you're i've we've they've couldn't wouldn't shouldn't");
// Competing ordinary-language words, not product/source/case allowlists. These
// are veto signals for uncertain/mixed prose, not claims to identify every language.
const COMPETING_LANGUAGES = [
  "el la los las del de al que para por con como pero sin una uno unas unos también esta este estos estas entre sobre son hay más se su sus",
  "yang untuk dan dengan dari atau sebagai adalah pada jika bisa dalam akan tidak harus sudah belum setelah agar silakan lakukan gunakan pastikan berisi berhasil gagal baru buat buka tersebut",
  "le la les des du une un et est pour avec dans sur pas qui que sont ces cette ce aux au par mais sans nous vous il elle ils elles",
  "der die das den dem des und ist sind mit für nicht ein eine einen einem auf aus bei sich auch oder aber werden wird wir sie",
  "de do da dos das os uma umas uns para por com não que são também como sem mais uma pelo pela nas nos",
  "di gli della delle che per con non sono una uno sul nel nella dopo anche questo quello",
  "de het een en van voor met niet dat zijn wordt worden deze ook maar naar als door om bij",
  "bir ve bu için ile olarak değil daha gibi olan ancak veya sonra",
].map(lexicon);

/** Strip code/markup from the language signal, never from the saved original. */
function prose(text: string): string {
  return text.normalize("NFKC")
    .replace(/```[^\n]*\n?[\s\S]*?(?:```|$)/g, " ")
    .replace(/~~~[^\n]*\n?[\s\S]*?(?:~~~|$)/g, " ")
    .replace(/<!--[\s\S]*?(?:-->|$)/g, " ")
    .replace(/<(script|style|pre|code)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/`[^`\n]*`/g, " ")
    .replace(/!?\[([^\]\n]*)\]\([^\s)]*(?:\s+[^)]*)?\)/g, "$1")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/<[^>\n]*>/g, " ")
    .split(/\r?\n/)
    .filter(line => !/^\s*(?:#{1,6}\s|(?:const|let|var|function|import|export|class|def|return)\s|(?:if|for|while)\s*\(|console\.|\/\/|[{}[\]]\s*[,;]?$|[{[]\s*["']|["'][^"']+["']\s*:)/.test(line))
    .join("\n");
}

/** Conservative prose detector, never a country detector. If unverified,
 * language is only the request hint; it MUST NOT establish market coverage.
 * Analyze all prose so an English title/intro cannot hide a foreign-language body.
 */
export function contentLanguage(text: string, hint: string): { language: string; verified: boolean; method: string } {
  const sample = prose(text);
  const han = (sample.match(/\p{Script=Han}/gu) || []).length;
  const letters = (sample.match(/\p{L}/gu) || []).length;
  const otherScript = (sample.match(/[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Cyrillic}\p{Script=Arabic}\p{Script=Devanagari}]/gu) || []).length;
  const words = wordsOf(sample), english = words.filter(word => ENGLISH.has(word));
  const anchors = new Set(words.filter(word => ENGLISH_ANCHORS.has(word)));
  const proseRelation = /\b(?:(?:i|we|you|they|it|this|that)\s+(?:am|is|are|was|were|have|has|had|can|could|will|would|should|do|does)|(?:in|on|of|to|for|from|with|without|as|by|about|between|through)\s+(?:the|a|an|your|our|their)|(?:does|did|is|are|was|were|can|could|should|would|will)\s+not|(?:i|we|you|they|it|that)['’](?:m|re|ve|ll|d|s))\b/i.test(sample)
    || words.some((word, index) => ["a", "an", "the", "my", "your", "our", "their"].includes(word) && /^[a-z]{3,}$/.test(words[index + 1] || "") && !ENGLISH.has(words[index + 1]));
  const competing = COMPETING_LANGUAGES.some(language => {
    const matches = words.filter(word => language.has(word));
    return matches.length >= 5 && new Set(matches).size >= 3 && matches.length / Math.max(words.length, 1) >= 0.045;
  });
  if (han >= 12 && han / Math.max(letters, 1) >= 0.55 && otherScript < 3 && !competing)
    return { language: "zh", verified: true, method: "content_script_heuristic" };
  if (han < 3 && otherScript < 3 && !competing && proseRelation && words.length >= 12 && english.length >= 6 && new Set(english).size >= 5 && anchors.size >= 2 && english.length / words.length >= 0.14)
    return { language: "en", verified: true, method: "content_english_prose_heuristic_v2" };
  return { language: hint.toLowerCase().split(/[-_]/)[0] || "unknown", verified: false, method: "request_hint_unverified" };
}

/** Read-time downgrade of the weak historical English assertion only. Good
 * legacy records remain byte-for-byte unchanged, preserving their analysis keys.
 * Never promote an old hint, switch its market, or mutate the persisted original.
 */
export function recheckLegacyLanguage<T extends { text: string; language: string; metadata?: Record<string, unknown> }>(record: T): T {
  if (record.metadata?.languageDetection !== "content_word_heuristic" || record.metadata.languageVerified !== true) return record;
  const actual = contentLanguage(record.text, record.language);
  if (actual.verified && actual.language === record.language) return record;
  return { ...record, metadata: { ...record.metadata, languageVerified: false, languageDetection: "legacy_word_heuristic_unverified_v2" } };
}
