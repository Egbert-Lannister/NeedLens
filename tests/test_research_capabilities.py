"""The capability catalog dispatches only the existing, approved stage handlers."""

from dataclasses import replace
from importlib import import_module

import pytest

from need2code.research import agent_actions, capabilities, tools
from need2code.research.capabilities import (
    CAPABILITIES,
    CapabilityRegistry,
    capability_for,
)
from need2code.research.persistence import ResearchError


@pytest.mark.parametrize(
    "stage,module",
    [
        ("planning", "planning"),
        ("executing", "collection"),
        ("analyzing", "analysis"),
        ("evaluating", "evaluation"),
        ("reporting", "reporting"),
        ("artifacts", "reporting"),
        ("experiment_design", "experiments"),
        ("memory", "memory_query"),
    ],
)
def test_registered_stages_resolve_to_original_handlers(stage, module):
    handler = import_module("need2code.research." + module)
    assert tools.handler_for(stage) is handler
    capability = capability_for(stage)
    assert capability.handler_module == handler.__name__
    assert all(
        callable(getattr(handler, name)) for name in ("prepare", "authorize", "commit")
    )
    for kind in capability.action_kinds:
        assert agent_actions.handler({"kind": kind}, stage) is handler


@pytest.mark.parametrize(
    "stage", ["unknown", "os", "need2code.research.planning", "", None, []]
)
def test_unknown_stages_keep_the_public_error_without_importing(stage, monkeypatch):
    def forbidden_import(name):
        pytest.fail("Unknown stages must never reach import_module")

    monkeypatch.setattr(capabilities, "import_module", forbidden_import)
    with pytest.raises(ResearchError, match="RESEARCH_STAGE_EXECUTOR_NOT_VERIFIED"):
        tools.handler_for(stage)


def test_catalog_construction_does_not_import_handlers(monkeypatch):
    imports = []

    def load(name):
        imports.append(name)
        return import_module(name)

    monkeypatch.setattr(capabilities, "import_module", load)
    registry = CapabilityRegistry(CAPABILITIES)
    assert not imports
    assert registry.for_stage("analyzing").name == "analysis"
    assert not imports
    handler = registry.handler_for("analyzing")
    assert handler is import_module("need2code.research.analysis")
    assert imports == ["need2code.research.analysis"]


@pytest.mark.parametrize(
    "module",
    ["os", "subprocess", "need2code.research.unreviewed", "..planning", "planning"],
)
def test_catalog_rejects_arbitrary_module_registration(module, monkeypatch):
    def forbidden_import(name):
        pytest.fail("Invalid registrations must never import code")

    monkeypatch.setattr(capabilities, "import_module", forbidden_import)
    definition = replace(CAPABILITIES[0], handler_module=module)
    with pytest.raises(ValueError, match="Invalid research capability definition"):
        CapabilityRegistry([definition])


def test_catalog_rejects_duplicate_stage_between_capabilities():
    first = CAPABILITIES[0]
    second = replace(CAPABILITIES[1], stages=first.stages)
    with pytest.raises(ValueError, match="Duplicate research capability stage"):
        CapabilityRegistry([first, second])


def test_catalog_rejects_duplicate_stage_within_capability():
    repeated = replace(CAPABILITIES[0], stages=("planning", "planning"))
    with pytest.raises(ValueError, match="Duplicate research capability stage"):
        CapabilityRegistry([repeated])


def test_catalog_rejects_duplicate_name():
    duplicate = replace(CAPABILITIES[1], name=CAPABILITIES[0].name)
    with pytest.raises(ValueError, match="Duplicate research capability name"):
        CapabilityRegistry([CAPABILITIES[0], duplicate])


@pytest.mark.parametrize(
    "change",
    [
        {"name": ""},
        {"stages": ()},
        {"stages": ["planning"]},
        {"stages": ("../planning",)},
        {"action_kinds": frozenset()},
        {"action_kinds": frozenset({"run_shell"})},
        {"action_kinds": {"stage_step"}},
    ],
)
def test_catalog_rejects_invalid_definitions(change):
    with pytest.raises(ValueError, match="Invalid research capability definition"):
        CapabilityRegistry([replace(CAPABILITIES[0], **change)])


def test_action_kind_scope_and_labels_come_from_the_catalog():
    assert agent_actions.STAGE_KINDS is capabilities.STAGE_KINDS
    assert agent_actions.LABELS is capabilities.ACTION_LABELS
    assert agent_actions.STAGE_KINDS["analyzing"] == {
        "analyze",
        "semantic",
        "fidelity",
        "transition",
    }
    with pytest.raises(ResearchError, match="AGENT_ACTION_UNAVAILABLE"):
        agent_actions.handler({"kind": "collect_page"}, "analyzing")
    with pytest.raises(ResearchError, match="AGENT_ACTION_UNAVAILABLE"):
        agent_actions.handler({"kind": "stage_step"}, "unknown")
    with pytest.raises(TypeError):
        capabilities.STAGE_KINDS["planning"] = frozenset({"collect_page"})
    with pytest.raises(TypeError):
        capabilities.ACTION_LABELS["stage_step"] = "Unreviewed action"
