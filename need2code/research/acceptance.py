"""Research response validation, shared by foreground and worker execution."""

from .persistence import ResearchError


def validate_response(handler, raw, context):
    """Keep each saved research protocol's existing response validator."""
    return handler.validate(raw, context)


def execution_result(result):
    """Require a journalled execution receipt before exposing the commit tool."""
    if (
        not isinstance(result, dict)
        or not {"value", "attemptId", "replayed"}.issubset(result)
        or type(result["replayed"]) is not bool
        or (
            result["attemptId"] is not None
            and (not isinstance(result["attemptId"], str) or not result["attemptId"])
        )
    ):
        raise ResearchError("RESEARCH_EXECUTION_RECEIPT_INVALID", 500)
    return result
