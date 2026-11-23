"""Bounded parallel delegation; the host owns persistence and authorization."""

from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from contextvars import copy_context
from dataclasses import dataclass
from typing import Any

from .contracts import HarnessError

MAX_SUBAGENTS = 4


@dataclass(frozen=True)
class SubagentTask:
    id: str
    run: Callable[[], Any]


@dataclass(frozen=True)
class SubagentOutcome:
    id: str
    value: Any = None
    error: Exception | None = None


def _not_cancelled() -> bool:
    return False


def _execute(task: SubagentTask, cancelled: Callable[[], bool]) -> SubagentOutcome:
    try:
        if cancelled():
            raise HarnessError("RUN_CANCELLED")
        return SubagentOutcome(task.id, value=task.run())
    except Exception as error:  # noqa: BLE001 - retain each child's failure without retrying it.
        return SubagentOutcome(task.id, error=error)


def run_subagents(
    tasks: tuple[SubagentTask, ...] | list[SubagentTask],
    max_workers: int,
    cancelled: Callable[[], bool] = _not_cancelled,
) -> list[SubagentOutcome]:
    """Run one bounded batch and join every child before returning its outcomes.

    Validation completes before submitting any task. Each child receives its own
    copy of the caller's context variables; changes stay within that child.
    Outcomes follow input order, regardless of completion order. There is no
    retry or implicit authorization, and one failure never abandons other work
    that is already running.
    """
    if (
        type(max_workers) is not int
        or not 1 <= max_workers <= MAX_SUBAGENTS
        or not isinstance(tasks, (tuple, list))
        or len(tasks) > max_workers
        or not callable(cancelled)
    ):
        raise HarnessError("INVALID_SUBAGENT_BATCH")
    batch = tuple(tasks)
    identifiers: set[str] = set()
    for task in batch:
        if (
            not isinstance(task, SubagentTask)
            or not isinstance(task.id, str)
            or not task.id.strip()
            or not callable(task.run)
        ):
            raise HarnessError("INVALID_SUBAGENT_TASK")
        if task.id in identifiers:
            raise HarnessError("DUPLICATE_SUBAGENT_TASK")
        identifiers.add(task.id)
    if cancelled():
        raise HarnessError("RUN_CANCELLED")
    if not batch:
        return []
    contexts = [copy_context() for _ in batch]
    # Exiting the executor joins all submitted tasks even when result collection
    # raises a process-control exception. No child continues after this returns.
    with ThreadPoolExecutor(
        max_workers=max_workers, thread_name_prefix="research-subagent"
    ) as executor:
        futures = [
            executor.submit(context.run, _execute, task, cancelled)
            for task, context in zip(batch, contexts, strict=True)
        ]
        return [future.result() for future in futures]
