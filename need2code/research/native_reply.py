"""Opt-in transport facade; submitting arguments grants no tool authority.

Only frozen v2 tool-runtime turns use this facade. Domain, registry, citation,
approval and commit validators still consume the exact argument string. Native
calls are never executed by this module, and malformed content is never repaired.
"""

from copy import deepcopy

from .identity import bound_hash
from .persistence import ResearchError

PROTOCOL = "research-native-reply-v1"
FUNCTION = "submit_research_reply"
DESCRIPTION = (
    PROTOCOL + ": submit one research reply for local validation; no side effects."
)
INSTRUCTIONS = """
Submit every reply by calling submit_research_reply exactly once. Its arguments
must be the exact JSON object for one registered tool envelope, one read-only
tool batch, or the final domain reply. The function only submits a proposed reply
for validation; it does not execute tools, grant permission, or commit research.
Do not put the reply in assistant content, DSML/XML, Markdown, or prose. The local
tool registry and domain validators remain binding, including all scope, evidence,
approval, and citation rules. A schema-valid submission can still be rejected.
"""


def _require(value, code="NATIVE_REPLY_CONTRACT_CHANGED"):
    if not value:
        raise ResearchError(code, 422)


def enabled(state):
    from . import delivery_policy

    return delivery_policy.v2(state)


def _final_schema(prepared):
    if prepared["purpose"] == "source_page":
        return {
            "type": "object",
            "properties": {"finish": {"const": True, "type": "boolean"}},
            "required": ["finish"],
            "additionalProperties": False,
        }
    from .model_client import strict_json

    markers = (
        "\nFinal domain response schema (option 3 only): ",
        "\nSchema: ",
        "\nPlanningResponse schema: ",
        "\nPlan schema: ",
    )
    found = []
    for message in prepared["request"].get("messages", []):
        if message.get("role") != "system":
            continue
        for marker in markers:
            if marker in message.get("content", ""):
                schema = strict_json(message["content"].rsplit(marker, 1)[1])
                _require(isinstance(schema, dict) and schema.get("type") == "object")
                found.append(schema)
    _require(len(found) == 1)
    return found[0]


def _nested_schema(schema, namespace):
    """Keep every local JSON-schema reference inside its original namespace."""

    def rewrite(value):
        if isinstance(value, list):
            return [rewrite(item) for item in value]
        if not isinstance(value, dict):
            return value
        result = {key: rewrite(item) for key, item in value.items()}
        if "$ref" in result:
            ref = result["$ref"]
            _require(isinstance(ref, str) and ref.startswith("#/"))
            result["$ref"] = "#/$defs/" + namespace + "/" + ref[2:]
        return result

    return rewrite(schema)


def _binding(prepared):
    runtime = prepared["agentRuntime"]
    definitions = {"final": _nested_schema(_final_schema(prepared), "final")}
    items = []
    for index, tool in enumerate(runtime["tools"]):
        namespace = "tool_" + str(index)
        definitions[namespace] = _nested_schema(tool["parameters"], namespace)
        items.append(
            {
                "type": "object",
                "properties": {
                    "name": {"type": "string", "const": tool["name"]},
                    "arguments": {"$ref": "#/$defs/" + namespace},
                },
                "required": ["name", "arguments"],
                "additionalProperties": False,
            }
        )
    _require(bool(items))
    parameters = {
        "type": "object",
        "$defs": definitions,
        "anyOf": [
            {"$ref": "#/$defs/final"},
            {
                "type": "object",
                "properties": {"tool": {"anyOf": items}},
                "required": ["tool"],
                "additionalProperties": False,
            },
            {
                "type": "object",
                "properties": {
                    "tools": {
                        "type": "array",
                        "items": {"anyOf": items},
                        "minItems": 1,
                        "maxItems": runtime["maxToolCallsPerTurn"],
                    }
                },
                "required": ["tools"],
                "additionalProperties": False,
            },
        ],
    }
    return {
        "protocol": PROTOCOL,
        "scope": "tool-runtime-only",
        "function": FUNCTION,
        "thinking": "disabled",
        "parameters": parameters,
        "parametersHash": bound_hash(parameters),
    }


def prepare(run, state, prepared, target):
    if not enabled(state) or "agentRuntime" not in prepared:
        return prepared
    from . import tool_loop

    value = deepcopy(prepared)
    runtime = value["agentRuntime"]
    _require("replyTransport" not in runtime)
    _require(tool_loop.STRUCTURED_OUTPUT_CONTRACT in runtime["instructions"])
    runtime["instructions"] = runtime["instructions"].replace(
        tool_loop.STRUCTURED_OUTPUT_CONTRACT, INSTRUCTIONS
    )
    for message in value["request"].get("messages", []):
        if message.get("role") == "system":
            message["content"] = message["content"].replace(
                "JSON content envelopes defined in the runtime contract.",
                "JSON envelopes carried in submit_research_reply arguments as defined in the runtime contract.",
            )
    # Scope is explicit in approval config and frozen runtime. Domain-only work
    # does not pass through this branch and retains its reasoning configuration.
    runtime["replyTransport"] = _binding(value)
    return value


def authorize_work(run, state, work):
    runtime = work.get("agentRuntime")
    if not isinstance(runtime, dict):
        return
    marker = runtime.get("replyTransport")
    if not enabled(state):
        _require(marker is None)
        return
    _require(marker == _binding(work))
    from . import tool_loop

    _require(INSTRUCTIONS in runtime["instructions"])
    _require(tool_loop.STRUCTURED_OUTPUT_CONTRACT not in runtime["instructions"])


def is_request(request):
    if not isinstance(request, dict):
        return False
    choice = request.get("tool_choice")
    if (
        isinstance(choice, dict)
        and isinstance(choice.get("function"), dict)
        and choice["function"].get("name") == FUNCTION
    ):
        return True
    return (
        any(
            isinstance(tool, dict)
            and isinstance(tool.get("function"), dict)
            and tool["function"].get("name") == FUNCTION
            for tool in request.get("tools", [])
        )
        if isinstance(request.get("tools", []), list)
        else False
    )


def _tool(parameters):
    return {
        "type": "function",
        "function": {
            "name": FUNCTION,
            "description": DESCRIPTION,
            "parameters": parameters,
        },
    }


def request_for_turn(work, request):
    marker = work.get("agentRuntime", {}).get("replyTransport")
    if marker is None:
        _require(not is_request(request))
        return request
    _require(marker == _binding(work))
    result = deepcopy(request)
    result.pop("response_format", None)
    result.pop("reasoning_effort", None)
    result["thinking"] = {"type": "disabled"}
    result["tools"] = [_tool(deepcopy(marker["parameters"]))]
    result["tool_choice"] = {"type": "function", "function": {"name": FUNCTION}}
    return result


def authorize_request(work, request):
    marker = work.get("agentRuntime", {}).get("replyTransport")
    if marker is None:
        _require(not is_request(request))
        return
    _require(marker == _binding(work))
    _require(request.get("tools") == [_tool(marker["parameters"])])
    _require(
        request.get("tool_choice")
        == {"type": "function", "function": {"name": FUNCTION}}
    )
    _require(request.get("thinking") == {"type": "disabled"})
    _require("response_format" not in request and "reasoning_effort" not in request)


def persist_response(envelope, usage):
    """Capture known invalid envelopes before rejecting them, retaining usage."""
    choices = envelope.get("choices")
    first = (
        choices[0]
        if isinstance(choices, list) and choices and isinstance(choices[0], dict)
        else {}
    )
    message = first.get("message")
    calls = message.get("tool_calls") if isinstance(message, dict) else None
    function = (
        calls[0].get("function")
        if isinstance(calls, list) and len(calls) == 1 and isinstance(calls[0], dict)
        else None
    )
    content = function.get("arguments") if isinstance(function, dict) else ""
    return {
        "content": content if isinstance(content, str) else "",
        "finishReason": first.get("finish_reason") or None,
        "usage": usage,
        "nativeReply": {"protocol": PROTOCOL, "envelope": deepcopy(envelope)},
    }


def _arguments(response):
    marker = response.get("nativeReply")
    _require(
        isinstance(marker, dict) and set(marker) == {"protocol", "envelope"},
        "MODEL_NATIVE_REPLY_INVALID",
    )
    _require(
        marker.get("protocol") == PROTOCOL and isinstance(marker.get("envelope"), dict),
        "MODEL_NATIVE_REPLY_INVALID",
    )
    choices = marker["envelope"].get("choices")
    _require(
        isinstance(choices, list)
        and len(choices) == 1
        and isinstance(choices[0], dict),
        "MODEL_NATIVE_REPLY_INVALID",
    )
    choice = choices[0]
    _require(
        response.get("finishReason") == choice.get("finish_reason"),
        "MODEL_NATIVE_REPLY_INVALID",
    )
    if response["finishReason"] == "length":
        raise ResearchError("MODEL_OUTPUT_TRUNCATED", 422)
    _require(response["finishReason"] == "tool_calls", "MODEL_NATIVE_REPLY_INVALID")
    message = choice.get("message")
    _require(
        isinstance(message, dict)
        and message.get("role") == "assistant"
        and message.get("content") in (None, ""),
        "MODEL_NATIVE_REPLY_INVALID",
    )
    calls = message.get("tool_calls")
    _require(
        isinstance(calls, list) and len(calls) == 1 and isinstance(calls[0], dict),
        "MODEL_NATIVE_REPLY_INVALID",
    )
    call = calls[0]
    function = call.get("function")
    _require(
        call.get("type") == "function"
        and isinstance(call.get("id"), str)
        and bool(call["id"]),
        "MODEL_NATIVE_REPLY_INVALID",
    )
    _require(
        isinstance(function, dict)
        and function.get("name") == FUNCTION
        and isinstance(function.get("arguments"), str),
        "MODEL_NATIVE_REPLY_INVALID",
    )
    arguments = function["arguments"]
    _require(response.get("content") == arguments, "MODEL_NATIVE_REPLY_INVALID")
    if not arguments.strip():
        raise ResearchError("MODEL_EMPTY_RESPONSE", 422)
    return arguments


def normal_completion(response):
    if "nativeReply" not in response:
        return response.get("finishReason") in (None, "stop")
    try:
        _arguments(response)
        return True
    except ResearchError as error:
        # Identity, exactly-one call and terminal finish have already passed.
        # An empty argument string is a known content failure, eligible for the
        # existing bounded empty-response correction, never a usable reply.
        return error.code == "MODEL_EMPTY_RESPONSE"


def validate_response(response, request, validate_content=None):
    """Pure replayable transport validation followed by the original validator."""
    if is_request(request):
        arguments = _arguments(response)
    else:
        _require("nativeReply" not in response, "MODEL_NATIVE_REPLY_INVALID")
        arguments = response.get("content")
        _require(isinstance(arguments, str), "MODEL_RESPONSE_STRUCTURE")
        if not arguments.strip():
            raise ResearchError("MODEL_EMPTY_RESPONSE", 422)
        if response.get("finishReason") not in (None, "stop"):
            raise ResearchError(
                "MODEL_OUTPUT_TRUNCATED"
                if response.get("finishReason") == "length"
                else "MODEL_INVALID_FINISH",
                422,
            )
    return validate_content(arguments) if validate_content else arguments
