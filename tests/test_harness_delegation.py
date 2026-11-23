"""Delegated work overlaps while preserving ordering, context and join boundaries."""

import subprocess
import sys
import threading
from contextvars import ContextVar
from pathlib import Path

import pytest

from need2code.harness import delegation
from need2code.harness.contracts import HarnessError
from need2code.harness.delegation import (
    SubagentOutcome,
    SubagentTask,
    run_subagents,
)


def test_children_really_overlap_and_results_preserve_input_order():
    ready = threading.Barrier(2, timeout=5)
    second_finished = threading.Event()
    completion_order = []

    def first():
        ready.wait()
        assert second_finished.wait(5)
        completion_order.append("first")
        return {"source": "first"}

    def second():
        ready.wait()
        completion_order.append("second")
        second_finished.set()
        return {"source": "second"}

    tasks = [SubagentTask("first", first), SubagentTask("second", second)]
    outcomes = run_subagents(tasks, max_workers=2)
    assert completion_order == ["second", "first"]
    assert outcomes == [
        SubagentOutcome("first", {"source": "first"}),
        SubagentOutcome("second", {"source": "second"}),
    ]
    assert [task.id for task in tasks] == ["first", "second"]


def test_failed_child_does_not_return_before_its_running_sibling_or_retry():
    started = threading.Barrier(2, timeout=5)
    failed = threading.Event()
    release = threading.Event()
    returned = threading.Event()
    failure = RuntimeError("synthetic child failure")
    attempts = []
    outcomes = []

    def fail():
        attempts.append("fail")
        started.wait()
        failed.set()
        raise failure

    def finish_later():
        attempts.append("finish")
        started.wait()
        assert release.wait(5)
        return "saved response"

    def invoke():
        try:
            outcomes.extend(
                run_subagents(
                    (
                        SubagentTask("failed", fail),
                        SubagentTask("pending", finish_later),
                    ),
                    max_workers=2,
                )
            )
        finally:
            returned.set()

    thread = threading.Thread(target=invoke)
    thread.start()
    try:
        assert failed.wait(5)
        assert not returned.is_set()
    finally:
        release.set()
        thread.join(5)
    assert not thread.is_alive()
    assert returned.is_set()
    assert sorted(attempts) == ["fail", "finish"]
    assert outcomes[0].error is failure
    assert outcomes[0].value is None
    assert outcomes[1] == SubagentOutcome("pending", "saved response")


def test_every_child_inherits_a_separate_execution_context():
    claim: ContextVar[str] = ContextVar("test_execution_claim", default="absent")
    claim.set("parent-claim")
    barrier = threading.Barrier(3, timeout=5)
    observed_threads = set()

    def child(name):
        assert claim.get() == "parent-claim"
        claim.set(name)
        observed_threads.add(threading.get_ident())
        barrier.wait()
        assert claim.get() == name
        return claim.get()

    outcomes = run_subagents(
        tuple(
            SubagentTask(name, lambda name=name: child(name))
            for name in ("a", "b", "c")
        ),
        max_workers=3,
    )
    assert outcomes == [SubagentOutcome(name, name) for name in ("a", "b", "c")]
    assert len(observed_threads) == 3
    assert claim.get() == "parent-claim"


def test_cancelled_parent_never_starts_a_child():
    effects = []
    with pytest.raises(HarnessError, match="^RUN_CANCELLED$"):
        run_subagents(
            [SubagentTask("one", lambda: effects.append("one"))],
            max_workers=1,
            cancelled=lambda: True,
        )
    assert effects == []


def test_cancellation_is_checked_again_before_each_child_invocation():
    effects = []
    checks = 0
    lock = threading.Lock()

    def cancelled():
        nonlocal checks
        with lock:
            checks += 1
            return checks > 1

    outcomes = run_subagents(
        [
            SubagentTask("one", lambda: effects.append("one")),
            SubagentTask("two", lambda: effects.append("two")),
        ],
        max_workers=2,
        cancelled=cancelled,
    )
    assert checks == 3
    assert effects == []
    assert [outcome.id for outcome in outcomes] == ["one", "two"]
    assert all(isinstance(outcome.error, HarnessError) for outcome in outcomes)
    assert [str(outcome.error) for outcome in outcomes] == ["RUN_CANCELLED"] * 2


@pytest.mark.parametrize("max_workers", [0, 5, -1, True, 1.0, "2", None])
def test_invalid_concurrency_is_rejected_before_effects(max_workers):
    effects = []
    with pytest.raises(HarnessError, match="^INVALID_SUBAGENT_BATCH$"):
        run_subagents([SubagentTask("one", lambda: effects.append("one"))], max_workers)
    assert effects == []


@pytest.mark.parametrize(
    "tasks",
    [
        None,
        iter(()),
        {},
        [SubagentTask("one", lambda: None), SubagentTask("two", lambda: None)],
    ],
)
def test_invalid_batch_is_rejected_before_cancellation_or_submission(tasks):
    checks = []
    with pytest.raises(HarnessError, match="^INVALID_SUBAGENT_BATCH$"):
        run_subagents(tasks, 1, cancelled=lambda: checks.append(True))
    assert checks == []


@pytest.mark.parametrize(
    "invalid",
    [
        None,
        object(),
        SubagentTask("", lambda: None),
        SubagentTask("  ", lambda: None),
        SubagentTask(1, lambda: None),
        SubagentTask("bad", None),
    ],
)
def test_whole_batch_is_validated_before_the_first_task_runs(invalid):
    effects = []
    with pytest.raises(HarnessError, match="^INVALID_SUBAGENT_TASK$"):
        run_subagents(
            [SubagentTask("valid", lambda: effects.append("valid")), invalid], 2
        )
    assert effects == []


def test_duplicate_identity_is_rejected_before_any_child_runs():
    effects = []
    task = SubagentTask("duplicate", lambda: effects.append("called"))
    with pytest.raises(HarnessError, match="^DUPLICATE_SUBAGENT_TASK$"):
        run_subagents([task, task], 2)
    assert effects == []


def test_non_callable_cancellation_is_rejected_before_any_child_runs():
    effects = []
    with pytest.raises(HarnessError, match="^INVALID_SUBAGENT_BATCH$"):
        run_subagents([SubagentTask("one", lambda: effects.append("one"))], 1, None)
    assert effects == []


def test_empty_batch_has_no_outcomes():
    assert run_subagents([], 1) == []


def test_delegation_import_does_not_load_django():
    root = Path(delegation.__file__).resolve().parents[2]
    result = subprocess.run(
        [
            sys.executable,
            "-I",
            "-B",
            "-c",
            "import sys; sys.path.insert(0, sys.argv[1]); import need2code.harness.delegation; assert 'django' not in sys.modules",
            str(root),
        ],
        capture_output=True,
        text=True,
        timeout=30,
        check=False,
    )
    assert result.returncode == 0, result.stdout + result.stderr
