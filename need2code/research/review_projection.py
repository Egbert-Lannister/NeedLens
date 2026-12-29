"""Remove redundant identifiers from the review request, never its sealed context."""

from copy import deepcopy


def compact_review(phase, payload):
    # Semantic proposals and source metadata can alias the persisted claim and
    # original. Keep corrections with all identifiers they may refer to.
    view = deepcopy(payload)
    if phase not in {"semantic", "fidelity"} or view.get("corrections"):
        return view
    sources = view["sourceContext"]
    if len(sources) != 1:
        return view
    source = sources[0]
    evidence_id = source.get("id")
    claim = view["claim"]
    citations = claim["citations"]
    if (
        not evidence_id
        or not citations
        or claim.get("evidenceIds", [evidence_id]) != [evidence_id]
        or any(c.get("evidenceId") != evidence_id for c in citations)
    ):
        return view

    # One unambiguous source. Preserve citation order, positions, verbatim
    # text, qualifications, and the complete set of witness choices.
    del source["id"]
    claim.pop("evidenceIds", None)
    for index, citation in enumerate(citations):
        del citation["evidenceId"]
        proposal = citation.get("semanticProposal")
        if (
            phase == "fidelity"
            and proposal
            and proposal.get("citationIndex") == citation.get("citationIndex") == index
        ):
            del proposal["citationIndex"]

    metadata = source.get("metadata")
    if source.get("url") and metadata and metadata.get("requestedUrl") == source["url"]:
        del metadata["requestedUrl"]
    if phase == "semantic":
        # A candidate's novelty key is used for routing, not verification.
        claim.pop("semanticKey", None)
        if claim.get("relation") == "new":
            del claim["relation"]
        if claim.get("hypothesisId") == view["hypothesis"]["id"]:
            del claim["hypothesisId"]
    if view.get("corrections") == []:
        del view["corrections"]
    return view
