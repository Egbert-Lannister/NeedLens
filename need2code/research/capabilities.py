"""Declared research capabilities; handler imports remain lazy and server-owned.

This catalog describes existing execution units. It grants no execution rights:
the selected handler still validates the approved plan, evidence and held lease.
New handlers must be reviewed and added here in code, never supplied by a run,
model response, skill file or user-configured Python import path.
"""

import re
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from importlib import import_module
from types import MappingProxyType, ModuleType

_NAME = re.compile(r"[a-z][a-z0-9_]{0,63}\Z")
_HANDLER_MODULES = frozenset(
    {
        "need2code.research.planning",
        "need2code.research.collection",
        "need2code.research.analysis",
        "need2code.research.evaluation",
        "need2code.research.reporting",
        "need2code.research.experiments",
        "need2code.research.memory_query",
    }
)

ACTION_LABELS: Mapping[str, str] = MappingProxyType(
    {
        "collect_page": "Collect one source page",
        "analyze": "Analyze one original passage unit",
        "semantic": "Review one claim's meaning",
        "fidelity": "Verify one claim's quotations",
        "evaluate_draft": "Evaluate one hypothesis and market",
        "evaluate_review": "Review one hypothesis and market evaluation",
        "transition": "Complete the current research stage",
        "stage_step": "Perform the next registered stage step",
    }
)


@dataclass(frozen=True)
class Capability:
    name: str
    stages: tuple[str, ...]
    handler_module: str
    action_kinds: frozenset[str]


class CapabilityRegistry:
    """Validate a closed catalog without importing or executing any handler."""

    def __init__(self, capabilities: Iterable[Capability]):
        definitions = tuple(capabilities)
        names: set[str] = set()
        stages: dict[str, Capability] = {}
        for capability in definitions:
            if (
                not isinstance(capability, Capability)
                or not isinstance(capability.name, str)
                or not _NAME.fullmatch(capability.name)
                or not isinstance(capability.handler_module, str)
                or capability.handler_module not in _HANDLER_MODULES
                or not isinstance(capability.stages, tuple)
                or not capability.stages
                or any(
                    not isinstance(stage, str) or not _NAME.fullmatch(stage)
                    for stage in capability.stages
                )
                or not isinstance(capability.action_kinds, frozenset)
                or not capability.action_kinds
                or not capability.action_kinds.issubset(ACTION_LABELS)
            ):
                raise ValueError("Invalid research capability definition")
            if capability.name in names:
                raise ValueError("Duplicate research capability name")
            names.add(capability.name)
            for stage in capability.stages:
                if stage in stages:
                    raise ValueError("Duplicate research capability stage")
                stages[stage] = capability
        self.capabilities = definitions
        self._stages = MappingProxyType(stages)
        self.stage_kinds: Mapping[str, frozenset[str]] = MappingProxyType(
            {stage: capability.action_kinds for stage, capability in stages.items()}
        )

    def for_stage(self, stage: str) -> Capability:
        try:
            return self._stages[stage]
        except (KeyError, TypeError):
            from .persistence import ResearchError

            raise ResearchError("RESEARCH_STAGE_EXECUTOR_NOT_VERIFIED") from None

    def handler_for(self, stage: str) -> ModuleType:
        return import_module(self.for_stage(stage).handler_module)


CAPABILITIES = (
    Capability(
        name="planning",
        stages=("planning",),
        handler_module="need2code.research.planning",
        action_kinds=frozenset({"stage_step"}),
    ),
    Capability(
        name="collection",
        stages=("executing",),
        handler_module="need2code.research.collection",
        action_kinds=frozenset({"collect_page", "transition"}),
    ),
    Capability(
        name="analysis",
        stages=("analyzing",),
        handler_module="need2code.research.analysis",
        action_kinds=frozenset({"analyze", "semantic", "fidelity", "transition"}),
    ),
    Capability(
        name="evaluation",
        stages=("evaluating",),
        handler_module="need2code.research.evaluation",
        action_kinds=frozenset({"evaluate_draft", "evaluate_review", "transition"}),
    ),
    Capability(
        name="reporting",
        stages=("reporting", "artifacts"),
        handler_module="need2code.research.reporting",
        action_kinds=frozenset({"stage_step"}),
    ),
    Capability(
        name="experiments",
        stages=("experiment_design",),
        handler_module="need2code.research.experiments",
        action_kinds=frozenset({"stage_step"}),
    ),
    Capability(
        name="memory",
        stages=("memory",),
        handler_module="need2code.research.memory_query",
        action_kinds=frozenset({"stage_step"}),
    ),
)
REGISTRY = CapabilityRegistry(CAPABILITIES)
STAGE_KINDS = REGISTRY.stage_kinds


def capability_for(stage: str) -> Capability:
    return REGISTRY.for_stage(stage)


def handler_for(stage: str) -> ModuleType:
    return REGISTRY.handler_for(stage)
