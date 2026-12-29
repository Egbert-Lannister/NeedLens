"""A reviewer selects the use and the actual pieces of each frozen quotation."""

import re
from typing import TypedDict

from pydantic import Field

from need2code.compat import utf16_length

from .analysis import Strict, Text
from .persistence import ResearchError


class CitationChoice(Strict):
    citationIndex: int = Field(ge=0)
    decision: str = Field(description="Choose one allowed decision for this citation.")
    witnessIds: list[str] = Field(max_length=12)
    reason: Text


class FidelityChoices(Strict):
    citations: list[CitationChoice] = Field(min_length=1, max_length=8)


class _Witness(TypedDict):
    start: int
    end: int
    text: str


def witnesses(index: int, quote: str) -> dict[str, _Witness]:
    # Keep at most twelve choices and the entire string. The span points at
    # verbatim text, including any trailing whitespace in a selected sentence.
    ends = []
    previous = 0
    for match in re.finditer(r"[.!?。！？](?:\s+|$)|\n+", quote):
        end = match.end()
        if end < len(quote) and end - previous >= 32:
            ends.append(end)
            previous = end
        if len(ends) == 11:
            break
    segments: dict[str, _Witness] = {}
    start = offset = 0
    for end in [*ends, len(quote)]:
        text = quote[start:end]
        length = utf16_length(text)
        if text.strip():
            segments[f"c{index}s{len(segments)}"] = {
                "start": offset,
                "end": offset + length,
                "text": text,
            }
        start, offset = end, offset + length
    return segments


def decisions(semantic):
    # Each choice explicitly states the permitted evidence use. A passed
    # directional role additionally requires an eligible independent proposal.
    options = {
        "rejected": ("rejected", "irrelevant", "uncertain", "uncertain"),
        "unrelated": ("rejected", "irrelevant", "uncertain", "irrelevant"),
        "uncertain": ("uncertain", "irrelevant", "uncertain", "uncertain"),
    }
    if semantic["grounding"] == "unsupported":
        return options
    for audience in ("match", "mismatch", "not_required", "uncertain"):
        options["passed_context_" + audience] = (
            "passed",
            "context",
            audience,
            "contextual",
        )
    direction = semantic["role"]
    if direction in {"support", "oppose"}:
        for audience in ("match", "not_required"):
            options[f"passed_direct_{direction}_{audience}"] = (
                "passed",
                direction,
                audience,
                "direct",
            )
    return options


def project(claim):
    citations = []
    for index, citation in enumerate(claim["citations"]):
        semantic = claim["semanticReview"]["citations"][index]
        segments = witnesses(index, citation["quote"])
        citations.append(
            {
                "citationIndex": index,
                "evidenceId": citation["evidenceId"],
                "originalSegments": {
                    key: span["text"] for key, span in segments.items()
                },
                "semanticProposal": semantic,
                "allowedDecisions": list(decisions(semantic)),
            }
        )
    return {
        "statement": claim["statement"],
        "stance": claim["stance"],
        "limitations": claim["limitations"],
        "citations": citations,
    }


def resolve(value, claim):
    choices = value["citations"]
    if [item["citationIndex"] for item in choices] != list(
        range(len(claim["citations"]))
    ):
        raise ResearchError("REVIEW_COVERAGE_MISMATCH", 422)
    result = []
    for index, item in enumerate(choices):
        options = decisions(claim["semanticReview"]["citations"][index])
        if item["decision"] not in options:
            raise ResearchError("REVIEW_ROLE_ESCALATION", 422)
        verdict, role, audience, fit = options[item["decision"]]
        segments = witnesses(index, claim["citations"][index]["quote"])
        keys = item["witnessIds"]
        if len(set(keys)) != len(keys) or any(key not in segments for key in keys):
            raise ResearchError("QUOTE_LOCATOR_MISMATCH", 422)
        result.append(
            {
                "citationIndex": index,
                "verdict": verdict,
                "effectiveRole": role,
                "audienceFit": audience,
                "hypothesisFit": fit,
                "reason": item["reason"],
                "quoteSpans": [segments[key] for key in keys],
            }
        )
    return {"citations": result}
