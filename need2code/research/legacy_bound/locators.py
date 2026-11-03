"""Exact legacy bound-evaluation-locators.ts UTF-16 registration."""

from need2code.compat import JS_WHITESPACE, js_trim, utf16_length, utf16_slice

from ..identity import bound_hash
from .common import integer, present, require


def slices(text, max_length=400, max_fragments=16):
    require(
        isinstance(text, str)
        and bool(js_trim(text))
        and integer(max_length, 2)
        and integer(max_fragments, 1),
        "BOUND_LOCATOR_INVALID_TEXT",
    )
    # JS for-of iterates Unicode scalar values, including a paired surrogate
    # written as two escaped JSON code units. Preserve unpaired units verbatim.
    normalized = text.encode("utf-16-le", "surrogatepass").decode(
        "utf-16-le", "surrogatepass"
    )
    raw = []
    start = at = 0
    for char in normalized:
        at += utf16_length(char)
        following = utf16_slice(text, at, at + 1)
        if (
            at - start >= max_length
            or char in "。！？!?；;\n"
            or char == "."
            and bool(following)
            and following in JS_WHITESPACE
        ):
            raw.append({"start": start, "end": at})
            start = at
    if start < utf16_length(text):
        raw.append({"start": start, "end": utf16_length(text)})
    for index in range(len(raw) - 1, 0, -1):
        if not js_trim(utf16_slice(text, raw[index]["start"], raw[index]["end"])):
            raw[index - 1]["end"] = raw[index]["end"]
            del raw[index]
    if len(raw) > 1 and not js_trim(utf16_slice(text, raw[0]["start"], raw[0]["end"])):
        raw[1]["start"] = raw[0]["start"]
        del raw[0]
    while len(raw) > max_fragments:
        best = min(
            range(len(raw) - 1), key=lambda i: raw[i + 1]["end"] - raw[i]["start"]
        )
        raw[best]["end"] = raw[best + 1]["end"]
        del raw[best + 1]
    return [
        {**item, "text": utf16_slice(text, item["start"], item["end"])} for item in raw
    ]


def register(statement, index):
    ref = f"s{index}"
    unit = {"statementRef": ref, "statementId": statement["id"]}
    if "qualifications" in statement:
        unit["qualifications"] = [
            {"qualificationRef": f"{ref}:l{i}", **qualification}
            for i, qualification in enumerate(statement["qualifications"])
        ]
    unit["fragments"] = [
        {"fragmentRef": f"{ref}:f{i}", **part}
        for i, part in enumerate(slices(statement["text"]))
    ]
    unit["originals"] = [
        {
            "selectionRef": binding["ref"],
            "role": binding["role"],
            "sourceRef": binding["sourceRef"],
            "source": binding["source"],
            "context": binding["context"],
            "quotes": [
                {"quoteRef": f"{ref}:b{bi}:q{qi}", **part}
                for qi, part in enumerate(slices(binding["quote"], 600, 64))
            ],
        }
        for bi, binding in enumerate(statement["bindings"])
    ]
    return unit


def identity(statement):
    return {
        "statementId": statement["id"],
        "statementSha256": bound_hash(statement),
        "bindingsSha256": bound_hash(statement["bindings"]),
    }


def normalize(statement, unit, check):
    assertions = check["assertions"]
    require(
        check["statementRef"] == unit["statementRef"]
        and unit["statementId"] == statement["id"]
        and len(assertions) == len(unit["fragments"])
        and len({a["fragmentRef"] for a in assertions}) == len(unit["fragments"]),
        "BOUND_LOCATOR_INCOMPLETE",
    )
    by_ref = {a["fragmentRef"]: a for a in assertions}
    quotes = {
        q["quoteRef"]: {"selectionRef": original["selectionRef"], "text": q["text"]}
        for original in unit["originals"]
        for q in original["quotes"]
    }
    result = []
    for fragment in unit["fragments"]:
        assertion = by_ref.get(fragment["fragmentRef"])
        assertion = present(assertion, "BOUND_LOCATOR_UNREGISTERED_ANCHOR")
        refs = assertion["quoteRefs"]
        require(
            len(set(refs)) == len(refs)
            and all(ref in quotes for ref in refs)
            and (assertion["assessment"] != "supported" or bool(refs)),
            "BOUND_LOCATOR_UNREGISTERED_ANCHOR",
        )
        result.append(
            {
                "fragment": fragment["text"],
                "assessment": assertion["assessment"],
                "quoteSnippets": [quotes[ref] for ref in refs],
            }
        )
    normalized = {
        **identity(statement),
        "atomic": check["atomic"],
        "assertions": result,
        "applicability": check["applicability"],
        "reason": check["reason"],
        "limitations": check["limitations"],
    }
    for key in ("omissionWitnesses", "qualificationChecks"):
        if key in check:
            normalized[key] = check[key]
    return normalized
