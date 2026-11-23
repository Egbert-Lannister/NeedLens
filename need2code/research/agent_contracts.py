"""Strict public contracts for the versioned research action controller."""

from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field


class Contract(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class ActionCandidate(Contract):
    id: str = Field(pattern=r"^[0-9a-f]{64}$")
    kind: Literal[
        "collect_page",
        "analyze",
        "semantic",
        "fidelity",
        "evaluate_draft",
        "evaluate_review",
        "transition",
        "stage_step",
        "request_input",
        "propose_revision",
        "investigate",
    ]
    ref: str | None
    label: str = Field(min_length=1, max_length=2048)
    gap_ids: list[str]
    budget: Literal["source", "model", "local"]
    precondition_hash: str = Field(pattern=r"^[0-9a-f]{64}$")


class ActionChoice(Contract):
    candidate_id: str = Field(pattern=r"^[0-9a-f]{64}$")
    summary: str = Field(min_length=1, max_length=1000)
    gap_ids: list[str] = Field(max_length=100)


class AgentObservation(Contract):
    protocol: Literal["research-agent-v1"]
    stage: str
    revision: int
    plan_version: int
    decision_sequence: int
    objective: str
    candidates: list[ActionCandidate]
    gaps: list[dict]
    source_statuses: list[dict]
    budget: dict


class ActionReceipt(Contract):
    candidate_id: str
    label: str
    summary: str
    gap_ids: list[str]
    status: Literal["completed", "isolated_failure"]
    attempt_id: str | None


# V1 remains frozen above. Only newly prepared decisions use this extension.
FeedbackId = Annotated[str, Field(min_length=1, max_length=160)]
FeedbackCount = Annotated[int, Field(ge=0, le=512)]


class FeedbackFinding(Contract):
    ref: FeedbackId
    statement: str = Field(min_length=1, max_length=480)
    role: Literal["support", "oppose", "context"]
    limitations: list[Annotated[str, Field(max_length=160)]] = Field(max_length=6)
    truncated: Literal[False]


class FeedbackGap(Contract):
    id: FeedbackId
    kind: Literal[
        "audience",
        "pain_intensity",
        "counterevidence",
        "alternatives",
        "switching_cost",
        "market_difference",
        "payment_behavior",
    ]
    # Answered/user_required is not inferred from an unaudited database label.
    status: Literal["open", "unknown"]


class FeedbackScope(Contract):
    hypothesis_id: FeedbackId
    question: str = Field(max_length=240)
    language: Literal["zh", "en"]
    region: str = Field(max_length=120)
    analyzed_units: FeedbackCount
    pending_units: FeedbackCount
    analysis_status: Literal["unknown", "in_progress", "completed_in_window"]
    reviewed_claims: FeedbackCount
    pending_claims: FeedbackCount
    invalid_claims: FeedbackCount
    technical_failures: FeedbackCount
    review_status: Literal["unknown", "pending", "partial", "reviewed", "invalid"]
    evidence_balance: Literal[
        "unknown",
        "support_observed",
        "oppose_observed",
        "context_observed",
        "support_and_oppose",
    ]
    findings: list[FeedbackFinding] = Field(max_length=4)
    gaps: list[FeedbackGap] = Field(max_length=7)
    truncated: bool


class FeedbackAction(Contract):
    step_id: FeedbackId
    kind: Literal["collect_page", "analyze", "semantic", "fidelity", "transition"]
    status: Literal["committed", "isolated_failure"]
    # Counts and an action commit prove work, never verified demand.
    current_task_status: Literal["unknown", "pending", "completed", "failed"]


class ResearchFeedback(Contract):
    protocol: Literal["research-feedback-v1"]
    coverage: Literal["bounded_current_records"]
    scopes: list[FeedbackScope] = Field(max_length=24)
    recent_actions: list[FeedbackAction] = Field(max_length=6)
    truncated: bool
    truncation_reasons: list[
        Literal[
            "scopes",
            "materials",
            "claims",
            "works",
            "steps",
            "text",
            "findings",
        ]
    ] = Field(max_length=7)


class CorpusResearchFeedback(Contract):
    """Bounded findings selected from a full, budgeted authorized-corpus scan."""

    protocol: Literal["research-feedback-v2"]
    coverage: Literal["authorized_corpus_projection"]
    scopes: list[FeedbackScope] = Field(max_length=24)
    recent_actions: list[FeedbackAction] = Field(max_length=6)
    truncated: bool
    truncation_reasons: list[
        Literal[
            "scopes",
            "materials",
            "claims",
            "works",
            "steps",
            "text",
            "findings",
        ]
    ] = Field(max_length=7)


class AgentObservationV2(AgentObservation):
    observation_version: Literal[2]
    objective: str = Field(max_length=4096)
    gaps: list[dict] = Field(max_length=672)
    source_statuses: list[dict] = Field(max_length=32)
    feedback: ResearchFeedback | CorpusResearchFeedback
    truncated: bool


class AgentObservationV3(AgentObservation):
    """A sealed investigation assessment alongside the unchanged legal actions."""

    observation_version: Literal[3]
    objective: str = Field(max_length=4096)
    gaps: list[dict] = Field(max_length=672)
    source_statuses: list[dict] = Field(max_length=32)
    feedback: ResearchFeedback | CorpusResearchFeedback
    investigation: dict
    truncated: bool


class AgentObservationV4(AgentObservation):
    """Question-based alternatives; legacy observations retain their exact schemas."""

    observation_version: Literal[4]
    objective: str = Field(max_length=4096)
    gaps: list[dict] = Field(max_length=672)
    source_statuses: list[dict] = Field(max_length=32)
    feedback: ResearchFeedback | CorpusResearchFeedback
    investigation: dict
    path_planning: dict
    truncated: bool
