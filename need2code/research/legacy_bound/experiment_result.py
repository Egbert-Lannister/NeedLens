"""Original result schema: attestations are data, never network instructions."""

import math

from ada_url import URL

from need2code.compat import js_trim, utf16_length
from need2code.research.persistence import ResearchError


def parse(raw):
    def require(ok):
        if not ok:
            raise ResearchError("INVALID_INPUT", 400)

    require(isinstance(raw, dict))
    require(
        set(raw)
        == {"kind", "observations", "metrics", "sources", "limitations", "attested"}
    )
    require(raw["kind"] in ("self_report", "observed") and raw["attested"] is True)
    require(isinstance(raw["observations"], str))
    observations = js_trim(raw["observations"])
    require(1 <= utf16_length(observations) <= 100000)
    require(
        all(isinstance(raw[k], list) for k in ("metrics", "sources", "limitations"))
    )
    metrics = []
    for item in raw["metrics"]:
        require(isinstance(item, dict) and {"name", "value"} <= item.keys())
        require(isinstance(item["name"], str) and isinstance(item["value"], str))
        value = {"name": item["name"], "value": item["value"]}
        if "sampleSize" in item:
            size = item["sampleSize"]
            require(
                type(size) in (int, float)
                and math.isfinite(size)
                and size >= 0
                and int(size) == size
            )
            value["sampleSize"] = size
        metrics.append(value)
    sources = []
    for item in raw["sources"]:
        require(
            isinstance(item, dict)
            and isinstance(item.get("label"), str)
            and utf16_length(item["label"]) >= 1
        )
        source = {"label": item["label"]}
        for key in ("url", "note"):
            if key in item:
                require(isinstance(item[key], str))
                source[key] = item[key]
        if "url" in source:
            try:
                URL(source["url"])
            except (ValueError, TypeError):
                raise ResearchError("INVALID_INPUT", 400) from None
        sources.append(source)
    require(all(isinstance(item, str) for item in raw["limitations"]))
    return {
        "kind": raw["kind"],
        "observations": observations,
        "metrics": metrics,
        "sources": sources,
        "limitations": raw["limitations"],
        "attested": True,
    }
