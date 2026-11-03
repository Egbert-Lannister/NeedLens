"""Versioned, strict schemas for foreground project tools."""

from typing import Literal

from pydantic import Field

from need2code.research.analysis import Strict, Text

Strength = Literal["low", "medium", "medium_high", "high"]


class HypothesisItem(Strict):
    hypothesis: Text
    why_it_matters: Text
    validation_method: Text
    risk_level: Literal["low", "medium", "high"]
    related_questions: list[Text] = Field(max_length=12)


class Hypotheses(Strict):
    hypotheses: list[HypothesisItem] = Field(min_length=1, max_length=12)


class Question(Strict):
    type: Literal["single_choice", "multiple_choice", "text", "rating", "number"]
    title: Text
    description: str = Field(max_length=4096)
    required: bool
    options: list[Text] = Field(max_length=30)
    validation_goal: Text
    analysis_hint: Text


class SurveyDraft(Strict):
    title: Text
    description: Text
    questions: list[Question] = Field(min_length=1, max_length=30)


class Feature(Strict):
    feature: Text
    rationale: Text


class Features(Strict):
    must_have: list[Feature] = Field(max_length=12)
    should_have: list[Feature] = Field(max_length=12)
    could_have: list[Feature] = Field(max_length=12)
    not_now: list[Feature] = Field(max_length=12)


class Analysis(Strict):
    executive_summary: Text
    sample_quality: Text
    target_user_fit: Text
    demand_strength: Text
    top_pains: list[Text] = Field(max_length=20)
    alternatives: list[Text] = Field(max_length=20)
    willingness_to_pay: Text
    feature_priorities: list[Text] = Field(max_length=20)
    risks: list[Text] = Field(max_length=20)
    conclusion: Literal["strong_go", "weak_go", "wait", "no_go"]
    next_steps: list[Text] = Field(max_length=20)
    full_markdown: str = Field(min_length=1, max_length=40000)


class ResponseAnalysis(Strict):
    analysis: Analysis
    mvp_features: Features


class Markdown(Strict):
    markdown: str = Field(min_length=1, max_length=60000)


class Observation(Strict):
    theme: Text
    source_id: str
    quote: Text


class PublicAnalysis(Strict):
    pain_points: list[Observation] = Field(max_length=20)
    feature_requests: list[Observation] = Field(max_length=20)
    switching_signals: list[Observation] = Field(max_length=20)
    pricing_objections: list[Observation] = Field(max_length=20)
    mvp_opportunities: list[Observation] = Field(max_length=20)
    low_priority_noise: list[Observation] = Field(max_length=20)
    summary: Text
    confidence: Strength
    next_steps: list[Text] = Field(max_length=20)


class BoardSummary(Strict):
    demand_strength: Strength
    main_evidence: list[Text] = Field(max_length=20)
    risks: list[Text] = Field(max_length=20)
    conflicts: list[Text] = Field(max_length=20)
    recommended_next_steps: list[Text] = Field(max_length=20)
    mvp_implications: list[Text] = Field(max_length=20)
    summary: Text


class Keywords(Strict):
    problem_keywords: list[Text] = Field(max_length=8)
    tool_keywords: list[Text] = Field(max_length=8)
    alternative_keywords: list[Text] = Field(max_length=8)
    competitor_keywords: list[Text] = Field(max_length=8)
    community_keywords: list[Text] = Field(max_length=8)
    english_keywords: list[Text] = Field(max_length=8)


class SearchSignal(Strict):
    keyword: Text
    intent: Literal[
        "learning",
        "buying",
        "tool",
        "comparison",
        "problem",
        "alternative",
        "workflow",
        "migration",
    ]
    strength: Strength
    source: str
    evidence: Text


class SearchAnalysis(Strict):
    search_demand_signals: list[SearchSignal] = Field(max_length=30)
    content_opportunities: list[Text] = Field(max_length=20)
    seo_opportunities: list[Text] = Field(max_length=20)
    summary: Text


class Alternative(Strict):
    description: Text
    tool_or_method: Text
    pain_level: Literal["low", "medium", "high"]
    evidence: Text
    source: str


class Alternatives(Strict):
    alternative_signals: list[Alternative] = Field(max_length=30)
    summary: Text
    risks: list[Text] = Field(max_length=20)
    next_steps: list[Text] = Field(max_length=20)
