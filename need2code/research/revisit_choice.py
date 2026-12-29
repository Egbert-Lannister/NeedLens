"""Production wire projection for an evidence-driven, approved search or lead.

Only the host's approved vocabulary can be indexed. Previews, free-form text
and local observation statements never nominate outbound words.
"""

from .decision_value import Estimate


def terms(data):
    ordered = {}
    for row in data["publicTerms"]:
        ordered.update(dict.fromkeys(row["terms"]))
        for entity in row.get("resultTerms", []):
            ordered[entity["term"]] = None
    return list(ordered)


def visible(data):
    view = {
        k: v
        for k, v in data.items()
        if k
        not in ("binding", "sequence", "revision", "schedule", "version", "publicTerms")
    }
    view["pending"] = [
        {k: v for k, v in row.items() if k not in ("parent", "specHash", "receipt")}
        for row in data["pending"]
    ]
    units = terms(data)
    if units and not data.get("searchUnavailable"):
        ids = {value: i for i, value in enumerate(units)}
        view["units"] = {str(i): term for i, term in enumerate(units)}
        view["publicTerms"] = [
            {
                "anchorIds": [ids[t] for t in row["anchors"] if t in ids],
                "alreadyPlanned": [ids[t] for t in row["query"].split() if t in ids],
                "resultTerms": [
                    {
                        "id": ids[item["term"]],
                        "trigger": item["trigger"],
                        "with": [
                            ids[w]
                            for w in (item.get("anchors") or row["anchors"])
                            if w in ids
                        ],
                    }
                    for item in row.get("resultTerms", [])
                ],
            }
            for row in data["publicTerms"]
        ]
    return view


def schema(data, spec):
    fields = spec["properties"]
    if data["pending"]:
        fields["task"] = {
            "type": "string",
            "enum": [row["id"] for row in data["pending"]],
        }
    if any(r.get("kind") == "deferred" for r in data["pending"]):
        fields["leadImpact"] = Estimate.model_json_schema()
    units = terms(data)
    if "proposal" in fields:
        if units:
            spec["$defs"]["Proposal"]["properties"]["query"] = {
                "type": "array",
                "minItems": 2,
                "maxItems": 14,
                "uniqueItems": True,
                "items": {"type": "integer", "minimum": 0, "maximum": len(units) - 1},
            }
        else:
            fields.pop("proposal")
            spec["$defs"].pop("Proposal")
            fields["decision"]["enum"].remove("search")
    return spec


def decode(raw, data):
    """The ordinary validator and _derive still run on the resolved proposal."""
    if not isinstance(raw, dict) or not raw:
        raise ValueError
    value = dict(raw)
    extra = {}
    if value.get("decision") == "prefer" and any(
        row.get("kind") == "deferred" and row.get("id") == value.get("task")
        for row in data["pending"]
    ):
        vote = Estimate.model_validate(value.pop("leadImpact", None))
        if vote.low <= 0:
            raise ValueError
        extra["leadImpact"] = vote.model_dump()
    proposal = value.get("proposal")
    if isinstance(proposal, dict):
        seq = proposal.get("query")
        units = terms(data)
        if (
            not isinstance(seq, list)
            or not 2 <= len(seq) <= 14
            or not all(type(i) is int and 0 <= i < len(units) for i in seq)
            or len(set(seq)) != len(seq)
        ):
            raise ValueError
        value["proposal"] = dict(proposal, query=" ".join(units[i] for i in seq))
    return value, extra
