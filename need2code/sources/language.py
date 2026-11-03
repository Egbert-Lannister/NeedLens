"""Conservative source-prose language checks; never geographic attribution."""

import itertools
import re
import unicodedata

ENGLISH = {
    "the",
    "and",
    "this",
    "that",
    "these",
    "those",
    "with",
    "for",
    "from",
    "have",
    "has",
    "had",
    "was",
    "were",
    "are",
    "is",
    "am",
    "it",
    "its",
    "not",
    "you",
    "your",
    "we",
    "our",
    "they",
    "their",
    "them",
    "can",
    "could",
    "would",
    "should",
    "will",
    "when",
    "where",
    "which",
    "what",
    "why",
    "how",
    "because",
    "but",
    "although",
    "into",
    "while",
    "without",
    "between",
    "through",
    "about",
    "does",
    "did",
    "be",
    "been",
    "being",
    "to",
    "in",
    "of",
    "on",
    "as",
    "at",
    "by",
    "a",
    "an",
    "or",
    "than",
    "then",
    "also",
    "if",
    "so",
    "after",
    "before",
    "only",
    "my",
    "me",
    "i",
    "do",
    "don't",
    "doesn't",
    "isn't",
    "aren't",
    "cannot",
    "i'm",
    "it's",
    "we're",
    "they're",
    "you're",
    "i've",
    "we've",
    "they've",
    "couldn't",
    "wouldn't",
    "shouldn't",
}
ANCHORS = {
    "the",
    "and",
    "this",
    "that",
    "these",
    "those",
    "with",
    "from",
    "have",
    "has",
    "had",
    "was",
    "were",
    "are",
    "is",
    "am",
    "not",
    "you",
    "your",
    "we",
    "our",
    "they",
    "their",
    "them",
    "my",
    "me",
    "i",
    "could",
    "would",
    "should",
    "when",
    "where",
    "which",
    "why",
    "because",
    "although",
    "without",
    "between",
    "through",
    "does",
    "doesn't",
    "isn't",
    "aren't",
    "cannot",
    "i'm",
    "it's",
    "we're",
    "they're",
    "you're",
    "i've",
    "we've",
    "they've",
    "couldn't",
    "wouldn't",
    "shouldn't",
}
COMPETING = [
    set(words.split())
    for words in (
        "el la los las del de al que para por con como pero sin una uno unas unos también esta este estos estas entre sobre son hay más se su sus",
        "yang untuk dan dengan dari atau sebagai adalah pada jika bisa dalam akan tidak harus sudah belum setelah agar silakan lakukan gunakan pastikan berisi berhasil gagal baru buat buka tersebut",
        "le la les des du une un et est pour avec dans sur pas qui que sont ces cette ce aux au par mais sans nous vous il elle ils elles",
        "der die das den dem des und ist sind mit für nicht ein eine einen einem auf aus bei sich auch oder aber werden wird wir sie",
        "de do da dos das os uma umas uns para por com não que são também como sem mais uma pelo pela nas nos",
        "di gli della delle che per con non sono una uno sul nel nella dopo anche questo quello",
        "de het een en van voor met niet dat zijn wordt worden deze ook maar naar als door om bij",
        "bir ve bu için ile olarak değil daha gibi olan ancak veya sonra",
    )
]


def prose(text):
    text = unicodedata.normalize("NFKC", text)
    for pattern in (
        r"```[^\n]*\n?[\s\S]*?(?:```|$)",
        r"~~~[^\n]*\n?[\s\S]*?(?:~~~|$)",
        r"<!--[\s\S]*?(?:-->|$)",
        r"<(script|style|pre|code)\b[^>]*>[\s\S]*?</\1\s*>",
        r"`[^`\n]*`",
    ):
        text = re.sub(pattern, " ", text, flags=re.IGNORECASE)
    text = re.sub(r"!?\[([^\]\n]*)\]\([^\s)]*(?:\s+[^)]*)?\)", r"\1", text)
    text = re.sub(r"https?://\S+|<[^>\n]*>", " ", text)
    code = r"^\s*(?:#{1,6}\s|(?:const|let|var|function|import|export|class|def|return)\s|(?:if|for|while)\s*\(|console\.|//|[{}\[\]]\s*[,;]?$|[{\[]\s*[\"']|[\"'][^\"']+[\"']\s*:)"
    return "\n".join(line for line in text.splitlines() if not re.search(code, line))


def detect(text, hint):
    sample = prose(text)
    han = sum(
        "CJK" in unicodedata.name(char, "")
        or "IDEOGRAPHIC" in unicodedata.name(char, "")
        for char in sample
    )
    letters = sum(unicodedata.category(char).startswith("L") for char in sample)
    other = sum(
        any(
            script in unicodedata.name(char, "")
            for script in (
                "HIRAGANA",
                "KATAKANA",
                "HANGUL",
                "CYRILLIC",
                "ARABIC",
                "DEVANAGARI",
            )
        )
        for char in sample
    )
    words = re.findall(r"[^\W\d_]+(?:'[^\W\d_]+)*", sample.lower().replace("’", "'"))
    english = [word for word in words if word in ENGLISH]
    anchors = set(words) & ANCHORS
    relation = re.search(
        r"\b(?:(?:i|we|you|they|it|this|that)\s+(?:am|is|are|was|were|have|has|had|can|could|will|would|should|do|does)|(?:in|on|of|to|for|from|with|without|as|by|about|between|through)\s+(?:the|a|an|your|our|their)|(?:does|did|is|are|was|were|can|could|should|would|will)\s+not|(?:i|we|you|they|it|that)['’](?:m|re|ve|ll|d|s))\b",
        sample,
        re.IGNORECASE,
    ) or any(
        word in {"a", "an", "the", "my", "your", "our", "their"}
        and re.fullmatch(r"[a-z]{3,}", following)
        and following not in ENGLISH
        for word, following in itertools.pairwise(words)
    )
    competing = False
    for language in COMPETING:
        matches = [word for word in words if word in language]
        competing |= (
            len(matches) >= 5
            and len(set(matches)) >= 3
            and len(matches) / max(len(words), 1) >= 0.045
        )
    if han >= 12 and han / max(letters, 1) >= 0.55 and other < 3 and not competing:
        return {
            "language": "zh",
            "verified": True,
            "method": "content_script_heuristic",
        }
    if (
        han < 3
        and other < 3
        and not competing
        and relation
        and len(words) >= 12
        and len(english) >= 6
        and len(set(english)) >= 5
        and len(anchors) >= 2
        and len(english) / len(words) >= 0.14
    ):
        return {
            "language": "en",
            "verified": True,
            "method": "content_english_prose_heuristic_v2",
        }
    return {
        "language": re.split(r"[-_]", hint.lower())[0] or "unknown",
        "verified": False,
        "method": "request_hint_unverified",
    }


def annotate(item):
    actual = detect(item["text"], item.get("language", "unknown"))
    return {
        **item,
        "language": actual["language"],
        "metadata": {
            **item.get("metadata", {}),
            "languageVerified": actual["verified"],
            "languageDetection": actual["method"],
        },
    }
